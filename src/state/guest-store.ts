import {
  EMPTY_ENTRY,
  guestFileUri,
  keepOnlyGuestFile,
  readEntry,
  saveGuestFile,
  writeEntry,
  type GuestEntry,
  type GuestMood,
  type GuestPicture,
} from '@/lib/guest-storage';
import { deleteFile, type PictureBytes } from '@/lib/pictures';

type GuestSnapshot = { ready: boolean; entry: GuestEntry };

/** What is saved on this phone and not in an account yet. The screen changes before the disk. */
export class GuestStore {
  private snapshot: GuestSnapshot = { ready: false, entry: EMPTY_ENTRY };
  private listeners = new Set<() => void>();
  private writes: Promise<void> = Promise.resolve();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  get entry(): GuestEntry {
    return this.snapshot.entry;
  }

  load = async () => {
    const entry = await readEntry();
    keepOnlyGuestFile(entry.picture?.file ?? null);
    this.set({ ready: true, entry });
  };

  setMood(mood: GuestMood): Promise<void> {
    return this.change({ mood });
  }

  async setPicture(bytes: PictureBytes, caption: string | null): Promise<void> {
    const file = await saveGuestFile(bytes);
    const takenAt = new Date().toISOString();
    await this.change({ picture: { file, caption, takenAt, uploadedPath: null } });
  }

  setOwner(owner: string): Promise<void> {
    return this.change({ owner });
  }

  has(item: GuestMood | GuestPicture): boolean {
    const { mood, picture } = this.entry;
    return 'clientId' in item ? mood?.clientId === item.clientId : picture?.file === item.file;
  }

  async setUploadedPath(picture: GuestPicture, uploadedPath: string | null): Promise<void> {
    if (this.has(picture)) await this.change({ picture: { ...picture, uploadedPath } });
  }

  /** Does nothing if something newer took its place. */
  async drop(item: GuestMood | GuestPicture | null): Promise<void> {
    if (!item || !this.has(item)) return;
    await this.change('clientId' in item ? { mood: null } : { picture: null });
  }

  async clear(): Promise<void> {
    if (this.entry !== EMPTY_ENTRY) await this.change(EMPTY_ENTRY);
  }

  private change(part: Partial<GuestEntry>): Promise<void> {
    const next = { ...this.entry, ...part };
    // An empty entry belongs to nobody, so the next guest starts clean.
    const entry = next.mood || next.picture ? next : EMPTY_ENTRY;
    const replaced = this.entry.picture?.file;
    this.set({ ...this.snapshot, entry });
    const written = this.writes.then(async () => {
      await writeEntry(entry);
      if (replaced && replaced !== entry.picture?.file) deleteFile(guestFileUri(replaced));
    });
    this.writes = written.catch(() => {});
    return written;
  }

  private set(snapshot: GuestSnapshot) {
    this.snapshot = snapshot;
    this.listeners.forEach((listener) => listener());
  }
}
