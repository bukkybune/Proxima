import { authErrorCode } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import type { ErrorCode } from '@/types/pairing';

const MAX_NAME_LENGTH = 40;
const MIN_PASSWORD_LENGTH = 8;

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
  if (nameLength < 1 || nameLength > MAX_NAME_LENGTH) return { ok: false, error: 'name_invalid' };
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
