import AsyncStorage from '@react-native-async-storage/async-storage';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import { cleanup, screen } from 'expo-router/testing-library';

import { secureSession } from '@/lib/secure-session';

import { advance, appClient, openApp, server, signUpOnScreen, startServer } from './harness';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

const LONG = 120_000;
const STORAGE_KEY = 'sb-proxima-auth-token';
const HOURS = 60 * 60_000;
const MINUTES = 60_000;

beforeAll(startServer, 60_000);
// The library tells about each of them.
beforeEach(() => void jest.spyOn(console, 'warn').mockImplementation(() => {}));
afterEach(async () => {
  Object.assign(server, { online: true, intercept: null, clockAheadMs: 0 });
  await cleanup();
  await appClient().auth.signOut({ scope: 'local' });
  // What a refusal leaves behind must not reach the next test.
  await advance(2 * MINUTES, 30_000);
});
afterAll(() => server.db.close());

const isRenewal = (path: string) => path.includes('grant_type=refresh_token');
const renewals = () => server.log.filter(isRenewal).length;
const saved = async () => JSON.parse((await secureSession.getItem(STORAGE_KEY)) ?? 'null');

/** Opening it in a test takes away every timer, also the one that renews the session. */
async function start() {
  await openApp();
  await appClient().auth.startAutoRefresh();
}

/** Signed in, closed, and opened again after the session ran out. */
async function openWithOldSession(email: string, changeServer: () => void) {
  await openApp();
  await signUpOnScreen('Ada', email);
  await cleanup();
  await appClient().auth.stopAutoRefresh();
  const session = { ...(await saved()), expires_at: Math.floor(Date.now() / 1000) - 60 };
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  server.log = [];
  changeServer();
  await start();
}

describe.each([
  ['fast', -2 * HOURS],
  ['slow', 2 * HOURS],
])('on a phone that is two hours %s', (name, ahead) => {
  it('renews the session about once an hour, and stays signed in', async () => {
    server.clockAheadMs = ahead;
    await start();
    await signUpOnScreen('Ada', `ada-${name}@example.com`);
    server.log = [];
    await advance(10 * MINUTES, 15_000);
    expect(renewals()).toBe(0);
    await advance(55 * MINUTES, 15_000);
    expect(renewals()).toBe(1);
    expect(screen).not.toHavePathname('/sign-in');
    expect((await appClient().auth.getSession()).data.session).not.toBeNull();
    // By the phone's own clock.
    expect((await saved()).expires_at * 1000).toBeGreaterThan(Date.now());
  }, LONG);

  it('gets out of the circle with a session that an older version saved', async () => {
    server.clockAheadMs = ahead;
    await openWithOldSession(`ada-old-${name}@example.com`, () => {});
    await advance(10 * MINUTES, 15_000);
    expect(renewals()).toBe(1);
    expect(screen).toHavePathname('/home');
  }, LONG);
});

it.each([429, 540, 404])('keeps an old session while the server answers %i', async (status) => {
  await openWithOldSession(`ada-${status}@example.com`, () => {
    server.intercept = (path) =>
      isRenewal(path) ? new Response('{"message":"not now"}', { status }) : null;
  });
  await advance(50_000);
  // Left alone, although the app and the library both try again.
  expect(renewals()).toBe(1);
  expect(screen).not.toHavePathname('/sign-in');
  expect(await saved()).not.toBeNull();
  // What the widget's hourly run goes by: not knowing is not the same as nobody.
  const { data, error } = await appClient().auth.getSession();
  expect([data.session, isAuthRetryableFetchError(error)]).toEqual([null, true]);

  server.intercept = null;
  await advance(3 * MINUTES, 5_000);
  expect(screen).toHavePathname('/home');
  expect(await saved()).not.toBeNull();
}, LONG);

it.each([400, 401, 403])('still signs out when the session is really over (%i)', async (status) => {
  await openWithOldSession(`ada-${status}@example.com`, () => {
    const body = JSON.stringify({ error_code: 'refresh_token_not_found', msg: 'Gone' });
    server.intercept = (path) => (isRenewal(path) ? new Response(body, { status }) : null);
  });
  await advance(5_000);
  // Opening it in a test goes on from Sign in as a guest.
  expect(screen.getByText('Hi there')).toBeTruthy();
  expect(await saved()).toBeNull();
}, LONG);
