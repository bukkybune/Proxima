import { formatDate, formatDateTime, parseTimestamp, timeAgo } from '@/lib/dates';

const FROM_POSTGRES = '2026-12-22T16:00:00.123456+00:00';

afterEach(() => jest.restoreAllMocks());

it('gives Date.parse no more than milliseconds, all the standard promises to read', () => {
  const parse = jest.spyOn(Date, 'parse');
  expect(parseTimestamp(FROM_POSTGRES)).toBe(Date.UTC(2026, 11, 22, 16, 0, 0, 123));
  expect(parse).toHaveBeenCalledWith('2026-12-22T16:00:00.123+00:00');
  expect(parseTimestamp('2026-12-22T16:00:00+00:00')).toBe(Date.UTC(2026, 11, 22, 16));
});

// The test machine may itself be on UTC, so the output can't show which zone was used.
it('formats in the zone and language of the phone', () => {
  const date = jest.spyOn(Date.prototype, 'toLocaleDateString');
  const dateTime = jest.spyOn(Date.prototype, 'toLocaleString');
  expect(formatDate(FROM_POSTGRES)).toContain('2026');
  expect(formatDateTime(FROM_POSTGRES)).toContain('2026');
  expect(date).toHaveBeenCalledWith(undefined, { dateStyle: 'medium' });
  expect(dateTime).toHaveBeenCalledWith(undefined, { dateStyle: 'medium', timeStyle: 'short' });
});

it.each([
  [-60_000, 'just now'],
  [59_999, 'just now'],
  [60_000, '1 min ago'],
  [3_599_999, '59 min ago'],
  [3_600_000, '1 hr ago'],
  [86_399_999, '23 hr ago'],
])('says how long ago %d ms was', (passed, expected) => {
  expect(timeAgo(FROM_POSTGRES, parseTimestamp(FROM_POSTGRES) + passed)).toBe(expected);
});

it('says the date after a day', () => {
  const nextDay = parseTimestamp(FROM_POSTGRES) + 86_400_000;
  expect(timeAgo(FROM_POSTGRES, nextDay)).toBe(formatDate(FROM_POSTGRES));
});
