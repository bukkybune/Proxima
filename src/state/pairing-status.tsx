import { useFocusEffect, usePathname } from 'expo-router';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';

import {
  createInvite,
  finishPicture,
  getMyStatus,
  isStatus,
  redeemInvite,
  removeCountdown,
  removePhone,
  removePlace,
  removeSince,
  saveCountdown,
  savePhone,
  savePlace,
  saveSince,
  saveTimeZone,
  seeNudges,
  sendNudge,
  setMood,
  startPicture,
  unpair,
  type PairingResponse,
} from '@/lib/pairing';
import type { Square } from '@/lib/place';
import type { Reply } from '@/lib/rpc';
import type { NudgeKind, Nudges } from '@/types/nudges';
import { isForeground, useForeground } from '@/state/foreground';
import { SeenKeeper } from '@/state/seen-keeper';
import { LATE_MS, useSession } from '@/state/session';
import type { ErrorCode, PairingStatus } from '@/types/pairing';

type Snapshot = {
  status: PairingStatus | null;
  /** When the server sent it, by this phone's clock. */
  statusAt: number | null;
  /** It may not be true any more: the last try to ask did not get through. */
  isOld: boolean;
  /** It is from the last time the app was open. Nothing may be sent or changed because of it. */
  isKept: boolean;
  /** Set only when there is no status to show because the first load failed. */
  loadError: ErrorCode | null;
  /** Chosen on this phone and not answered by the server yet. */
  pendingMood: NewMood | null;
  /** A change got no reply, so it may have worked, and no status has arrived since. */
  isUncertain: boolean;
  /** For each nudge, the `sent` time whose minute is over, though the status may still have it. */
  overNudges: Partial<Record<NudgeKind, string>>;
};

export type NewMood = { clientId: string; emoji: string; words: string | null };

const EMPTY: Snapshot = {
  status: null,
  statusAt: null,
  isOld: false,
  isKept: false,
  loadError: null,
  pendingMood: null,
  isUncertain: false,
  overNudges: {},
};

/** After these the last status may be wrong. With `network` the change may have worked. */
const MAY_BE_OUT_OF_DATE: ErrorCode[] = ['already_paired', 'not_paired', 'network'];

const JUST_NOW_MS = 2_000;

/** A nudge can be sent again after a minute. A little more, so that the server surely agrees. */
const NUDGE_AGAIN_MS = 61_000;

/** One signed-in person's status. A different person gets a new store, so nothing carries over. */
export class PairingStore {
  private snapshot = EMPTY;
  private listeners = new Set<() => void>();
  private started = false;
  private onSessionEnded = () => {};
  private loading: Promise<void> | null = null;
  private changes: Promise<unknown> = Promise.resolve();
  private uploads: Promise<unknown> = Promise.resolve();
  private changesPending = 0;
  private changeCount = 0;
  private loadAfterChange = false;
  private answeredAt = 0;
  private nudgeTimers = new Map<NudgeKind, { sentAt: string; timer: ReturnType<typeof setTimeout> }>();
  private lateTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private seen: SeenKeeper) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  /** `isLate` when they have waited long enough already. */
  start = (onSessionEnded: () => void, isLate = false) => {
    this.started = true;
    this.onSessionEnded = onSessionEnded;
    void this.load();
    if (isLate) void this.showKept();
    else this.lateTimer = setTimeout(() => void this.showKept(), LATE_MS);
    return () => {
      this.started = false;
      clearTimeout(this.lateTimer);
      this.nudgeTimers.forEach(({ timer }) => clearTimeout(timer));
      this.nudgeTimers.clear();
    };
  };

  /** Asks for the status, or joins the call that is already running. */
  load = (): Promise<void> => {
    if (this.changesPending > 0) {
      this.loadAfterChange = true;
      return Promise.resolve();
    }
    this.loading ??= this.runLoad().finally(() => {
      this.loading = null;
    });
    return this.loading;
  };

  /** After something changed elsewhere. An answer that is on its way was asked for before that. */
  loadNew = async (): Promise<void> => {
    this.changeCount += 1;
    await this.changes;
    await this.loadFresh();
  };

  /** Asks again, unless the last answer has only just arrived. */
  refresh = () => {
    if (this.snapshot.status && Date.now() - this.answeredAt > JUST_NOW_MS) void this.load();
  };

  retry = (): Promise<void> => {
    this.set({ ...this.snapshot, loadError: null });
    return this.load();
  };

  create = () => this.change(createInvite);
  redeem = (code: string) => this.change(() => redeemInvite(code));
  unpair = () => this.change(unpair);

  /** Shows the mood at once, and takes it back if it could not be saved. */
  setMood = (mood: NewMood): Promise<ErrorCode | null> => {
    this.set({ ...this.snapshot, pendingMood: mood });
    // If several are waiting, only the last is sent.
    return this.sendMood(mood, () => this.snapshot.pendingMood === mood);
  };

  /** `isWanted` is asked when the mood's turn comes. If not, nothing is sent. */
  sendMood = (mood: NewMood, isWanted: () => boolean): Promise<ErrorCode | null> =>
    this.change(
      async () => (isWanted() ? setMood(mood.clientId, mood.emoji, mood.words) : null),
      mood
    );

  /** Does not hold up polling, because the status stays the same. */
  startPicture = async (): Promise<Reply<{ path: string }>> => {
    const reply = await startPicture();
    if (!reply.ok && reply.error === 'not_signed_in' && this.started) this.onSessionEnded();
    return reply;
  };

  /** `onShown` runs before the new status is on screen. */
  finishPicture = (
    path: string,
    caption: string | null,
    isWanted: () => boolean,
    onShown: () => Promise<unknown>
  ): Promise<ErrorCode | null> =>
    this.change(async () => {
      if (!isWanted()) return null;
      const reply = await finishPicture(path, caption);
      // Without the copy, the picture is downloaded like any other.
      if (reply.ok && this.started) await onShown().catch(() => {});
      return reply;
    });

  /** Only for the pair it was meant for, or it stays on the phone. */
  saveTimeZone = (zone: string, pairedAt: string) =>
    this.change(async () => (this.isPairedAt(pairedAt) ? saveTimeZone(zone) : null));

  /** `isWanted` is asked when its turn comes. If not, or if the pair has ended by then, nothing is sent. */
  savePlace = (square: Square, pairedAt: string, isWanted: () => boolean) =>
    this.changeSeen(async () =>
      this.isPairedAt(pairedAt) && isWanted() ? savePlace(square, pairedAt) : null
    );
  removePlace = () => this.change(removePlace);

  saveCountdown = (words: string, day: string, seen: string | null, pairedAt: string) =>
    this.changeSeen(() => saveCountdown(words, day, seen, pairedAt));
  removeCountdown = (seen: string) => this.changeSeen(() => removeCountdown(seen));

  saveSince = (words: string, day: string, seen: string | null, pairedAt: string) =>
    this.changeSeen(() => saveSince(words, day, seen, pairedAt));
  removeSince = (seen: string) => this.changeSeen(() => removeSince(seen));

  /** Nothing is sent when it was meant for a pair that has ended by its turn. */
  sendNudge = async (
    id: string,
    kind: NudgeKind,
    pairedAt: string
  ): Promise<ErrorCode | null> => {
    const request = async () =>
      this.isPairedAt(pairedAt) ? sendNudge(id, kind, pairedAt) : null;
    const error = await this.changeSeen(request);
    // Sent from another phone, so this one did not know.
    if (error === 'nudge_limit') await this.loadFresh();
    return error;
  };
  seeNudges = (until: string) => this.change(() => seeNudges(until));

  savePhone = (token: string) => this.change(() => savePhone(token));
  removePhone = (token: string) => this.change(() => removePhone(token));

  uploadInTurn = <Result,>(upload: () => Promise<Result>): Promise<Result> => {
    const done = this.uploads.then(upload);
    this.uploads = done.catch(() => {});
    return done;
  };

  isRunning = () => this.started;

  private isPairedAt = (pairedAt: string) =>
    this.snapshot.status?.pair?.paired_at === pairedAt;

  private async runLoad() {
    const sentAt = this.changeCount;
    const result = await getMyStatus();
    const isOffline = !result.ok && result.error === 'network';
    if (isOffline) await this.showKept();
    if (sentAt !== this.changeCount) return;
    this.apply(result);
    if (isOffline && this.snapshot.status && !this.snapshot.isOld) this.set({ ...this.snapshot, isOld: true });
  }

  /** What they saw last, for as long as there is nothing else. */
  private async showKept() {
    if (!this.started || this.snapshot.status) return;
    const kept = await this.seen.read('status', isStatus);
    if (!kept || !this.started || this.snapshot.status) return;
    const { data: status, at: statusAt } = kept;
    this.set({
      ...this.snapshot,
      status,
      statusAt,
      isOld: true,
      isKept: true,
      loadError: null,
      // Their minute is long over.
      overNudges: withoutNulls(status.pair?.nudges.sent),
    });
  }

  /**
   * Changes run one at a time, so an older answer can never replace a newer one. A request that
   * returns null was not needed any more. `mood` is shown until its own answer arrives.
   */
  private change(
    request: () => Promise<PairingResponse | null>,
    mood?: NewMood
  ): Promise<ErrorCode | null> {
    this.changeCount += 1;
    this.changesPending += 1;
    const done = this.changes.then(async () => {
      // The session that asked for this may have ended while it waited its turn.
      if (!this.started) return null;
      const result = await request();
      this.changesPending -= 1;
      if (result) this.apply(result, mood);
      if (result && !result.ok && result.error === 'network') {
        this.set({ ...this.snapshot, isUncertain: true });
      }
      const error = result && !result.ok ? result.error : null;
      const outOfDate = error !== null && MAY_BE_OUT_OF_DATE.includes(error);
      if (!result?.ok && (this.loadAfterChange || outOfDate)) void this.loadFresh();
      if (this.changesPending === 0) this.loadAfterChange = false;
      return error;
    });
    this.changes = done;
    return done;
  }

  /** Refused because something else was there by then. Once this is done, the status has that. */
  private async changeSeen(
    request: () => Promise<PairingResponse | null>
  ): Promise<ErrorCode | null> {
    const error = await this.change(request);
    if (error === 'changed') await this.loadFresh();
    return error;
  }

  /** Waits out a call sent before the change, because its answer will be thrown away. */
  private async loadFresh() {
    if (this.loading) await this.loading;
    await this.load();
  }

  private apply(result: PairingResponse, answered?: NewMood) {
    if (!this.started) return;
    clearTimeout(this.lateTimer);
    const { status, pendingMood, isUncertain } = this.snapshot;
    const stillPending = pendingMood === answered ? null : pendingMood;
    if (result.ok) {
      this.answeredAt = Date.now();
      this.timeNudges(result.data);
      this.seen.noteStatus(result.data);
      this.set({
        ...this.snapshot,
        status: result.data,
        statusAt: this.answeredAt,
        isOld: false,
        isKept: false,
        loadError: null,
        pendingMood: stillPending,
        isUncertain: false,
      });
    } else if (result.error === 'not_signed_in') {
      this.onSessionEnded();
    } else {
      this.set({
        ...this.snapshot,
        status,
        loadError: status ? null : result.error,
        pendingMood: stillPending,
        isUncertain,
      });
    }
  }

  /** Counts from when the answer came, because the phone's clock may be wrong. */
  private timeNudges({ pair }: PairingStatus) {
    for (const kind of ['thinking', 'did_it'] as const) {
      const sentAt = pair?.nudges.sent[kind];
      const last = this.nudgeTimers.get(kind);
      if (!sentAt || last?.sentAt === sentAt) continue;
      clearTimeout(last?.timer);
      const timer = setTimeout(() => {
        const overNudges = { ...this.snapshot.overNudges, [kind]: sentAt };
        this.set({ ...this.snapshot, overNudges });
      }, NUDGE_AGAIN_MS);
      this.nudgeTimers.set(kind, { sentAt, timer });
    }
  }

  private set(snapshot: Snapshot) {
    this.snapshot = snapshot;
    this.listeners.forEach((listener) => listener());
  }
}

const withoutNulls = (sent: Nudges['sent'] | undefined): Snapshot['overNudges'] =>
  Object.fromEntries(Object.entries(sent ?? {}).filter(([, at]) => at !== null));

type PairingStatusValue = Snapshot & {
  store: PairingStore;
  seen: SeenKeeper;
  retry: () => Promise<void>;
  createInvite: () => Promise<ErrorCode | null>;
  redeemInvite: (code: string) => Promise<ErrorCode | null>;
  unpair: () => Promise<ErrorCode | null>;
};

const PairingStatusContext = createContext<PairingStatusValue | null>(null);

function storesFor(userId: string | null) {
  const seen = new SeenKeeper(userId);
  return { userId, seen, store: new PairingStore(seen) };
}

export function PairingStatusProvider({ children }: { children: ReactNode }) {
  const { session, signOut } = useSession();
  const userId = session.phase === 'signedIn' ? session.userId : null;
  const isProvisional = session.phase === 'signedIn' && session.isProvisional === true;

  const latest = useRef({ signOut, isProvisional });
  useEffect(() => {
    latest.current = { signOut, isProvisional };
  }, [isProvisional, signOut]);

  // Rebuilt when the person changes, which is what clears the last person's status.
  const [current, setCurrent] = useState(() => storesFor(userId));
  if (current.userId !== userId) setCurrent(storesFor(userId));
  const { store, seen } = current;

  useEffect(() => {
    if (!userId) return;
    const stopKeeping = seen.start();
    const stop = store.start(
      () => void latest.current.signOut('not_signed_in'),
      latest.current.isProvisional
    );
    let wasActive = isForeground();
    const subscription = AppState.addEventListener('change', (state) => {
      const isActive = state === 'active';
      if (isActive && !wasActive) void store.load();
      if (!isActive && wasActive) void seen.flush();
      wasActive = isActive;
    });
    return () => {
      subscription.remove();
      stop();
      stopKeeping();
    };
  }, [seen, store, userId]);

  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);

  const value = useMemo(
    () => ({
      ...snapshot,
      store,
      seen,
      retry: store.retry,
      createInvite: store.create,
      redeemInvite: store.redeem,
      unpair: store.unpair,
    }),
    [seen, snapshot, store]
  );

  return <PairingStatusContext value={value}>{children}</PairingStatusContext>;
}

export function usePairingStatus(): PairingStatusValue {
  const value = use(PairingStatusContext);
  if (!value) throw new Error('usePairingStatus must be used inside PairingStatusProvider');
  return value;
}

/** Asks for the status each time this screen comes into view. */
export function useFreshStatus() {
  const { store } = usePairingStatus();
  useFocusEffect(useCallback(() => store.refresh(), [store]));
}

const SLOW_POLL_MS = 15_000;
const FAST_POLL_MS = 3_000;
/** Where someone waits for the other person to enter their code. */
const WAITING_ROUTES = ['/pair', '/enter-code'];
/** Where a new week shows, also to someone solo. */
const WEEK_ROUTES = ['/home', '/goals'];

type StatusPollingProps = {
  /** Something else is waiting for an answer: see `isWaiting` in SharingProvider. */
  isWaiting: boolean;
  hasGoals: boolean;
};

/** The app's only timer for the status. Rendered once, near the root. */
export function StatusPolling({ isWaiting, hasGoals }: StatusPollingProps) {
  const { status, isOld, loadError, isUncertain, store } = usePairingStatus();
  const pathname = usePathname();
  const foreground = useForeground();

  const isOnWaitingRoute = Boolean(status?.invite) && WAITING_ROUTES.includes(pathname);
  const isUnresolved = loadError !== null || isOld || isUncertain || isWaiting;
  const isShowingWeek =
    hasGoals && WEEK_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`));
  const isNeeded =
    foreground && (Boolean(status?.pair || status?.invite) || isUnresolved || isShowingWeek);
  const intervalMs = isOnWaitingRoute ? FAST_POLL_MS : SLOW_POLL_MS;

  useEffect(() => {
    if (!isNeeded) return;
    const timer = setInterval(() => void store.load(), intervalMs);
    return () => clearInterval(timer);
  }, [isNeeded, intervalMs, store]);

  return null;
}
