import { createClient } from '@supabase/supabase-js';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { AppState, type AppStateStatus } from 'react-native';

import type { PairingResult } from '@/types/pairing';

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
  await server.start();
}

/** The app's own client. Loaded late, because it reads the settings that `startServer` fills in. */
export function appClient() {
  return jest.requireActual<typeof import('@/lib/supabase')>('@/lib/supabase').supabase;
}

export async function openApp(initialUrl = '/') {
  const app = await renderRouter('./src/app', { initialUrl });
  await settle();
  return app;
}

/** Someone else's phone: its own supabase-js client with its own saved session. */
export function otherPhone() {
  const client = createClient('https://proxima.example', 'anon-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: server.fetch as typeof fetch },
  });
  const call = async (name: string, args?: Record<string, string>) => {
    const { data, error } = await client.rpc(name, args);
    if (error) throw new Error(error.message);
    return data as PairingResult;
  };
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
  };
}

export async function signUpOnScreen(name: string, email: string) {
  await press('Create an account');
  await type('Your name', name);
  await type('Email', email);
  await type('Password (at least 8 characters)', 'password1');
  await press('Create account');
}

export async function signInOnScreen(email: string) {
  await type('Email', email);
  await type('Password', 'password1');
  await press('Sign in');
}

export function codeOnScreen(): string {
  return screen.getByText(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/).props.children as string;
}
