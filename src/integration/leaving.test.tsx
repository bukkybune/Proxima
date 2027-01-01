import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { cleanup, screen } from 'expo-router/testing-library';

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
  signUpOnScreen,
  startServer,
  type,
} from './harness';

const LONG = 120_000;
const SESSION = 'sb-proxima-auth-token';

beforeAll(startServer, 60_000);
afterEach(async () => {
  Object.assign(server, { online: true, intercept: null, confirmEmail: false });
  await cleanup();
  await appClient().auth.signOut({ scope: 'local' });
  await AsyncStorage.clear();
});
afterAll(() => server.db.close());

/** How many moods and pictures this account has. */
async function rowsOf(email: string) {
  const { rows } = await server.db.query(
    `select (select count(*)::int from public.moods where user_id = u.id) as moods,
        (select count(*)::int from public.pictures where user_id = u.id) as pictures
      from auth.users u where email = $1`,
    [email]
  );
  return rows[0];
}

async function makeThings() {
  await press('On it');
  await press('Your picture, Add a picture, On it');
  await press('Choose a picture');
  await type('Add a few words', 'my words');
  await press('Save');
}

const never = () => new Promise<Response>(() => {});

const signedOut = () =>
  new Response(JSON.stringify({ ok: false, error: 'not_signed_in' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

it("never sends one person's unsent picture as the next person", async () => {
  const bisi = otherPhone();
  await bisi.signUp('Bisi', 'bisi1@example.com');
  await openApp();
  await signUpOnScreen('Ada', 'ada1@example.com');
  await press('Back');
  await press('Your picture, Add a picture');
  await press('Choose a picture');
  await type('Add a few words', 'private words');
  server.intercept = (path) => (path.includes('start_picture') ? signedOut() : null);
  await press('Save');
  server.intercept = null;
  expect(screen).toHavePathname('/sign-in');
  expect(screen.getByText(ERROR_MESSAGES.not_signed_in)).toBeTruthy();
  await type('Email', 'bisi1@example.com');
  await type('Password', 'password1');
  await press('Sign in');
  expect(screen).toHavePathname('/home');
  expect(screen.getByText('Hi Bisi')).toBeTruthy();
  expect(await rowsOf('bisi1@example.com')).toEqual({ moods: 0, pictures: 0 });
}, LONG);

it('says why after the session was revoked', async () => {
  const tolu = otherPhone();
  await tolu.signUp('Tolu', 'tolu2@example.com');
  await openApp();
  await signUpOnScreen('Ada', 'ada2@example.com');
  await press('Create a code');
  await tolu.redeemInvite(codeOnScreen());
  await advance(3_000);
  server.revokeEverything();
  await advance(16_000);
  expect(screen.getByText(ERROR_MESSAGES.not_signed_in)).toBeTruthy();
}, LONG);

it('signs out for good when SecureStore fails', async () => {
  await openApp();
  await signUpOnScreen('Ada', 'ada3@example.com');
  await cleanup();
  // A key that is not in memory, as after a launch.
  const { secureSession } = jest.requireActual<typeof import('@/lib/secure-session')>(
    '@/lib/secure-session'
  );
  const read = jest.spyOn(secureSession, 'getItem').mockRejectedValue(new Error('keystore'));
  // supabase-js reads once more when the app subscribes, and nobody handles that one's failure.
  read.mockResolvedValueOnce(null);
  await openApp();
  expect(screen.getByText(ERROR_MESSAGES.unexpected)).toBeTruthy();
  await press('Sign out');
  await press('Continue as guest');
  expect(screen.getByText('Hi there')).toBeTruthy();
  expect(await AsyncStorage.getItem(SESSION)).toBeNull();
  read.mockRestore();
  await cleanup();
  await openApp();
  expect(screen.getByText('Hi there')).toBeTruthy();
}, LONG);

it('can sign in while SecureStore fails', async () => {
  const get = jest.mocked(SecureStore.getItemAsync);
  const works = get.getMockImplementation()!;
  const { forgetSession } = jest.requireActual<typeof import('@/lib/secure-session')>(
    '@/lib/secure-session'
  );
  await forgetSession();
  get.mockRejectedValue(new Error('keystore'));
  await openApp();
  await signUpOnScreen('Ada', 'ada4@example.com');
  expect(screen).toHavePathname('/pair');
  expect(await AsyncStorage.getItem(SESSION)).toBeNull();
  get.mockImplementation(works);
}, LONG);

const STEPS = ['get_my_status', 'set_mood', 'start_picture', '/object/pictures/', 'finish_picture'];
describe.each(['before', 'after'])('closed with a request lost %s the server did it', (when) => {
  it.each(STEPS)('still moves everything in once: %s', async (step) => {
    const email = `${when}-${STEPS.indexOf(step)}@example.com`;
    await openApp();
    await makeThings();
    server.intercept = async (path, init) => {
      if (!path.includes(step)) return null;
      if (when === 'after') await server.answer(path, init);
      return never();
    };
    await signUpOnScreen('Ada', email);
    await cleanup();
    server.intercept = null;
    await openApp();
    await settle(60);
    expect(await rowsOf(email)).toEqual({ moods: 1, pictures: 1 });
    expect(await AsyncStorage.getItem('proxima.guest.v1')).toBeNull();
  }, LONG);
});

it('keeps what waits for a confirmed email from whoever signs in first', async () => {
  const bisi = otherPhone();
  await bisi.signUp('Bisi', 'bisi5@example.com');
  server.confirmEmail = true;
  await openApp();
  await makeThings();
  await signUpOnScreen('Ada', 'Ada5@example.com');
  server.confirmEmail = false;
  await press('Try signing in');
  await type('Email', 'bisi5@example.com');
  await type('Password', 'password1');
  await press('Sign in');
  await settle(60);
  expect(await rowsOf('bisi5@example.com')).toEqual({ moods: 0, pictures: 0 });
  await press('Back');
  expect(screen.getByText('Add a picture')).toBeTruthy();
  await press('Settings');
  await press('Sign out');
  await press('Continue as guest');
  expect(screen.getByText('Add a picture')).toBeTruthy();

  await press('Sign in');
  await type('Email', 'Ada5@example.com');
  await type('Password', 'password1');
  await press('Sign in');
  expect(screen).toHavePathname('/check-email');
  await type('Code', server.emails.at(-1)!.code);
  await press('Confirm');
  await settle(60);
  expect(await rowsOf('ada5@example.com')).toEqual({ moods: 1, pictures: 1 });
}, LONG);

it('sends nothing to a new pair that was started for the last one', async () => {
  const [tolu, bisi] = [otherPhone(), otherPhone()];
  await tolu.signUp('Tolu', 'tolu6@example.com');
  await bisi.signUp('Bisi', 'bisi6@example.com');
  await openApp();
  await signUpOnScreen('Ada', 'ada6@example.com');
  await press('Create a code');
  await tolu.redeemInvite(codeOnScreen());
  await advance(3_000);
  await press('Your picture, Add a picture');
  await press('Choose a picture');
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  server.intercept = async (path, init) => {
    if (!path.includes('/object/pictures/')) return null;
    await gate;
    return server.answer(path, init);
  };
  await press('Send');
  await tolu.unpair();
  await advance(15_000);
  expect(screen.getByText('Sending')).toBeTruthy();
  const invited = await bisi.createInvite();
  if (!invited.ok) throw new Error('Expected a code');
  await tolu.redeemInvite(invited.data.invite!.code);
  release();
  await settle(60);
  expect(screen).toHavePathname('/home');
  expect(await tolu.getMyStatus()).toMatchObject({
    data: { pair: { partner: { display_name: 'Bisi', picture: null } } },
  });
}, LONG);

it('hides the last pair from the next one, both ways', async () => {
  const [tolu, bisi] = [otherPhone(), otherPhone()];
  await tolu.signUp('Tolu', 'tolu7@example.com');
  await bisi.signUp('Bisi', 'bisi7@example.com');
  await openApp();
  await signUpOnScreen('Ada', 'ada7@example.com');
  await press('Create a code');
  await tolu.redeemInvite(codeOnScreen());
  await advance(3_000);
  await press('On it');
  await tolu.setMood('😴', 'for ada');
  await advance(15_000);
  expect(screen.getByText('for ada')).toBeTruthy();
  await tolu.unpair();
  await advance(15_000);
  const invited = await bisi.createInvite();
  if (!invited.ok) throw new Error('Expected a code');
  await press('Invite');
  await press('I have a code');
  await type('Code', invited.data.invite!.code);
  await press('Pair');
  expect(screen.getByLabelText('You and Bisi')).toBeTruthy();
  expect(screen.queryByText('for ada')).toBeNull();
  expect(await bisi.getMyStatus()).toMatchObject({
    data: { pair: { partner: { mood: null, picture: null } } },
  });
}, LONG);
