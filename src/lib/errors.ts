import type { ErrorCode } from '@/types/pairing';

const AUTH_CODES: Record<string, ErrorCode> = {
  invalid_credentials: 'invalid_credentials',
  email_not_confirmed: 'email_not_confirmed',
  user_already_exists: 'email_taken',
  email_exists: 'email_taken',
  email_address_invalid: 'email_invalid',
  validation_failed: 'email_invalid',
  email_address_not_authorized: 'email_not_allowed',
  weak_password: 'weak_password',
  over_request_rate_limit: 'rate_limited',
  over_email_send_rate_limit: 'rate_limited',
};

/** Maps anything Supabase Auth returned or threw. */
export function authErrorCode(error: unknown): ErrorCode {
  if (typeof error !== 'object' || error === null) return 'unexpected';
  const { status, code } = error as { status?: unknown; code?: unknown };
  if (status === 0) return 'network';
  if (typeof code === 'string' && Object.hasOwn(AUTH_CODES, code)) return AUTH_CODES[code];
  return 'unexpected';
}

/** Maps the HTTP status of a database function call that did not succeed. */
export function requestErrorCode(status: number): ErrorCode {
  if (status === 0) return 'network';
  if (status === 401) return 'not_signed_in';
  return 'unexpected';
}
