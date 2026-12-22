import { authErrorCode } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import type { ErrorCode } from '@/types/pairing';

const MAX_NAME_LENGTH = 40;
const MIN_PASSWORD_LENGTH = 8;

/**
 * Characters that show nothing: spaces, controls, zero-width, direction-changing, fillers, joiners,
 * variation selectors and emoji tags. The database cleans names the same way.
 */
const INVISIBLE =
  /[\s\u0000-\u001f\u007f-\u00a0\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]/gu;

export async function signIn(emailInput: string, password: string): Promise<ErrorCode | null> {
  const email = emailInput.trim();
  if (!email.includes('@')) return 'email_invalid';
  try {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return error ? authErrorCode(error) : null;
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
  // Spread counts characters the way the database does, so an emoji is one.
  const nameLength = [...name].length;
  if (!name.replace(INVISIBLE, '') || nameLength > MAX_NAME_LENGTH) {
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
    if (error) return { ok: false, error: authErrorCode(error) };
    return { ok: true, needsConfirmation: !data.session };
  } catch (error) {
    return { ok: false, error: authErrorCode(error) };
  }
}

export async function resendConfirmation(email: string): Promise<ErrorCode | null> {
  try {
    const { error } = await supabase.auth.resend({ type: 'signup', email });
    return error ? authErrorCode(error) : null;
  } catch (error) {
    return authErrorCode(error);
  }
}
