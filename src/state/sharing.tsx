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
import { clearTemporaryFiles } from '@/lib/temporary-files';
import { tidyEmail } from '@/lib/text';
import { isForeground } from '@/state/foreground';
import { useGoals } from '@/state/goals';
import { GuestStore } from '@/state/guest-store';
import { moveIn } from '@/state/move-in';
import { usePairingStatus } from '@/state/pairing-status';
import { PictureStore } from '@/state/picture-store';
import { sendPicture, sendProof, type Outgoing, type OutgoingProof } from '@/state/send-picture';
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
  /** Something here has not arrived, and is worth asking for again. */
  isWaiting: boolean;
  me: Shown;
  them: Shown;
  setMood: (emoji: string, words: string | null) => Promise<ErrorCode | null>;
  savePicture: (picture: Outgoing) => Promise<ErrorCode | null>;
  /** Says "I did it" with a picture. */
  sendProof: (proof: OutgoingProof) => Promise<ErrorCode | null>;
  /** Where a proof is on this phone. Null was refused, undefined is on its way. */
  findProof: (path: string) => string | null | undefined;
  /** For pictures that are not in a heart or among the goals. */
  pictures: PictureStore;
  /** After a sign-up that has to be confirmed: only that account may have what is on this phone. */
  waitForEmail: (email: string) => Promise<void>;
};

const RETRY_MS = 15_000;

const SharingContext = createContext<SharingValue | null>(null);

/** One answer to "what is in each heart", whether it is on this phone or in an account. */
export function SharingProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const { status, isOld, isKept, pendingMood, store } = usePairingStatus();
  const { goals, store: goalsStore } = useGoals();
  const [guest] = useState(() => new GuestStore());
  const [pictures] = useState(() => new PictureStore());
  const { ready, entry } = useSyncExternalStore(guest.subscribe, guest.getSnapshot);
  const uris = useSyncExternalStore(pictures.subscribe, pictures.getSnapshot);

  const { phase } = session;
  const userId = session.phase === 'signedIn' ? session.userId : null;
  const email = session.phase === 'signedIn' ? session.email : null;
  const [isMoveWaiting, setIsMoveWaiting] = useState(false);
  const hasFreshStatus = status !== null && !isOld;

  // Only at launch: nothing that is still needed can be there yet.
  useEffect(() => {
    clearTemporaryFiles();
    void guest.load();
  }, [guest]);

  useEffect(() => {
    if (userId) pictures.setUser(userId);
    else if (phase === 'signedOut') pictures.setUser(null);
  }, [pictures, phase, userId]);

  useEffect(() => {
    if (!status) return;
    const hearts = [status.me.picture, status.pair?.partner.picture].map((picture) => picture?.path);
    const sides = [goals?.mine, goals?.theirs].flatMap((side) =>
      side ? [side.loose, ...side.goals, ...side.reached] : []
    );
    const proofs = sides.flatMap(({ todos }) => todos.map(({ proof }) => proof));
    pictures.sync(
      [...hearts, ...proofs].filter((path) => typeof path === 'string'),
      // Nothing is deleted because of what was true the last time.
      goals !== null && !isKept,
      status.pair?.paired_at ?? null
    );
  }, [goals, isKept, pictures, status]);

  // Signing out, chosen or not, leaves nothing for the next person to see.
  const hadSession = useRef(false);
  useEffect(() => {
    if (!ready || phase === 'loading') return;
    const isSignedOut = phase === 'signedOut';
    if (isSignedOut && hadSession.current) clearTemporaryFiles();
    const { owner, email: waitsFor } = guest.entry;
    if (isSignedOut && (hadSession.current || owner !== null)) {
      const isForLater = owner === null && waitsFor !== null;
      (isForLater ? guest.hide() : guest.clear()).catch(() => {});
    }
    hadSession.current = !isSignedOut;
  }, [guest, phase, ready]);

  useEffect(() => {
    if (!userId || !hasFreshStatus || !ready) return;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const move = async () => {
      if (retry) clearTimeout(retry);
      retry = null;
      const result = await moveIn(guest, store, pictures, { userId, email }).catch(
        () => 'finished'
      );
      if (stopped) return;
      setIsMoveWaiting(result === 'offline');
      if (result === 'offline') retry = setTimeout(onTimer, RETRY_MS);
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
      setIsMoveWaiting(false);
      if (retry) clearTimeout(retry);
      subscription.remove();
    };
  }, [email, guest, hasFreshStatus, pictures, ready, store, userId]);

  const value = useMemo((): SharingValue => {
    const fromStatus = (picture: Picture | null | undefined): ShownPicture | null =>
      picture && uris[picture.path] !== null
        ? { uri: uris[picture.path] ?? null, caption: picture.caption, at: picture.sent_at }
        : null;
    // Until it has been sent, what is on this phone is newer than what the account has.
    const mine = entry.owner === userId && !entry.hidden ? entry : null;
    const saved = mine?.picture;
    const partner = status?.pair?.partner;
    const own = status?.me.picture;
    return {
      ready,
      isWaiting: isMoveWaiting || Boolean(own && !(own.path in uris)),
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
        if (guest.entry.owner === userId) guest.drop(guest.entry.mood).catch(() => {});
        return store.setMood(mood);
      },
      savePicture: async (picture) => {
        if (!userId) {
          return guest.setPicture(picture.bytes, picture.caption).then(
            () => null,
            () => 'unexpected'
          );
        }
        if (guest.entry.owner === userId) guest.drop(guest.entry.picture).catch(() => {});
        return sendPicture(store, pictures, userId, picture);
      },
      sendProof: async (proof) =>
        userId ? sendProof(store, goalsStore, pictures, userId, proof) : 'not_signed_in',
      findProof: (path) => uris[path],
      pictures,
      waitForEmail: (address) => guest.setEmail(tidyEmail(address)).catch(() => {}),
    };
  }, [entry, goalsStore, guest, isMoveWaiting, pendingMood, pictures, ready, status, store, uris, userId]);

  return <SharingContext value={value}>{children}</SharingContext>;
}

export function useSharing(): SharingValue {
  const value = use(SharingContext);
  if (!value) throw new Error('useSharing must be used inside SharingProvider');
  return value;
}
