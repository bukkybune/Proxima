import { isAuthRetryableFetchError, type Session } from '@supabase/supabase-js';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { authErrorCode } from '@/lib/errors';
import { inTime } from '@/lib/in-time';
import { forgetSession, readSavedPerson } from '@/lib/secure-session';
import { supabase } from '@/lib/supabase';
import { tidyEmail } from '@/lib/text';
import { clearWidget, holdTurns } from '@/lib/widget';
import type { ErrorCode } from '@/types/pairing';

export type SessionState =
  | { phase: 'loading' }
  /** It could not be found out who was here. */
  | { phase: 'unavailable'; error: ErrorCode }
  | { phase: 'signedOut' }
  | {
      phase: 'signedIn';
      userId: string;
      accessToken: string;
      /** They signed up or in just now, instead of opening the app with a saved session. */
      wasGuest: boolean;
      /** Tidied for comparing. */
      email: string | null;
      /** Known only from what is saved here: the session could not be renewed yet. */
      isProvisional?: boolean;
    };

export type Goal = 'pair' | 'enter-code';

type SessionValue = {
  session: SessionState;
  /** Why the person was signed out, if they did not choose to. */
  notice: ErrorCode | null;
  clearNotice: () => void;
  /** What they tapped before they had an account. After signing in they go there, or else Home. */
  goal: Goal | null;
  setGoal: (goal: Goal | null) => void;
  /** They chose to go on without an account. Until then, Sign in has nothing behind it. */
  isVisiting: boolean;
  visit: () => void;
  retry: () => Promise<void>;
  signOut: (reason?: ErrorCode) => Promise<void>;
  /** Signs out after the account was deleted, when the server knows nobody to say goodbye to. */
  leaveForGood: () => Promise<void>;
  /** What to do before someone chooses to leave, for as long as `LEAVING_MS` allows. */
  setBeforeLeaving: (work: (() => Promise<unknown>) | null) => void;
};

const RETRY_MS = 5_000;
const LEAVING_MS = 3_000;
const CLEARING_MS = 1_000;
/** Without internet, supabase-js can take half a minute to let go of a session. */
const LETTING_GO_MS = 5_000;
/** After this, what was seen last is better than nothing. */
export const LATE_MS = 3_000;

const SessionContext = createContext<SessionValue | null>(null);

function fromSession(session: Session | null, current?: SessionState): SessionState {
  if (!session) return { phase: 'signedOut' };
  const userId = session.user.id;
  const wasGuest =
    current?.phase === 'signedOut' ||
    (current?.phase === 'signedIn' && current.userId === userId && current.wasGuest);
  const email = session.user.email ? tidyEmail(session.user.email) : null;
  return { phase: 'signedIn', userId, accessToken: session.access_token, wasGuest, email };
}

/** Everything they ask for fails with `network` until the session is renewed. */
async function provisional(): Promise<SessionState | null> {
  const person = await readSavedPerson();
  if (!person) return null;
  const { userId, accessToken, email } = person;
  const isProvisional = true;
  return { phase: 'signedIn', userId, accessToken, wasGuest: false, email: email && tidyEmail(email), isProvisional };
}

const isProvisional = (session: SessionState) =>
  session.phase === 'signedIn' && session.isProvisional === true;

async function readSavedSession(): Promise<SessionState> {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (isAuthRetryableFetchError(error)) {
      return (await provisional()) ?? { phase: 'unavailable', error: authErrorCode(error) };
    }
    return fromSession(data.session);
  } catch (error) {
    return { phase: 'unavailable', error: authErrorCode(error) };
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionState>({ phase: 'loading' });
  const [notice, setNotice] = useState<ErrorCode | null>(null);
  const [goal, setGoal] = useState<Goal | null>(null);
  const [isVisiting, setIsVisiting] = useState(false);

  const latest = useRef(session);
  useEffect(() => {
    latest.current = session;
  }, [session]);
  const isLeaving = useRef(false);
  /** The server ended it while the phone was offline, and they should know why they are out. */
  const explain = useCallback(() => {
    if (isProvisional(latest.current) && !isLeaving.current) setNotice('not_signed_in');
  }, []);

  const read = useCallback(async () => {
    const saved = await readSavedSession();
    if (saved.phase === 'signedOut') explain();
    setSession((current) => {
      if (current.phase === 'loading') return saved;
      if (isProvisional(current)) {
        return saved.phase === 'unavailable' || isProvisional(saved) ? current : saved;
      }
      if (current.phase === 'unavailable' && saved.phase !== 'unavailable') return saved;
      // An auth event that arrived meanwhile is newer than what was read.
      return current;
    });
  }, [explain]);

  const isLoading = session.phase === 'loading';
  useEffect(() => {
    if (!isLoading) return;
    const timer = setTimeout(() => {
      void provisional().then((person) => {
        if (person) setSession((current) => (current.phase === 'loading' ? person : current));
      });
    }, LATE_MS);
    return () => clearTimeout(timer);
  }, [isLoading]);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      // INITIAL_SESSION is null both when signed out and when offline, so `read` handles startup.
      if (event === 'INITIAL_SESSION') return;
      if (!next) {
        explain();
        setGoal(null);
        setIsVisiting(false);
      }
      setSession((current) => fromSession(next, current));
    });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sets state only after an await
    void read();
    return () => data.subscription.unsubscribe();
  }, [explain, read]);

  // After a failure supabase-js answers from memory for a minute, even back online, so asking often
  // costs nothing and picks up the first real attempt.
  const isUnsure = session.phase === 'unavailable' || isProvisional(session);
  useEffect(() => {
    if (!isUnsure) return;
    const timer = setInterval(() => void read(), RETRY_MS);
    return () => clearInterval(timer);
  }, [isUnsure, read]);

  const retry = useCallback(async () => {
    setSession({ phase: 'loading' });
    await read();
  }, [read]);

  const accessToken = session.phase === 'signedIn' ? session.accessToken : null;
  const latestToken = useRef(accessToken);
  useEffect(() => {
    latestToken.current = accessToken;
  }, [accessToken]);

  const beforeLeaving = useRef<(() => Promise<unknown>) | null>(null);
  const setBeforeLeaving = useCallback((work: (() => Promise<unknown>) | null) => {
    beforeLeaving.current = work;
  }, []);

  const leave = useCallback(
    async (reason?: ErrorCode, isGoneForGood = false) => {
      // First of all, and without internet too: anyone can see the home screen.
      await inTime(clearWidget(), CLEARING_MS).catch(() => {});
      // Without a session there is nothing left to ask the server.
      if (!reason && !isGoneForGood && beforeLeaving.current) {
        await inTime(beforeLeaving.current(), LEAVING_MS).catch(() => {});
      }
      setNotice(reason ?? null);
      setGoal(null);
      setIsVisiting(false);
      const isGone = await inTime(supabase.auth.signOut({ scope: 'local' }), LETTING_GO_MS).then(
        (answer) => answer !== null && !answer.error,
        () => false
      );
      // Someone may already have signed in again while that was finishing.
      const isStillTheirs = latestToken.current === null || latestToken.current === accessToken;
      // This person must not be signed in again at the next launch.
      if (!isGone && isStillTheirs) await forgetSession().catch(() => {});
      setSession((current) => {
        const signedInAgain =
          current.phase === 'signedIn' && current.accessToken !== accessToken;
        return signedInAgain ? current : { phase: 'signedOut' };
      });
    },
    [accessToken]
  );

  const leaveInTurn = useCallback(
    async (reason?: ErrorCode, isGoneForGood?: boolean) => {
      const letGo = holdTurns();
      isLeaving.current = true;
      try {
        await leave(reason, isGoneForGood);
      } finally {
        isLeaving.current = false;
        letGo();
      }
    },
    [leave]
  );
  const signOut = useCallback((reason?: ErrorCode) => leaveInTurn(reason), [leaveInTurn]);
  const leaveForGood = useCallback(() => leaveInTurn(undefined, true), [leaveInTurn]);

  const clearNotice = useCallback(() => setNotice(null), []);
  const visit = useCallback(() => setIsVisiting(true), []);

  const value = useMemo(
    () => ({
      session,
      notice,
      clearNotice,
      goal,
      setGoal,
      isVisiting,
      visit,
      retry,
      signOut,
      leaveForGood,
      setBeforeLeaving,
    }),
    [
      session,
      notice,
      clearNotice,
      goal,
      isVisiting,
      visit,
      retry,
      signOut,
      leaveForGood,
      setBeforeLeaving,
    ]
  );

  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession(): SessionValue {
  const value = use(SessionContext);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
}
