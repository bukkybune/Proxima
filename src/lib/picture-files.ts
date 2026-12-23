import { Directory, File, Paths } from 'expo-file-system';

import { isSafePicture } from '@/lib/pictures';
import { supabase } from '@/lib/supabase';
import {
  deleteFile,
  moveInto,
  temporaryFile,
  writeWhole,
  type PictureBytes,
} from '@/lib/temporary-files';
import { MAX_PICTURE_BYTES, PICTURES_BUCKET } from '@/types/sharing';

// Copies of the pictures being shown, at pictures/{user id}/{path}. A path's content never changes.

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

export function savePicture(userId: string, path: string, bytes: PictureBytes): Promise<string> {
  return writeWhole(folderOf(userId), path, bytes);
}

/**
 * Gets a picture through a short-lived address. Throws if any step fails, which is worth another
 * try. False means it arrived but is not a picture this app would have sent.
 */
export async function downloadPicture(userId: string, path: string): Promise<boolean> {
  const { data, error } = await supabase.storage
    .from(PICTURES_BUCKET)
    .createSignedUrl(path, SIGNED_URL_SECONDS);
  if (error) throw error;
  const temporary = temporaryFile();
  const { uri } = temporary;
  try {
    const downloaded = await downloadInTime(data.signedUrl, temporary);
    if (downloaded.size > MAX_PICTURE_BYTES) return false;
    if (!isSafePicture(await downloaded.bytes())) return false;
    await moveInto(folderOf(userId), path, downloaded);
    return true;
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

/** Deletes every copy that the last status did not name. */
export function keepOnlyPictures(userId: string, paths: string[]) {
  const folder = folderOf(userId);
  if (!folder.exists) return;
  for (const item of folder.list()) {
    if (!paths.includes(item.name)) deleteFile(item.uri);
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
