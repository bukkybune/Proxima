import { deleteSeen, readSeen, writeSeen } from '@/lib/picture-files';
import { isStatus } from '@/lib/pairing';
import { isObject, isTextOrNull } from '@/lib/rpc';
import { open, seal } from '@/lib/secure-session';
import type { Seen, SeenKind } from '@/types/join';
import type { PairingStatus } from '@/types/pairing';

const WRITE_AFTER_MS = 1_000;

type Noted = { data: unknown; at: number };

/**
 * Keeps what one person saw last, encrypted, for when the app opens without internet. Only about the
 * pair that the last answer about them named. Another person gets a new one.
 */
export class SeenKeeper {
  private isOver = true;
  /** Undefined until the server has said it. */
  private pairedAt: string | null | undefined;
  /** Goes up when what is noted or on its way to the disk is about someone else. */
  private era = 0;
  private noted = new Map<SeenKind, Noted>();
  private written = new Map<SeenKind, string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private work: Promise<unknown> = Promise.resolve();

  constructor(private userId: string | null) {}

  start() {
    this.isOver = false;
    return () => {
      this.isOver = true;
      this.forget();
    };
  }

  /** Null for anything odd: broken, old, or about someone else. */
  async read<Data>(
    kind: SeenKind,
    isData: (value: unknown) => value is Data
  ): Promise<Seen<Data> | null> {
    try {
      const sealed = this.userId && readSeen(this.userId, kind);
      const text = sealed ? await open(sealed) : null;
      const seen: unknown = text && JSON.parse(text);
      const isIt =
        isObject(seen) &&
        seen.version === 1 &&
        seen.user_id === this.userId &&
        seen.kind === kind &&
        isTextOrNull(seen.paired_at) &&
        Number.isFinite(seen.at) &&
        isData(seen.data);
      return isIt ? (seen as Seen<Data>) : null;
    } catch {
      return null;
    }
  }

  /** Call with every status from the server, before the others hear of it. */
  noteStatus(status: PairingStatus) {
    const pairedAt = status.pair?.paired_at ?? null;
    if (pairedAt !== this.pairedAt) {
      const isFirst = this.pairedAt === undefined;
      this.forget();
      this.pairedAt = pairedAt;
      if (isFirst) void this.inTurn(() => this.deleteOthers());
      else if (this.userId) deleteSeen(this.userId);
    }
    this.note('status', status, pairedAt);
  }

  /** Call with what the server sent, and the pair it was asked for in. */
  note(kind: SeenKind, data: unknown, pairedAt: string | null) {
    if (this.isOver || pairedAt !== this.pairedAt) return;
    this.noted.set(kind, { data, at: Date.now() });
    this.timer ??= setTimeout(() => {
      this.timer = null;
      void this.write();
    }, WRITE_AFTER_MS);
  }

  /** When the app is left, because it may be closed there. It also saves when the last answer came. */
  flush = (): Promise<void> => {
    this.written.delete('status');
    if (!this.userId) return Promise.resolve();
    // The phone may have emptied the folder.
    for (const kind of this.written.keys()) {
      if (readSeen(this.userId, kind) === null) this.written.delete(kind);
    }
    return this.write();
  };

  private write(): Promise<void> {
    return this.inTurn(async () => {
      for (const [kind, { data, at }] of [...this.noted]) {
        const { userId, pairedAt, era } = this;
        const text = JSON.stringify(data);
        if (!userId || this.isOver || this.written.get(kind) === text) continue;
        const sealed = await seal(
          JSON.stringify({ version: 1, user_id: userId, kind, paired_at: pairedAt, at, data })
        );
        // They may have left, or the pair may have ended, while it was locked.
        if (this.isOver || era !== this.era) return;
        writeSeen(userId, kind, sealed);
        this.written.set(kind, text);
      }
    });
  }

  /** At the first answer since the app was opened: the pair may have ended while it was closed. */
  private async deleteOthers() {
    const seen = await this.read('status', isStatus);
    if (!this.isOver && this.userId && seen?.paired_at !== this.pairedAt) deleteSeen(this.userId);
  }

  private forget() {
    this.era += 1;
    this.noted.clear();
    this.written.clear();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** One at a time. Without it the app only opens as it did before. */
  private inTurn(work: () => Promise<void>): Promise<void> {
    const done = this.work.then(work).catch(() => {});
    this.work = done;
    return done;
  }
}
