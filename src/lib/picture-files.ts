import { Directory, File, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';

import { deleteFile, isSafePicture, type PictureBytes } from '@/lib/pictures';
import { supabase } from '@/lib/supabase';
import { MAX_PICTURE_BYTES, PICTURES_BUCKET } from '@/types/sharing';

// Copies of the pictures being shown, at pictures/{user id}/{path}. A path's content never changes.

const SIGNED_URL_SECONDS = 60;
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
  return file.exists ? file.uri : null;
}

export async function savePicture(userId: string, path: string, bytes: PictureBytes) {
  const folder = folderOf(userId);
  folder.create({ intermediates: true, idempotent: true });
  const file = new File(folder, path);
  file.create({ overwrite: true });
  await file.write(bytes);
  return file.uri;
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
  const temporary = new File(Paths.cache, `download-${randomUUID()}.jpg`);
  // Moving a file changes its `uri`, and only the temporary place should be cleared.
  const { uri } = temporary;
  try {
    const downloaded = await File.downloadFileAsync(data.signedUrl, temporary);
    if (downloaded.size > MAX_PICTURE_BYTES) return false;
    if (!isSafePicture(await downloaded.bytes())) return false;
    const folder = folderOf(userId);
    folder.create({ intermediates: true, idempotent: true });
    const file = new File(folder, path);
    await downloaded.move(file, { overwrite: true });
    return true;
  } finally {
    deleteFile(uri);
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
