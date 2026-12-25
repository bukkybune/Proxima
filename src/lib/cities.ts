import type { Square } from '@/lib/place';

export type City = {
  /** "Franklin, TN" or "Lagos, Nigeria". */
  label: string;
  square: Square;
};

type Entry = City & { name: string; search: string };

const MOST = 5;
const FEWEST_LETTERS = 2;

/** Letters that are not a plain one with something on it. */
const PLAIN: Record<string, string> = {
  ł: 'l', ø: 'o', đ: 'd', ð: 'd', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe', þ: 'th',
};

/** As people type it: without case, accents, apostrophes and the like. */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[łøđðıßæœþ]/g, (letter) => PLAIN[letter])
    .replace(/['’‘ʻʼ.]/g, '')
    .replace(/[\s,-]+/g, ' ')
    .trim();
}

let list: Promise<Entry[]> | null = null;

/** 200 KB, so only once somebody searches. The largest come first. */
async function load(): Promise<Entry[]> {
  const { CITIES, COUNTRIES } = await import('@/data/cities');
  return CITIES.split('\n').map((line) => {
    const [name, place, north, east] = line.split('|');
    const [country, state] = place.split('-');
    const label = `${name}, ${state ?? COUNTRIES[country] ?? country}`;
    const square = { north: Number(north), east: Number(east) };
    return { label, square, name: fold(name), search: fold(label) };
  });
}

/** The largest that begin with it, then those that have it somewhere in their name. */
export async function searchCities(input: string): Promise<City[]> {
  const text = fold(input);
  if (text.length < FEWEST_LETTERS) return [];
  list ??= load();
  const all = await list;
  const found = new Map<string, City>();
  const isMatch = [
    ({ search }: Entry) => search.startsWith(text),
    ({ name }: Entry) => name.includes(text),
  ];
  for (const matches of isMatch) {
    for (const entry of all) {
      if (found.size === MOST) return [...found.values()];
      // Two with the same words cannot be told apart, so only the larger one is offered.
      if (matches(entry) && !found.has(entry.label)) {
        found.set(entry.label, { label: entry.label, square: entry.square });
      }
    }
  }
  return [...found.values()];
}
