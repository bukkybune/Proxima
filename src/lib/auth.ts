import { isAuthSessionMissingError, type AuthError, type Session } from '@supabase/supabase-js';

import { forgetDeleting } from '@/lib/delete-account';
import { noteSent, type EmailKind } from '@/lib/email-again';
import { authErrorCode } from '@/lib/errors';
import { freshClient, supabase } from '@/lib/supabase';
import { isBlank, lengthOf, tidyEmail } from '@/lib/text';
import { EMAIL_CODE } from '@/types/join';
import type { ErrorCode } from '@/types/pairing';

const MAX_NAME_LENGTH = 40;
const MIN_PASSWORD_LENGTH = 8;

/**
 * What was typed last for an account whose email is not confirmed yet. Only in memory. With a name it
 * was a sign-up, which can be sent again.
 */
let typed: { email: string; password: string; name?: string } | null = null;

const typedFor = (email: string) => (typed?.email === tidyEmail(email) ? typed : null);

const codeOf = (error: unknown) => (error as { code?: unknown } | null)?.code;

export async function signIn(emailInput: string, password: string): Promise<ErrorCode | null> {
  const email = emailInput.trim();
  if (!email.includes('@')) return 'email_invalid';
  try {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    // It only says so after the right password.
    if (codeOf(error) === 'email_not_confirmed') {
      typed = { ...typedFor(email), email: tidyEmail(email), password };
    }
    if (error) return authErrorCode(error);
    typed = null;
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
    const { session, error } = await askToSignUp(name, email, password);
    if (error) return { ok: false, error: authErrorCode(error) };
    forgetDeleting();
    typed = session ? null : { email: tidyEmail(email), password, name };
    if (!session) noteSent('confirm', email);
    return { ok: true, needsConfirmation: !session };
  } catch (error) {
    return { ok: false, error: authErrorCode(error) };
  }
}

/**
 * Only an address without an account is sent an email here. So when sending fails, or there were too
 * many emails this hour, saying so would tell which addresses have one. The account was not made then,
 * and "Send it again" signs up once more.
 */
function isAboutSending(error: AuthError): boolean {
  const { status } = error;
  return (
    ['over_email_send_rate_limit', 'email_address_not_authorized'].includes(String(codeOf(error))) ||
    status === 500 ||
    status === 504
  );
}

async function askToSignUp(
  display_name: string,
  email: string,
  password: string
): Promise<{ session: Session | null; error: AuthError | null }> {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { display_name } },
  });
  return { session: data.session, error: error && isAboutSending(error) ? null : error };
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
  const form = typedFor(email);
  const ask = async () => {
    if (kind === 'password') return auth.resetPasswordForEmail(email);
    if (form?.name) return askToSignUp(form.name, email, form.password);
    return auth.resend({ type: 'signup', email });
  };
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

export type CodeStep =
  /** How far it got. A code works once, and once the password is saved only signing in is left. */
  'code' | 'password' | 'sign-in';
export type CodeResult = {
  step: CodeStep;
  error: ErrorCode | null;
  /** The code worked, and a password has to be typed: there was none, or it was refused. */
  needsPassword: boolean;
};

/**
 * What a code from an email opens, for as long as one page is open: nothing, until a password that this
 * person typed is saved. Whoever signed up with their address before knows the one from then. Each try
 * goes on from the step that failed. Not on the app's own client, which would be signed in too early.
 */
export function startCode(type: 'email' | 'recovery') {
  let client: Client | null = null;
  let step: CodeStep = 'code';
  let saved = '';
  let needsPassword = false;
  /** A code whose answer never came. It may have worked. */
  let lost = '';
  const at = (error: ErrorCode | null): CodeResult => ({ step, error, needsPassword });

  return async (email: string, codeInput: string, given: string | null): Promise<CodeResult> => {
    client ??= freshClient();
    const { auth } = client;
    const password = given ?? (type === 'email' ? (typedFor(email)?.password ?? null) : null);
    if (step === 'code') {
      const token = cleanEmailCode(codeInput);
      if (!EMAIL_CODE.test(token)) return at('email_code_wrong');
      // Before the code, because that is used up once it was right.
      if (password !== null && password.length < MIN_PASSWORD_LENGTH) return at('weak_password');
      const failure = await verify(client, email, token, type);
      if (failure === 'network') lost = token;
      // Then it was used up by the try before, and their own password opens the account.
      const mayBeIn = failure === 'email_code_wrong' && lost === token && type === 'email';
      if (mayBeIn && password !== null) {
        const refusal = await signIn(email, password);
        // With a bad connection nobody knows yet, so the code is not called wrong.
        if (refusal === null || refusal === 'network') return at(refusal);
      }
      if (failure) return at(failure);
      step = 'password';
    }
    if (step === 'password') {
      if (password === null) {
        needsPassword = true;
        return at(null);
      }
      if (password.length < MIN_PASSWORD_LENGTH) return at('weak_password');
      try {
        if (saved !== password) {
          const { error } = await auth.updateUser({ password });
          if (isOver(error)) {
            step = 'code';
            return at('email_code_wrong');
          }
          // Theirs already, or from a try whose answer was lost.
          if (error && codeOf(error) !== 'same_password') {
            const failure = authErrorCode(error);
            needsPassword ||= failure === 'weak_password';
            return at(failure);
          }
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
