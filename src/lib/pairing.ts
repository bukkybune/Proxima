import { isAuthRetryableFetchError } from '@supabase/supabase-js';

import { requestErrorCode } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import { ERROR_MESSAGES, type ErrorCode, type PairingStatus } from '@/types/pairing';

export type Reply<Data> = { ok: true; data: Data } | { ok: false; error: ErrorCode };
export type PairingResponse = Reply<PairingStatus>;

export function getMyStatus(): Promise<PairingResponse> {
  return call('get_my_status', isStatus);
}

export function createInvite(): Promise<PairingResponse> {
  return call('create_invite', isStatus);
}

export function redeemInvite(code: string): Promise<PairingResponse> {
  return call('redeem_invite', isStatus, { p_code: code });
}

export function unpair(): Promise<PairingResponse> {
  return call('unpair', isStatus);
}

/** Sending the same `clientId` again changes nothing, so it is safe after a lost reply. */
export function setMood(
  clientId: string,
  emoji: string,
  words: string | null
): Promise<PairingResponse> {
  return call('set_mood', isStatus, { p_client_id: clientId, p_emoji: emoji, p_words: words });
}

/** Asks where to upload. The same place comes back until a picture there is finished. */
export function startPicture(): Promise<Reply<{ path: string }>> {
  return call('start_picture', isPath);
}

/** Shows the uploaded picture. Finishing the same `path` again changes nothing. */
export function finishPicture(path: string, caption: string | null): Promise<PairingResponse> {
  return call('finish_picture', isStatus, { p_path: path, p_caption: caption });
}

async function call<Data>(
  name: string,
  isData: (value: unknown) => value is Data,
  args?: Record<string, string | null>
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
    if (value.ok === true && isData(value.data)) return { ok: true, data: value.data };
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

const isText = (value: unknown) => typeof value === 'string';
const isTextOrNull = (value: unknown) => value === null || isText(value);

function isPath(value: unknown): value is { path: string } {
  return isObject(value) && isText(value.path);
}

function isPerson(value: unknown): value is Record<string, unknown> {
  if (!isObject(value) || !isText(value.display_name)) return false;
  const { mood, picture } = value;
  const moodOk =
    mood === null ||
    (isObject(mood) && isText(mood.emoji) && isTextOrNull(mood.words) && isText(mood.set_at));
  const pictureOk =
    picture === null ||
    (isObject(picture) &&
      isText(picture.path) &&
      isTextOrNull(picture.caption) &&
      isText(picture.sent_at));
  return moodOk && pictureOk;
}

function isStatus(value: unknown): value is PairingStatus {
  if (!isObject(value) || !isPerson(value.me)) return false;
  if (typeof value.me.has_history !== 'boolean') return false;
  const { pair, invite } = value;
  const pairOk =
    pair === null ||
    (isObject(pair) && isText(pair.paired_at) && isPerson(pair.partner));
  const inviteOk =
    invite === null ||
    (isObject(invite) && isText(invite.code) && isText(invite.expires_at));
  return pairOk && inviteOk;
}
