import { authErrorCode, isExpiredToken, requestErrorCode, uploadErrorCode } from '@/lib/errors';

describe('authErrorCode', () => {
  it.each([
    ['invalid_credentials', 'invalid_credentials'],
    ['email_not_confirmed', 'email_not_confirmed'],
    ['user_already_exists', 'email_taken'],
    ['email_exists', 'email_taken'],
    ['email_address_invalid', 'email_invalid'],
    ['validation_failed', 'email_invalid'],
    ['email_address_not_authorized', 'email_not_allowed'],
    ['weak_password', 'weak_password'],
    ['over_request_rate_limit', 'rate_limited'],
    ['over_email_send_rate_limit', 'rate_limited'],
    ['otp_expired', 'email_code_wrong'],
    ['something_new', 'unexpected'],
    ['toString', 'unexpected'],
  ])('turns %s into %s', (code, expected) => {
    expect(authErrorCode({ status: 400, code })).toBe(expected);
  });

  it('turns status 0 into network', () => {
    expect(authErrorCode({ status: 0 })).toBe('network');
  });

  it.each([null, undefined, 'text', new Error('boom')])('turns %p into unexpected', (error) => {
    expect(authErrorCode(error)).toBe('unexpected');
  });
});

it.each([
  [0, 'network'],
  [401, 'not_signed_in'],
  // No such function: the tests run as in development.
  [404, 'update_database'],
  [500, 'unexpected'],
])('turns request status %p into %s', (status, expected) => {
  expect(requestErrorCode(status)).toBe(expected);
});

it.each([
  [{ message: 'Network request failed' }, 'network'],
  [{ status: 0 }, 'network'],
  [{ status: 400, message: 'new row violates row-level security policy' }, 'unexpected'],
  [{ status: 413 }, 'unexpected'],
])('turns the upload error %j into %s', (error, expected) => {
  expect(uploadErrorCode(error)).toBe(expected);
});

it.each([
  [{ status: 400, message: 'jwt expired' }, true],
  [{ status: 400, message: '"exp" claim timestamp check failed' }, true],
  [{ status: 401, message: '' }, true],
  [{ status: 400, statusCode: '403', message: 'new row violates row-level security' }, false],
  [{ message: 'Network request failed' }, false],
])('knows an expired token from %j', (error, expected) => {
  expect(isExpiredToken(error)).toBe(expected);
});
