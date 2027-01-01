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

import { writeSource, type Whisper } from '@/lib/home-storage';
import { countdownWords } from '@/lib/countdown';
import { timeZone } from '@/lib/memories';
import { useForeground } from '@/state/foreground';
import { HomeStore } from '@/state/home-store';
import { usePairingStatus } from '@/state/pairing-status';
import { useIsStill } from '@/state/reduce-motion';
import { useSession } from '@/state/session';
import { useToday } from '@/state/today';

const HomeContext = createContext<HomeStore | null>(null);

const LOOK_AGAIN_MS = 30 * 60_000;

export function HomeExtrasProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const { status, isOld, isKept, store: pairingStore } = usePairingStatus();
  const { phase } = session;
  const userId = session.phase === 'signedIn' ? session.userId : null;

  // Rebuilt when the person changes, which is what clears the last person's choices.
  const [current, setCurrent] = useState(() => ({ userId, store: new HomeStore(userId) }));
  if (current.userId !== userId) setCurrent({ userId, store: new HomeStore(userId) });
  const { store } = current;

  useEffect(() => {
    if (userId) return store.start(pairingStore);
  }, [pairingStore, store, userId]);

  // Signing out, chosen or not, ends what this phone sends. Being asked again starts it.
  useEffect(() => {
    if (phase === 'signedOut') writeSource(null);
  }, [phase]);

  // Nothing is sent or taken back because of an old one.
  const hasStatus = status !== null && !isOld;
  const pair = hasStatus ? status.pair : null;
  const pairedAt = pair?.paired_at ?? null;
  const hasPlace = pair?.home.has_place ?? false;
  useEffect(() => {
    if (hasStatus) store.sync(pairedAt === null ? null : { pairedAt, hasPlace });
  }, [hasPlace, hasStatus, pairedAt, store]);

  const last = isKept && status ? status.pair : null;
  const lastPairedAt = last?.paired_at ?? null;
  const hadPlace = last?.home.has_place ?? false;
  useEffect(() => {
    if (isKept) store.showKept(lastPairedAt === null ? null : { pairedAt: lastPairedAt, hasPlace: hadPlace });
  }, [hadPlace, isKept, lastPairedAt, store]);

  const isOpen = useForeground();
  const { source } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const isSharing = source?.from === 'phone';
  useEffect(() => {
    if (!isSharing || !isOpen || !hasStatus) return;
    void store.refresh();
    const timer = setInterval(() => void store.refresh(), LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [hasStatus, isOpen, isSharing, store]);

  // Each status is a chance to see that this phone is in another zone. Asked once, whatever comes back.
  const sentZones = useRef(new Set<string>());
  useEffect(() => {
    if (!pair) return;
    const zone = timeZone();
    // Two people can use one phone, also two of the same pair.
    const sent = `${userId} ${pair.paired_at} ${zone}`;
    if (pair.home.time_zone === zone || sentZones.current.has(sent)) return;
    sentZones.current.add(sent);
    void pairingStore.saveTimeZone(zone, pair.paired_at);
  }, [pair, pairingStore, userId]);

  return <HomeContext value={store}>{children}</HomeContext>;
}

export function useHomeExtras() {
  const store = use(HomeContext);
  if (!store) throw new Error('useHomeExtras must be used inside HomeExtrasProvider');
  const { status } = usePairingStatus();
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const home = status?.pair?.home ?? null;
  const today = useToday();
  return useMemo(() => {
    const { isReady, opened } = snapshot;
    let whisper: Whisper | null = null;
    if (isReady && home) {
      // One at a time, and the second only once the first has nothing more to say.
      if (!opened.distance && !home.has_place) whisper = 'distance';
      else if (!opened.countdown && !countdownWords(home.countdown, today)) whisper = 'countdown';
      // Whether there can be one, and is none yet, only Home asks the phone.
      else if (!opened.widget) whisper = 'widget';
    }
    return { ...snapshot, home, whisper, store };
  }, [home, snapshot, store, today]);
}

/** For the page itself, however they got there. */
export function useOpened(whisper: Whisper) {
  const { store } = useHomeExtras();
  useEffect(() => store.markOpened(whisper), [store, whisper]);
}

/** After Home has settled on the screen. */
const SETTLED_MS = 500;
const CELEBRATION_MS = 2_000;

/** True for a moment, the first time Home is seen on that day. `day` is null on any other. */
export function useCelebration(day: string | null): boolean {
  const { store, isReady, celebratedOn } = useHomeExtras();
  const isInView = useIsFocused();
  const isOpen = useForeground();
  // Also until the phone has said whether things may move.
  const isStill = useIsStill();
  const [isOn, setIsOn] = useState(false);
  const isDue =
    day !== null && isReady && celebratedOn !== day && isInView && isOpen && !isStill;
  useEffect(() => {
    if (!isDue) return;
    const timer = setTimeout(() => {
      setIsOn(true);
      store.markCelebrated(day);
    }, SETTLED_MS);
    return () => clearTimeout(timer);
  }, [day, isDue, store]);
  useEffect(() => {
    if (!isOn) return;
    const timer = setTimeout(() => setIsOn(false), CELEBRATION_MS);
    return () => clearTimeout(timer);
  }, [isOn]);
  return isOn && !isStill;
}
