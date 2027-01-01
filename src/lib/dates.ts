/** Postgres sends microseconds, and JavaScript only promises to parse milliseconds. */
export function parseTimestamp(iso: string): number {
  return Date.parse(iso.replace(/(\.\d{3})\d+/, '$1'));
}

export function formatDate(iso: string): string {
  return new Date(parseTimestamp(iso)).toLocaleDateString(undefined, { dateStyle: 'medium' });
}

export function formatDateTime(iso: string): string {
  return new Date(parseTimestamp(iso)).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

export function timeAgo(iso: string, now = Date.now()): string {
  const passed = now - parseTimestamp(iso);
  if (passed < MINUTE_MS) return 'just now';
  if (passed < HOUR_MS) return `${Math.floor(passed / MINUTE_MS)} min ago`;
  if (passed < 24 * HOUR_MS) return `${Math.floor(passed / HOUR_MS)} hr ago`;
  return formatDate(iso);
}

const twoDigits = (part: number) => String(part).padStart(2, '0');

/** The phone's own day, as `2026-12-24`, so that days can be compared as they are. */
export function dayOf(time = Date.now()): string {
  const date = new Date(time);
  return [date.getFullYear(), twoDigits(date.getMonth() + 1), twoDigits(date.getDate())].join('-');
}

/** Days since the first of all. Not thrown off by a day that has 23 or 25 hours. */
export const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / (24 * HOUR_MS);

/** How long until the phone's next day begins. */
export function msToMidnight(): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime();
}

const dayFrom = (day: string, step: number): string =>
  new Date((dayNumber(day) + step) * 24 * HOUR_MS).toISOString().slice(0, 10);
export const dayAfter = (day: string): string => dayFrom(day, 1);
export const dayBefore = (day: string): string => dayFrom(day, -1);

/** "December 21", with the year if it is not this one. */
export function formatDay(day: string, today: string): string {
  const isThisYear = day.slice(0, 4) === today.slice(0, 4);
  return new Date(dayNumber(day) * 24 * HOUR_MS).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'long',
    day: 'numeric',
    year: isThisYear ? undefined : 'numeric',
  });
}

/** "9:10 AM", on this phone's clock. */
export function formatTime(iso: string): string {
  const options = { hour: 'numeric', minute: '2-digit' } as const;
  // Some phones put a narrow space in it, which not every font has.
  return new Date(parseTimestamp(iso)).toLocaleTimeString('en-US', options).replace(/\s/g, ' ');
}

export function dayLabel(day: string, today: string): string {
  const ago = dayNumber(today) - dayNumber(day);
  if (ago === 0) return 'today';
  return ago === 1 ? 'yesterday' : formatDay(day, today);
}

const WEEK_DAYS = 7;

/** "3:40 PM" for today, "Tuesday" in the last week, and "December 21" before that. */
export function formatSeen(at: number, today: string): string {
  const day = dayOf(at);
  const ago = dayNumber(today) - dayNumber(day);
  if (ago === 0) return formatTime(new Date(at).toISOString());
  // Also when the phone's clock was set back since.
  if (ago < 0 || ago >= WEEK_DAYS) return formatDay(day, today);
  return new Date(at).toLocaleDateString('en-US', { weekday: 'long' });
}
