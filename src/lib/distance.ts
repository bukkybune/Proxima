import { getLocales } from 'expo-localization';

const MILES_IN_KM = 0.621371;

function readsMiles(): boolean {
  const system = getLocales()[0]?.measurementSystem;
  return system === 'us' || system === 'uk';
}

/** Whole under 20, fives under 60, tens beyond, like the kilometers. */
function milesOf(km: number): number {
  const miles = km * MILES_IN_KM;
  if (miles < 20) return Math.round(miles);
  const step = miles < 60 ? 5 : 10;
  return Math.round(miles / step) * step;
}

const withCommas = (count: number) => count.toLocaleString('en-US');

/** `km` as the database rounded it. */
export function distanceWords(km: number): { shown: string; said: string } {
  if (km === 0) return { shown: 'so close', said: 'You are so close' };
  const [count, short, long] = readsMiles() ? [milesOf(km), 'mi', 'miles'] : [km, 'km', 'kilometers'];
  return {
    shown: `${withCommas(count)} ${short}`,
    said: `You are ${withCommas(count)} ${long} apart`,
  };
}
