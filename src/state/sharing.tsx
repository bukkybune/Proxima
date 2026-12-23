import { randomUUID } from 'expo-crypto';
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

import { guestFileUri } from '@/lib/guest-storage';
import { isForeground } from '@/state/foreground';
import { GuestStore } from '@/state/guest-store';
import { moveIn } from '@/state/move-in';
import { usePairingStatus } from '@/state/pairing-status';
import { PictureStore } from '@/state/picture-store';
import { sendPicture, type Outgoing } from '@/state/send-picture';
import { useSession } from '@/state/session';
import type { ErrorCode } from '@/types/pairing';
import type { Picture } from '@/types/sharing';

export type ShownMood = { emoji: string; words: string | null };
/** `uri` is null until the picture is on this phone. */
export type ShownPicture = { uri: string | null; caption: string | null; at: string };
export type Shown = { mood: ShownMood | null; picture: ShownPicture | null };

type SharingValue = {
  /** False until what is saved on this phone has been read. */
  ready: boolean;
  me: Shown;
  them: Shown;
  setMood: (emoji: string, words: string | null) => Promise<ErrorCode | null>;
  savePicture: (picture: Outgoing) => Promise<ErrorCode | null>;
};

const RETRY_MS = 30_000;

const SharingContext = createContext<SharingValue | null>(null);

/** One answer to "what is in each heart", whether it is on this phone or in an account. */
export function SharingProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const { status, pendingMood, store } = usePairingStatus();
  const [guest] = useState(() => new GuestStore());
  const [pictures] = useState(() => new PictureStore());
  const { ready, entry } = useSyncExternalStore(guest.subscribe, guest.getSnapshot);
  const uris = useSyncExternalStore(pictures.subscribe, pictures.getSnapshot);

  const { phase } = session;
  const userId = session.phase === 'signedIn' ? session.userId : null;
  const hasStatus = status !== null;

  useEffect(() => void guest.load(), [guest]);

  useEffect(() => {
    if (userId) pictures.setUser(userId);
    else if (phase === 'signedOut') pictures.setUser(null);
  }, [pictures, phase, userId]);

  useEffect(() => {
    if (!status) return;
    const shown = [status.me.picture, status.pair?.partner.picture];
    pictures.sync(shown.flatMap((picture) => (picture ? [picture.path] : [])));
  }, [pictures, status]);

  // Signing out, chosen or not, leaves nothing behind for the next person.
  const hadSession = useRef(false);
  useEffect(() => {
    if (!ready || phase === 'loading') return;
    if (phase === 'signedOut' && (hadSession.current || guest.entry.owner !== null)) {
      guest.clear().catch(() => {});
    }
    hadSession.current = phase !== 'signedOut';
  }, [guest, phase, ready]);

  useEffect(() => {
    if (!userId || !hasStatus || !ready) return;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const move = async () => {
      if (retry) clearTimeout(retry);
      retry = null;
      const result = await moveIn(guest, store, pictures, userId).catch(() => 'finished');
      if (result === 'offline' && !stopped) retry = setTimeout(onTimer, RETRY_MS);
    };
    // Paused while the app is not open. Coming back tries at once.
    const onTimer = () => {
      if (isForeground()) void move();
    };
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && retry) void move();
    });
    void move();
    return () => {
      stopped = true;
      if (retry) clearTimeout(retry);
      subscription.remove();
    };
  }, [guest, hasStatus, pictures, ready, store, userId]);

  const value = useMemo((): SharingValue => {
    const fromStatus = (picture: Picture | null | undefined): ShownPicture | null =>
      picture && uris[picture.path] !== null
        ? { uri: uris[picture.path] ?? null, caption: picture.caption, at: picture.sent_at }
        : null;
    // Until it has been sent, what is on this phone is newer than what the account has.
    const mine = entry.owner === userId ? entry : null;
    const saved = mine?.picture;
    const partner = status?.pair?.partner;
    return {
      ready,
      me: {
        mood: pendingMood ?? mine?.mood ?? status?.me.mood ?? null,
        picture: saved
          ? { uri: guestFileUri(saved.file), caption: saved.caption, at: saved.takenAt }
          : fromStatus(status?.me.picture),
      },
      them: { mood: partner?.mood ?? null, picture: fromStatus(partner?.picture) },
      setMood: async (emoji, words) => {
        const mood = { clientId: randomUUID(), emoji, words };
        if (!userId) {
          return guest.setMood({ ...mood, setAt: new Date().toISOString() }).then(
            () => null,
            () => 'unexpected'
          );
        }
        void guest.drop(guest.entry.mood).catch(() => {});
        return store.setMood(mood);
      },
      savePicture: async (picture) => {
        if (!userId) {
          return guest.setPicture(picture.bytes, picture.caption).then(
            () => null,
            () => 'unexpected'
          );
        }
        void guest.drop(guest.entry.picture).catch(() => {});
        return sendPicture(store, pictures, userId, picture);
      },
    };
  }, [entry, guest, pendingMood, pictures, ready, status, store, uris, userId]);

  return <SharingContext value={value}>{children}</SharingContext>;
}

export function useSharing(): SharingValue {
  const value = use(SharingContext);
  if (!value) throw new Error('useSharing must be used inside SharingProvider');
  return value;
}
