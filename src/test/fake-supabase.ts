import { AppState, type AppStateStatus } from 'react-native';

import type { PairingStatus } from '@/types/pairing';

/** Stands in for `@/lib/supabase`: jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase')) */

type FakeSession = { access_token: string; user: { id: string } };
type AuthListener = (event: string, session: FakeSession | null) => void;
export type RpcReply = { data: unknown; error: unknown; status: number };

let configured = true;
let savedSession: FakeSession | null = null;
let authListeners: AuthListener[] = [];
let appStateListeners: ((state: AppStateStatus) => void)[] = [];

export const supabase = {
  rpc: jest.fn<Promise<RpcReply>, [string, Record<string, string>?]>(),
  auth: {
    getSession: jest.fn(),
    refreshSession: jest.fn(),
    onAuthStateChange: jest.fn(),
    signInWithPassword: jest.fn(),
    signUp: jest.fn(),
    resend: jest.fn(),
    signOut: jest.fn(),
  },
};

export function setConfigured(value: boolean) {
  configured = value;
}

// A getter, so a test can change it after the layout has imported it.
Object.defineProperty(exports, 'isConfigured', { enumerable: true, get: () => configured });

export function fakeSession(userId = 'user-a', token = `token-${userId}`): FakeSession {
  return { access_token: token, user: { id: userId } };
}

export function emitAuth(event: string, session: FakeSession | null) {
  savedSession = session;
  authListeners.forEach((listener) => listener(event, session));
}

export function emitAppState(state: AppStateStatus) {
  AppState.currentState = state;
  [...appStateListeners].forEach((listener) => listener(state));
}

export function resetFakes({ session = null }: { session?: FakeSession | null } = {}) {
  configured = true;
  savedSession = session;
  authListeners = [];
  appStateListeners = [];
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appStateListeners.push(listener);
    return {
      remove: () => {
        appStateListeners = appStateListeners.filter((item) => item !== listener);
      },
    } as ReturnType<typeof AppState.addEventListener>;
  });

  const { auth, rpc } = supabase;
  rpc.mockReset().mockResolvedValue(ok(unpaired()));
  auth.getSession
    .mockReset()
    .mockImplementation(async () => ({ data: { session: savedSession }, error: null }));
  auth.refreshSession
    .mockReset()
    .mockImplementation(async () => ({ data: { session: savedSession }, error: null }));
  auth.onAuthStateChange.mockReset().mockImplementation((listener: AuthListener) => {
    authListeners.push(listener);
    return { data: { subscription: { unsubscribe: jest.fn() } } };
  });
  auth.signInWithPassword.mockReset().mockImplementation(async () => {
    emitAuth('SIGNED_IN', fakeSession());
    return { data: {}, error: null };
  });
  auth.signUp.mockReset().mockResolvedValue({ data: { session: null }, error: null });
  auth.resend.mockReset().mockResolvedValue({ data: {}, error: null });
  auth.signOut.mockReset().mockImplementation(async () => {
    emitAuth('SIGNED_OUT', null);
    return { error: null };
  });
}

export const CODE = 'K7M42RXH';

export function unpaired(withCode = false): PairingStatus {
  return {
    me: { display_name: 'Ada', mood: null, picture: null, has_history: false },
    pair: null,
    invite: withCode ? { code: CODE, expires_at: '2026-12-23T16:00:00.123456+00:00' } : null,
  };
}

export function paired(): PairingStatus {
  return {
    me: { display_name: 'Ada', mood: null, picture: null, has_history: false },
    pair: {
      paired_at: '2026-12-22T16:00:00.123456+00:00',
      partner: { display_name: 'Tolu', mood: null, picture: null },
    },
    invite: null,
  };
}

export function ok(data: PairingStatus): RpcReply {
  return { data: { ok: true, data }, error: null, status: 200 };
}

export function refused(error: string): RpcReply {
  return { data: { ok: false, error }, error: null, status: 200 };
}

export function failed(status: number): RpcReply {
  return { data: null, error: { message: 'failed' }, status };
}

/** An answer the test sends when it is ready. */
export function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

export function callsTo(name: string): number {
  return supabase.rpc.mock.calls.filter(([called]) => called === name).length;
}
