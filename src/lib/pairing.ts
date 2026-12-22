import { isAuthRetryableFetchError } from '@supabase/supabase-js';

import { requestErrorCode } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import { ERROR_MESSAGES, type ErrorCode, type PairingStatus } from '@/types/pairing';

export type PairingResponse =
  | { ok: true; data: PairingStatus }
  | { ok: false; error: ErrorCode };

export function getMyStatus(): Promise<PairingResponse> {
  return call('get_my_status');
}

export function createInvite(): Promise<PairingResponse> {
  return call('create_invite');
}

export function redeemInvite(code: string): Promise<PairingResponse> {
  return call('redeem_invite', { p_code: code });
}

export function unpair(): Promise<PairingResponse> {
  return call('unpair');
}

async function call(name: string, args?: Record<string, string>): Promise<PairingResponse> {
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
    return readResult(reply.data);
  } catch {
    return { ok: false, error: 'unexpected' };
  }
}

function readResult(value: unknown): PairingResponse {
  if (isObject(value)) {
    if (value.ok === true && isStatus(value.data)) return { ok: true, data: value.data };
    if (value.ok === false && isErrorCode(value.error)) return { ok: false, error: value.error };
  }
  return { ok: false, error: 'unexpected' };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && Object.hasOwn(ERROR_MESSAGES, value);
}

function isPerson(value: unknown): boolean {
  return isObject(value) && typeof value.display_name === 'string';
}

function isStatus(value: unknown): value is PairingStatus {
  if (!isObject(value) || !isPerson(value.me)) return false;
  const { pair, invite } = value;
  const pairOk =
    pair === null ||
    (isObject(pair) && typeof pair.paired_at === 'string' && isPerson(pair.partner));
  const inviteOk =
    invite === null ||
    (isObject(invite) &&
      typeof invite.code === 'string' &&
      typeof invite.expires_at === 'string');
  return pairOk && inviteOk;
}
