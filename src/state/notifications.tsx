import { usePathname, useRouter } from 'expo-router';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

import { areNotificationsAvailable, clearTray, listen } from '@/lib/notifications';
import { useForeground } from '@/state/foreground';
import { NotificationsStore } from '@/state/notifications-store';
import { usePairingStatus } from '@/state/pairing-status';
import { useSession } from '@/state/session';
import { NOTIFICATION_PAGES } from '@/types/nudges';

type Page = (typeof NOTIFICATION_PAGES)[keyof typeof NOTIFICATION_PAGES];

type NotificationsValue = {
  store: NotificationsStore;
  /** From a tap on a notification, until it was opened. */
  tapped: Page | null;
  clearTapped: () => void;
};

const NotificationsContext = createContext<NotificationsValue | null>(null);

const TRY_AGAIN_MS = 30_000;

/** Only these, whatever was sent along. */
function pageFor(to: unknown): Page {
  const isKnown = typeof to === 'string' && Object.hasOwn(NOTIFICATION_PAGES, to);
  return isKnown
    ? NOTIFICATION_PAGES[to as keyof typeof NOTIFICATION_PAGES]
    : NOTIFICATION_PAGES.home;
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { session, setBeforeLeaving } = useSession();
  const { status, isOld, store: pairing } = usePairingStatus();
  const [store] = useState(() => new NotificationsStore());
  const [tapped, setTapped] = useState<Page | null>(null);
  const isOpen = useForeground();
  const { phase } = session;
  const userId = session.phase === 'signedIn' ? session.userId : null;
  const hasStatus = status !== null && !isOld;

  useEffect(() => {
    if (phase === 'signedOut') store.setPerson(null);
    // Not before the first status, whose answer a change would make too old.
    else if (userId && hasStatus) store.setPerson({ userId, pairing });
  }, [hasStatus, pairing, phase, store, userId]);

  useEffect(() => {
    setBeforeLeaving(store.leave);
    return () => setBeforeLeaving(null);
  }, [setBeforeLeaving, store]);

  useEffect(() => {
    if (!areNotificationsAvailable()) return;
    return listen({
      onArrive: () => void pairing.load(),
      onTap: (to) => setTapped(pageFor(to)),
      onNewDeviceToken: (token) => void store.renew(token),
    });
  }, [pairing, store]);

  useEffect(() => {
    if (!isOpen || !areNotificationsAvailable()) return;
    void clearTray();
    void store.check();
  }, [isOpen, store]);

  const { isOwed } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useEffect(() => {
    if (!isOwed || !isOpen) return;
    const timer = setInterval(() => void store.check(), TRY_AGAIN_MS);
    return () => clearInterval(timer);
  }, [isOpen, isOwed, store]);

  const clearTapped = useCallback(() => setTapped(null), []);
  const value = useMemo(() => ({ store, tapped, clearTapped }), [clearTapped, store, tapped]);
  return <NotificationsContext value={value}>{children}</NotificationsContext>;
}

function useValue(): NotificationsValue {
  const value = use(NotificationsContext);
  if (!value) throw new Error('Must be used inside NotificationsProvider');
  return value;
}

export function useNotifications() {
  const { store } = useValue();
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return useMemo(() => ({ ...snapshot, store }), [snapshot, store]);
}

/** Opens what a tapped notification is about, once it is known who is here. */
export function OpenTapped({ isCovered }: { isCovered: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const { session } = useSession();
  const { status } = usePairingStatus();
  const { tapped, clearTapped } = useValue();
  const isSignedOut = session.phase === 'signedOut';
  const isPaired = Boolean(status?.pair);
  const hasStatus = status !== null;
  // At launch, "/" is still on its way to Home.
  const isSettled = pathname !== '/' && !isCovered;
  useEffect(() => {
    if (!tapped || !isSettled || !(isSignedOut || hasStatus)) return;
    clearTapped();
    // Someone signed out is on Sign in, which has Home behind it.
    if (isSignedOut) return;
    // Over whatever is open, such as half a note. The others are behind that.
    if (isPaired && (tapped === '/picture/them' || tapped === '/question')) router.navigate(tapped);
    else router.dismissTo(isPaired ? tapped : '/home');
  }, [clearTapped, hasStatus, isPaired, isSettled, isSignedOut, router, tapped]);
  return null;
}
