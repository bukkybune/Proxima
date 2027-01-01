import { authErrorCode, requestErrorCode, uploadErrorCode } from '@/lib/errors';
import { freshClient } from '@/lib/supabase';
import type { DeleteAccountResult } from '@/types/join';
import { ERROR_MESSAGES, type ErrorCode } from '@/types/pairing';

// True from the call that can be the last. The server soon tells the rest of the app that it knows
// nobody by that name, and Sign in would ask them to sign in again.
let mayBeGone = false;
export const wasDeleting = () => mayBeGone;
export const forgetDeleting = () => {
  mayBeGone = false;
};

/** Another change came in between. The next try works. */
const MOST_CHANGES = 3;

type Client = ReturnType<typeof freshClient>;

/**
 * Deletes an account, for as long as one page is open. Null only once all of it is gone. Any other
 * answer can be tried again, and goes on from there.
 */
export function startDeleting(email: string) {
  let client: Client | null = null;
  let typed = '';

  /** The database wants the password itself, typed a moment ago. */
  async function typePassword(password: string): Promise<ErrorCode | null> {
    const next = freshClient();
    const error: unknown = await next.auth.signInWithPassword({ email, password }).then(
      (reply) => reply.error,
      (thrown: unknown) => thrown
    );
    if (!error) {
      client = next;
      typed = password;
      return null;
    }
    const code = authErrorCode(error);
    return code === 'invalid_credentials' ? 'password_wrong' : code;
  }

  return async (password: string): Promise<ErrorCode | null> => {
    if (!password) return 'password_needed';
    let isJustTyped = false;
    if (!client || typed !== password) {
      const failure = await typePassword(password);
      if (failure) return failure;
      isJustTyped = true;
    }
    let last = '';
    let changes = 0;
    for (;;) {
      mayBeGone = true;
      // With the same sign-in it also answers once the account is gone, when that answer was lost.
      const reply = await askToDelete(client!);
      // Only the empty list says that all of it is gone.
      if (reply.ok && reply.data.remove.length === 0) return null;
      mayBeGone = !reply.ok && reply.error === 'network';
      if (reply.ok) {
        const files = reply.data.remove;
        const list = [...files].sort().join();
        // Nothing of it went, so it never ends.
        if (list === last) return 'unexpected';
        last = list;
        const failure = await removeFiles(client!, files);
        if (failure) return failure;
      } else if (reply.error === 'changed' && changes < MOST_CHANGES) {
        changes += 1;
      } else if (!isJustTyped && ['password_needed', 'not_signed_in'].includes(reply.error)) {
        // Typed too long ago, on a page that stayed open.
        const failure = await typePassword(password);
        if (failure) return failure;
        isJustTyped = true;
      } else {
        return reply.error;
      }
    }
  };
}

type DeleteReply = { ok: true; data: { remove: string[] } } | { ok: false; error: ErrorCode };

async function askToDelete(client: Client): Promise<DeleteReply> {
  try {
    const { data, error, status } = await client.rpc('delete_account');
    if (error) return { ok: false, error: requestErrorCode(status) };
    const result = data as DeleteAccountResult | null;
    if (result?.ok && Array.isArray(result.data?.remove)) return result;
    if (result?.ok === false && Object.hasOwn(ERROR_MESSAGES, result.error)) return result;
  } catch {
    // The same as an answer that makes no sense.
  }
  return { ok: false, error: 'unexpected' };
}

async function removeFiles(client: Client, paths: string[]): Promise<ErrorCode | null> {
  try {
    const { error } = await client.storage.from('pictures').remove(paths);
    return error ? uploadErrorCode(error) : null;
  } catch (error) {
    return uploadErrorCode(error);
  }
}
