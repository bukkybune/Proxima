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
