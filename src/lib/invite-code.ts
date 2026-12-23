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
  return (
    'Pair with me on Proxima, an app for two people to stay close. ' +
    `Create an account, tap Invite, then "I have a code", and enter ${formatInviteCode(code)}. ` +
    `It stops working in ${left}.`
  );
}
