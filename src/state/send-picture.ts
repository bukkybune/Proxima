import { uploadPicture } from '@/lib/pictures';
import type { PictureBytes } from '@/lib/temporary-files';
import type { PairingStore } from '@/state/pairing-status';
import type { PictureStore } from '@/state/picture-store';
import type { ErrorCode } from '@/types/pairing';

export type Outgoing = {
  bytes: PictureBytes;
  caption: string | null;
  /** Only for a move that goes on after the app was closed: an earlier try got this far. */
  uploadedPath?: string | null;
  onUploaded?: (path: string) => Promise<void>;
  /** False once the person left the screen or chose another picture. */
  isWanted: () => boolean;
};

/**
 * Upload, then finish. Only finishing shows the picture to anyone. One at a time, because uploads
 * go to the same place until one is finished: a slow old one could land on top of a new one.
 */
export function sendPicture(
  store: PairingStore,
  pictures: PictureStore,
  userId: string,
  outgoing: Outgoing
): Promise<ErrorCode | null> {
  return store.uploadInTurn(() => send(store, pictures, userId, outgoing));
}

async function send(
  store: PairingStore,
  pictures: PictureStore,
  userId: string,
  { bytes, caption, uploadedPath, onUploaded, isWanted }: Outgoing
): Promise<ErrorCode | null> {
  const isStillWanted = () => store.isRunning() && isWanted();
  const finish = (path: string) =>
    store.finishPicture(path, caption, isStillWanted, () => pictures.save(userId, path, bytes));

  if (!isStillWanted()) return null;
  if (uploadedPath) {
    // The last reply may have been lost after it worked. Asking again is safe.
    const error = await finish(uploadedPath);
    if (error !== 'picture_not_uploaded') return error;
  }
  if (!isStillWanted()) return null;
  // Always the newest path: the last one may belong to a pair that has ended.
  const started = await store.startPicture();
  if (!started.ok) return started.error;
  const { path } = started.data;
  if (!isStillWanted()) return null;
  const error = await uploadPicture(path, bytes);
  if (error) return error;
  await onUploaded?.(path);
  return finish(path);
}
