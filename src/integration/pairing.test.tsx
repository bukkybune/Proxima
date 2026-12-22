import { act, screen } from 'expo-router/testing-library';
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
  expect(screen.getByText("You're paired with Tolu.")).toBeTruthy();
  expect(screen.getByText(/^Paired since .*20\d\d/)).toBeTruthy();

  // Tolu unpairs, and Ada's screen notices.
  expect(await tolu.unpair()).toMatchObject({ ok: true, data: { pair: null, invite: null } });
  await advance(15_000);
  expect(screen).toHavePathname('/pair');
  expect(await tolu.unpair()).toEqual({ ok: false, error: 'not_paired' });

  // Again the other way round, with every refusal the screen can show.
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
  expect(screen).toHavePathname('/pair');
  expect(await tolu.getMyStatus()).toMatchObject({ ok: true, data: { pair: null } });

  // Tolu signs in on the same phone and sees nothing of Ada's.
  await press('Create a code');
  await press('Sign out');
  expect(screen).toHavePathname('/sign-in');
  await signInOnScreen('tolu@example.com');
  expect(screen.getByText('Hi Tolu')).toBeTruthy();
  expect(screen.getByText('Create a code')).toBeTruthy();
  expect(server.log.some((path) => path.includes('/rest/v1/') && !path.includes('/rpc/'))).toBe(false);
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
