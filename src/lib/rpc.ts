import { isAuthRetryableFetchError } from '@supabase/supabase-js';

import { outdatedErrorCode, requestErrorCode } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import { ERROR_MESSAGES, type ErrorCode } from '@/types/pairing';

export type Reply<Data> = { ok: true; data: Data } | { ok: false; error: ErrorCode };

/** Calls a database function, and checks that the answer has the shape it should. Never throws. */
export async function call<Data>(
  name: string,
  isData: (value: unknown) => value is Data,
  args?: Record<string, string | number | boolean | number[][] | null>
): Promise<Reply<Data>> {
  try {
    const before = await supabase.auth.getSession();
    // An expired session that can't be renewed right now: the person is still signed in.
    if (isAuthRetryableFetchError(before.error)) return { ok: false, error: 'network' };

    let reply = await supabase.rpc(name, args);
    if (reply.status === 401) {
      // The phone's clock may be slow, so that it still trusts a token the server says has expired.
      const { data, error } = await supabase.auth.refreshSession();
      if (isAuthRetryableFetchError(error)) return { ok: false, error: 'network' };
      const sameUser = data.session && data.session.user.id === before.data.session?.user.id;
      if (!sameUser) return { ok: false, error: 'not_signed_in' };
      reply = await supabase.rpc(name, args);
    }
    if (reply.error) return { ok: false, error: requestErrorCode(reply.status) };
    return readResult(reply.data, isData);
  } catch {
    return { ok: false, error: 'unexpected' };
  }
}

function readResult<Data>(
  value: unknown,
  isData: (value: unknown) => value is Data
): Reply<Data> {
  if (isObject(value)) {
    if (value.ok === true) {
      return isData(value.data)
        ? { ok: true, data: value.data }
        : { ok: false, error: outdatedErrorCode() };
    }
    if (value.ok === false && isErrorCode(value.error)) return { ok: false, error: value.error };
  }
  return { ok: false, error: 'unexpected' };
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && Object.hasOwn(ERROR_MESSAGES, value);
}

export const isText = (value: unknown) => typeof value === 'string';
export const isTextOrNull = (value: unknown) => value === null || isText(value);


export function isPath(value: unknown): value is { path: string } {
  return isObject(value) && isText(value.path);
}
