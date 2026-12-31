import Constants from 'expo-constants';
import { cleanup, screen } from 'expo-router/testing-library';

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
} from './harness';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock')
);
// Jest passes for Expo Go, and `import()` goes past the stand-in in jest/.
jest.mock('expo', () => ({ ...jest.requireActual('expo'), isRunningInExpoGo: () => false }));
// @ts-expect-error Its types do not know this one yet.
jest.unstable_mockModule('expo-notifications', () => jest.requireMock('expo-notifications'));

const TOKEN = 'ExponentPushToken[testtesttesttesttestte]';

beforeAll(async () => {
  Constants.expoConfig!.extra = { eas: { projectId: 'project-1' } };
  await import('expo-notifications');
  await startServer();
}, 60_000);
afterEach(async () => {
  server.intercept = null;
  await cleanup();
  await appClient().auth.signOut({ scope: 'local' });
});
afterAll(() => server.db.close());

/** Who has a phone, by name. */
const phones = async () => {
  const { rows } = await server.db.query<{ name: string; token: string }>(
    `select p.display_name as name, f.token from public.phones f
      join public.profiles p on p.id = f.user_id order by f.token`
  );
  return rows;
};

it('nudges both ways, again after a while, and saves the phone until the sign-out', async () => {
  const tolu = otherPhone();
  await tolu.signUp('Tolu', 'tolu@example.com');
  await openApp();
  await signUpOnScreen('Ada', 'ada@example.com');
  await press('Create a code');
  await tolu.redeemInvite(codeOnScreen());
  await advance(4_000);

  let heard = '';
  server.intercept = async (path, init) => {
    const reply = await server.answer(path, init);
    heard += await reply.clone().text();
    return reply;
  };

  await tolu.nudge('thinking');
  await advance(16_000);
  await press('Tolu is thinking of you');
  expect(screen.getByText(/^Tolu: 💭 Thinking of you, /)).toBeTruthy();
  await press('Did you do it?');
  expect(screen.getByText('👀 Sent')).toBeTruthy();
  expect(await tolu.getMyStatus()).toMatchObject({
    // Nothing says that Ada has seen Tolu's.
    data: { pair: { nudges: { sent: { thinking: expect.any(String) }, got: [{ kind: 'did_it' }] } } },
  });
  expect(await tolu.nudge('thinking')).toEqual({ ok: false, error: 'nudge_limit' });

  // The phone gives the button back by itself, and here the database gets a minute older too.
  await server.db.query("update public.nudges set created_at = created_at - interval '5 hours'");
  await advance(62_000);
  await press('Did you do it?');
  expect(screen.getByText('👀 Sent')).toBeTruthy();
  await press('Turn on');
  await settle();
  expect(await phones()).toEqual([{ name: 'Ada', token: TOKEN }]);
  await tolu.savePhone('ExponentPushToken[tolutolutolutolutolutol]');
  await press('Back');
  expect(screen.queryByLabelText('Tolu is thinking of you')).toBeNull();
  await press('Settings');
  expect(screen.getByLabelText('Notifications').props.accessibilityState.checked).toBe(true);
  expect(heard).not.toContain('ExponentPushToken');

  await press('Sign out');
  await settle();
  expect(screen).toHavePathname('/sign-in');
  expect((await phones()).map(({ name }) => name)).toEqual(['Tolu']);
}, 120_000);
