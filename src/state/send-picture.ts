import { uploadPicture } from '@/lib/pictures';
import type { Reply } from '@/lib/rpc';
import type { PictureBytes } from '@/lib/temporary-files';
import type { GoalsStore } from '@/state/goals-store';
import type { PairingStore } from '@/state/pairing-status';
import type { PictureStore } from '@/state/picture-store';
import type { ErrorCode } from '@/types/pairing';

type Upload = {
  bytes: PictureBytes;
  /** Set when an earlier try got this far, and its last reply may have been lost. */
  uploadedPath?: string | null;
  onUploaded?: (path: string) => Promise<void> | void;
  /** False once the person left the screen or chose another picture. */
  isWanted: () => boolean;
};

export type Outgoing = Upload & { caption: string | null };
export type OutgoingProof = Upload & { todoId: string };

/** Upload, then finish. Only finishing shows the picture to anyone. */
export function sendPicture(
  store: PairingStore,
  pictures: PictureStore,
  userId: string,
  { caption, ...upload }: Outgoing
): Promise<ErrorCode | null> {
  return send(store, upload, store.startPicture, (path, isWanted) =>
    store.finishPicture(path, caption, isWanted, () => pictures.save(userId, path, upload.bytes))
  );
}

/** The same, for a picture that goes with "I did it". */
export function sendProof(
  store: PairingStore,
  goals: GoalsStore,
  pictures: PictureStore,
  userId: string,
  { todoId, ...upload }: OutgoingProof
): Promise<ErrorCode | null> {
  return send(
    store,
    upload,
    () => goals.startProof(todoId),
    (path, isWanted) =>
      goals.didIt(todoId, path, isWanted, () => pictures.save(userId, path, upload.bytes))
  );
}

/**
 * One at a time, because uploads go to the same place until one is finished: a slow old one could
 * land on top of a new one.
 */
function send(
  store: PairingStore,
  { bytes, uploadedPath, onUploaded, isWanted }: Upload,
  start: () => Promise<Reply<{ path: string }>>,
  finish: (path: string, isWanted: () => boolean) => Promise<ErrorCode | null>
): Promise<ErrorCode | null> {
  const isStillWanted = () => store.isRunning() && isWanted();
  return store.uploadInTurn(async () => {
    if (!isStillWanted()) return null;
    if (uploadedPath) {
      // The last reply may have been lost after it worked. Asking again is safe.
      const error = await finish(uploadedPath, isStillWanted);
      if (error !== 'picture_not_uploaded') return error;
    }
    if (!isStillWanted()) return null;
    // Always the newest path: the last one may belong to a pair that has ended.
    const started = await start();
    if (!started.ok) return started.error;
    const { path } = started.data;
    if (!isStillWanted()) return null;
    const error = await uploadPicture(path, bytes);
    if (error) return error;
    await onUploaded?.(path);
    return finish(path, isStillWanted);
  });
}
