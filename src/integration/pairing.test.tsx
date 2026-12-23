import { act, cleanup, screen } from 'expo-router/testing-library';
import { Alert } from 'react-native';

import {
  advance,
  codeOnScreen,
  openApp,
  otherPhone,
  press,
  server,
  signInOnScreen,
  signUpOnScreen,
  settle,
  startServer,
  type,
} from './harness';
import { ERROR_MESSAGES } from '@/types/pairing';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

afterAll(() => server.db.close());

async function confirmUnpair() {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  alert.mockClear();
  await press('Settings');
  await press('Unpair');
  await act(async () => alert.mock.calls[0][2]?.[1].onPress?.());
  await settle();
}

it('pairs, unpairs and pairs again, from both sides, against the real database', async () => {
  await startServer();
  await openApp();
  const tolu = otherPhone();

  await signUpOnScreen('Ada', 'ada@example.com');
  expect(screen).toHavePathname('/pair');
  await tolu.signUp('Tolu', 'tolu@example.com');

  // Ada makes a code, Tolu enters it, and Ada's screen moves by itself.
  await press('Create a code');
  expect(screen.getByText(/^Works until .*20\d\d/)).toBeTruthy();
  const redeemed = await tolu.redeemInvite(codeOnScreen());
  expect(redeemed).toMatchObject({ ok: true, data: { pair: { partner: { display_name: 'Ada' } } } });
  await advance(3_000);
  expect(screen).toHavePathname('/home');
  expect(screen.getByLabelText('You and Tolu')).toBeTruthy();

  // Tolu unpairs, and Ada's screen notices.
  expect(await tolu.unpair()).toMatchObject({ ok: true, data: { pair: null, invite: null } });
  await advance(15_000);
  expect(screen).toHavePathname('/home');
  expect(screen.getByText('Hi Ada')).toBeTruthy();
  expect(await tolu.unpair()).toEqual({ ok: false, error: 'not_paired' });

  // Again the other way round, with every refusal the screen can show.
  await press('Invite');
  await press('Create a code');
  const own = codeOnScreen();
  await press('I have a code');
  const attempts: [string, string][] = [
    ['abc', ERROR_MESSAGES.invalid_code_format],
    [own, ERROR_MESSAGES.own_code],
    ['2222-2222', ERROR_MESSAGES.code_not_found],
  ];
  for (const [code, message] of attempts) {
    await type('Code', code);
    await press('Pair');
    expect(screen.getByText(message)).toBeTruthy();
  }
  const invited = await tolu.createInvite();
  if (!invited.ok || !invited.data.invite) throw new Error('Expected a code');
  await type('Code', ` ${invited.data.invite.code.toLowerCase()} `);
  await press('Pair');
  expect(screen).toHavePathname('/home');
  expect(await tolu.createInvite()).toEqual({ ok: false, error: 'already_paired' });

  await confirmUnpair();
  expect(screen.queryByText('Unpair')).toBeNull();
  expect(await tolu.getMyStatus()).toMatchObject({ ok: true, data: { pair: null } });

  // Tolu signs in on the same phone and sees nothing of Ada's.
  await press('Sign out');
  expect(screen).toHavePathname('/sign-in');
  await signInOnScreen('tolu@example.com');
  expect(screen).toHavePathname('/pair');
  expect(screen.getByText('Create a code')).toBeTruthy();
  await press('Back');
  expect(screen.getByText('Hi Tolu')).toBeTruthy();
  await press('Settings');
  await press('Sign out');
  expect(server.log.some((path) => path.includes('/rest/v1/') && !path.includes('/rpc/'))).toBe(false);
}, 60_000);

it("moves a guest's mood and picture into a pair, and shows neither after it ends", async () => {
  const tolu = otherPhone();
  await tolu.signUp('Tolu', 'tolu2@example.com');
  await tolu.setMood('😴', 'second coffee');
  await tolu.sendPicture('espresso');

  await cleanup();
  await openApp();
  await press('On it');
  await press('Your picture, Add a picture, On it');
  await press('Choose a picture');
  await type('Add a few words', 'my supervisor');
  await press('Save');
  expect(screen.getByLabelText('Your picture, On it')).toBeTruthy();
  await signUpOnScreen('Ada', 'ada2@example.com');
  await press('Create a code');
  const paired = await tolu.redeemInvite(codeOnScreen());

  // Tolu sees Ada's.
  if (!paired.ok || !paired.data.pair) throw new Error('Expected a pair');
  const ada = paired.data.pair.partner;
  expect(ada).toMatchObject({
    mood: { emoji: '🔥', words: null },
    picture: { caption: 'my supervisor' },
  });
  const seen = await tolu.see(ada.picture!.path);
  expect([...seen!].slice(0, 2)).toEqual([0xff, 0xd8]);
  expect(String.fromCharCode(...seen!)).not.toContain('Exif');

  // Ada sees Tolu's.
  await advance(3_000);
  await press("Tolu's picture, Sleepy, second coffee");
  expect(screen.getByText('espresso')).toBeTruthy();
  const shown = () => screen.queryAllByTestId('heart-picture', { includeHiddenElements: true });
  expect(shown().length).toBeGreaterThan(0);

  expect(await tolu.unpair()).toMatchObject({ ok: true, data: { pair: null } });
  await advance(15_000);
  expect(screen).toHavePathname('/home');
  expect(screen.queryByText('second coffee')).toBeNull();
  // Each keeps their own.
  expect(shown()).toHaveLength(1);
  expect(await tolu.see(ada.picture!.path)).toBeNull();
}, 60_000);

it('blocks the sixth try, then lifts the block', async () => {
  const ngozi = otherPhone();
  await ngozi.signUp('Ngozi', 'ngozi@example.com');
  for (let i = 0; i < 5; i += 1) {
    expect(await ngozi.redeemInvite('22222222')).toEqual({ ok: false, error: 'code_not_found' });
  }
  expect(await ngozi.redeemInvite('22222222')).toEqual({ ok: false, error: 'too_many_attempts' });
  await server.db.exec(
    "update public.redeem_attempts set window_started_at = now() - interval '15 minutes'"
  );
  expect(await ngozi.redeemInvite('22222222')).toEqual({ ok: false, error: 'code_not_found' });
});
