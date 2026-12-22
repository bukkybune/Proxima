/** Removes spaces and any kind of dash (keyboards and chat apps swap them), then uppercases. */
export function cleanInviteCode(input: string): string {
  return input.replace(/[\s\-\u2010-\u2015\u2212]/g, '').toUpperCase();
}

/** `K7M42RXH` becomes `K7M4-2RXH`. */
export function formatInviteCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}
