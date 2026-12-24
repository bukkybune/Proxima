import { monthAfter, monthName, opensAt, sealRange, weeksOf } from '@/lib/calendar';

const noonUtc = (day: string) => Date.parse(`${day}T12:00:00Z`);

describe('sealRange', () => {
  it('goes from tomorrow to the same day a year ahead', () => {
    expect(sealRange('2026-12-24', noonUtc('2026-12-24'))).toEqual({
      first: '2026-12-25',
      last: '2027-12-24',
    });
  });

  it('knows leap days', () => {
    expect(sealRange('2027-02-28', noonUtc('2027-02-28')).last).toBe('2028-02-28');
    expect(sealRange('2028-02-28', noonUtc('2028-02-28')).first).toBe('2028-02-29');
    expect(sealRange('2028-02-29', noonUtc('2028-02-29')).last).toBe('2029-03-01');
  });

  it.each([
    ['late in the evening in Nashville', '2026-12-24', '2026-12-25T05:59:00Z'],
    ['late in the evening where it is latest', '2026-12-24', '2026-12-25T11:59:00Z'],
    ['early in the morning where it is earliest', '2027-06-01', '2027-05-31T10:05:00Z'],
    ['with a leap day in between', '2027-06-01', '2027-05-31T10:05:00Z'],
  ])('only has days that the database takes: %s', (_when, today, now) => {
    const { first, last } = sealRange(today, Date.parse(now));
    expect(first > today).toBe(true);
    expect(Date.parse(opensAt(first))).toBeGreaterThan(Date.parse(now));
    const furthest = Date.parse(`${now.slice(0, 10)}T00:00:00Z`) + 366 * 86_400_000;
    expect(Date.parse(`${last}T00:00:00Z`)).toBeLessThanOrEqual(furthest);
  });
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
