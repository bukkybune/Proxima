import { formatDate, formatDateTime, parseTimestamp } from '@/lib/dates';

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
