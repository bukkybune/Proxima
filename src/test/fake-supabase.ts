import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';
import { AppState, type AppStateStatus } from 'react-native';

import type { Goal, Goals, GoalsSide, List, Todo } from '@/types/goals';
import type { MemoriesPage, Memory } from '@/types/memories';
import type { NotesPage } from '@/types/notes';
import { NEEDED_DATABASE_LEVEL, type PairingStatus } from '@/types/pairing';

/** Stands in for `@/lib/supabase`: jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase')) */

type FakeSession = { access_token: string; user: { id: string; email?: string } };
type AuthListener = (event: string, session: FakeSession | null) => void;
export type RpcReply = { data: unknown; error: unknown; status: number };

let configured = true;
let savedSession: FakeSession | null = null;
let authListeners: AuthListener[] = [];
/** The pictures bucket. */
export const bucket = {
  upload: jest.fn<Promise<{ error: unknown }>, [string, Uint8Array, object]>(),
  createSignedUrl: jest.fn<Promise<{ data: unknown; error: unknown }>, [string, number]>(),
  createSignedUrls: jest.fn<Promise<{ data: unknown; error: unknown }>, [string[], number]>(),
  remove: jest.fn<Promise<{ data: unknown; error: unknown }>, [string[]]>(),
};
/** What each signed address answers with. */
export const download = jest.fn<Promise<Uint8Array>, [string]>();

let appStateListeners: ((state: AppStateStatus) => void)[] = [];

type RpcArgs = [string, Record<string, string | null>?];
/** As the last status said, so that the goals agree with it. */
let isPaired = false;
const GOAL_FUNCTIONS = /goal|todo|list|suggest|proof/;

/** The functions about goals. Apart, so that most tests need not think of them. */
export const goalsRpc = jest.fn<
  Promise<RpcReply>,
  [string, Record<string, string | number | boolean | null>?]
>();

/** The functions about memories. Apart for the same reason. */
export const memoriesRpc = jest.fn<Promise<RpcReply>, RpcArgs>();

/** And the functions about notes. */
export const notesRpc = jest.fn<
  Promise<RpcReply>,
  [string, Record<string, string | boolean | null>?]
>();

export const supabase = {
  rpc: new Proxy(jest.fn<Promise<RpcReply>, RpcArgs>(), {
    apply: async (rpc, self, args: RpcArgs) => {
      if (GOAL_FUNCTIONS.test(args[0])) return goalsRpc(...args);
      if (/memor|scrapbook/.test(args[0])) return memoriesRpc(...args);
      if (/note/.test(args[0])) return notesRpc(...args);
      const reply: RpcReply = await Reflect.apply(rpc, self, args);
      const status = (reply?.data as { data?: PairingStatus } | null)?.data;
      if (status?.me) isPaired = Boolean(status.pair);
      return reply;
    },
  }),
  storage: { from: jest.fn() },
  auth: {
    getSession: jest.fn(),
    refreshSession: jest.fn(),
    onAuthStateChange: jest.fn(),
    signInWithPassword: jest.fn(),
    signUp: jest.fn(),
    resend: jest.fn(),
    signOut: jest.fn(),
    verifyOtp: jest.fn(),
    updateUser: jest.fn(),
    resetPasswordForEmail: jest.fn(),
  },
};

/** What `freshClient` gives. The app's own session knows nothing of it. */
export const fresh = {
  rpc: jest.fn<Promise<RpcReply>, [string]>(),
  auth: {
    signInWithPassword: jest.fn(),
    verifyOtp: jest.fn(),
    updateUser: jest.fn(),
    signOut: jest.fn(),
  },
};
export const freshClient = () => fresh;

export function setConfigured(value: boolean) {
  configured = value;
}

// A getter, so a test can change it after the layout has imported it.
Object.defineProperty(exports, 'isConfigured', { enumerable: true, get: () => configured });

export function fakeSession(
  userId = 'user-a',
  token = `token-${userId}`,
  email = `${userId}@example.com`
): FakeSession {
  return { access_token: token, user: { id: userId, email } };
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

  void AsyncStorage.clear();
  for (const place of [Paths.cache, Paths.document]) {
    for (const item of place.list()) item.delete();
  }
  supabase.storage.from.mockReset().mockReturnValue(bucket);
  bucket.upload.mockReset().mockResolvedValue({ error: null });
  bucket.createSignedUrl.mockReset().mockImplementation(async (path) => ({
    data: { signedUrl: `https://signed.example/${path}` },
    error: null,
  }));
  bucket.createSignedUrls.mockReset().mockImplementation(async (paths) => ({
    data: paths.map((path) => ({
      path,
      signedUrl: `https://signed.example/${path}`,
      error: null,
    })),
    error: null,
  }));
  bucket.remove.mockReset().mockResolvedValue({ data: [], error: null });
  download.mockReset().mockImplementation(async () => jpeg());
  jest.spyOn(File, 'downloadFileAsync').mockImplementation(async (url, to) => {
    const file = to as File;
    file.create();
    file.writeSync(await download(url));
    return file;
  });

  const { auth, rpc } = supabase;
  rpc.mockReset().mockResolvedValue(ok(unpaired()));
  goalsRpc.mockReset().mockImplementation(async () =>
    okGoals(goals({ theirs: isPaired ? NO_SIDE : null }))
  );
  memoriesRpc.mockReset().mockImplementation(async () => ok(memoriesPage([])));
  notesRpc.mockReset().mockImplementation(async () => ok(notesPage([])));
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
  auth.verifyOtp.mockReset().mockImplementation(async () => {
    emitAuth('SIGNED_IN', fakeSession());
    return { data: {}, error: null };
  });
  auth.updateUser.mockReset().mockResolvedValue({ data: {}, error: null });
  auth.resetPasswordForEmail.mockReset().mockResolvedValue({ data: {}, error: null });
  fresh.rpc.mockReset().mockResolvedValue(ok({ remove: [] }));
  for (const call of Object.values(fresh.auth)) {
    call.mockReset().mockResolvedValue({ data: {}, error: null });
  }
}

/** A tiny JPEG whose header says it is this big. */
export function jpeg(width = 1080, height = 810): Uint8Array<ArrayBuffer> {
  const size = [height >> 8, height & 255, width >> 8, width & 255];
  const frame = [0xff, 0xc0, 0x00, 0x0b, 8, ...size, 1, 1, 0x11, 0];
  return new Uint8Array([0xff, 0xd8, ...frame, 0xff, 0xda, 0x00, 0x02, 0x11, 0xff, 0xd9]);
}

export const memoriesPage = (
  entries: Memory[],
  rest: Partial<MemoriesPage> = {}
): MemoriesPage => ({ entries, next: null, remove: [], gone: [], ...rest });

/** `none` is the version every status here names, unless a test says otherwise. */
export const notesPage = (
  notes: NotesPage['notes'],
  rest: Partial<NotesPage> = {}
): NotesPage => ({ version: 'none', ready: [], notes, next: null, ...rest });

export const CODE = 'K7M42RXH';

export function unpaired(withCode = false): PairingStatus {
  return {
    me: { display_name: 'Ada', mood: null, picture: null, has_history: false },
    pair: null,
    invite: withCode ? { code: CODE, expires_at: '2026-12-23T16:00:00.123456+00:00' } : null,
    goals_version: 'none',
    notes_version: 'none',
    notes_new: false,
    level: NEEDED_DATABASE_LEVEL,
  };
}

export function paired(): PairingStatus {
  return {
    me: { display_name: 'Ada', mood: null, picture: null, has_history: false },
    pair: {
      paired_at: '2026-12-22T16:00:00.123456+00:00',
      partner: { display_name: 'Tolu', mood: null, picture: null },
      home: {
        // This machine's own, so that nothing has to be sent.
        time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        has_place: false,
        distance_km: null,
        both_up: false,
        countdown: null,
        since: null,
      },
      nudges: { sent: { thinking: null, did_it: null }, got: [] },
      question: null,
    },
    invite: null,
    goals_version: 'none',
    notes_version: 'none',
    notes_new: false,
    level: NEEDED_DATABASE_LEVEL,
  };
}

export const LIST: List = { id: 'list-my-goals', name: 'My goals' };

export const NO_SIDE: GoalsSide = {
  done: 0,
  total: 0,
  lists: [],
  goals: [],
  reached: [],
  loose: { todos: [], suggestions: [] },
};

/** `none` is the version every status here names, unless a test says otherwise. */
export function goals(part: Partial<Goals> = {}): Goals {
  return { version: 'none', mine: NO_SIDE, theirs: null, ...part };
}

export function sideOf(...all: Goal[]): GoalsSide {
  const sum = (count: 'done' | 'total') => all.reduce((total, goal) => total + goal[count], 0);
  return { ...NO_SIDE, done: sum('done'), total: sum('total'), lists: [LIST], goals: all };
}

const idOf = (kind: string, words: string) => `${kind}-${words.replaceAll(' ', '-')}`;

export function goalOf(title: string, todos: Todo[], part: Partial<Goal> = {}): Goal {
  const done = todos.filter(({ state }) => state === 'done').length;
  const id = idOf('goal', title);
  return {
    id,
    list_id: LIST.id,
    title,
    shared: true,
    done,
    total: todos.length,
    todos,
    suggestions: [],
    ...part,
  };
}

export function todoOf(words: string, part: Partial<Todo> = {}): Todo {
  return {
    id: idOf('todo', words),
    words,
    day: null,
    state: 'open',
    shared: true,
    said_at: part.state === 'waiting' ? '2026-12-23T16:00:00.123456+00:00' : null,
    checked_by: null,
    proof: null,
    ...part,
  };
}

export function okGoals(data: Goals): RpcReply {
  return { data: { ok: true, data }, error: null, status: 200 };
}

export function ok(data: PairingStatus | MemoriesPage | NotesPage | { remove: string[] }): RpcReply {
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

export function lastArgs(name: string) {
  return supabase.rpc.mock.calls.filter(([called]) => called === name).at(-1)?.[1];
}
