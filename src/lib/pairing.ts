import { call, isObject, isPath, isText, isTextOrNull, type Reply } from '@/lib/rpc';
import type { Square } from '@/lib/place';
import { PLACE_STEPS, type HomeExtras } from '@/types/home';
import type { QuestionState } from '@/types/more';
import { NUDGES, type NudgeKind, type Nudges } from '@/types/nudges';
import { NEEDED_DATABASE_LEVEL, type PairingStatus } from '@/types/pairing';

export type PairingResponse = Reply<PairingStatus>;

async function callForStatus(...[name, args]: [string, Parameters<typeof call>[2]?]) {
  const reply = await call(name, isStatus, args);
  return reply.ok ? { ...reply, data: withKnownNudges(reply.data) } : reply;
}

/** A newer app may send sorts that this one has no words for. */
function withKnownNudges(status: PairingStatus): PairingStatus {
  const { pair } = status;
  if (!pair) return status;
  const got = pair.nudges.got.filter(({ kind }) => Object.hasOwn(NUDGES, kind));
  // The same object, because what depends on the status goes by that.
  if (got.length === pair.nudges.got.length) return status;
  return { ...status, pair: { ...pair, nudges: { ...pair.nudges, got } } };
}

export function getMyStatus(): Promise<PairingResponse> {
  return callForStatus('get_my_status');
}

export function createInvite(): Promise<PairingResponse> {
  return callForStatus('create_invite');
}

export function redeemInvite(code: string): Promise<PairingResponse> {
  return callForStatus('redeem_invite', { p_code: code });
}

export function unpair(): Promise<PairingResponse> {
  return callForStatus('unpair');
}

/** Sending the same `clientId` again changes nothing, so it is safe after a lost reply. */
export function setMood(
  clientId: string,
  emoji: string,
  words: string | null
): Promise<PairingResponse> {
  return callForStatus('set_mood', { p_client_id: clientId, p_emoji: emoji, p_words: words });
}

/** Asks where to upload. The same place comes back until a picture there is finished. */
export function startPicture(): Promise<Reply<{ path: string }>> {
  return call('start_picture', isPath);
}

/** Shows the uploaded picture. Finishing the same `path` again changes nothing. */
export function finishPicture(path: string, caption: string | null): Promise<PairingResponse> {
  return callForStatus('finish_picture', { p_path: path, p_caption: caption });
}

/** What the clock says here. The database works out daylight saving by itself. */
export function saveTimeZone(zone: string): Promise<PairingResponse> {
  return callForStatus('save_time_zone', { p_zone: zone });
}

/** Never anything more exact than a square. `pairedAt` is the pair it is meant for. */
export function savePlace({ north, east }: Square, pairedAt: string): Promise<PairingResponse> {
  return callForStatus('save_place', {
    p_latitude: north / PLACE_STEPS,
    p_longitude: east / PLACE_STEPS,
    p_paired_at: pairedAt,
  });
}

export function removePlace(): Promise<PairingResponse> {
  return callForStatus('remove_place');
}

/** `seen` is the `changed_at` of the one that this replaces, or null. */
export function saveCountdown(
  words: string,
  day: string,
  seen: string | null,
  pairedAt: string
): Promise<PairingResponse> {
  return callForStatus('save_countdown', {
    p_words: words,
    p_day: day,
    p_seen: seen,
    p_paired_at: pairedAt,
  });
}

export function removeCountdown(seen: string): Promise<PairingResponse> {
  return callForStatus('remove_countdown', { p_seen: seen });
}

/** Sending the same `id` again changes nothing, so it is safe after a lost reply. */
export function sendNudge(id: string, kind: NudgeKind, pairedAt: string): Promise<PairingResponse> {
  return callForStatus('send_nudge', { p_id: id, p_kind: kind, p_paired_at: pairedAt });
}

/** `until` is the newest `sent_at` that was on the screen. */
export function seeNudges(until: string): Promise<PairingResponse> {
  return callForStatus('see_nudges', { p_until: until });
}

/** Like `saveCountdown`, for a day that has been. */
export function saveSince(
  words: string,
  day: string,
  seen: string | null,
  pairedAt: string
): Promise<PairingResponse> {
  return callForStatus('save_since', { p_words: words, p_day: day, p_seen: seen, p_paired_at: pairedAt });
}

export function removeSince(seen: string): Promise<PairingResponse> {
  return callForStatus('remove_since', { p_seen: seen });
}

export function savePhone(token: string): Promise<PairingResponse> {
  return callForStatus('save_phone', { p_token: token });
}

export function removePhone(token: string): Promise<PairingResponse> {
  return callForStatus('remove_phone', { p_token: token });
}

function isNudges(value: unknown): value is Nudges {
  if (!isObject(value) || !isObject(value.sent) || !Array.isArray(value.got)) return false;
  const { sent, got } = value;
  return (
    [sent.thinking, sent.did_it].every(isTextOrNull) &&
    got.every((one) => isObject(one) && isText(one.sent_at) && isText(one.kind))
  );
}

function isHome(value: unknown): value is HomeExtras {
  if (!isObject(value) || !isTextOrNull(value.time_zone)) return false;
  const { has_place, both_up, distance_km, countdown, since } = value;
  const areDaysOk = [countdown, since].every(
    (one) => one === null || (isObject(one) && [one.words, one.day, one.changed_at].every(isText))
  );
  return (
    typeof has_place === 'boolean' &&
    typeof both_up === 'boolean' &&
    (distance_km === null || typeof distance_km === 'number') &&
    areDaysOk
  );
}

function isQuestion(value: unknown): value is QuestionState {
  if (value === null) return true;
  return (
    isObject(value) &&
    [value.day, value.words].every(isText) &&
    typeof value.they_answered === 'boolean' &&
    ['answer', 'read'].includes(value.todo as string)
  );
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

export function isStatus(value: unknown): value is PairingStatus {
  if (!isObject(value)) return false;
  if (typeof value.level !== 'number' || value.level < NEEDED_DATABASE_LEVEL) return false;
  if (!isPerson(value.me)) return false;
  if (typeof value.me.has_history !== 'boolean' || !isText(value.goals_version)) return false;
  if (!isText(value.notes_version) || typeof value.notes_new !== 'boolean') return false;
  const { pair, invite } = value;
  const pairOk =
    pair === null ||
    (isObject(pair) && isText(pair.paired_at) && isPerson(pair.partner) && isHome(pair.home) && isNudges(pair.nudges) && isQuestion(pair.question));
  const inviteOk =
    invite === null ||
    (isObject(invite) && isText(invite.code) && isText(invite.expires_at));
  return pairOk && inviteOk;
}
