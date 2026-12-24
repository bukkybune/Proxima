import {
  deleteAllPictures,
  deletePicture,
  downloadPicture,
  findPicture,
  isPicturePath,
  keepOnlyPictures,
  keepOnlyPicturesOf,
  pictureSizes,
  readPictureLog,
  savePicture,
  signPicture,
  signPictures,
  writePictureLog,
} from '@/lib/picture-files';
import type { PictureBytes } from '@/lib/temporary-files';

/** Null is a file that was refused, which counts as no picture. A missing one is on its way. */
type Uris = Record<string, string | null>;

const NONE: Uris = {};

/** Links last a minute, so only this many are asked for at once, just before they are used. */
const DOWNLOADS_AT_ONCE = 4;
/** Fewer links than this are not worth a call while others wait. */
const FEWEST_LINKS = 2;
const RETRY_MS = 15_000;
const LOG_AFTER_MS = 2_000;

export const MOST_BYTES = 100 * 1024 * 1024;
/** Down to this, so that not every new picture has to make room again. */
const FEWER_BYTES = 0.9 * MOST_BYTES;

/**
 * Where pictures are on this phone, once they are there. The status and the goals name some, and
 * Memories needs others for as long as they are on or near the screen.
 */
export class PictureStore {
  /** Those the status and the goals name. */
  private uris = NONE;
  /** Those only Memories has asked for. */
  private others = new Map<string, string | null>();
  private listeners = new Set<() => void>();
  private userId: string | null = null;
  private wanted: string[] = [];
  /** The pair all of this is about. Undefined until the first status. */
  private pairedAt: string | null | undefined;
  /** What is here may be about an earlier pair. */
  private isTidyDue = false;
  private downloading = new Set<string>();
  /**
   * A path's content never changes, so there is no use in asking for these again. What was taken away
   * is here too: an older status may still name it.
   */
  private refused = new Set<string>();

  /** How many places on the screen need each one. */
  private needs = new Map<string, number>();
  private queue: string[] = [];
  /** How many are being asked for or downloaded for Memories. */
  private working = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  private shownAt: Record<string, number> = {};
  private logTimer: ReturnType<typeof setTimeout> | null = null;
  /** Of all files here. Null until they have been counted. */
  private bytes: number | null = null;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.uris;

  /** Null was refused, undefined is on its way. */
  find = (path: string): string | null | undefined => {
    if (this.refused.has(path)) return null;
    return path in this.uris ? this.uris[path] : this.others.get(path);
  };

  /** Call with null when nobody is signed in. */
  setUser(userId: string | null) {
    this.stopTimers();
    this.userId = userId;
    this.wanted = [];
    this.pairedAt = undefined;
    this.isTidyDue = false;
    this.queue = [];
    this.others.clear();
    this.bytes = null;
    this.set(NONE);
    if (userId) keepOnlyPicturesOf(userId);
    else deleteAllPictures();
    this.shownAt = (userId && readPictureLog(userId)?.shownAt) || {};
  }

  /**
   * Call after every status and every change of the goals, with the paths they name. `isComplete`
   * once both have arrived.
   */
  sync(paths: string[], isComplete: boolean, pairedAt: string | null) {
    const { userId } = this;
    if (!userId) return;
    this.wanted = paths;
    if (this.pairedAt !== pairedAt) {
      // At launch the last pair may have ended while the app was closed.
      const before = this.pairedAt === undefined ? readPictureLog(userId)?.pairedAt : this.pairedAt;
      this.pairedAt = pairedAt;
      this.queue = [];
      if (before !== pairedAt) this.isTidyDue = true;
    }
    if (this.isTidyDue && isComplete) this.tidy(userId);
    // A name this app would never make is refused like a file it would never send.
    for (const path of paths) if (!isPicturePath(path)) this.refused.add(path);
    this.show(userId);
    this.noteShown(paths);
    for (const path of this.wanted) {
      if (!(path in this.uris)) void this.downloadNamed(userId, path);
    }
  }

  /** Keeps what was just sent, so it need not be downloaded. */
  async save(userId: string, path: string, bytes: PictureBytes) {
    if (userId !== this.userId || !isPicturePath(path)) return;
    const uri = await savePicture(userId, path, bytes);
    if (userId !== this.userId) return this.keepNobodyElse();
    this.set({ ...this.uris, [path]: uri });
    this.makeRoom(userId, bytes.length);
  }

  /**
   * For a picture on or near the screen. Gives a way to say that it no longer is. What is still
   * waiting for its turn then is not downloaded.
   */
  need = (path: string): (() => void) => {
    const { userId } = this;
    this.needs.set(path, (this.needs.get(path) ?? 0) + 1);
    this.noteShown([path]);
    if (userId) this.look(userId, path);
    return () => {
      const count = (this.needs.get(path) ?? 1) - 1;
      if (count > 0) this.needs.set(path, count);
      else this.needs.delete(path);
    };
  };

  /** Phones clear the folder when they need room, so an address is only as good as its file. */
  private look(userId: string, path: string) {
    const known = this.find(path);
    if (known === null) return;
    const isRefused = this.refused.has(path) || !isPicturePath(path);
    const uri = isRefused ? null : findPicture(userId, path);
    if (known && uri) return;
    if (path in this.uris) this.show(userId);
    if (uri || isRefused) this.setOther(path, uri);
    else {
      this.others.delete(path);
      if (known) this.tell();
      this.enqueue(path);
    }
  }

  /** For files that were taken away. */
  forget(paths: string[]) {
    const { userId } = this;
    if (!userId || paths.length === 0) return;
    for (const path of paths) {
      if (isPicturePath(path)) deletePicture(userId, path);
      this.refused.add(path);
      this.others.delete(path);
      delete this.shownAt[path];
    }
    this.bytes = null;
    this.show(userId);
    this.tell();
  }

  /** The hearts and proofs do not wait for Memories. The next status tries again. */
  private async downloadNamed(userId: string, path: string) {
    if (this.downloading.has(path)) return;
    await this.download(userId, path, () => signPicture(path)).catch(() => {});
  }

  /** Throws if it failed for a reason that may pass. */
  private async download(userId: string, path: string, link: () => Promise<string> | string) {
    const { pairedAt } = this;
    this.downloading.add(path);
    let size: number;
    try {
      size = await downloadPicture(userId, path, await link());
    } finally {
      this.downloading.delete(path);
    }
    if (size === 0) this.refused.add(path);
    // It may have stopped being allowed while it was on its way.
    if (userId !== this.userId) return this.keepNobodyElse();
    if (size > 0 && this.refused.has(path)) return deletePicture(userId, path);
    if (this.wanted.includes(path)) this.show(userId);
    else if (pairedAt !== this.pairedAt) return deletePicture(userId, path);
    else this.setOther(path, size === 0 ? null : findPicture(userId, path));
    this.makeRoom(userId, size);
  }

  private keepNobodyElse() {
    if (this.userId) keepOnlyPicturesOf(this.userId);
    else deleteAllPictures();
  }

  private enqueue(path: string) {
    if (!this.queue.includes(path) && !this.downloading.has(path)) this.queue.push(path);
    // After this turn, when the others that came onto the screen with it are here too.
    void Promise.resolve().then(this.work);
  }

  /** Each picture stands alone: one that is slow or fails does not hold up the others. */
  private work = () => {
    const { userId } = this;
    this.queue = this.queue.filter((path) => this.needs.has(path));
    const free = DOWNLOADS_AT_ONCE - this.working;
    if (!userId || free < Math.min(FEWEST_LINKS, this.queue.length) || !this.queue.length) return;
    const paths = this.queue.splice(0, free);
    this.working += paths.length;
    signPictures(paths).then(
      (links) => {
        paths.forEach((path, i) => void this.downloadOther(userId, path, links[i]));
      },
      () => {
        // The others would fail too.
        this.working -= paths.length;
        this.retryLater();
      }
    );
  };

  /** What the server gives no link for is not asked for again for now. */
  private async downloadOther(userId: string, path: string, link: string | null) {
    try {
      if (link && userId === this.userId && !this.downloading.has(path)) {
        await this.download(userId, path, () => link);
      }
    } catch {
      this.retryLater();
    }
    this.working -= 1;
    this.work();
  }

  private retryLater() {
    this.retryTimer ??= setTimeout(() => {
      this.retryTimer = null;
      this.retry();
    }, RETRY_MS);
  }

  /** Asks again for what is on the screen and not here, or not any more. */
  retry = () => {
    const { userId } = this;
    if (userId) for (const path of this.needs.keys()) this.look(userId, path);
  };

  /** Deletes everything that is not about this pair. Memories asks again for what it may still see. */
  private tidy(userId: string) {
    this.isTidyDue = false;
    keepOnlyPictures(userId, this.wanted);
    this.others.clear();
    this.shownAt = {};
    this.bytes = null;
    this.writeLog();
    this.tell();
    this.retry();
  }

  /** Over the limit, those go that were not on the screen for the longest time. */
  private makeRoom(userId: string, added: number) {
    this.bytes =
      this.bytes === null
        ? pictureSizes(userId).reduce((sum, { size }) => sum + size, 0)
        : this.bytes + added;
    if (this.bytes <= MOST_BYTES) return;
    const canGo = pictureSizes(userId)
      .filter(({ path }) => !this.wanted.includes(path) && !this.needs.has(path))
      .sort((a, b) => (this.shownAt[a.path] ?? 0) - (this.shownAt[b.path] ?? 0));
    for (const { path, size } of canGo) {
      if (this.bytes <= FEWER_BYTES) break;
      deletePicture(userId, path);
      this.others.delete(path);
      delete this.shownAt[path];
      this.bytes -= size;
    }
  }

  private noteShown(paths: string[]) {
    for (const path of paths) this.shownAt[path] = Date.now();
    if (paths.length > 0) this.logTimer ??= setTimeout(this.writeLog, LOG_AFTER_MS);
  }

  private writeLog = () => {
    if (this.logTimer) clearTimeout(this.logTimer);
    this.logTimer = null;
    const { userId, pairedAt, shownAt } = this;
    // Before the first status it is not known yet what these are about.
    if (userId && pairedAt !== undefined && !this.isTidyDue) {
      writePictureLog(userId, { pairedAt, shownAt });
    }
  };

  private stopTimers() {
    for (const timer of [this.logTimer, this.retryTimer]) if (timer) clearTimeout(timer);
    this.logTimer = null;
    this.retryTimer = null;
  }

  private show(userId: string) {
    const uris: Uris = {};
    for (const path of this.wanted) {
      const uri = this.refused.has(path) ? null : findPicture(userId, path);
      if (uri || this.refused.has(path)) uris[path] = uri;
    }
    // One that left the heart may still be on the screen in Memories.
    for (const path of Object.keys(this.uris)) {
      if (path in uris || !this.needs.has(path)) continue;
      const uri = findPicture(userId, path);
      if (uri) this.others.set(path, uri);
    }
    const isSame =
      Object.keys(uris).length === Object.keys(this.uris).length &&
      Object.entries(uris).every(([path, uri]) => this.uris[path] === uri);
    if (!isSame) this.set(uris);
  }

  private setOther(path: string, uri: string | null) {
    this.others.set(path, uri);
    this.tell();
  }

  private set(uris: Uris) {
    this.uris = uris;
    this.tell();
  }

  private tell() {
    this.listeners.forEach((listener) => listener());
  }
}
