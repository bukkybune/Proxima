import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

import { deleteFile, writeWhole, type PictureBytes } from '@/lib/temporary-files';

// What someone made before they had an account. It never leaves the phone from here.

export type GuestMood = { clientId: string; emoji: string; words: string | null; setAt: string };
export type GuestPicture = {
  /** Only a name: iPhones move the app's folder when it updates. */
  file: string;
  caption: string | null;
  takenAt: string;
  uploadedPath: string | null;
};
export type GuestEntry = {
  /** The account this is moving into, once that is decided. */
  owner: string | null;
  /** The sign-up waiting for confirmation that these belong to. No other account may have them. */
  email: string | null;
  /** After a sign-out, the next person on this phone does not see what waits for an email. */
  hidden: boolean;
  mood: GuestMood | null;
  picture: GuestPicture | null;
};

export const EMPTY_ENTRY: GuestEntry = {
  owner: null,
  email: null,
  hidden: false,
  mood: null,
  picture: null,
};

const ENTRY_KEY = 'proxima.guest.v1';

const folder = () => new Directory(Paths.document, 'guest');
const fileOf = (name: string) => new File(folder(), name);

/** Anything that can't be read counts as empty. */
export async function readEntry(): Promise<GuestEntry> {
  const entry = await AsyncStorage.getItem(ENTRY_KEY)
    .then((saved) => parse(JSON.parse(saved ?? 'null')))
    .catch(() => EMPTY_ENTRY);
  const missing = entry.picture && !(fileOf(entry.picture.file).size > 0);
  return missing ? { ...entry, picture: null } : entry;
}

export async function writeEntry(entry: GuestEntry): Promise<void> {
  if (entry.mood || entry.picture) await AsyncStorage.setItem(ENTRY_KEY, JSON.stringify(entry));
  else await AsyncStorage.removeItem(ENTRY_KEY);
}

export async function saveGuestFile(bytes: PictureBytes): Promise<string> {
  const name = `${randomUUID()}.jpg`;
  await writeWhole(folder(), name, bytes);
  return name;
}

export const guestFileUri = (name: string): string => fileOf(name).uri;

export async function readGuestFile(name: string): Promise<PictureBytes | null> {
  return fileOf(name)
    .bytes()
    .catch(() => null);
}

/** Clears up after an app that was closed halfway through a change. */
export function keepOnlyGuestFile(name: string | null) {
  try {
    if (!folder().exists) return;
    for (const item of folder().list()) {
      if (item.name !== name) deleteFile(item.uri);
    }
  } catch {
    // Tried again at the next launch.
  }
}

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null;
const isText = (value: unknown): value is string => typeof value === 'string';
const isTextOrNull = (value: unknown): value is string | null => value === null || isText(value);

function parse(value: unknown): GuestEntry {
  if (!isObject(value)) return EMPTY_ENTRY;
  // Entries from before an update may not have the last two.
  const { owner, mood, picture, email = null, hidden = false } = value;
  const ok =
    isTextOrNull(owner) &&
    isTextOrNull(email) &&
    typeof hidden === 'boolean' &&
    (mood === null ||
      (isObject(mood) &&
        [mood.clientId, mood.emoji, mood.setAt].every(isText) &&
        isTextOrNull(mood.words))) &&
    (picture === null ||
      (isObject(picture) &&
        [picture.file, picture.takenAt].every(isText) &&
        [picture.caption, picture.uploadedPath].every(isTextOrNull)));
  return ok ? ({ owner, email, hidden, mood, picture } as GuestEntry) : EMPTY_ENTRY;
}
