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
