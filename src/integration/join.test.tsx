import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, cleanup, screen } from 'expo-router/testing-library';
import { Alert } from 'react-native';

import { redirectSystemPath } from '@/app/+native-intent';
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

beforeAll(startServer, 60_000);
afterEach(async () => {
  Object.assign(server, { online: true, intercept: null, confirmEmail: false });
  await cleanup();
  await appClient().auth.signOut({ scope: 'local' });
  await AsyncStorage.clear();
});
afterAll(() => server.db.close());

const lastCode = (kind: 'confirm' | 'password', to: string) =>
  server.emails.filter((email) => email.kind === kind && email.to === to).at(-1)!.code;

const typeCode = async (code: string) => {
  await type('Code', code);
  await press('Confirm');
};

const signIn = async (email: string, password = 'password1') => {
  await type('Email', email);
  await type('Password', password);
  await press('Sign in');
};

/** How many rows a person still has anywhere. */
async function countOf(email: string) {
  const { rows } = await server.db.query<{ count: number }>(
    'select count(*)::int as count from auth.users where email = $1',
    [email]
  );
  return rows[0]!.count;
}

const never = () => new Promise<Response>(() => {});

it('takes someone new from the link to the pair, with the app closed on the way', async () => {
  const bukky = otherPhone();
  await bukky.signUp('Bukky', 'bukky1@example.com');
  const invited = await bukky.createInvite();
  if (!invited.ok) throw new Error('Expected a code');
  server.confirmEmail = true;
  await openApp();
  const link = `proxima://enter-code?code=${invited.data.invite!.code}`;
  await act(async () => void redirectSystemPath({ path: link, initial: false }));
  await settle();
  await type('Your name', 'Ada');
  await type('Email', 'Ada1@Example.com');
  await type('Password (at least 8 characters)', 'password1');
  await press('Create account');
  expect(screen).toHavePathname('/check-email');

  await cleanup();
  await openApp('/sign-in');
  await signIn('ada1@example.com');
  expect(screen).toHavePathname('/check-email');
  await typeCode('11111111');
  expect(screen.getByText(ERROR_MESSAGES.email_code_wrong)).toBeTruthy();
  const code = lastCode('confirm', 'ada1@example.com');
  await typeCode(`${code.slice(0, 4)} ${code.slice(4)}`);
  expect(screen).toHavePathname('/enter-code');
  await press('Pair');
  expect(screen).toHavePathname('/home');
  expect(screen.getByLabelText('You and Bukky')).toBeTruthy();
}, LONG);

it('locks out whoever signed up with the address before', async () => {
  server.confirmEmail = true;
  const stranger = otherPhone();
  await stranger.signUp('Stranger', 'ada2@example.com');
  await openApp();
  await press('Invite');
  await type('Your name', 'Ada');
  await type('Email', 'ada2@example.com');
  await type('Password (at least 8 characters)', 'my own password');
  await press('Create account');
  await typeCode(lastCode('confirm', 'ada2@example.com'));
  await settle();
  expect(screen).toHavePathname('/pair');
  await press('Back');
  await press('Settings');
  await press('Sign out');
  await signIn('ada2@example.com');
  expect(screen.getByText(ERROR_MESSAGES.invalid_credentials)).toBeTruthy();
  await signIn('ada2@example.com', 'my own password');
  expect(screen).toHavePathname('/home');
}, LONG);

it('asks for a password when the one from Sign up is not at hand', async () => {
  server.confirmEmail = true;
  const stranger = otherPhone();
  await stranger.signUp('Stranger', 'ada5@example.com');
  await openApp('/check-email?email=ada5@example.com');
  await typeCode(lastCode('confirm', 'ada5@example.com'));
  expect(screen).toHavePathname('/check-email');
  await type('Password (at least 8 characters)', 'my own password');
  server.online = false;
  await press('Save');
  expect(screen).toHavePathname('/check-email');
  server.online = true;
  await press('Save');
  expect(screen).toHavePathname('/home');
  await press('Settings');
  await press('Sign out');
  await signIn('ada5@example.com');
  expect(screen.getByText(ERROR_MESSAGES.invalid_credentials)).toBeTruthy();
}, LONG);

it('answers the same for an address with and without an account', async () => {
  const tolu = otherPhone();
  await tolu.signUp('Tolu', 'tolu3@example.com');
  server.confirmEmail = true;
  const seen: string[][] = [];
  for (const email of ['tolu3@example.com', 'nobody3@example.com']) {
    const words: string[] = [];
    const read = () =>
      words.push(
        screen
          .getAllByText(/./)
          .map(({ props }) => String(props.children))
          .join()
          .replaceAll(email, '?')
      );
    await openApp();
    await press('Invite');
    await type('Your name', 'Ada');
    await type('Email', email);
    await type('Password (at least 8 characters)', 'password2');
    await press('Create account');
    read();
    await press('Try signing in');
    await press('Forgot password?');
    await press('Send a code');
    read();
    seen.push(words);
    await cleanup();
  }
  expect(seen[0]).toEqual(seen[1]);
}, LONG);

it('sets a new password, and ends the sign-in on a lost phone', async () => {
  const lost = otherPhone();
  await lost.signUp('Ada', 'ada4@example.com');
  await openApp('/sign-in');
  await type('Email', 'ada4@example.com');
  await press('Forgot password?');
  await press('Send a code');
  await type('Code', lastCode('password', 'ada4@example.com'));
  await type('New password (at least 8 characters)', 'new password');
  // Nothing in between is lost: the code is not asked for again.
  server.intercept = async (path, init) => {
    if (!path.includes('/auth/v1/user')) return null;
    await server.answer(path, init);
    throw new TypeError('Network request failed');
  };
  await press('Save');
  expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
  server.intercept = null;
  await press('Save');
  expect(screen).toHavePathname('/home');
  expect(screen.getByText('Hi Ada')).toBeTruthy();
  expect(await lost.getMyStatus()).toEqual({ ok: false, error: 'not_signed_in' });
}, LONG);

describe('deleting the account', () => {
  async function pairUp(n: number) {
    const tolu = otherPhone();
    await tolu.signUp('Tolu', `tolu-d${n}@example.com`);
    await openApp();
    await signUpOnScreen('Ada', `ada-d${n}@example.com`);
    await press('Create a code');
    await tolu.redeemInvite(codeOnScreen());
    await advance(3_000);
    await press('On it');
    await press('Your picture, Add a picture, On it');
    await press('Choose a picture');
    await press('Send');
    await settle(60);
    await tolu.setMood('😴', 'still here');
    return tolu;
  }
  async function erase(password = 'password1') {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    alert.mockClear();
    await type('Your password', password);
    await press('Delete my account');
    await act(async () => void alert.mock.calls[0][2]?.[1].onPress?.());
    await settle(60);
  }
  const openIt = async () => {
    await press('Settings');
    await press('Delete my account');
  };
  const filesOf = (before: string[]) => server.fileNames.filter((name) => !before.includes(name));

  it('takes everything of theirs, and nothing of the other person', async () => {
    const before = server.fileNames;
    const tolu = await pairUp(1);
    await tolu.sendPicture('mine');
    expect(filesOf(before)).toHaveLength(2);
    await openIt();
    await erase('wrong password');
    expect(screen.getByText(ERROR_MESSAGES.password_wrong)).toBeTruthy();
    expect(await tolu.getMyStatus()).toMatchObject({ data: { pair: { partner: { display_name: 'Ada' } } } });
    await erase();
    await advance(20_000);
    expect(screen).toHavePathname('/sign-in');
    expect(screen.queryByText(ERROR_MESSAGES.not_signed_in)).toBeNull();
    expect(await countOf('ada-d1@example.com')).toBe(0);
    expect(filesOf(before)).toHaveLength(1);
    expect(await tolu.getMyStatus()).toMatchObject({
      ok: true,
      data: { pair: null, me: { mood: { words: 'still here' }, picture: { caption: 'mine' } } },
    });
    await signIn('ada-d1@example.com');
    expect(screen.getByText(ERROR_MESSAGES.invalid_credentials)).toBeTruthy();
  }, LONG);

  it('goes on after it was cut off, also with the app closed meanwhile', async () => {
    const before = server.fileNames;
    const tolu = await pairUp(2);
    await openIt();
    server.intercept = (path, init) =>
      init.method === 'DELETE' && path.includes('/storage/') ? never() : null;
    await erase();
    expect(screen.getByText('Deleting')).toBeTruthy();
    expect(await tolu.getMyStatus()).toMatchObject({ data: { pair: null } });
    await cleanup();
    server.intercept = null;
    await openApp();
    expect(screen.getByText('Hi Ada')).toBeTruthy();
    await openIt();
    await erase();
    await advance(5_000);
    expect(screen).toHavePathname('/sign-in');
    expect(await countOf('ada-d2@example.com')).toBe(0);
    expect(filesOf(before)).toHaveLength(0);
  }, LONG);

  it('finishes calmly when the last answer is lost', async () => {
    await pairUp(3);
    await openIt();
    let calls = 0;
    server.intercept = async (path, init) => {
      if (!path.includes('delete_account')) return null;
      calls += 1;
      if (calls < 2) return null;
      await server.answer(path, init);
      throw new TypeError('Network request failed');
    };
    await erase();
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    server.intercept = null;
    await erase();
    await advance(20_000);
    expect(screen).toHavePathname('/sign-in');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(await countOf('ada-d3@example.com')).toBe(0);
  }, LONG);
});
