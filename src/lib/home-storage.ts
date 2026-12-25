import AsyncStorage from '@react-native-async-storage/async-storage';

import { isObject, isText, isTextOrNull } from '@/lib/rpc';

/** Where this phone gets the place from. Nothing here says where that is, except a city they picked. */
export type PlaceSource =
  | { from: 'phone' }
  | { from: 'city'; name: string }
  /** The last place stays, and nothing more is sent. */
  | { from: 'nothing' };

/** For one person in one pair. */
export type SavedSource = { userId: string; pairedAt: string; source: PlaceSource };

export type Whisper = 'distance' | 'countdown';

/** What a person has seen on this phone. */
export type Seen = {
  opened: Record<Whisper, boolean>;
  /** The last day with a happy moment. */
  celebratedOn: string | null;
};

export const NOTHING_SEEN: Seen = {
  opened: { distance: false, countdown: false },
  celebratedOn: null,
};

const SOURCE_KEY = 'proxima.place.v1';
const seenKey = (userId: string) => `proxima.home.v1.${userId}`;

/** Anything that can't be read counts as nothing. */
const read = (key: string): Promise<unknown> =>
  AsyncStorage.getItem(key)
    .then((saved) => JSON.parse(saved ?? 'null'))
    .catch(() => null);

export async function readSource(): Promise<SavedSource | null> {
  const saved = await read(SOURCE_KEY);
  if (!isObject(saved) || !isObject(saved.source)) return null;
  const { from, name } = saved.source;
  const isSource = from === 'phone' || from === 'nothing' || (from === 'city' && isText(name));
  return isSource && [saved.userId, saved.pairedAt].every(isText) ? (saved as SavedSource) : null;
}

export async function readSeen(userId: string): Promise<Seen> {
  const saved = await read(seenKey(userId));
  if (!isObject(saved) || !isObject(saved.opened) || !isTextOrNull(saved.celebratedOn)) {
    return NOTHING_SEEN;
  }
  const { distance, countdown } = saved.opened;
  const opened = { distance: distance === true, countdown: countdown === true };
  return { opened, celebratedOn: saved.celebratedOn as string | null };
}

let writes: Promise<unknown> = Promise.resolve();

/** In order, so that an older one never ends up last. */
function write(work: () => Promise<unknown>) {
  writes = writes.then(work).catch(() => {});
}

export const writeSource = (saved: SavedSource | null) =>
  write(() =>
    saved
      ? AsyncStorage.setItem(SOURCE_KEY, JSON.stringify(saved))
      : AsyncStorage.removeItem(SOURCE_KEY)
  );

export const writeSeen = (userId: string, seen: Seen) =>
  write(() => AsyncStorage.setItem(seenKey(userId), JSON.stringify(seen)));
