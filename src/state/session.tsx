import { isAuthRetryableFetchError, type Session } from '@supabase/supabase-js';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { authErrorCode } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import type { ErrorCode } from '@/types/pairing';

export type SessionState =
  | { phase: 'loading' }
  /** There is a saved session, but it could not be renewed, usually because the phone is offline. */
  | { phase: 'unavailable'; error: ErrorCode }
  | { phase: 'signedOut' }
  | { phase: 'signedIn'; userId: string; accessToken: string };

type SessionValue = {
  session: SessionState;
  /** Why the person was signed out, if they did not choose to. */
  notice: ErrorCode | null;
  clearNotice: () => void;
  retry: () => Promise<void>;
  signOut: (reason?: ErrorCode) => Promise<void>;
};

const RETRY_MS = 5_000;

const SessionContext = createContext<SessionValue | null>(null);

function fromSession(session: Session | null): SessionState {
  if (!session) return { phase: 'signedOut' };
  return { phase: 'signedIn', userId: session.user.id, accessToken: session.access_token };
}

async function readSavedSession(): Promise<SessionState> {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (isAuthRetryableFetchError(error)) {
      return { phase: 'unavailable', error: authErrorCode(error) };
    }
    return fromSession(data.session);
  } catch (error) {
    return { phase: 'unavailable', error: authErrorCode(error) };
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionState>({ phase: 'loading' });
  const [notice, setNotice] = useState<ErrorCode | null>(null);

  const read = useCallback(async () => {
    const saved = await readSavedSession();
    setSession((current) => {
      if (current.phase === 'loading') return saved;
      if (current.phase === 'unavailable' && saved.phase !== 'unavailable') return saved;
      // An auth event that arrived meanwhile is newer than what was read.
      return current;
    });
  }, []);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      // INITIAL_SESSION is null both when signed out and when offline, so `read` handles startup.
      if (event !== 'INITIAL_SESSION') setSession(fromSession(next));
    });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sets state only after an await
    void read();
    return () => data.subscription.unsubscribe();
  }, [read]);

  // After a failure supabase-js answers from memory for a minute, even back online, so asking often
  // costs nothing and picks up the first real attempt.
  const unavailable = session.phase === 'unavailable';
  useEffect(() => {
    if (!unavailable) return;
    const timer = setInterval(() => void read(), RETRY_MS);
    return () => clearInterval(timer);
  }, [unavailable, read]);

  const retry = useCallback(async () => {
    setSession({ phase: 'loading' });
    await read();
  }, [read]);

  const accessToken = session.phase === 'signedIn' ? session.accessToken : null;

  const signOut = useCallback(
    async (reason?: ErrorCode) => {
      setNotice(reason ?? null);
      try {
        await supabase.auth.signOut({ scope: 'local' });
      } catch {
        // Nothing to do: the session is dropped below either way.
      }
      setSession((current) => {
        // Someone may already have signed in again while the request was finishing.
        const signedInAgain =
          current.phase === 'signedIn' && current.accessToken !== accessToken;
        return signedInAgain ? current : { phase: 'signedOut' };
      });
    },
    [accessToken]
  );

  const clearNotice = useCallback(() => setNotice(null), []);

  const value = useMemo(
    () => ({ session, notice, clearNotice, retry, signOut }),
    [session, notice, clearNotice, retry, signOut]
  );

  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession(): SessionValue {
  const value = use(SessionContext);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
}
