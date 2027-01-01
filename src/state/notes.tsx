import { useFocusEffect, useIsFocused } from 'expo-router';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

import { isPage } from '@/lib/notes';
import { useForeground } from '@/state/foreground';
import { NotesStore } from '@/state/notes-store';
import { usePairingStatus } from '@/state/pairing-status';
import { useSession } from '@/state/session';

const NotesContext = createContext<NotesStore | null>(null);

export function NotesProvider({ children }: { children: ReactNode }) {
  const { session, signOut } = useSession();
  const { status, isKept, seen, store: pairingStore } = usePairingStatus();
  const userId = session.phase === 'signedIn' ? session.userId : null;

  // Rebuilt when the person changes, which is what clears the last person's notes.
  const [current, setCurrent] = useState(() => ({ userId, store: new NotesStore() }));
  if (current.userId !== userId) setCurrent({ userId, store: new NotesStore() });
  const { store } = current;

  const latest = useRef({ signOut, pairingStore });
  useEffect(() => {
    latest.current = { signOut, pairingStore };
  }, [pairingStore, signOut]);

  useEffect(() => {
    if (!userId) return;
    return store.start({
      onSessionEnded: () => void latest.current.signOut('not_signed_in'),
      onOutOfDate: () => void latest.current.pairingStore.loadNew(),
    });
  }, [store, userId]);

  // Before the page itself asks for anything.
  useLayoutEffect(() => {
    if (isKept) store.hold();
  }, [isKept, store]);
  useEffect(() => {
    if (!status) return;
    if (!isKept) return store.sync(status);
    let isOver = false;
    void seen.read('notes', isPage).then((kept) => {
      const isAboutThem = kept?.paired_at === (status.pair?.paired_at ?? null);
      if (!isOver) store.showKept(isAboutThem ? kept.data : null, status);
    });
    return () => {
      isOver = true;
    };
  }, [isKept, seen, status, store]);

  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useEffect(() => {
    const first = store.firstPage();
    if (first) seen.note('notes', first.page, first.pairedAt);
  }, [seen, snapshot, store]);

  return <NotesContext value={store}>{children}</NotesContext>;
}

export function useNotes() {
  const store = use(NotesContext);
  if (!store) throw new Error('useNotes must be used inside NotesProvider');
  const { status } = usePairingStatus();
  const partner = status?.pair?.partner.display_name ?? null;
  const isAlone = partner === null;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return useMemo(() => {
    const { notes, ready, opened } = snapshot;
    // The pair can end a moment before the page hears of it.
    const shown = isAlone
      ? {
          notes: notes?.filter((one) => one.kind === 'note' && one.mine) ?? null,
          ready: [],
          opened: [],
        }
      : { notes, ready, opened };
    return { ...snapshot, ...shown, partner, store };
  }, [isAlone, partner, snapshot, store]);
}

/** Loads the page when it comes into view, also after the app was away, and when something changes. */
export function useFreshNotes() {
  const { store } = useNotes();
  const isFocused = useIsFocused();
  const isInView = useForeground() && isFocused;
  useEffect(() => (isInView ? store.watch() : undefined), [isInView, store]);
  useFocusEffect(useCallback(() => store.leave, [store]));
}

/** Something came that they have not had on the screen, or an envelope can be opened. */
export function useHasNewNotes(): boolean {
  const { status } = usePairingStatus();
  const { ready, statusThen, partner } = useNotes();
  if (!status || partner === null) return false;
  // Until the next status, the page itself knows better.
  return status === statusThen ? ready.length > 0 : status.notes_new;
}
