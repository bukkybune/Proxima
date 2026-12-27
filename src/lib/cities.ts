import type { Square } from '@/lib/place';

export type City = {
  /** "Franklin, TN" or "Lagos, Nigeria". */
  label: string;
  square: Square;
};

type Entry = City & {
  name: string;
  /** What people may type after the name: the state or the country. */
  regions: string[];
};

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

const STATES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
  CT: 'Connecticut', DC: 'District of Columbia', DE: 'Delaware', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas',
  KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts',
  MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
  NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico',
  NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma',
  OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota',
  TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
  WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};

/** What people also call a country, besides the name in the list. */
const ALSO: Record<string, string[]> = {
  AE: ['UAE', 'Emirates'],
  BA: ['Bosnia'],
  CD: ['DR Congo', 'DRC', 'Democratic Republic of the Congo'],
  CG: ['Republic of the Congo'],
  CI: ['Ivory Coast'],
  CV: ['Cabo Verde'],
  CZ: ['Czech Republic'],
  GB: ['UK', 'Great Britain', 'Britain', 'England', 'Scotland', 'Wales', 'Northern Ireland'],
  HK: ['Hong Kong', 'China'],
  KR: ['Korea'],
  MK: ['Macedonia'],
  MM: ['Burma'],
  MO: ['Macau', 'China'],
  NL: ['Holland'],
  PS: ['Palestine'],
  SZ: ['Swaziland'],
  TL: ['East Timor'],
  TR: ['Turkey'],
  TT: ['Trinidad'],
  US: ['USA', 'US', 'America'],
};

let list: Promise<Entry[]> | null = null;

/** 200 KB, so only once somebody searches. The largest come first. */
async function load(): Promise<Entry[]> {
  const { CITIES, COUNTRIES } = await import('@/data/cities');
  const places = new Map<string, { shown: string; regions: string[] }>();
  const readPlace = (place: string) => {
    const [country, state] = place.split('-');
    const name = COUNTRIES[country] ?? country;
    const names = [name, ...(ALSO[country] ?? []), ...(state ? [state, STATES[state] ?? ''] : [])];
    const known = { shown: state ?? name, regions: names.map(fold).filter(Boolean) };
    places.set(place, known);
    return known;
  };
  return CITIES.split('\n').map((line) => {
    const [name, place, north, east] = line.split('|');
    const { shown, regions } = places.get(place) ?? readPlace(place);
    const square = { north: Number(north), east: Number(east) };
    return { label: `${name}, ${shown}`, square, name: fold(name), regions };
  });
}

/** The list for the search, which a failed load must not end for good. */
function getList(): Promise<Entry[]> {
  list ??= load().catch((error: unknown) => {
    list = null;
    throw error;
  });
  return list;
}

/** Whether it is the name so far, or all of the name and then the state or country so far. */
const beginsWith = ({ name, regions }: Entry, text: string): boolean =>
  name.startsWith(text) ||
  (text.startsWith(`${name} `) &&
    regions.some((region) => region.startsWith(text.slice(name.length + 1))));

/**
 * The largest that begin with it, then those that have it somewhere in their name. Null when there
 * is too little to search for.
 */
export async function searchCities(input: string): Promise<City[] | null> {
  const text = fold(input);
  if (text.length < FEWEST_LETTERS) return null;
  const all = await getList();
  const found = new Map<string, City>();
  const isMatch = [
    (entry: Entry) => beginsWith(entry, text),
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
