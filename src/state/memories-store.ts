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
  /** They asked for it to be loaded again, and that failed. */
  pullError: ErrorCode | null;
};

type Handlers = {
  onSessionEnded: () => void;
  /** Files the other person took away, or that were just deleted here. */
  onGone: (paths: string[]) => void;
  /** The heart or the to-dos may have changed with it. */
  onDeleted: () => void;
};

const NO_ERRORS = { loadError: null, moreError: null, pullError: null };
const EMPTY: MemoriesSnapshot = { entries: null, next: null, ...NO_ERRORS };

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
  /** How often something changed. */
  private news = 0;
  /** What is on older pages may be wrong too, so the next load starts over. */
  private isAllOld = false;
  /** Where the days here were counted. */
  private zone: string | null = null;
  private isWatched = false;
  private calls: Promise<unknown> = Promise.resolve();
  private isLoadingMore = false;
  private refreshing: Promise<unknown> | null = null;
  /** There is only an old status, so nothing is asked for by itself. */
  private isHeld = false;
  /** Where the first page ends, once the server has sent one. */
  private first: { next: string | null } | null = null;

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
      this.isAllOld = false;
      this.first = null;
      this.set(EMPTY);
    }
    const wasHeld = this.isHeld;
    this.isHeld = false;
    if (this.isWatched && (isOther || wasHeld)) void this.refresh();
  }

  /** Without internet, until the next `sync`. */
  hold = () => {
    this.isHeld = true;
  };

  /** What they saw last in this pair, or null. */
  showKept(page: MemoriesPage | null, pairedAt: string | null) {
    if (this.snapshot.entries) return;
    this.pairedAt = pairedAt;
    // The next answer takes the place of all of it.
    this.isAllOld = true;
    if (page) this.set({ entries: page.entries, next: page.next, loadError: null });
    else this.set({ loadError: 'network' });
  }

  /** The first page as the server would give it now. Null if it gave none. */
  firstPage(): { page: MemoriesPage; pairedAt: string | null } | null {
    const { first, pairedAt } = this;
    const { entries } = this.snapshot;
    if (!first || !entries || pairedAt === undefined) return null;
    const { next } = first;
    const ofFirst = entries.filter((entry) => next === null || memoryDay(entry) >= next);
    return { page: { entries: ofFirst, next, remove: [], gone: [] }, pairedAt };
  }

  /** While the page is in view, what is old is loaded at once. Gives a way to say it no longer is. */
  watch = (): (() => void) => {
    this.isWatched = true;
    this.refreshIfOld();
    return () => {
      this.isWatched = false;
    };
  };

  /**
   * Something is not as it was, so the page is loaded now, or when it comes into view. After
   * `isEverywhere` it can be on any day, so older pages are not trusted either.
   */
  markOld = (isEverywhere = false) => {
    this.news += 1;
    this.loadedAt = -Infinity;
    this.isAllOld ||= isEverywhere;
    if (this.isWatched) this.refreshIfOld();
  };

  /** For when the page comes into view. */
  refreshIfOld = () => {
    if (this.isHeld) return;
    const isElsewhere = this.zone !== null && this.zone !== api.timeZone();
    if (isElsewhere || Date.now() - this.loadedAt > FRESH_MS) void this.refresh();
  };

  refresh = (): Promise<unknown> => {
    if (this.snapshot.loadError) this.set({ loadError: null });
    if (this.refreshing) return this.refreshing;
    const refreshing = this.load(() => null).finally(() => {
      if (this.refreshing === refreshing) this.refreshing = null;
    });
    this.refreshing = refreshing;
    return refreshing;
  };

  /** Starts from the top, so that older pages are fresh too. The person asked, so it may fail aloud. */
  pull = async (): Promise<void> => {
    const { era } = this;
    this.isAllOld = true;
    this.set({ pullError: null });
    const pullError = await this.load(() => null);
    if (era === this.era) this.set({ pullError });
  };

  loadMore = async (): Promise<void> => {
    if (this.snapshot.next === null || this.isLoadingMore) return;
    this.isLoadingMore = true;
    const { era } = this;
    this.set({ moreError: null });
    // What waits before it may change where the next page starts.
    await this.load(() => this.snapshot.next ?? undefined);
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
      if (hasFile(kind)) this.handlers?.onGone([id]);
      this.handlers?.onDeleted();
      void api.removeFiles(reply.data.remove);
    }
    // Without a reply it may have worked all the same.
    const before = dayAfter(memoryDay(entry));
    let isDayHere = false;
    const reloaded = this.load(() => {
      const { next } = this.snapshot;
      isDayHere = next === null || before > next;
      return isDayHere ? before : undefined;
    }, true);
    if (reply.ok) return null;
    const failure = await reloaded;
    if (era !== this.era) return null;
    if (failure || !isDayHere || this.find(kind, id)) return reply.error;
    if (hasFile(kind)) this.handlers?.onGone([id]);
    this.handlers?.onDeleted();
    return null;
  };

  /** For a proof, the page of its goal. */
  find = (kind: DeletableKind, id: string): Memory | null =>
    findMemory(this.snapshot.entries, kind, id);

  /** One at a time. Null when the person or the pair changed while it waited its turn. */
  private inTurn<Result>(work: () => Promise<Result>): Promise<Result | null> {
    const { era } = this;
    const done = this.calls.then(() => (era === this.era ? work() : null));
    this.calls = done;
    return done;
  }

  /**
   * `getBefore` is asked when its turn comes. It gives a day, null for the newest, or undefined when
   * there is nothing to load any more. `isExact` when only that day will do. Gives the reason when it
   * failed.
   */
  private load(
    getBefore: () => string | null | undefined,
    isExact = false
  ): Promise<ErrorCode | null> {
    return this.inTurn(async () => {
      const { era, news } = this;
      const zone = api.timeZone();
      // In another time zone everything can be on another day.
      if (this.zone !== null && this.zone !== zone) this.isAllOld = true;
      const isStartingOver = this.isAllOld && !isExact;
      const before = isStartingOver ? null : getBefore();
      if (before === undefined) return null;
      const reply = await api.getMemories(zone, before);
      if (era !== this.era || !this.handlers) return null;
      if (!reply.ok) {
        this.fail(reply.error, before);
        return reply.error;
      }
      const { entries, next, gone, remove } = reply.data;
      const page = isStartingOver
        ? { entries, next }
        : joinPages(this.snapshot, before, reply.data);
      if (isStartingOver || this.zone === null) this.zone = zone;
      if (before === null) this.first = { next };
      this.set({ entries: without(page.entries ?? [], gone), next: page.next, ...NO_ERRORS });
      if (before !== null) return null;
      this.handlers.onGone(gone);
      void api.removeFiles(remove);
      if (news === this.news) {
        this.isAllOld = false;
        this.loadedAt = Date.now();
      } else if (this.isWatched) {
        // Something was made while this was on its way.
        void this.load(() => null);
      }
      return null;
    });
  }

  private fail(error: ErrorCode, before: string | null) {
    if (error === 'not_signed_in') this.handlers?.onSessionEnded();
    else if (!this.snapshot.entries) this.set({ loadError: error });
    else if (before !== null && before === this.snapshot.next) this.set({ moreError: error });
  }

  private takeAway(kind: DeletableKind, id: string) {
    const entries = (this.snapshot.entries ?? []).flatMap((entry): Memory[] => {
      return entry.kind === kind && entry.id === id ? [] : [entry];
    });
    this.set({ entries: hasFile(kind) ? without(entries, [id]) : entries });
  }

  private set(part: Partial<MemoriesSnapshot>) {
    this.snapshot = { ...this.snapshot, ...part };
    this.listeners.forEach((listener) => listener());
  }
}

const hasFile = (kind: DeletableKind) => kind === 'picture' || kind === 'proof';

/** The same page when these files are gone. */
function without(entries: Memory[], files: string[]): Memory[] {
  if (files.length === 0) return entries;
  return entries.flatMap((entry): Memory[] => {
    if (entry.kind === 'picture' && files.includes(entry.id)) return [];
    if (entry.kind !== 'goal') return [entry];
    return [{ ...entry, pictures: entry.pictures.filter((path) => !files.includes(path)) }];
  });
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
