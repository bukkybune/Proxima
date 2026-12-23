import { readGuestFile } from '@/lib/guest-storage';
import type { GuestStore } from '@/state/guest-store';
import type { PairingStore } from '@/state/pairing-status';
import type { PictureStore } from '@/state/picture-store';
import { sendPicture } from '@/state/send-picture';
import type { ErrorCode } from '@/types/pairing';

/** `offline` is worth another try soon. Anything else waits for the next launch. */
export type MoveResult = 'finished' | 'offline';

/** These would fail again however often they were sent. */
const HOPELESS: ErrorCode[] = ['emoji_invalid', 'words_too_long'];

/**
 * Moves what someone made before they had an account into it. Every step is saved first, so it goes
 * on where it stopped, even after the app was closed.
 */
export async function moveIn(
  guest: GuestStore,
  store: PairingStore,
  pictures: PictureStore,
  { userId, email: accountEmail }: { userId: string; email: string | null }
): Promise<MoveResult> {
  const { status } = store.getSnapshot();
  const { owner, email, mood, picture: foundPicture } = guest.entry;
  if (!status || (!mood && !foundPicture)) return 'finished';

  if (owner === null && email !== null && email !== accountEmail) {
    // They wait on the phone for the person who signed up with that email.
    await guest.hide();
    return 'finished';
  }
  if (owner === null) {
    // Asked only once: after this, anything the account has may have come from here.
    if (status.me.has_history) {
      await guest.clear();
      return 'finished';
    }
    await guest.setOwner(userId);
  } else if (owner !== userId) {
    await guest.clear();
    return 'finished';
  }

  if (mood) {
    const error = await store.sendMood(mood, () => guest.has(mood));
    if (!store.isRunning()) return 'finished';
    if (error === 'network') return 'offline';
    if (!error || HOPELESS.includes(error)) await guest.drop(mood);
  }

  // Read again: another may have been chosen while the mood was sent.
  const { picture } = guest.entry;
  if (!picture || !store.isRunning()) return 'finished';
  const bytes = await readGuestFile(picture.file);
  if (!bytes) {
    await guest.drop(picture);
    return 'finished';
  }
  const error = await sendPicture(store, pictures, userId, {
    bytes,
    caption: picture.caption,
    uploadedPath: picture.uploadedPath,
    onUploaded: (path) => guest.setUploadedPath(picture, path),
    isWanted: () => guest.has(picture),
  });
  if (!store.isRunning()) return 'finished';
  if (error === 'network') return 'offline';
  if (!error || HOPELESS.includes(error)) await guest.drop(picture);
  return 'finished';
}
