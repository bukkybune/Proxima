const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

// A time of day is a number of minutes since midnight, always in fives.

export const DAY_MINUTES = 24 * 60;
const NINE = 9 * 60;
const STEP = 5;

/** What the time starts at: 9:00 AM, or for today the next one that is at least five minutes away. */
export function firstTime(day: string, today: string, now = new Date()): number {
  if (day !== today) return NINE;
  const soon = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60 + STEP;
  // Late in the evening there may be none left. Then the page says that it has passed.
  return Math.min(Math.ceil(soon / STEP) * STEP, DAY_MINUTES - STEP);
}

/** After 11 AM comes 12 PM, and after 11 PM comes 12 AM of the same day. */
export const hourAfter = (time: number, step: 1 | -1): number =>
  (time + step * 60 + DAY_MINUTES) % DAY_MINUTES;

/** Goes around within the hour. */
export function minutesAfter(time: number, step: 1 | -1): number {
  const minutes = time % 60;
  return time - minutes + ((minutes + step * STEP + 60) % 60);
}

export const otherHalf = (time: number): number => (time + DAY_MINUTES / 2) % DAY_MINUTES;

/** As it is written: `{ hour: '3', minutes: '05', half: 'PM' }`. */
export function partsOf(time: number) {
  const hour = Math.floor(time / 60);
  return {
    hour: String(hour % 12 || 12),
    minutes: String(time % 60).padStart(2, '0'),
    half: hour < 12 ? 'AM' : 'PM',
  };
}

/** Minutes from this phone's clock to UTC, as JavaScript counts them. */
const phoneOffset = (moment: number) => new Date(moment).getTimezoneOffset();

/**
 * The one moment at which this phone's clock shows that day and time. When clocks go forward, a time
 * that is skipped becomes the one an hour later. When they go back, one that comes twice is the
 * first that is still to come.
 */
export function momentOf(
  day: string,
  time: number,
  now = Date.now(),
  offsetAt: (moment: number) => number = phoneOffset
): number {
  const asUtc = Date.parse(`${day}T00:00:00Z`) + time * MINUTE_MS;
  const before = offsetAt(asUtc - DAY_MS);
  const after = offsetAt(asUtc + DAY_MS);
  const moments = [...new Set([before, after])]
    .map((offset) => ({ offset, moment: asUtc + offset * MINUTE_MS }))
    .filter(({ offset, moment }) => offsetAt(moment) === offset)
    .map(({ moment }) => moment)
    .sort((a, b) => a - b);
  return moments.find((one) => one > now) ?? moments[0] ?? asUtc + before * MINUTE_MS;
}

/** The database takes nothing further ahead. */
const FURTHEST_MS = 366 * DAY_MS;

export const isTooFar = (moment: number, now = Date.now()): boolean => moment - now > FURTHEST_MS;
