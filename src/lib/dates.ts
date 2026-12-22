/** Postgres sends microseconds, and JavaScript only promises to parse milliseconds. */
function parse(iso: string): Date {
  return new Date(iso.replace(/(\.\d{3})\d+/, '$1'));
}

export function formatDate(iso: string): string {
  return parse(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
}

export function formatDateTime(iso: string): string {
  return parse(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
