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
        void latest.current.pairingStore.load();
        void latest.current.goalsStore.load();
      },
    });
  }, [pictures, store, userId]);

  useEffect(() => {
    if (status) store.sync(status.pair?.paired_at ?? null);
  }, [status, store]);

  // What is in the hearts or among the goals now may be new in here too.
  const hearts = [status?.me, status?.pair?.partner];
  const news =
    status && goals
      ? [
          ...hearts.flatMap((person) => [person?.picture?.path, person?.mood?.set_at]),
          goals.version,
        ].join(' ')
      : null;
  const lastNews = useRef(news);
  useEffect(() => {
    // The first of all is not news.
    if (lastNews.current !== null && news !== lastNews.current) store.markOld();
    lastNews.current = news;
  }, [news, store]);

  return <MemoriesContext value={store}>{children}</MemoriesContext>;
}

export function useMemories() {
  const store = use(MemoriesContext);
  if (!store) throw new Error('useMemories must be used inside MemoriesProvider');
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return useMemo(() => ({ ...snapshot, store }), [snapshot, store]);
}

/** Loads the page when it comes into view, and when another pair emptied it while it was there. */
export function useFreshMemories() {
  const { store, entries, loadError } = useMemories();
  const isFocused = useIsFocused();
  useEffect(() => {
    if (isFocused) store.refreshIfOld();
  }, [isFocused, store]);
  const isMissing = isFocused && entries === null && loadError === null;
  useEffect(() => {
    if (isMissing) void store.refresh();
  }, [isMissing, store]);
}
