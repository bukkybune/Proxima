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

export type Whisper = 'distance' | 'countdown' | 'widget';

/** What a person has seen on this phone. */
export type Seen = {
  opened: Record<Whisper, boolean>;
  /** The last day with a happy moment. */
  celebratedOn: string | null;
  /** The day whose question they do not want to see on Home any more. */
  skippedQuestion: string | null;
};

export const NOTHING_SEEN: Seen = {
  opened: { distance: false, countdown: false, widget: false },
  celebratedOn: null,
  skippedQuestion: null,
};

const SOURCE_KEY = 'proxima.place.v1';
const seenKey = (userId: string) => `proxima.home.v1.${userId}`;

/** Anything that can't be read counts as nothing. */
export const readSaved = (key: string): Promise<unknown> =>
  AsyncStorage.getItem(key)
    .then((saved) => JSON.parse(saved ?? 'null'))
    .catch(() => null);

export async function readSource(): Promise<SavedSource | null> {
  const saved = await readSaved(SOURCE_KEY);
  if (!isObject(saved) || !isObject(saved.source)) return null;
  const { from, name } = saved.source;
  const isSource = from === 'phone' || from === 'nothing' || (from === 'city' && isText(name));
  return isSource && [saved.userId, saved.pairedAt].every(isText) ? (saved as SavedSource) : null;
}

export async function readSeen(userId: string): Promise<Seen> {
  const saved = await readSaved(seenKey(userId));
  if (!isObject(saved) || !isObject(saved.opened) || !isTextOrNull(saved.celebratedOn)) {
    return NOTHING_SEEN;
  }
  const { distance, countdown, widget } = saved.opened;
  const opened = {
    distance: distance === true,
    countdown: countdown === true,
    widget: widget === true,
  };
  const { celebratedOn, skippedQuestion } = saved as Partial<Seen>;
  return {
    opened,
    celebratedOn: celebratedOn ?? null,
    skippedQuestion: isText(skippedQuestion) ? (skippedQuestion ?? null) : null,
  };
}

let writes: Promise<unknown> = Promise.resolve();

/** In order, so that an older one never ends up last. Null removes it. */
export function writeInOrder(key: string, value: object | null) {
  writes = writes
    .then(() =>
      value ? AsyncStorage.setItem(key, JSON.stringify(value)) : AsyncStorage.removeItem(key)
    )
    .catch(() => {});
}

export const writeSource = (saved: SavedSource | null) => writeInOrder(SOURCE_KEY, saved);
export const writeSeen = (userId: string, seen: Seen) => writeInOrder(seenKey(userId), seen);
