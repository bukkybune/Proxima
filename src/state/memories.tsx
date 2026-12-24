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

import { useForeground } from '@/state/foreground';
import { useGoals } from '@/state/goals';
import { MemoriesStore } from '@/state/memories-store';
import { usePairingStatus } from '@/state/pairing-status';
import { useSession } from '@/state/session';
import { useSharing } from '@/state/sharing';

const MemoriesContext = createContext<MemoriesStore | null>(null);

export function MemoriesProvider({ children }: { children: ReactNode }) {
  const { session, signOut } = useSession();
  const { status, store: pairingStore } = usePairingStatus();
  const { goals, store: goalsStore } = useGoals();
  const { pictures } = useSharing();
  const userId = session.phase === 'signedIn' ? session.userId : null;

  // Rebuilt when the person changes, which is what clears the last person's memories.
  const [current, setCurrent] = useState(() => ({ userId, store: new MemoriesStore() }));
  if (current.userId !== userId) setCurrent({ userId, store: new MemoriesStore() });
  const { store } = current;

  const latest = useRef({ signOut, pairingStore, goalsStore });
  useEffect(() => {
    latest.current = { signOut, pairingStore, goalsStore };
  }, [goalsStore, pairingStore, signOut]);

  useEffect(() => {
    if (!userId) return;
    return store.start({
      onSessionEnded: () => void latest.current.signOut('not_signed_in'),
      onGone: (paths) => pictures.forget(paths),
      onDeleted: () => {
        void latest.current.pairingStore.loadNew();
        void latest.current.goalsStore.loadNew();
      },
    });
  }, [pictures, store, userId]);

  useEffect(() => {
    if (status) store.sync(status.pair?.paired_at ?? null);
  }, [status, store]);

  // What is in the hearts now may be new in here too, or gone from here.
  const hearts = status
    ? [status.me, status.pair?.partner]
        .flatMap((person) => [person?.picture?.path, person?.mood?.set_at])
        .join(' ')
    : null;
  useOnChange(hearts, () => store.markOld());
  // A goal can be on any day.
  useOnChange(goals?.version ?? null, () => store.markOld(true));

  return <MemoriesContext value={store}>{children}</MemoriesContext>;
}

/** Not for the first value of all, which is no news. */
function useOnChange(value: string | null, onChange: () => void) {
  const last = useRef(value);
  useEffect(() => {
    if (last.current !== null && value !== last.current) onChange();
    last.current = value;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
}

export function useMemories() {
  const store = use(MemoriesContext);
  if (!store) throw new Error('useMemories must be used inside MemoriesProvider');
  const { status } = usePairingStatus();
  const isAlone = !status?.pair;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return useMemo(() => {
    const { entries } = snapshot;
    // The pair can end a moment before the page hears of it.
    const shown = isAlone && entries ? entries.filter(({ mine }) => mine) : entries;
    return { ...snapshot, entries: shown, store };
  }, [isAlone, snapshot, store]);
}

/** Loads the page when it comes into view, also after the app was away, and when something changes. */
export function useFreshMemories() {
  const { store } = useMemories();
  const isFocused = useIsFocused();
  const isInView = useForeground() && isFocused;
  useEffect(() => (isInView ? store.watch() : undefined), [isInView, store]);
}
