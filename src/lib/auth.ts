import { isAuthSessionMissingError } from '@supabase/supabase-js';

import { forgetDeleting } from '@/lib/delete-account';
import { noteSent, type EmailKind } from '@/lib/email-again';
import { authErrorCode } from '@/lib/errors';
import { freshClient, supabase } from '@/lib/supabase';
import { isBlank, lengthOf, tidyEmail } from '@/lib/text';
import { EMAIL_CODE } from '@/types/join';
import type { ErrorCode } from '@/types/pairing';

const MAX_NAME_LENGTH = 40;
const MIN_PASSWORD_LENGTH = 8;

/** What the last sign-up was sent with, until its email is confirmed. Only in memory. */
let signedUp: { email: string; password: string } | null = null;

const codeOf = (error: unknown) => (error as { code?: unknown } | null)?.code;

export async function signIn(emailInput: string, password: string): Promise<ErrorCode | null> {
  const email = emailInput.trim();
  if (!email.includes('@')) return 'email_invalid';
  try {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return authErrorCode(error);
    signedUp = null;
    forgetDeleting();
    return null;
  } catch (error) {
    return authErrorCode(error);
  }
}

export type SignUpResult =
  | { ok: true; needsConfirmation: boolean }
  | { ok: false; error: ErrorCode };

export async function signUp(
  nameInput: string,
  emailInput: string,
  password: string
): Promise<SignUpResult> {
  const name = nameInput.trim();
  const email = emailInput.trim();
  if (isBlank(name) || lengthOf(name) > MAX_NAME_LENGTH) {
    return { ok: false, error: 'name_invalid' };
  }
  if (!email.includes('@')) return { ok: false, error: 'email_invalid' };
  if (password.length < MIN_PASSWORD_LENGTH) return { ok: false, error: 'weak_password' };
  try {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { display_name: name } },
    });
    // Only an address that waits for a code already gets this one, so it is no different from the others.
    const isWaiting = codeOf(error) === 'over_email_send_rate_limit';
    if (error && !isWaiting) return { ok: false, error: authErrorCode(error) };
    forgetDeleting();
    const needsConfirmation = !data.session;
    signedUp = needsConfirmation ? { email: tidyEmail(email), password } : null;
    if (needsConfirmation) noteSent('confirm', email);
    return { ok: true, needsConfirmation };
  } catch (error) {
    return { ok: false, error: authErrorCode(error) };
  }
}

/** The only refusals that are the same for every address. */
const SAME_FOR_ALL = ['email_address_invalid', 'validation_failed', 'over_request_rate_limit'];

/**
 * Asks for an email with a code. Anything else the server says could tell whether that address has an
 * account, so it counts as sent.
 */
export async function sendCode(kind: EmailKind, emailInput: string): Promise<ErrorCode | null> {
  const email = emailInput.trim();
  if (!email.includes('@')) return 'email_invalid';
  const { auth } = supabase;
  const ask = () =>
    kind === 'confirm' ? auth.resend({ type: 'signup', email }) : auth.resetPasswordForEmail(email);
  const error: unknown = await ask().then(
    (reply) => reply.error,
    (thrown: unknown) => thrown
  );
  const code = authErrorCode(error);
  if (error && (code === 'network' || SAME_FOR_ALL.includes(String(codeOf(error))))) return code;
  noteSent(kind, email);
  return null;
}

/** Mail apps put spaces into a code, and some keyboards add one after pasting. */
export const cleanEmailCode = (input: string) => input.replace(/\s/g, '');

/** A code whose answer never came. It may have worked, and works only once. */
let lost: { email: string; token: string } | null = null;

/** Signs them in on this phone. */
export async function confirmEmail(email: string, codeInput: string): Promise<ErrorCode | null> {
  const token = cleanEmailCode(codeInput);
  if (!EMAIL_CODE.test(token)) return 'email_code_wrong';
  const typed = signedUp?.email === tidyEmail(email) ? signedUp.password : null;
  const failure = await verify(supabase, email, token, 'email');
  if (failure) {
    const isLost = lost?.token === token && lost.email === tidyEmail(email);
    if (failure === 'network') lost = { email: tidyEmail(email), token };
    // Then their email is confirmed, and the password opens the account.
    const isIn =
      isLost &&
      failure === 'email_code_wrong' &&
      typed !== null &&
      (await signIn(email, typed)) === null;
    return isIn ? null : failure;
  }
  signedUp = null;
  lost = null;
  forgetDeleting();
  // Whoever signed up with this address before, without being able to confirm it, knows the other one.
  if (typed !== null) await supabase.auth.updateUser({ password: typed }).catch(() => {});
  return null;
}

type Client = ReturnType<typeof freshClient>;

async function verify(
  client: Pick<Client, 'auth'>,
  email: string,
  token: string,
  type: 'email' | 'recovery'
): Promise<ErrorCode | null> {
  try {
    const { error } = await client.auth.verifyOtp({ email: email.trim(), token, type });
    return error ? authErrorCode(error) : null;
  } catch (error) {
    return authErrorCode(error);
  }
}

export type ResetResult = {
  /** How far it got: a code works once, and after the sign-out everywhere only signing in is left. */
  step: 'code' | 'password' | 'sign-in';
  error: ErrorCode | null;
};

/**
 * A new password for someone who forgot theirs, for as long as one page is open. Each try goes on from
 * the step that failed. Not on the app's own client, which would be signed in before there is one.
 */
export function startReset() {
  let client: Client | null = null;
  let step: ResetResult['step'] = 'code';
  let saved = '';
  const at = (error: ErrorCode | null): ResetResult => ({ step, error });

  return async (email: string, codeInput: string, password: string): Promise<ResetResult> => {
    client ??= freshClient();
    const { auth } = client;
    if (step !== 'sign-in') {
      const token = cleanEmailCode(codeInput);
      // Both first, because the code is used up once it was right.
      if (step === 'code' && !EMAIL_CODE.test(token)) return at('email_code_wrong');
      if (password.length < MIN_PASSWORD_LENGTH) return at('weak_password');
      if (step === 'code') {
        const failure = await verify(client, email, token, 'recovery');
        if (failure) return at(failure);
        step = 'password';
      }
      try {
        if (saved !== password) {
          const { error } = await auth.updateUser({ password });
          if (isOver(error)) {
            step = 'code';
            return at('email_code_wrong');
          }
          // Theirs already, or from a try whose answer was lost.
          if (error && codeOf(error) !== 'same_password') return at(authErrorCode(error));
          saved = password;
        }
        const { error } = await auth.signOut({ scope: 'global' });
        if (error && !isOver(error)) return at(authErrorCode(error));
      } catch (error) {
        return at(authErrorCode(error));
      }
      step = 'sign-in';
    }
    return at(await signIn(email, saved));
  };
}

/** The sign-in that the code gave has ended, so there has to be another code. */
const isOver = (error: unknown) =>
  isAuthSessionMissingError(error) ||
  ['refresh_token_not_found', 'refresh_token_already_used', 'session_expired', 'bad_jwt', 'user_not_found'].includes(
    String(codeOf(error))
  );
