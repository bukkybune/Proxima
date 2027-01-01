import { parseTimestamp } from '@/lib/dates';
import * as api from '@/lib/notes';
import type { NewNote, NotesReply } from '@/lib/notes';
import type { Envelope, Note, NotesPage } from '@/types/notes';
import type { ErrorCode, PairingStatus } from '@/types/pairing';

type Item = Note | Envelope;

type NotesSnapshot = {
  /** Newest first. Null until the first page is here. */
  notes: Item[] | null;
  /** Envelopes that can be opened. */
  ready: Note[];
  /** Those that were opened on this visit. They stay on top until the person leaves the page. */
  opened: Note[];
  /** Where the next page starts, or null at the end. */
  next: string | null;
  /** Set only when there is nothing to show because the first load failed. */
  loadError: ErrorCode | null;
  /** The next page could not be loaded. */
  moreError: ErrorCode | null;
  /** They asked for it to be loaded again, and that failed. */
  pullError: ErrorCode | null;
  /** The status that was here when the first page came. It says nothing newer than the page. */
  statusThen: PairingStatus | null;
  /** Goes up with each note that was sent. */
  sent: number;
};

type Handlers = {
  onSessionEnded: () => void;
  /** The status is not true any more. */
  onOutOfDate: () => void;
};

const NO_ERRORS = { loadError: null, moreError: null, pullError: null };
const EMPTY: NotesSnapshot = {
  notes: null,
  ready: [],
  opened: [],
  next: null,
  ...NO_ERRORS,
  statusThen: null,
  sent: 0,
};

/** One signed-in person's notes. A different person gets a new store. */
export class NotesStore {
  private snapshot = EMPTY;
  private listeners = new Set<() => void>();
  private handlers: Handlers | null = null;
  private status: PairingStatus | null = null;
  /** Of the first page. */
  private version: string | null = null;
  /** Older pages may still have what was deleted, whatever the version says. */
  private isStale = false;
  /** Goes up when an answer that is on its way is about someone else. */
  private era = 0;
  private calls: Promise<unknown> = Promise.resolve();
  private isWatched = false;
  private isLoading = false;
  private isLoadingMore = false;
  /** There is only an old status, so nothing is asked for by itself. */
  private isHeld = false;
  /** What is here is from the last time the app was open. */
  private isKept = false;
  /** As the server sent it, without the words of what was not opened yet. */
  private first: NotesPage | null = null;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  start(handlers: Handlers) {
    this.handlers = handlers;
    return () => {
      this.handlers = null;
      this.era += 1;
    };
  }

  /** Call with every status. The first page is only loaded while it is in view. */
  sync(status: PairingStatus) {
    const before = this.status;
    const wasHeld = this.isHeld;
    this.isHeld = false;
    this.status = status;
    if (before && before.pair?.paired_at !== status.pair?.paired_at) {
      this.era += 1;
      this.version = null;
      this.isStale = false;
      this.isLoading = false;
      this.isLoadingMore = false;
      this.isKept = false;
      this.first = null;
      this.set(EMPTY);
      if (this.isWatched) void this.load();
    } else if (
      this.isWatched &&
      (wasHeld ||
        (this.version !== null && (this.isStale || this.version !== status.notes_version)))
    ) {
      void this.load();
    }
  }

  /** Without internet, until the next `sync`. Asking for notes would say that they saw them. */
  hold = () => {
    this.isHeld = true;
  };

  /** What they saw last in the pair of this status, or null. */
  showKept(page: NotesPage | null, status: PairingStatus) {
    if (this.snapshot.notes) return;
    this.status = status;
    this.isKept = page !== null;
    if (page) this.set({ notes: page.notes, next: page.next, loadError: null });
    else this.set({ loadError: 'network' });
  }

  /** The first page, and the pair it is about. Null if the server has sent none. */
  firstPage(): { page: NotesPage; pairedAt: string | null } | null {
    const { first, status } = this;
    return first && status && { page: first, pairedAt: status.pair?.paired_at ?? null };
  }

  /** While the page is in view. Gives a way to say it no longer is. */
  watch = (): (() => void) => {
    this.isWatched = true;
    const { status } = this;
    const isNewer = status !== null && status !== this.snapshot.statusThen;
    const hasNews = isNewer && (status.notes_new || status.notes_version !== this.version);
    if (!this.isHeld && (this.version === null || this.isStale || hasNews)) void this.load();
    return () => {
      this.isWatched = false;
    };
  };

  /** They looked at something else. What they opened goes to its place among the others. */
  leave = () => {
    if (this.snapshot.opened.length > 0) this.set({ opened: [] });
  };

  /** Loads the first page, unless that is about to happen. */
  load = async (): Promise<void> => {
    if (this.snapshot.loadError) this.set({ loadError: null });
    if (this.isLoading) return;
    this.isLoading = true;
    const { era } = this;
    await this.inTurn(async () => {
      this.isLoading = false;
      // Loading it says that they saw it.
      if (!this.isWatched) return;
      const reply = await api.getNotes(null);
      if (era !== this.era || !this.handlers) return;
      if (reply.ok) {
        this.takeFirst(reply.data);
        await this.checkOlder(reply.data.next);
      } else if (reply.error === 'not_signed_in') this.handlers.onSessionEnded();
      else if (!this.snapshot.notes) this.set({ loadError: reply.error });
    });
  };

  /** Starts from the top. The person asked, so it may fail aloud. */
  pull = async (): Promise<void> => {
    this.set({ pullError: null });
    await this.inTurn(async () => {
      const { era } = this;
      const reply = await api.getNotes(null);
      if (era !== this.era || !this.handlers) return;
      if (reply.ok) {
        this.set({ notes: null, next: null });
        this.takeFirst(reply.data);
        this.isStale = false;
      } else if (reply.error === 'not_signed_in') this.handlers.onSessionEnded();
      else this.set({ pullError: reply.error });
    });
  };

  loadMore = async (): Promise<void> => {
    if (this.snapshot.next === null || this.isLoadingMore) return;
    this.isLoadingMore = true;
    const { era } = this;
    this.set({ moreError: null });
    await this.inTurn(async () => {
      // What waited before it may have changed where the next page starts.
      const { next } = this.snapshot;
      if (next === null) return;
      const reply = await this.loadAfter(next);
      if (reply && !reply.ok) this.set({ moreError: reply.error });
    });
    if (era === this.era) this.isLoadingMore = false;
  };

  add = async (note: NewNote): Promise<ErrorCode | null> => {
    const error = await this.change(() => api.addNote(note));
    if (!error) this.set({ sent: this.snapshot.sent + 1 });
    return error;
  };

  /** Shows its words at once, because they are already here. */
  open = async (id: string): Promise<void> => {
    const note = this.snapshot.ready.find((one) => one.id === id);
    if (!note || this.snapshot.opened.some((one) => one.id === id)) return;
    this.set({ opened: [...this.snapshot.opened, note] });
    // If it fails, the envelope is there again the next time.
    await this.change(() => api.openNote(id));
  };

  /** One that is not there any more counts as deleted. */
  remove = async (id: string): Promise<ErrorCode | null> => {
    const error = await this.change(() => api.deleteNote(id));
    if (!error) this.set({ notes: this.snapshot.notes?.filter((one) => one.id !== id) ?? null });
    return error;
  };

  /** Every change answers with a fresh first page. */
  private async change(request: () => Promise<NotesReply>): Promise<ErrorCode | null> {
    const result = await this.inTurn(async (): Promise<{ error: ErrorCode | null }> => {
      const { era } = this;
      const reply = await request();
      if (!this.handlers) return { error: null };
      if (reply.ok) {
        if (era === this.era) {
          this.takeFirst(reply.data);
          void this.inTurn(() => this.checkOlder(reply.data.next));
        }
        return { error: null };
      }
      if (reply.error === 'not_signed_in') this.handlers.onSessionEnded();
      // It may have worked, or the pair is another one now.
      if (['network', 'not_paired', 'changed'].includes(reply.error)) this.handlers.onOutOfDate();
      return { error: reply.error };
    });
    // Asked for in a pair that has ended since.
    return result ? result.error : 'changed';
  }

  /** One at a time. Null when the person or the pair changed while it waited its turn. */
  private inTurn<Result>(work: () => Promise<Result>): Promise<Result | null> {
    const { era } = this;
    const done = this.calls.then(() => (era === this.era ? work() : null));
    this.calls = done.catch(() => {});
    return done;
  }

  private takeFirst(page: NotesPage) {
    const { status } = this;
    this.version = page.version;
    this.first = { ...page, ready: [] };
    const held = this.isKept ? { notes: null, next: null } : this.snapshot;
    this.isKept = false;
    this.set({
      ...joinNotes(held, null, page),
      ready: page.ready,
      statusThen: status,
      ...NO_ERRORS,
    });
    this.dropDeleted();
    // Now they saw what the status calls new.
    if (status?.notes_new) this.handlers?.onOutOfDate();
  }

  /** Null when nobody is waiting for it any more. */
  private async loadAfter(after: string): Promise<NotesReply | null> {
    const { era } = this;
    const reply = await api.getNotes(after);
    if (era !== this.era || !this.handlers) return null;
    if (reply.ok) this.set(joinNotes(this.snapshot, after, reply.data));
    else if (reply.error === 'not_signed_in') this.handlers.onSessionEnded();
    return reply;
  }

  /**
   * What was deleted on older pages is not in an answer about the first. So those that are here are
   * asked for again, from the end of the first page on. If that fails, the next status tries again.
   */
  private async checkOlder(from: string | null) {
    let after = from;
    this.isStale = after !== null && after !== this.snapshot.next;
    while (after !== null && after !== this.snapshot.next) {
      const reply = await this.loadAfter(after);
      // An answer that leads nowhere new would be asked for forever.
      if (!reply?.ok || reply.data.next === after) return;
      after = reply.data.next;
    }
    this.isStale = false;
    this.dropDeleted();
  }

  /** What was opened on this visit goes too, when it is not in its place any more. */
  private dropDeleted() {
    const { notes, ready, next, opened } = this.snapshot;
    if (opened.length === 0 || !notes) return;
    const here = new Set([...ready, ...notes].map(({ id }) => id));
    const last = notes.findLast((one) => one.kind === 'note');
    const left = opened.filter(
      (one) => here.has(one.id) || (next !== null && (!last || isAbove(last, one)))
    );
    if (left.length < opened.length) this.set({ opened: left });
  }

  private set(part: Partial<NotesSnapshot>) {
    this.snapshot = { ...this.snapshot, ...part };
    this.listeners.forEach((listener) => listener());
  }
}

/** On the page, as the server orders it. */
function isAbove(one: Note, other: Note): boolean {
  // One that was sealed is at its opening day.
  const placeOf = ({ at, opens_at, waiting }: Note) =>
    parseTimestamp(opens_at !== null && !waiting ? opens_at : at);
  const difference = placeOf(one) - placeOf(other);
  return difference === 0 ? one.id > other.id : difference > 0;
}

type Held = Pick<NotesSnapshot, 'notes' | 'next'>;

/**
 * Puts a page in place of the same stretch here: from after `after`, down to its own `next`. What is
 * older stays under it. Notes can move up, so nothing is there twice.
 */
export function joinNotes(held: Held, after: string | null, page: NotesPage): Held {
  const all = held.notes ?? [];
  const start = after === null ? 0 : all.findIndex((one) => one.id === after) + 1;
  // It is about a place that is not here any more.
  if (after !== null && start === 0) return held;
  const end = page.next === null ? -1 : all.findIndex((one) => one.id === page.next);
  // Without the end of this page, nobody knows what is between it and what is older.
  const older = end < 0 ? [] : all.slice(end + 1);
  const seen = new Set<string>();
  const notes = [...all.slice(0, start), ...page.notes, ...older].filter(({ id }) => {
    const isFirst = !seen.has(id);
    seen.add(id);
    return isFirst;
  });
  return { notes, next: older.length > 0 ? held.next : page.next };
}
