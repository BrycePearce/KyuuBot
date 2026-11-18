import * as chrono from 'chrono-node';
import { DateTime, FixedOffsetZone, IANAZone } from 'luxon';
import { computeRemindAt } from './duration';
import { DEFAULT_REMINDER_TIMEZONE } from './timezone';

export interface ParsedReminder {
  remindAt: Date;
  message: string;
  kind: 'duration' | 'calendar';
  timezone?: string;
}

export class ReminderInputError extends Error {}

function fail(message: string): never {
  throw new ReminderInputError(message);
}

export function parseReminder(input: string, now = new Date(), timezone = DEFAULT_REMINDER_TIMEZONE): ParsedReminder {
  input = input.trim();
  const first = input.split(/\s+/)[0];
  // Keep compact durations on the existing calculation path. Clock times belong to Chrono.
  const startsWithDay = /^\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(input);
  const durationToken = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[a-zµμ]|$)/i.test(first);
  if (durationToken && !startsWithDay && !/^\d+(?:\.\d+)?[ap]\.?m\.?$/i.test(first)) {
    const remindAt = computeRemindAt(first, now);
    const message = input
      .slice(first.length)
      .trim()
      .replace(/^--(?:\s+|$)/, '');
    if (!message) fail('Include a reminder message after the duration.');
    if (!remindAt || !Number.isFinite(remindAt.getTime()) || remindAt <= now) {
      fail('Use a future duration such as `1h30m`, `2d`, or `1y6mo`.');
    }
    return { remindAt, message, kind: 'duration' };
  }

  // Normalize only a leading month abbreviation; leave reminder content untouched.
  input = input.replace(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\.(?=\d)/i, '$1. ');
  const separator = /\s+--(?:\s+|$)/.exec(input);
  let dateText = separator ? input.slice(0, separator.index) : input;
  let message = separator ? input.slice(separator.index + separator[0].length).trim() : '';

  const parse = (zone: string | FixedOffsetZone) => {
    const reference = DateTime.fromJSDate(now, { zone });
    if (!reference.isValid) fail('That timezone is not recognized.');
    return chrono.en.casual.parse(dateText, { instant: now, timezone: reference.offset }, { forwardDate: true })[0];
  };
  let result = parse(timezone);
  if (!result || result.index !== 0) fail('Start with a date or duration, such as `nov 24 2pm` or `1h30m`.');

  // Chrono handles timezone abbreviations/offsets. Also accept a full IANA zone after the date.
  let consumed = result.text.length;
  const zoneMatch = /^\s+([A-Za-z_]+\/[A-Za-z_]+(?:\/[A-Za-z_]+)?)(?=\s|$)/.exec(dateText.slice(consumed));
  if (zoneMatch) {
    timezone = zoneMatch[1];
    if (!IANAZone.isValidZone(timezone)) fail('That timezone is not recognized.');
    dateText = dateText.slice(0, consumed);
    result = parse(timezone);
    consumed += zoneMatch[0].length;
  } else if (result.start.isCertain('timezoneOffset')) {
    // Interpret "tomorrow" and time-only input in the explicitly supplied zone too.
    result = parse(FixedOffsetZone.instance(result.start.get('timezoneOffset')));
  }
  if (result.end) fail('Use one reminder time, rather than a date or time range.');
  if (separator) {
    if (input.slice(0, separator.index).slice(consumed).trim())
      fail('Could not understand the entire date before `--`.');
  } else {
    message = input.slice(consumed).trim();
  }
  if (!message) fail('Include a reminder message after the date.');
  // Do not silently treat a malformed time following a valid date as the message.
  if (!separator && /^(?:at\s+)?\d{1,2}(?::\d|\s*[ap]m\b)/i.test(message)) {
    fail('Could not understand the time. Use a time such as `2:00pm`, or separate the message with `--`.');
  }

  const start = result.start;
  if (start.isCertain('month') && !start.isCertain('day')) {
    fail('Include a valid day of the month, such as `nov 24`.');
  }
  const explicitOffset = start.isCertain('timezoneOffset') ? start.get('timezoneOffset') : null;
  const zone = explicitOffset !== null ? FixedOffsetZone.instance(explicitOffset) : timezone;
  const localNow = DateTime.fromJSDate(now, { zone });
  const implicitYearDate = !start.isCertain('year') && start.isCertain('month') && start.isCertain('day');
  const components = {
    // Chrono may advance the year using noon before merging an explicit afternoon time.
    // Choose the year ourselves after constructing the complete local date and time.
    year: implicitYearDate ? localNow.year : start.get('year'),
    month: start.get('month'),
    day: start.get('day'),
    hour: start.isCertain('hour') ? start.get('hour') : 9,
    minute: start.isCertain('minute') ? start.get('minute') : 0,
    second: start.isCertain('second') ? start.get('second') : 0,
    millisecond: 0,
  };
  let date = DateTime.fromObject(components, { zone });
  if (implicitYearDate && date.hasSame(localNow, 'day') && date.toMillis() <= now.getTime()) {
    fail(
      `That time has already passed today in ${date.zoneName}. Set your location with \`.weather set YOUR_LOCATION\` or specify a timezone.`
    );
  }
  if (date.toMillis() <= now.getTime() && !start.isCertain('year')) {
    if (start.isCertain('month') && start.isCertain('day')) {
      date = DateTime.fromObject({ ...components, year: components.year + 1 }, { zone });
    } else if (!start.isCertain('day') && !start.isCertain('month') && !start.isCertain('weekday')) {
      date = date.plus({ days: 1 });
    }
  }
  if (!date.isValid || date.hour !== components.hour || date.minute !== components.minute) {
    fail('That local time does not exist, possibly because of daylight saving. Choose another time.');
  }
  if (date.getPossibleOffsets().length > 1) {
    fail('That time occurs twice because daylight saving ends. Specify an offset such as `EST` or `EDT`.');
  }
  if (date.toMillis() <= now.getTime()) fail('The reminder date must be in the future.');
  return { remindAt: date.toJSDate(), message, kind: 'calendar', timezone: date.zoneName };
}
