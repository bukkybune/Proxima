import { dayNumber } from '@/lib/dates';

// Days are texts such as `2027-02-14`, so that they can be compared as they are. Months are the
// first seven characters of one.

const DAY_MS = 86_400_000;

const dayAt = (number: number) => new Date(number * DAY_MS).toISOString().slice(0, 10);

/** When a note sealed until this day opens: the same moment everywhere. */
export const opensAt = (day: string): string => `${day}T12:00:00Z`;

export type DayRange = { first: string; last: string };

/** What a note can be sealed until: from tomorrow to the same day a year ahead. */
export function sealRange(today: string, now = Date.now()): DayRange {
  const [year, ...rest] = today.split('-');
  // February 29 becomes March 1.
  const nextYear = Date.UTC(Number(year) + 1, Number(rest[0]) - 1, Number(rest[1])) / DAY_MS;
  // The database counts a year from its own day, which can still be yesterday.
  const furthest = Math.floor(now / DAY_MS) + 366;
  return { first: dayAt(dayNumber(today) + 1), last: dayAt(Math.min(nextYear, furthest)) };
}

export const monthOf = (day: string): string => day.slice(0, 7);

export function monthAfter(month: string, step: 1 | -1): string {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + step, 1)).toISOString().slice(0, 7);
}

/** "February", with the year if it is not this one. */
export function monthName(month: string, today: string): string {
  const isThisYear = month.slice(0, 4) === today.slice(0, 4);
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'long',
    year: isThisYear ? undefined : 'numeric',
  });
}

/** Its days in weeks that start on Sunday. Null where another month would be. */
export function weeksOf(month: string): (string | null)[][] {
  const first = dayNumber(`${month}-01`);
  const count = dayNumber(`${monthAfter(month, 1)}-01`) - first;
  const before = new Date(first * DAY_MS).getUTCDay();
  const weeks = Math.ceil((before + count) / 7);
  return Array.from({ length: weeks }, (_, week) =>
    Array.from({ length: 7 }, (_day, i) => {
      const number = week * 7 + i - before;
      return number >= 0 && number < count ? dayAt(first + number) : null;
    })
  );
}
