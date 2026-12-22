// Shared contract types. Owned by the architect: see docs/contract.md before changing anything here.

/** Every code a database function can return in `error`. */
export type PairingErrorCode =
  | 'not_signed_in'
  | 'already_paired'
  | 'not_paired'
  | 'invalid_code_format'
  | 'code_not_found'
  | 'code_expired'
  | 'own_code'
  | 'too_many_attempts';

/** Codes the app produces itself, from Supabase Auth errors, form checks or a failed request. */
export type AppErrorCode =
  | 'invalid_credentials'
  | 'email_not_confirmed'
  | 'email_taken'
  | 'email_invalid'
  | 'email_not_allowed'
  | 'weak_password'
  | 'name_invalid'
  | 'rate_limited'
  | 'network'
  | 'unexpected';

export type ErrorCode = PairingErrorCode | AppErrorCode;

/** Field names match the JSON the database returns, so nothing has to be renamed. */
export type PairingStatus = {
  me: { display_name: string };
  /** null when not in an active pair. */
  pair: { paired_at: string; partner: { display_name: string } } | null;
  /** The caller's own live code: 8 characters, no dash. null when there is none or it expired. */
  invite: { code: string; expires_at: string } | null;
};

/** What get_my_status, create_invite, redeem_invite and unpair all return. */
export type PairingResult =
  | { ok: true; data: PairingStatus }
  | { ok: false; error: PairingErrorCode };

export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  not_signed_in: 'Please sign in again.',
  already_paired: "You're already paired with someone.",
  not_paired: "You're not paired with anyone.",
  invalid_code_format: 'A code has 8 letters and numbers. Check it and try again.',
  code_not_found: "That code doesn't work. Check it, or ask for a new one.",
  code_expired: 'That code has expired. Ask for a new one.',
  own_code: "That's your own code. Enter the one the other person sent you.",
  too_many_attempts: 'Too many wrong codes. Wait 15 minutes and try again.',
  invalid_credentials: 'Wrong email or password.',
  email_not_confirmed: 'Confirm your email first. Open the link we sent you, then sign in.',
  email_taken: 'That email already has an account. Sign in instead.',
  email_invalid: 'Enter a valid email address.',
  email_not_allowed: "We can't send email to that address. Use a different one.",
  weak_password: 'Choose a stronger password with at least 8 characters.',
  name_invalid: 'Enter a name up to 40 characters long.',
  rate_limited: 'Too many tries. Wait a few minutes and try again.',
  network: "Can't connect. Check your internet and try again.",
  unexpected: 'Something went wrong. Please try again.',
};
