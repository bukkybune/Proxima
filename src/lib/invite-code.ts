import { INVITE_PAGE } from '@/types/join';

const CODE_IN_TEXT =
  /(?:^|[^A-Z0-9])([2-9FHKLMRWXY]{4})[-\u2010-\u2015\u2212]([2-9FHKLMRWXY]{4})(?![A-Z0-9])/i;

/**
 * Finds the code in whatever was typed or pasted, including a whole invite message. Otherwise
 * removes spaces and any kind of dash (keyboards and chat apps swap them), then uppercases.
 */
export function cleanInviteCode(input: string): string {
  const found = CODE_IN_TEXT.exec(input);
  const code = found ? found[1] + found[2] : input.replace(/[\s\-\u2010-\u2015\u2212]/g, '');
  return code.toUpperCase();
}

/** `K7M42RXH` becomes `K7M4-2RXH`. */
export function formatInviteCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

const HOUR_MS = 60 * 60 * 1000;

export function inviteMessage(code: string, msLeft: number): string {
  const hours = Math.floor(msLeft / HOUR_MS);
  const left = hours < 1 ? 'less than an hour' : hours === 1 ? '1 hour' : `${hours} hours`;
  const shown = formatInviteCode(code);
  return (
    `Pair with me on Proxima: ${INVITE_PAGE}${shown}\n` +
    `Or type this code in the app: ${shown}. It stops working in ${left}.`
  );
}

const INVITE_LINK = /(?:^|\/)enter-code\/?\?(.*)$/i;
const ONLY_CODE = /^[2-9FHKLMRWXY]{8}$/;

/**
 * What a link that opened the app says: undefined when it is no invite, null when it is one without a
 * code that could be right. Anyone can make such a link.
 */
export function codeInLink(url: string): string | null | undefined {
  const query = INVITE_LINK.exec(url)?.[1].split('#')[0];
  const value = query && /(?:^|&)code=([^&]*)/i.exec(query)?.[1];
  if (value === undefined || value === '') return query === undefined ? undefined : null;
  const code = value.replace(/-|%2d/gi, '').toUpperCase();
  return ONLY_CODE.test(code) ? code : null;
}
