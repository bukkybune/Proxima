import { useIsFocused } from 'expo-router';
import {
  createContext,
  use,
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
  getMyStatus,
  redeemInvite,
  unpair,
  type PairingResponse,
} from '@/lib/pairing';
import { useSession } from '@/state/session';
import type { ErrorCode, PairingStatus } from '@/types/pairing';

type Snapshot = {
  status: PairingStatus | null;
  /** Set only when there is no status to show because the first load failed. */
  loadError: ErrorCode | null;
};

const EMPTY: Snapshot = { status: null, loadError: null };

/** After these the last status may be wrong. With `network` the change may have worked. */
const MAY_BE_OUT_OF_DATE: ErrorCode[] = ['already_paired', 'not_paired', 'network'];

/** One signed-in person's status. A different person gets a new store, so nothing carries over. */
class PairingStore {
  private snapshot = EMPTY;
  private listeners = new Set<() => void>();
  private started = false;
  private onSessionEnded = () => {};
  private loading: Promise<void> | null = null;
  private changes: Promise<unknown> = Promise.resolve();
  private changesPending = 0;
  private changeCount = 0;
  private loadAfterChange = false;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  start = (onSessionEnded: () => void) => {
    this.started = true;
    this.onSessionEnded = onSessionEnded;
    void this.load();
    return () => {
      this.started = false;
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

  retry = (): Promise<void> => {
    this.set({ ...this.snapshot, loadError: null });
    return this.load();
  };

  create = () => this.change(createInvite);
  redeem = (code: string) => this.change(() => redeemInvite(code));
  unpair = () => this.change(unpair);

  private async runLoad() {
    const sentAt = this.changeCount;
    const result = await getMyStatus();
    if (sentAt !== this.changeCount) return;
    this.apply(result);
  }

  /** Changes run one at a time, so an older answer can never replace a newer one. */
  private change(request: () => Promise<PairingResponse>): Promise<ErrorCode | null> {
    this.changeCount += 1;
    this.changesPending += 1;
    const done = this.changes.then(async () => {
      // The session that asked for this may have ended while it waited its turn.
      if (!this.started) return null;
      const result = await request();
      this.changesPending -= 1;
      this.apply(result);
      if (!result.ok && (this.loadAfterChange || MAY_BE_OUT_OF_DATE.includes(result.error))) {
        void this.loadFresh();
      }
      if (this.changesPending === 0) this.loadAfterChange = false;
      return result.ok ? null : result.error;
    });
    this.changes = done;
    return done;
  }

  /** Waits out a call sent before the change, because its answer will be thrown away. */
  private async loadFresh() {
    if (this.loading) await this.loading;
    await this.load();
  }

  private apply(result: PairingResponse) {
    if (!this.started) return;
    if (result.ok) {
      this.set({ status: result.data, loadError: null });
    } else if (result.error === 'not_signed_in') {
      this.onSessionEnded();
    } else if (!this.snapshot.status) {
      this.set({ status: null, loadError: result.error });
    }
  }

  private set(snapshot: Snapshot) {
    this.snapshot = snapshot;
    this.listeners.forEach((listener) => listener());
  }
}

type PairingStatusValue = Snapshot & {
  refresh: () => Promise<void>;
  retry: () => Promise<void>;
  createInvite: () => Promise<ErrorCode | null>;
  redeemInvite: (code: string) => Promise<ErrorCode | null>;
  unpair: () => Promise<ErrorCode | null>;
};

const PairingStatusContext = createContext<PairingStatusValue | null>(null);

export function PairingStatusProvider({ children }: { children: ReactNode }) {
  const { session, signOut } = useSession();
  const userId = session.phase === 'signedIn' ? session.userId : null;

  const latestSignOut = useRef(signOut);
  useEffect(() => {
    latestSignOut.current = signOut;
  }, [signOut]);

  // Rebuilt when the person changes, which is what clears the last person's status.
  const [current, setCurrent] = useState(() => ({ userId, store: new PairingStore() }));
  if (current.userId !== userId) setCurrent({ userId, store: new PairingStore() });
  const { store } = current;

  useEffect(() => {
    if (!userId) return;
    const stop = store.start(() => void latestSignOut.current('not_signed_in'));
    let wasActive = isForeground();
    const subscription = AppState.addEventListener('change', (state) => {
      const isActive = state === 'active';
      if (isActive && !wasActive) void store.load();
      wasActive = isActive;
    });
    return () => {
      subscription.remove();
      stop();
    };
  }, [store, userId]);

  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);

  const value = useMemo(
    () => ({
      ...snapshot,
      refresh: store.load,
      retry: store.retry,
      createInvite: store.create,
      redeemInvite: store.redeem,
      unpair: store.unpair,
    }),
    [snapshot, store]
  );

  return <PairingStatusContext value={value}>{children}</PairingStatusContext>;
}

export function usePairingStatus(): PairingStatusValue {
  const value = use(PairingStatusContext);
  if (!value) throw new Error('usePairingStatus must be used inside PairingStatusProvider');
  return value;
}

/** For the screens where a partner may redeem the user's own code at any moment. */
export function useInvitePolling() {
  const { status } = usePairingStatus();
  usePolling(status?.invite ? 3_000 : null);
}

/** Refreshes on a timer while this screen is showing and the app is open. `null` turns it off. */
export function usePolling(intervalMs: number | null) {
  const { refresh } = usePairingStatus();
  const isFocused = useIsFocused();
  const [foreground, setForeground] = useState(isForeground);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) =>
      setForeground(state === 'active')
    );
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (intervalMs === null || !isFocused || !foreground) return;
    const timer = setInterval(() => void refresh(), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, isFocused, foreground, refresh]);
}

/** Android can report no state at all just after launch, when the app is in fact open. */
function isForeground(): boolean {
  return AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
}
