import AsyncStorage from '@react-native-async-storage/async-storage';

// The code of an invite link, from the tap until the person can use it.

type Saved = { code: string; at: number };
export type KeptInvite = Saved & {
  /** Tapped just now, and nothing was opened for it yet. */
  isNew: boolean;
};
type Snapshot = {
  kept: KeptInvite | null;
  /** What "Enter a code" starts with. A new `id` starts it again. */
  filled: { code: string; id: number } | null;
};

const KEPT_KEY = 'proxima.invite.v1';
/**
 * The codes of links that were opened before, the newest first. Android hands out the same link again
 * each time it starts the app from "Recents", also weeks later.
 */
const OPENED_KEY = 'proxima.invite-opened.v1';
const MOST_OPENED = 20;
/** No code works for longer. */
const LONGEST_MS = 24 * 60 * 60 * 1000;

let snapshot: Snapshot = { kept: null, filled: null };
let lastId = 0;
/** Goes up with each change, so that what is read meanwhile does not replace it. */
let changes = 0;
const listeners = new Set<() => void>();

export function subscribeInvite(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const getInvite = () => snapshot;

function set(part: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...part };
  listeners.forEach((listener) => listener());
}

/** Either way, because the phone's clock may be set back. */
const isTooOld = ({ at }: Saved) => Math.abs(Date.now() - at) >= LONGEST_MS;

/** Anything that can't be read counts as nothing. */
async function read(key: string): Promise<Saved | null> {
  try {
    const saved = JSON.parse((await AsyncStorage.getItem(key)) ?? 'null');
    const isSaved = typeof saved?.code === 'string' && typeof saved.at === 'number';
    return isSaved && !isTooOld(saved) ? { code: saved.code, at: saved.at } : null;
  } catch {
    return null;
  }
}

const write = (key: string, { code, at }: Saved) =>
  AsyncStorage.setItem(key, JSON.stringify({ code, at })).catch(() => {});

async function readOpened(): Promise<string[]> {
  try {
    const saved: unknown = JSON.parse((await AsyncStorage.getItem(OPENED_KEY)) ?? 'null');
    return Array.isArray(saved) ? saved.filter((code) => typeof code === 'string') : [];
  } catch {
    return [];
  }
}

async function noteOpened(code: string) {
  const others = (await readOpened()).filter((opened) => opened !== code);
  const codes = [code, ...others].slice(0, MOST_OPENED);
  await AsyncStorage.setItem(OPENED_KEY, JSON.stringify(codes)).catch(() => {});
}

/** `isStart` when the link started the app, which can also be an old one. */
export async function keepInvite(code: string, isStart: boolean): Promise<void> {
  const before = changes;
  let at = Date.now();
  let isNew = true;
  if (isStart) {
    const [waiting, opened] = await Promise.all([read(KEPT_KEY), readOpened()]);
    if (before !== changes) return;
    if (waiting?.code === code) [at, isNew] = [waiting.at, false];
    else if (opened.includes(code)) return;
  }
  changes += 1;
  set({ kept: { code, at, isNew } });
  await write(KEPT_KEY, { code, at });
}

/** What was kept before the app was closed. */
export async function loadInvite(): Promise<void> {
  const before = changes;
  const saved = await read(KEPT_KEY);
  if (before !== changes || snapshot.kept) return;
  if (saved) set({ kept: { ...saved, isNew: false } });
}

/** Sign up was opened for it. The code stays. */
export function noteShown() {
  if (snapshot.kept?.isNew) set({ kept: { ...snapshot.kept, isNew: false } });
}

/** Each link opens once. Null when a day has passed meanwhile. */
export function takeInvite(): KeptInvite | null {
  const { kept } = snapshot;
  forgetInvite();
  if (!kept || isTooOld(kept)) return null;
  void noteOpened(kept.code);
  return kept;
}

export function forgetInvite() {
  changes += 1;
  set({ kept: null });
  AsyncStorage.removeItem(KEPT_KEY).catch(() => {});
}

export function fillIn(code: string) {
  lastId += 1;
  set({ filled: { code, id: lastId } });
}

export function clearFilled() {
  if (snapshot.filled) set({ filled: null });
}
