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
  // Whatever was wrong with it.
  otp_expired: 'email_code_wrong',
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

/** The database lacks something this app needs. Only whoever builds the app can do anything about it. */
export const outdatedErrorCode = (): ErrorCode => (__DEV__ ? 'update_database' : 'not_ready');

/** Maps the HTTP status of a database function call that did not succeed. */
export function requestErrorCode(status: number): ErrorCode {
  if (status === 0) return 'network';
  if (status === 401) return 'not_signed_in';
  // No such function.
  if (status === 404) return outdatedErrorCode();
  return 'unexpected';
}

/** Maps anything a picture upload failed with. Without a status it never got through. */
export function uploadErrorCode(error: unknown): ErrorCode {
  const { status } = (error ?? {}) as { status?: unknown };
  return status === undefined || status === 0 ? 'network' : 'unexpected';
}

/** Supabase Storage answers an expired token with 400 and says why only in the body. */
export function isExpiredToken(error: unknown): boolean {
  const { status, statusCode, message } = (error ?? {}) as {
    status?: unknown;
    statusCode?: unknown;
    message?: unknown;
  };
  return status === 401 || statusCode === '401' || /jwt|"exp" claim/i.test(String(message));
}
