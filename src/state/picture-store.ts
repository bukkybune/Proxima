import {
  deleteAllPictures,
  downloadPicture,
  findPicture,
  isPicturePath,
  keepOnlyPictures,
  keepOnlyPicturesOf,
  savePicture,
} from '@/lib/picture-files';
import type { PictureBytes } from '@/lib/temporary-files';

/** Null is a file that was refused, which counts as no picture. A missing one is on its way. */
type Uris = Record<string, string | null>;

const NONE: Uris = {};

/** Where each picture of the last status is on this phone, once it is there. */
export class PictureStore {
  private uris = NONE;
  private listeners = new Set<() => void>();
  private userId: string | null = null;
  private wanted: string[] = [];
  private isComplete = false;
  private downloading = new Set<string>();
  /** A path's content never changes, so there is no use in asking for these again. */
  private refused = new Set<string>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.uris;

  /** Call with null when nobody is signed in. */
  setUser(userId: string | null) {
    this.userId = userId;
    this.wanted = [];
    this.isComplete = false;
    this.set(NONE);
    if (userId) keepOnlyPicturesOf(userId);
    else deleteAllPictures();
  }

  /**
   * Call after every status and every change of the goals, with the paths they name. Nothing is
   * deleted until both have arrived, or each launch would download the proofs again.
   */
  sync(paths: string[], isComplete: boolean) {
    const { userId } = this;
    if (!userId) return;
    this.wanted = paths;
    this.isComplete = isComplete;
    // A name this app would never make is refused like a file it would never send.
    for (const path of paths) if (!isPicturePath(path)) this.refused.add(path);
    this.tidy(userId);
    this.show(userId);
    for (const path of this.wanted) {
      if (!(path in this.uris)) void this.download(userId, path);
    }
  }

  /** Keeps what was just sent, so it need not be downloaded. */
  async save(userId: string, path: string, bytes: PictureBytes) {
    if (userId !== this.userId || !isPicturePath(path)) return;
    const uri = await savePicture(userId, path, bytes);
    if (userId === this.userId) this.set({ ...this.uris, [path]: uri });
    else keepOnlyPicturesOf(this.userId ?? '');
  }

  private async download(userId: string, path: string) {
    const key = `${userId}/${path}`;
    if (this.downloading.has(key)) return;
    this.downloading.add(key);
    try {
      if (!(await downloadPicture(userId, path))) this.refused.add(path);
    } catch {
      // The next status tries again.
    } finally {
      this.downloading.delete(key);
    }
    // It may have stopped being allowed while it was on its way.
    if (userId === this.userId) {
      this.tidy(userId);
      this.show(userId);
    } else if (this.userId) {
      keepOnlyPicturesOf(this.userId);
    } else {
      deleteAllPictures();
    }
  }

  private tidy(userId: string) {
    if (this.isComplete) keepOnlyPictures(userId, this.wanted);
  }

  private show(userId: string) {
    const uris: Uris = {};
    for (const path of this.wanted) {
      const uri = this.refused.has(path) ? null : findPicture(userId, path);
      if (uri || this.refused.has(path)) uris[path] = uri;
    }
    const isSame =
      Object.keys(uris).length === Object.keys(this.uris).length &&
      Object.entries(uris).every(([path, uri]) => this.uris[path] === uri);
    if (!isSame) this.set(uris);
  }

  private set(uris: Uris) {
    this.uris = uris;
    this.listeners.forEach((listener) => listener());
  }
}
