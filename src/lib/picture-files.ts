import { Directory, File, Paths } from 'expo-file-system';

import { readJpegSize } from '@/lib/jpeg';
import { isSafePicture } from '@/lib/pictures';
import { isObject, isText, isTextOrNull } from '@/lib/rpc';
import { supabase } from '@/lib/supabase';
import {
  deleteFile,
  moveInto,
  temporaryFile,
  writeWhole,
  type PictureBytes,
} from '@/lib/temporary-files';
import { MAX_PICTURE_BYTES, PICTURES_BUCKET } from '@/types/sharing';
import { SEEN_KINDS, type SeenKind } from '@/types/join';
import type { WidgetState } from '@/types/widget';

// Copies of pictures, at pictures/{user id}/{path}. A path's content never changes.

const SIGNED_URL_SECONDS = 60;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const PATH = /^[\w-]+\.jpg$/;

const root = () => new Directory(Paths.cache, 'pictures');
const folderOf = (userId: string) => new Directory(root(), userId);

function deleteFolder(folder: Directory) {
  try {
    if (folder.exists) folder.delete();
  } catch {
    // Tried again after the next status.
  }
}

export function isPicturePath(path: string): boolean {
  return PATH.test(path);
}

export function findPicture(userId: string, path: string): string | null {
  const file = new File(folderOf(userId), path);
  return file.exists && file.size > 0 ? file.uri : null;
}

/** Width over height, or null for a file that is not here or is no picture. */
export function pictureShape(uri: string): number | null {
  try {
    const size = readJpegSize(new File(uri).bytesSync());
    return size && size.width / size.height;
  } catch {
    return null;
  }
}

export function savePicture(userId: string, path: string, bytes: PictureBytes): Promise<string> {
  return writeWhole(folderOf(userId), path, bytes);
}

/** A short-lived address for one picture. Throws if that fails, which is worth another try. */
export async function signPicture(path: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from(PICTURES_BUCKET)
    .createSignedUrl(path, SIGNED_URL_SECONDS);
  if (error) throw error;
  return data.signedUrl;
}

/** The same for several. One that this person may not see, or that is gone, is null. */
export async function signPictures(paths: string[]): Promise<(string | null)[]> {
  const { data, error } = await supabase.storage
    .from(PICTURES_BUCKET)
    .createSignedUrls(paths, SIGNED_URL_SECONDS);
  if (error) throw error;
  return paths.map((path) => {
    const signed = data.find((one) => one.path === path);
    return signed && !signed.error ? signed.signedUrl : null;
  });
}

/**
 * Gives its size. Throws if any step fails, which is worth another try. 0 means it arrived but is not
 * a picture this app would have sent.
 */
export async function downloadPicture(userId: string, path: string, url: string): Promise<number> {
  const temporary = temporaryFile();
  const { uri } = temporary;
  try {
    const downloaded = await downloadInTime(url, temporary);
    const { size } = downloaded;
    if (size > MAX_PICTURE_BYTES || !isSafePicture(await downloaded.bytes())) return 0;
    await moveInto(folderOf(userId), path, downloaded);
    return size;
  } finally {
    deleteFile(uri);
  }
}

/** Phones let a download that lost its connection hang for good. */
async function downloadInTime(url: string, to: File): Promise<File> {
  const controller = new AbortController();
  const { uri } = to;
  let isLate = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      isLate = true;
      controller.abort();
      reject(new Error('Download timed out'));
    }, DOWNLOAD_TIMEOUT_MS);
  });
  const download = File.downloadFileAsync(url, to, { signal: controller.signal }).finally(() => {
    if (isLate) deleteFile(uri);
  });
  try {
    return await Promise.race([download, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function deletePicture(userId: string, path: string) {
  deleteFile(new File(folderOf(userId), path).uri);
}

/**
 * Deletes every copy that is not named, and what was written down about them. What was seen last has
 * its own rules, and may be about the new pair already.
 */
export function keepOnlyPictures(userId: string, paths: string[]) {
  const folder = folderOf(userId);
  if (!folder.exists) return;
  for (const item of folder.list()) {
    if (!paths.includes(item.name) && !SEEN_NAMES.includes(item.name)) deleteFile(item.uri);
  }
}

export function pictureSizes(userId: string): { path: string; size: number }[] {
  const folder = folderOf(userId);
  if (!folder.exists) return [];
  return folder.list().flatMap((item) =>
    item instanceof File && isPicturePath(item.name) ? [{ path: item.name, size: item.size }] : []
  );
}

/** Which pair the pictures in a folder are about, and when each was last on the screen. */
export type PictureLog = { pairedAt: string | null; shownAt: Record<string, number> };

const LOG = 'shown.json';

/** Null when nothing is known about what is there. */
export function readPictureLog(userId: string): PictureLog | null {
  try {
    return JSON.parse(new File(folderOf(userId), LOG).textSync()) as PictureLog;
  } catch {
    return null;
  }
}

export function writePictureLog(userId: string, log: PictureLog) {
  try {
    const folder = folderOf(userId);
    folder.create({ intermediates: true, idempotent: true });
    const file = new File(folder, LOG);
    file.create({ overwrite: true });
    file.writeSync(JSON.stringify(log));
  } catch {
    // Written again soon. Without it, pictures are only deleted earlier than they need to be.
  }
}

const seenName = (kind: SeenKind) => `seen-${kind}`;
const SEEN_NAMES = SEEN_KINDS.map(seenName);

/** What was saved with `writeSeen`, or null. */
export function readSeen(userId: string, kind: SeenKind): string | null {
  try {
    return new File(folderOf(userId), seenName(kind)).textSync();
  } catch {
    return null;
  }
}

/** `sealed` must be encrypted. Done at once, so that nothing is written after someone has left. */
export function writeSeen(userId: string, kind: SeenKind, sealed: string) {
  const folder = folderOf(userId);
  folder.create({ intermediates: true, idempotent: true });
  const file = new File(folder, seenName(kind));
  file.create({ overwrite: true });
  file.writeSync(sealed);
}

export function deleteSeen(userId: string) {
  for (const name of SEEN_NAMES) deleteFile(new File(folderOf(userId), name).uri);
}

/** `partner` is their name, which a screen reader says. */
export type ShownWidget = WidgetState & { partner: string | null };

const WIDGET = 'widget.json';

function isShownWidget(value: unknown): value is ShownWidget {
  if (!isObject(value)) return false;
  const isPerson = (one: unknown) =>
    isObject(one) && isTextOrNull(one.picture) && isTextOrNull(one.mood);
  return (
    isTextOrNull(value.paired_at) &&
    isTextOrNull(value.partner) &&
    isPerson(value.me) &&
    (value.them === null || isPerson(value.them)) &&
    (value.distance_km === null || typeof value.distance_km === 'number')
  );
}

/** What the widget shows, and for whom. Null if that is not clear. */
export function readWidget(): { userId: string; shown: ShownWidget } | null {
  try {
    if (!root().exists) return null;
    const found = root().list().flatMap((folder) => {
      const file = folder instanceof Directory ? new File(folder, WIDGET) : null;
      return file?.exists ? [{ userId: folder.name, shown: JSON.parse(file.textSync()) as unknown }] : [];
    });
    const [{ userId, shown }, ...others] = found;
    return others.length === 0 && isText(userId) && isShownWidget(shown) ? { userId, shown } : null;
  } catch {
    return null;
  }
}

export function writeWidget(userId: string, shown: ShownWidget) {
  try {
    const folder = folderOf(userId);
    folder.create({ intermediates: true, idempotent: true });
    const file = new File(folder, WIDGET);
    file.create({ overwrite: true });
    file.writeSync(JSON.stringify(shown));
  } catch {
    // Written again with the next change. Without it, the widget is only empty for longer.
  }
}

export function deleteWidgets() {
  try {
    if (!root().exists) return;
    for (const folder of root().list()) {
      if (folder instanceof Directory) deleteFile(new File(folder, WIDGET).uri);
    }
  } catch {
    // The folder goes with the session.
  }
}

export function keepOnlyPicturesOf(userId: string) {
  if (!root().exists) return;
  for (const item of root().list()) {
    if (item instanceof Directory && item.name !== userId) deleteFolder(item);
  }
}

export function deleteAllPictures() {
  deleteFolder(root());
}
