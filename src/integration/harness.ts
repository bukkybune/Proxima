import { randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { File } from 'expo-file-system';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { AppState, type AppStateStatus } from 'react-native';

import { jpeg } from '@/test/fake-supabase';
import type { Goals, TodoAction } from '@/types/goals';
import type { MemoriesPage, MemoriesResult } from '@/types/memories';
import type { NotesResult } from '@/types/notes';
import type { NudgeKind } from '@/types/nudges';
import type { PairingResult } from '@/types/pairing';
import type { StartPictureResult } from '@/types/sharing';

import { TestServer } from './server';

const realSetImmediate = setImmediate;
let listeners: ((state: AppStateStatus) => void)[] = [];

export const server = new TestServer();

/** Lets the database and the app finish, without moving the clock. */
export async function settle(rounds = 25) {
  await act(async () => {
    for (let i = 0; i < rounds; i += 1) {
      await new Promise<void>((resolve) => realSetImmediate(() => resolve()));
      await jest.advanceTimersByTimeAsync(0);
    }
  });
}

export async function advance(ms: number, step = 1_000) {
  for (let passed = 0; passed < ms; passed += step) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(Math.min(step, ms - passed));
    });
    await settle(6);
  }
}

export async function press(name: string) {
  await fireEvent.press(screen.getByLabelText(name, { exact: true }));
  await settle();
}

export async function type(label: string, value: string) {
  await fireEvent.changeText(screen.getByLabelText(label), value);
}

export async function appState(state: AppStateStatus) {
  AppState.currentState = state;
  await act(async () => [...listeners].forEach((listener) => listener(state)));
  await settle();
}

export async function startServer() {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://proxima.example';
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.push(listener);
    const remove = () => {
      listeners = listeners.filter((item) => item !== listener);
    };
    return { remove } as ReturnType<typeof AppState.addEventListener>;
  });
  globalThis.fetch = server.fetch as typeof fetch;
  jest.spyOn(File, 'downloadFileAsync').mockImplementation(async (url, to) => {
    const response = await server.fetch(url);
    if (!response.ok) throw new Error('Refused');
    const file = to as File;
    file.create();
    file.writeSync(new Uint8Array(await response.arrayBuffer()));
    return file;
  });
  await server.start();
}

/** The app's own client. Loaded late, because it reads the settings that `startServer` fills in. */
export function appClient() {
  return jest.requireActual<typeof import('@/lib/supabase')>('@/lib/supabase').supabase;
}

export async function openApp(initialUrl = '/') {
  const app = await renderRouter('./src/app', { initialUrl });
  await settle();
  // A guest starts on Sign in. Most tests start behind it, on Home.
  if (initialUrl === '/' && screen.queryByLabelText('Continue as guest')) await press('Continue as guest');
  return app;
}

/** Someone else's phone: its own supabase-js client with its own saved session. */
export function otherPhone() {
  const client = createClient('https://proxima.example', 'anon-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: server.fetch as typeof fetch },
  });
  const call = async <Result = PairingResult,>(
    name: string,
    args?: Record<string, string | number | boolean | null>
  ): Promise<Result> => {
    const { data, error } = await client.rpc(name, args);
    if (error) throw new Error(error.message);
    return data as Result;
  };
  const goals = async (name: string, args?: Record<string, string | number | null>) => {
    const reply = await call<{ ok: true; data: Goals } | { ok: false; error: string }>(name, args);
    if (!reply.ok) throw new Error(reply.error);
    return reply.data;
  };
  const pictures = client.storage.from('pictures');
  return {
    signUp: async (display_name: string, email: string) => {
      const options = { data: { display_name } };
      const { error } = await client.auth.signUp({ email, password: 'password1', options });
      if (error) throw error;
    },
    getMyStatus: () => call('get_my_status'),
    createInvite: () => call('create_invite'),
    redeemInvite: (code: string) => call('redeem_invite', { p_code: code }),
    unpair: () => call('unpair'),
    setMood: (p_emoji: string, p_words: string | null) =>
      call('set_mood', { p_client_id: null, p_emoji, p_words }),
    sendPicture: async (p_caption: string | null) => {
      const started = await call<StartPictureResult>('start_picture');
      if (!started.ok) throw new Error(started.error);
      const { path } = started.data;
      const options = { contentType: 'image/jpeg', upsert: true };
      const { error } = await pictures.upload(path, jpeg(), options);
      if (error) throw error;
      return call('finish_picture', { p_path: path, p_caption });
    },
    getGoals: () => goals('get_goals'),
    /** In a new list, and shown to the person they are paired with now. */
    addGoal: async (p_title: string) => {
      const status = await call('get_my_status');
      const p_paired_at = status.ok ? (status.data.pair?.paired_at ?? null) : null;
      const p_list_id = randomUUID();
      await goals('add_list', { p_id: p_list_id, p_name: 'This year' });
      return goals('add_list_goal', { p_id: randomUUID(), p_list_id, p_title, p_paired_at });
    },
    suggest: (p_goal_id: string, p_words: string) =>
      goals('suggest_todo', { p_id: randomUUID(), p_goal_id, p_words, p_day: null }),
    move: (p_id: string, p_action: TodoAction, p_seen: string | null) =>
      goals('move_todo', { p_id, p_action, p_seen, p_proof_path: null }),
    reach: (p_id: string) =>
      goals('change_goal', { p_id, p_action: 'finish', p_paired_at: null }),
    getMemories: async (): Promise<MemoriesPage> => {
      const reply = await call<MemoriesResult>('get_memories', { p_zone: 'UTC', p_before: null });
      if (!reply.ok) throw new Error(reply.error);
      return reply.data;
    },
    /** Its clock is the phone's own, unless it says otherwise. */
    saveTimeZone: (p_zone: string) => call('save_time_zone', { p_zone }),
    savePlace: async (p_latitude: number, p_longitude: number) => {
      const status = await call('get_my_status');
      const p_paired_at = status.ok ? (status.data.pair?.paired_at ?? null) : null;
      return call('save_place', { p_latitude, p_longitude, p_paired_at });
    },
    saveCountdown: async (p_words: string, p_day: string) => {
      const status = await call('get_my_status');
      const pair = status.ok ? status.data.pair : null;
      return call('save_countdown', {
        p_words,
        p_day,
        p_seen: pair?.home.countdown?.changed_at ?? null,
        p_paired_at: pair?.paired_at ?? null,
      });
    },
    nudge: async (p_kind: NudgeKind) => {
      const status = await call('get_my_status');
      const p_paired_at = status.ok ? (status.data.pair?.paired_at ?? null) : null;
      return call('send_nudge', { p_id: randomUUID(), p_kind, p_paired_at });
    },
    savePhone: (p_token: string) => call('save_phone', { p_token }),
    deletePicture: (p_id: string) =>
      call('delete_memory', { p_kind: 'picture', p_id, p_zone: 'UTC' }),
    /** Sealed when it has a moment to open at. */
    addNote: async (p_words: string, part: { saidBy?: string; opensAt?: string } = {}) => {
      const status = await call('get_my_status');
      const written = {
        p_id: randomUUID(),
        p_words,
        p_is_quote: part.saidBy !== undefined,
        p_said_by: part.saidBy ?? null,
        p_paired_at: status.ok ? (status.data.pair?.paired_at ?? null) : null,
      };
      const reply = part.opensAt
        ? await call<NotesResult>('seal_note', { ...written, p_opens_at: part.opensAt })
        : await call<NotesResult>('add_note', { ...written, p_opens_on: null });
      if (!reply.ok) throw new Error(reply.error);
      return reply.data;
    },
    getNotes: async () => {
      const reply = await call<NotesResult>('get_notes', { p_after: null });
      if (!reply.ok) throw new Error(reply.error);
      return reply.data;
    },
    /** The picture's bytes, or null if this person may not see it. */
    see: async (path: string) => {
      const { data } = await pictures.createSignedUrl(path, 60);
      if (!data) return null;
      const response = await server.fetch(data.signedUrl);
      return new Uint8Array(await response.arrayBuffer());
    },
  };
}

/** From Home, as a guest. */
export async function signUpOnScreen(name: string, email: string) {
  await press('Invite');
  await type('Your name', name);
  await type('Email', email);
  await type('Password (at least 8 characters)', 'password1');
  await press('Create account');
}

/** From Home, as a guest. */
export async function signInOnScreen(email: string) {
  // Signing out already leads there.
  if (!screen.queryByLabelText('Email')) await press('Sign in');
  await type('Email', email);
  await type('Password', 'password1');
  await press('Sign in');
}

export function codeOnScreen(): string {
  return screen.getByText(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/).props.children as string;
}
