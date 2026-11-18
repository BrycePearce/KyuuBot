import assert from 'node:assert/strict';
import test from 'node:test';
import { parseReminder, ReminderInputError } from './parser';
import { resolveReminderTimezone } from './timezone';

const now = new Date('2026-11-18T20:00:00Z');

for (const input of ['nov 18 4pm', 'Nov.18 4:00pm', '11/18 16:00']) {
  test(`same-day afternoon stays in the current year: ${input}`, () => {
    assert.equal(parseReminder(`${input} wowza`, now).remindAt.toISOString(), '2026-11-18T21:00:00.000Z');
  });
}

test('passed same-day time rejects instead of silently scheduling next year', () => {
  const reference = new Date('2026-11-18T23:13:56Z');
  assert.throws(() => parseReminder('nov 18 4pm wowza', reference), /already passed today in America\/New_York/);
  assert.equal(
    parseReminder('nov 18 4pm wowza', reference, 'America/Los_Angeles').remindAt.toISOString(),
    '2026-11-19T00:00:00.000Z'
  );
  assert.equal(
    parseReminder('nov 18 4pm America/Los_Angeles wowza', reference).remindAt.toISOString(),
    '2026-11-19T00:00:00.000Z'
  );
});

test('same-day default time and explicit years remain deliberate', () => {
  assert.equal(
    parseReminder('nov 18 wowza', new Date('2026-11-18T13:00:00Z')).remindAt.toISOString(),
    '2026-11-18T14:00:00.000Z'
  );
  assert.throws(() => parseReminder('nov 18 wowza', now), /already passed today/);
  assert.equal(parseReminder('nov 18 2027 4pm wowza', now).remindAt.toISOString(), '2027-11-18T21:00:00.000Z');
});

for (const [input, expected] of [
  ['nov 24', '2026-11-24T14:00:00.000Z'],
  ['Nov.24', '2026-11-24T14:00:00.000Z'],
  ['NOVEMBER 24', '2026-11-24T14:00:00.000Z'],
  ['November 24th', '2026-11-24T14:00:00.000Z'],
  ['24 November', '2026-11-24T14:00:00.000Z'],
  ['24th November', '2026-11-24T14:00:00.000Z'],
  ['november 24 2:00pm', '2026-11-24T19:00:00.000Z'],
  ['Nov.24 at 2 PM', '2026-11-24T19:00:00.000Z'],
  ['nov 24 14:30', '2026-11-24T19:30:00.000Z'],
  ['2026-11-24', '2026-11-24T14:00:00.000Z'],
  ['11/24/2026', '2026-11-24T14:00:00.000Z'],
  ['12/11', '2026-12-11T14:00:00.000Z'],
  ['tomorrow', '2026-11-19T14:00:00.000Z'],
  ['tomorrow at noon', '2026-11-19T17:00:00.000Z'],
  ['friday at 2pm', '2026-11-20T19:00:00.000Z'],
  ['2pm', '2026-11-19T19:00:00.000Z'],
  ['4pm', '2026-11-18T21:00:00.000Z'],
  ['4p.m.', '2026-11-18T21:00:00.000Z'],
  ['nov 1', '2027-11-01T13:00:00.000Z'],
  ['july 4 2pm', '2027-07-04T18:00:00.000Z'],
  ['nov 24 2pm UTC', '2026-11-24T14:00:00.000Z'],
  ['nov 24 2pm PST', '2026-11-24T22:00:00.000Z'],
  ['nov 24 2pm America/Los_Angeles', '2026-11-24T22:00:00.000Z'],
  ['nov 24 2pm Asia/Kolkata', '2026-11-24T08:30:00.000Z'],
  ['nov 24 2pm GMT+0530', '2026-11-24T08:30:00.000Z'],
  ['feb 29 2028', '2028-02-29T14:00:00.000Z'],
]) {
  test(`calendar: ${input}`, () => {
    const parsed = parseReminder(`${input} Take out the trash`, now);
    assert.equal(parsed.remindAt.toISOString(), expected);
    assert.equal(parsed.message, 'Take out the trash');
    assert.equal(parsed.kind, 'calendar');
  });
}

for (const [input, seconds] of [
  ['1h30m', 5400],
  ['90m', 5400],
  ['2d4h', 187200],
  ['1w', 604800],
  ['30s', 30],
] as const) {
  test(`legacy duration: ${input}`, () => {
    for (const zone of ['America/New_York', 'Asia/Tokyo']) {
      const parsed = parseReminder(`${input} Do something on nov 24 at 2pm`, now, zone);
      assert.equal(parsed.remindAt.getTime() - now.getTime(), seconds * 1000);
      assert.equal(parsed.message, 'Do something on nov 24 at 2pm');
      assert.equal(parsed.kind, 'duration');
    }
  });
}

test('legacy months and years retain calendar arithmetic', () => {
  const reference = new Date(2026, 0, 31, 12);
  const result = parseReminder('1y6mo Hello', reference).remindAt;
  assert.equal(result.getFullYear(), 2027);
  assert.equal(result.getMonth(), 6);
  assert.equal(result.getDate(), 31);
  assert.equal(parseReminder('1mo Hello', reference).remindAt.getDate(), 28);
});

test('legacy bare numeric durations retain their millisecond meaning', () => {
  assert.equal(parseReminder('1000 Hello', now).remindAt.getTime() - now.getTime(), 1000);
});

for (const input of [
  '',
  'nov 24',
  '1h',
  'garbage hello',
  '0m hello',
  '-1h hello',
  'nov 24 2025 hello',
  'yesterday hello',
  'today hello',
  'feb 30 hello',
  'nov 32 hello',
  'nov 24 25:00 hello',
  'nov 24 2:99pm hello',
  'nov 24 nonsense -- hello',
  'nov 24 2pm Mars/Olympus hello',
  'nov 24 2pm --',
  'nov 24-26 hello',
]) {
  test(`reject invalid input: ${input}`, () => assert.throws(() => parseReminder(input, now), ReminderInputError));
}

test('separator protects dates and times in reminder message', () => {
  const result = parseReminder('Nov.24 -- Plan December 12 at 2pm', now);
  assert.equal(result.message, 'Plan December 12 at 2pm');
  assert.equal(result.remindAt.toISOString(), '2026-11-24T14:00:00.000Z');
  assert.equal(parseReminder('nov 24 -- 2pm is the meeting', now).message, '2pm is the meeting');
});

test('user timezone overrides default; explicit timezone overrides user', () => {
  assert.equal(
    parseReminder('nov 24 2pm hello', now, 'America/Los_Angeles').remindAt.toISOString(),
    '2026-11-24T22:00:00.000Z'
  );
  assert.equal(
    parseReminder('nov 24 2pm UTC hello', now, 'America/Los_Angeles').remindAt.toISOString(),
    '2026-11-24T14:00:00.000Z'
  );
});

test('tomorrow uses the user local date across midnight', () => {
  assert.equal(
    parseReminder('tomorrow hello', new Date('2026-11-19T02:00:00Z'), 'America/Los_Angeles').remindAt.toISOString(),
    '2026-11-19T17:00:00.000Z'
  );
});

test('explicit timezones also determine the reference local date', () => {
  const reference = new Date('2026-11-19T06:00:00Z');
  assert.equal(parseReminder('tomorrow 2pm PST hello', reference).remindAt.toISOString(), '2026-11-19T22:00:00.000Z');
  assert.equal(
    parseReminder('tomorrow 2pm America/Los_Angeles hello', reference).remindAt.toISOString(),
    '2026-11-19T22:00:00.000Z'
  );
});

test('calendar timezone offset is evaluated on the target date', () => {
  const reference = new Date('2026-07-01T12:00:00Z');
  assert.equal(parseReminder('nov 24 2pm hello', reference).remindAt.toISOString(), '2026-11-24T19:00:00.000Z');
});

test('elapsed durations stay elapsed across daylight saving', () => {
  const reference = new Date('2027-03-14T06:30:00Z');
  assert.equal(parseReminder('2h hello', reference).remindAt.toISOString(), '2027-03-14T08:30:00.000Z');
});

test('reject nonexistent and ambiguous DST times; allow explicit offset', () => {
  assert.throws(() => parseReminder('march 14 2027 2:30am hello', now), /does not exist/);
  assert.throws(() => parseReminder('nov 7 2027 1:30am hello', now), /occurs twice/);
  assert.equal(parseReminder('nov 7 2027 1:30am EST hello', now).remindAt.toISOString(), '2027-11-07T06:30:00.000Z');
  assert.equal(parseReminder('nov 7 2027 1:30am EDT hello', now).remindAt.toISOString(), '2027-11-07T05:30:00.000Z');
});

test('coordinates resolve locally, including after a location change', () => {
  assert.equal(resolveReminderTimezone('34.0522,-118.2437'), 'America/Los_Angeles');
  assert.equal(resolveReminderTimezone('40.7128,-74.0060'), 'America/New_York');
  assert.equal(resolveReminderTimezone('51.5074,-0.1278'), 'Europe/London');
  assert.equal(resolveReminderTimezone('35.6762,139.6503'), 'Asia/Tokyo');
});

for (const coordinates of [undefined, '', 'bad', ',', '91,0', '0,181', 'NaN,0', '0,0,0']) {
  test(`missing or invalid coordinates use Eastern: ${coordinates}`, () => {
    assert.equal(resolveReminderTimezone(coordinates), 'America/New_York');
  });
}
