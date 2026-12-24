import { call, isObject, isPath, isText, isTextOrNull, type Reply } from '@/lib/rpc';
import { NEEDED_DATABASE_LEVEL, type PairingStatus } from '@/types/pairing';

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
  if (!isObject(value)) return false;
  if (typeof value.level !== 'number' || value.level < NEEDED_DATABASE_LEVEL) return false;
  if (!isPerson(value.me)) return false;
  if (typeof value.me.has_history !== 'boolean' || !isText(value.goals_version)) return false;
  if (!isText(value.notes_version) || typeof value.notes_new !== 'boolean') return false;
  const { pair, invite } = value;
  const pairOk =
    pair === null ||
    (isObject(pair) && isText(pair.paired_at) && isPerson(pair.partner));
  const inviteOk =
    invite === null ||
    (isObject(invite) && isText(invite.code) && isText(invite.expires_at));
  return pairOk && inviteOk;
}
