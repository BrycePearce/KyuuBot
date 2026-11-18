import { addMilliseconds, addMonths, addYears } from 'date-fns';
import parseDuration from 'parse-duration';

export function computeRemindAt(durationInput: string, now = new Date()): Date | null {
  const CALENDAR_UNIT_REGEX = /(\d+)\s*(y|mo|w|d|h|m|s)/gi;

  let cursor = new Date(now);
  let remainderMs = 0;

  let matched = false;
  let remaining = durationInput;

  for (const match of durationInput.matchAll(CALENDAR_UNIT_REGEX)) {
    matched = true;
    const [, rawNum, unitRaw] = match;
    const num = parseInt(rawNum, 10);
    const unit = unitRaw.toLowerCase();

    switch (unit) {
      case 'y':
        cursor = addYears(cursor, num);
        break;
      case 'mo':
        cursor = addMonths(cursor, num);
        break;
      case 'w':
        cursor = addMilliseconds(cursor, num * 7 * 24 * 60 * 60 * 1000);
        break;
      case 'd':
        cursor = addMilliseconds(cursor, num * 24 * 60 * 60 * 1000);
        break;
      case 'h':
        cursor = addMilliseconds(cursor, num * 60 * 60 * 1000);
        break;
      case 'm':
        cursor = addMilliseconds(cursor, num * 60 * 1000);
        break;
      case 's':
        cursor = addMilliseconds(cursor, num * 1000);
        break;
    }

    remaining = remaining.replace(match[0], '');
  }

  if (matched) {
    const leftover = remaining.trim();
    if (leftover) {
      const extraMs = parseDuration(leftover);
      if (extraMs === null) return null;
      remainderMs = extraMs;
    }

    return addMilliseconds(cursor, remainderMs);
  }

  const fallbackMs = parseDuration(durationInput);
  if (fallbackMs === null) return null;
  return addMilliseconds(now, fallbackMs);
}
