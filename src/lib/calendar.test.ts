import { monthAfter, monthName, sealRange, weeksOf } from '@/lib/calendar';

it.each([
  ['2026-12-24', '2027-12-24'],
  ['2027-02-28', '2028-02-28'],
  ['2028-02-29', '2029-02-28'],
  ['2026-12-31', '2027-12-31'],
])('can be sealed from today, %s, to the same day a year ahead', (today, last) => {
  expect(sealRange(today)).toEqual({ first: today, last });
});

it('writes a month in weeks from Sunday', () => {
  const weeks = weeksOf('2027-02');
  expect(weeks).toHaveLength(5);
  expect(weeks[0]).toEqual([null, '2027-02-01', '2027-02-02', '2027-02-03', '2027-02-04', '2027-02-05', '2027-02-06']);
  expect(weeks[4]).toEqual(['2027-02-28', null, null, null, null, null, null]);
  expect(weeksOf('2028-02').flat().filter(Boolean)).toHaveLength(29);
  expect(weeksOf('2026-02')).toHaveLength(4);
});

it('moves over a new year, and names another year', () => {
  expect(monthAfter('2026-12', 1)).toBe('2027-01');
  expect(monthAfter('2027-01', -1)).toBe('2026-12');
  expect(monthName('2026-12', '2026-12-24')).toBe('December');
  expect(monthName('2027-01', '2026-12-24')).toBe('January 2027');
});
