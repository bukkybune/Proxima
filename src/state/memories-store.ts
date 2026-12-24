import { dayAfter } from '@/lib/dates';
import * as api from '@/lib/memories';
import { memoryDay } from '@/lib/memory-rows';
import type { DeletableKind, MemoriesPage, Memory } from '@/types/memories';
import type { ErrorCode } from '@/types/pairing';

type MemoriesSnapshot = {
  /** Newest first. Null until the first page is here. */
  entries: Memory[] | null;
  /** Where the next page starts, or null at the end. */
  next: string | null;
  /** Set only when there is nothing to show because the first load failed. */
  loadError: ErrorCode | null;
  /** The next page could not be loaded. */
  moreError: ErrorCode | null;
};

type Handlers = {
  onSessionEnded: () => void;
  /** Files the other person took away, or that were just deleted here. */
  onGone: (paths: string[]) => void;
  /** The heart or the to-dos may have changed with it. */
  onDeleted: () => void;
};

const EMPTY: MemoriesSnapshot = { entries: null, next: null, loadError: null, moreError: null };

/** What is newer than this is not asked for again when the page comes into view. */
const FRESH_MS = 30_000;

/** One signed-in person's scrapbook. A different person gets a new store. */
export class MemoriesStore {
  private snapshot = EMPTY;
  private listeners = new Set<() => void>();
  private handlers: Handlers | null = null;
  /** The pair these are about. Undefined until the first status. */
  private pairedAt: string | null | undefined;
  /** Goes up when an answer that is on its way is about someone else. */
  private era = 0;
  private loadedAt = -Infinity;
  /** How often something new was made. */
  private news = 0;
  private calls: Promise<unknown> = Promise.resolve();
  private isLoadingMore = false;
  private refreshing: Promise<void> | null = null;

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

  /** Call after every status. Another pair starts with an empty page. */
  sync(pairedAt: string | null) {
    const isOther = this.pairedAt !== undefined && this.pairedAt !== pairedAt;
    this.pairedAt = pairedAt;
    if (isOther) {
      this.era += 1;
      this.loadedAt = -Infinity;
      this.refreshing = null;
      this.isLoadingMore = false;
      this.set(EMPTY);
    }
  }

  /** Something new was made, so the page is loaded the next time it comes into view. */
  markOld = () => {
    this.news += 1;
    this.loadedAt = -Infinity;
  };

  /** For when the page comes into view. */
  refreshIfOld = () => {
    if (Date.now() - this.loadedAt > FRESH_MS) void this.refresh();
  };

  refresh = (): Promise<void> => {
    if (this.snapshot.loadError) this.set({ loadError: null });
    if (this.refreshing) return this.refreshing;
    const refreshing = this.load(null).finally(() => {
      if (this.refreshing === refreshing) this.refreshing = null;
    });
    this.refreshing = refreshing;
    return refreshing;
  };

  /** Starts from the top again, so that older pages are fresh too. */
  startOver = (): Promise<void> => this.load(null, true);

  loadMore = async (): Promise<void> => {
    const { next } = this.snapshot;
    if (next === null || this.isLoadingMore) return;
    this.isLoadingMore = true;
    const { era } = this;
    this.set({ moreError: null });
    await this.load(next);
    if (era === this.era) this.isLoadingMore = false;
  };

  /** What is deleted leaves the page. An error stays until the page says otherwise. */
  remove = async (kind: DeletableKind, id: string): Promise<ErrorCode | null> => {
    const { era } = this;
    const entry = this.find(kind, id);
    if (!entry) return null;
    const reply = await this.inTurn(() => api.deleteMemory(kind, id));
    if (era !== this.era || !reply) return null;
    if (!reply.ok && reply.error === 'not_signed_in') {
      this.handlers?.onSessionEnded();
      return reply.error;
    }
    if (reply.ok) {
      this.takeAway(kind, id);
      if (kind !== 'mood') this.handlers?.onGone([id]);
      this.handlers?.onDeleted();
      void api.removeFiles(reply.data.remove);
    }
    // Without a reply it may have worked all the same.
    const reloaded = this.load(dayAfter(memoryDay(entry)));
    if (reply.ok) return null;
    await reloaded;
    if (era !== this.era || this.find(kind, id)) return reply.error;
    if (kind !== 'mood') this.handlers?.onGone([id]);
    this.handlers?.onDeleted();
    return null;
  };

  /** For a proof, the page of its goal. */
  find = (kind: DeletableKind, id: string): Memory | null =>
    findMemory(this.snapshot.entries, kind, id);

  /** One at a time. Null when the person or the pair changed while it waited its turn. */
  private inTurn<Result>(request: () => Promise<Result>): Promise<Result | null> {
    const { era } = this;
    const done = this.calls.then(() => (era === this.era ? request() : null));
    this.calls = done;
    return done;
  }

  /** `before` is a day, or null for the newest. */
  private async load(before: string | null, isStartingOver = false): Promise<void> {
    const { era } = this;
    let { news } = this;
    const reply = await this.inTurn(() => {
      news = this.news;
      return api.getMemories(before);
    });
    if (!reply || era !== this.era || !this.handlers) return;
    if (reply.ok) {
      this.set({
        ...(isStartingOver
          ? { entries: reply.data.entries, next: reply.data.next }
          : joinPages(this.snapshot, before, reply.data)),
        loadError: null,
        moreError: null,
      });
      if (before !== null) return;
      if (news === this.news) this.loadedAt = Date.now();
      this.handlers.onGone(reply.data.gone);
      void api.removeFiles(reply.data.remove);
    } else if (reply.error === 'not_signed_in') {
      this.handlers.onSessionEnded();
    } else if (!this.snapshot.entries) {
      this.set({ loadError: reply.error });
    } else if (before !== null && before === this.snapshot.next) {
      this.set({ moreError: reply.error });
    }
  }

  private takeAway(kind: DeletableKind, id: string) {
    const entries = (this.snapshot.entries ?? []).flatMap((entry): Memory[] => {
      if (kind === 'proof' && entry.kind === 'goal') {
        return [{ ...entry, pictures: entry.pictures.filter((path) => path !== id) }];
      }
      return entry.kind === kind && entry.id === id ? [] : [entry];
    });
    this.set({ entries });
  }

  private set(part: Partial<MemoriesSnapshot>) {
    this.snapshot = { ...this.snapshot, ...part };
    this.listeners.forEach((listener) => listener());
  }
}

export function findMemory(
  entries: Memory[] | null,
  kind: DeletableKind,
  id: string
): Memory | null {
  const isIt = (entry: Memory) =>
    kind === 'proof'
      ? entry.kind === 'goal' && entry.pictures.includes(id)
      : entry.kind === kind && entry.id === id;
  return entries?.find(isIt) ?? null;
}

type Held = Pick<MemoriesSnapshot, 'entries' | 'next'>;

/**
 * Puts a page in place of the same days here. It holds whole days: all before `before`, down to its
 * own `next`.
 */
export function joinPages(held: Held, before: string | null, page: MemoriesPage): Held {
  const all = held.entries ?? [];
  const newer = before === null ? [] : all.filter((entry) => memoryDay(entry) >= before);
  const { next } = page;
  const older = next === null ? [] : all.filter((entry) => memoryDay(entry) < next);
  // After days away, there may be days between this page and what is here that nobody has asked for.
  const hasGap = before === null && all.length > 0 && next !== null && next > memoryDay(all[0]);
  if (hasGap || older.length === 0) return { entries: [...newer, ...page.entries], next };
  return { entries: [...newer, ...page.entries, ...older], next: held.next };
}
