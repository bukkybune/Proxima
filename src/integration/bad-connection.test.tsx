import AsyncStorage from '@react-native-async-storage/async-storage';
import { cleanup, screen } from 'expo-router/testing-library';

import { secureSession } from '@/lib/secure-session';
import { ERROR_MESSAGES } from '@/types/pairing';

import {
  advance,
  appClient,
  codeOnScreen,
  openApp,
  otherPhone,
  press,
  server,
  settle,
  signInOnScreen,
  signUpOnScreen,
  startServer,
  type,
} from './harness';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

const LONG = 120_000;
const STORAGE_KEY = 'sb-proxima-auth-token';

beforeAll(startServer);
afterEach(async () => {
  Object.assign(server, { online: true, intercept: null, clockAheadMs: 0 });
  await cleanup();
  await appClient().auth.signOut({ scope: 'local' });
});
afterAll(() => server.db.close());

it('stays signed in past the hour on a phone whose clock is slow', async () => {
  server.clockAheadMs = 5 * 60_000;
  await openApp();
  await signUpOnScreen('Ada', 'ada1@example.com');
  const tolu = otherPhone();
  await tolu.signUp('Tolu', 'tolu1@example.com');
  await press('Create a code');
  await tolu.redeemInvite(codeOnScreen());
  await advance(3_000);
  await advance(62 * 60_000, 15_000);
  expect(screen).toHavePathname('/home');
}, LONG);

it('never runs a queued redeem as the next person who signs in', async () => {
  const tolu = otherPhone();
  await tolu.signUp('Tolu', 'tolu2@example.com');
  const bisi = otherPhone();
  await bisi.signUp('Bisi', 'bisi2@example.com');
  const invited = await tolu.createInvite();
  if (!invited.ok) throw new Error('Expected a code');
  await openApp();
  await signUpOnScreen('Ada', 'ada2@example.com');

  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  server.intercept = async (path, init) => {
    if (!path.includes('create_invite')) return null;
    await gate;
    return server.answer(path, init);
  };
  await press('Create a code');
  await press('I have a code');
  await type('Code', invited.data.invite!.code);
  await press('Pair');
  await press('Back');
  await press('Back');
  await press('Settings');
  await press('Sign out');
  await signInOnScreen('bisi2@example.com');
  await press('Back');
  expect(screen.getByText('Hi Bisi')).toBeTruthy();
  release();
  await settle();
  expect(await bisi.getMyStatus()).toMatchObject({ ok: true, data: { pair: null } });
}, LONG);

it('goes on polling after a reply whose body never arrives', async () => {
  await openApp();
  await signUpOnScreen('Ada', 'ada3@example.com');
  const tolu = otherPhone();
  await tolu.signUp('Tolu', 'tolu3@example.com');
  await press('Create a code');
  const code = codeOnScreen();
  let stalled = 0;
  server.intercept = (path) => {
    if (!path.includes('get_my_status') || stalled > 0) return null;
    stalled += 1;
    const response = new Response('{}');
    response.text = () => new Promise(() => {});
    return response;
  };
  await advance(3_000);
  expect(stalled).toBe(1);
  await tolu.redeemInvite(code);
  await advance(18_000);
  expect(screen).toHavePathname('/home');
}, LONG);

it('comes back by itself after opening offline with an expired session', async () => {
  await openApp();
  await signUpOnScreen('Ada', 'ada4@example.com');
  await cleanup();
  await appClient().auth.stopAutoRefresh();
  // Saved here the way the app used to, which it still reads.
  const saved = JSON.parse((await secureSession.getItem(STORAGE_KEY))!);
  saved.expires_at = Math.floor(Date.now() / 1000) - 60;
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(saved));

  server.online = false;
  await openApp();
  await advance(35_000);
  expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
  server.online = true;
  await advance(66_000);
  expect(screen).toHavePathname('/home');
}, LONG);
