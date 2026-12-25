import { getLocales } from 'expo-localization';

import { searchCities } from '@/lib/cities';
import { countdownWords } from '@/lib/countdown';
import { distanceWords } from '@/lib/distance';
import { squareOf } from '@/lib/place';
import { readCountdown } from '@/lib/text';

const phoneUses = (measurementSystem: 'metric' | 'us' | 'uk' | null) =>
  jest.mocked(getLocales).mockReturnValue([
    { measurementSystem } as ReturnType<typeof getLocales>[0],
  ]);

afterAll(() => phoneUses('us'));

describe('a distance', () => {
  it.each([
    [0, 'so close', 'You are so close'],
    [6, '4 mi', 'You are 4 miles apart'],
    [22, '14 mi', 'You are 14 miles apart'],
    [30, '19 mi', 'You are 19 miles apart'],
    [35, '20 mi', 'You are 20 miles apart'],
    [40, '25 mi', 'You are 25 miles apart'],
    [90, '55 mi', 'You are 55 miles apart'],
    [95, '60 mi', 'You are 60 miles apart'],
    [110, '70 mi', 'You are 70 miles apart'],
    [9590, '5,960 mi', 'You are 5,960 miles apart'],
    [20020, '12,440 mi', 'You are 12,440 miles apart'],
  ])('of %d km is %s where people use miles', (km, shown, said) => {
    for (const system of ['us', 'uk'] as const) {
      phoneUses(system);
      expect(distanceWords(km)).toEqual({ shown, said });
    }
  });

  it.each([
    [0, 'so close', 'You are so close'],
    [6, '6 km', 'You are 6 kilometers apart'],
    [35, '35 km', 'You are 35 kilometers apart'],
    [9600, '9,600 km', 'You are 9,600 kilometers apart'],
  ])('of %d km is %s elsewhere', (km, shown, said) => {
    for (const system of ['metric', null] as const) {
      phoneUses(system);
      expect(distanceWords(km)).toEqual({ shown, said });
    }
  });
});

describe('days left', () => {
  const till = (day: string) => ({ words: "Tolu's birthday", day, changed_at: 'x' });
  const big = (day: string, today: string) => countdownWords(till(day), today)?.big ?? null;

  it('are the difference between two dates', () => {
    expect(countdownWords(till('2027-01-05'), '2026-12-24')).toEqual({
      big: '12 days',
      small: "till Tolu's birthday",
      said: "12 days till Tolu's birthday",
      isToday: false,
    });
    expect(big('2026-12-25', '2026-12-24')).toBe('1 day');
    expect(big('2027-12-24', '2026-12-24')).toBe('365 days');
    // The clocks change in between.
    expect(big('2027-03-15', '2027-03-13')).toBe('2 days');
    expect(big('2026-11-02', '2026-10-31')).toBe('2 days');
    expect(big('2028-03-01', '2028-02-28')).toBe('2 days');
    expect(big('2028-02-29', '2027-12-31')).toBe('60 days');
  });

  it('end on the day itself, and are gone the day after', () => {
    expect(countdownWords(till('2026-12-24'), '2026-12-24')).toEqual({
      big: 'today!',
      small: "Tolu's birthday",
      said: "Today, Tolu's birthday",
      isToday: true,
    });
    expect(big('2026-12-24', '2026-12-25')).toBeNull();
    expect(countdownWords(null, '2026-12-24')).toBeNull();
  });

  it('are till something short', () => {
    expect(readCountdown("  Tolu's \n birthday ")).toEqual({ ok: true, text: "Tolu's birthday" });
    expect(readCountdown('🎉'.repeat(24)).ok).toBe(true);
    expect(readCountdown('a'.repeat(25))).toEqual({ ok: false, error: 'countdown_too_long' });
    expect(readCountdown(' ')).toEqual({ ok: false, error: 'text_missing' });
  });
});

it.each([
  [36.1627, -86.7816, 723, -1736],
  [6.4541, 3.3947, 129, 68],
  [-0.01, 0.01, 0, 0],
  [90, -180, 1800, -3600],
])('rounds %d, %d to whole steps', (latitude, longitude, north, east) => {
  const square = squareOf(latitude, longitude);
  expect(square).toEqual({ north, east });
  // Never "-0", which would be another square.
  expect(Object.is(square.north, -0)).toBe(false);
});

describe('searching a city', () => {
  const labels = async (text: string) =>
    ((await searchCities(text)) ?? []).map(({ label }) => label);

  it('gives the largest that begin with it, at most five', async () => {
    const found = await labels('lag');
    expect(found[0]).toBe('Lagos, Nigeria');
    expect(found).toHaveLength(5);
    expect(await labels('nashville')).toContain('Nashville, TN');
    expect(await searchCities('Nashville, TN')).toEqual([
      { label: 'Nashville, TN', square: { north: 723, east: -1736 } },
    ]);
  });

  it.each([
    ['sao paulo', 'São Paulo, Brazil'],
    ['SÃO PAULO', 'São Paulo, Brazil'],
    ['lodz', 'Łódź, Poland'],
    ['reykjavik', 'Reykjavík, Iceland'],
    ["xi'an", 'Xi’an, China'],
    ['xian', 'Xi’an, China'],
    ['istanbul', 'Istanbul, Türkiye'],
    ['Istanbul, Turkey', 'Istanbul, Türkiye'],
    ['Nashville Tennessee', 'Nashville, TN'],
    ['nashville tenn', 'Nashville, TN'],
    ['franklin tn', 'Franklin, TN'],
    ['Nashville USA', 'Nashville, TN'],
    ['London UK', 'London, United Kingdom'],
    ['london england', 'London, United Kingdom'],
    ['Lagos, Nigeria', 'Lagos, Nigeria'],
    ['amsterdam holland', 'Amsterdam, Netherlands'],
    ['seoul korea', 'Seoul, South Korea'],
    ['New York', 'New York City, NY'],
  ])('finds %s', async (text, label) => {
    expect((await labels(text))[0]).toBe(label);
  });

  it('puts those that only contain it last, and never two alike', async () => {
    const found = await labels('york');
    expect(found).toContain('New York City, NY');
    expect(found.findIndex((label) => label.startsWith('York'))).toBeLessThan(
      found.indexOf('New York City, NY')
    );
    const twins = await labels('suzhou');
    expect(new Set(twins).size).toBe(twins.length);
  });

  it('needs two letters, and may find nothing', async () => {
    expect(await searchCities('l')).toBeNull();
    expect(await searchCities('  ')).toBeNull();
    expect(await searchCities('qqqq')).toEqual([]);
    expect(await searchCities('Lagos Norway')).toEqual([]);
  });

  it('works again after the list could not be loaded once', async () => {
    let isBroken = true;
    jest.resetModules();
    jest.doMock('@/data/cities', () => {
      if (isBroken) throw new Error('no list');
      return jest.requireActual('@/data/cities');
    });
    const fresh = jest.requireActual<typeof import('@/lib/cities')>('@/lib/cities');
    await expect(fresh.searchCities('lagos')).rejects.toThrow();
    isBroken = false;
    expect((await fresh.searchCities('lagos'))?.[0].label).toBe('Lagos, Nigeria');
    jest.dontMock('@/data/cities');
  });
});
