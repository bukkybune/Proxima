import { act, cleanup, fireEvent, screen } from 'expo-router/testing-library';
import { Alert } from 'react-native';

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

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

beforeAll(startServer, 60_000);
afterEach(async () => {
  server.intercept = null;
  await cleanup();
  await appClient().auth.signOut({ scope: 'local' });
});
afterAll(() => server.db.close());

const tap = async (name: RegExp) => {
  await fireEvent.press(screen.getByLabelText(name));
  await settle();
};

async function pressAndConfirm(name: string) {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  alert.mockClear();
  await press(name);
  await act(async () => alert.mock.calls[0][2]?.[1].onPress?.());
  await settle();
}

const HOUR = 3_600_000;
const inDays = (days: number) => new Date(Date.now() + days * 24 * HOUR).toISOString();

it('carries a note, a quote and a sealed one, and gives nothing away before the day', async () => {
  const tolu = otherPhone();
  await tolu.signUp('Tolu', 'tolu@example.com');
  await openApp();
  await signUpOnScreen('Ada', 'ada@example.com');
  await press('Create a code');
  await tolu.redeemInvite(codeOnScreen());
  await advance(3_000);

  await tolu.addNote('Hello from Lagos.');
  await tolu.addNote('We move.', { saidBy: 'my grandma' });
  await tolu.addNote('Zanzibar at sunrise.', { saidBy: 'Quillfeather', opensAt: inDays(30) });
  await server.db.query(
    "update public.notes set doodle = '[[1, 777, 333]]' where words like 'Zanzibar%'"
  );

  // Everything this phone is told from here on.
  let heard = '';
  server.intercept = async (path, init) => {
    const reply = await server.answer(path, init);
    heard += await reply.clone().text();
    return reply;
  };
  await advance(15_000);
  await press('Notes, something new');
  expect(screen.getByText('Hello from Lagos.')).toBeTruthy();
  expect(screen.getByLabelText(/^Tolu wrote, We move., a quote, said by my grandma/)).toBeTruthy();
  await tap(/^Sealed note from Tolu, opens/);
  expect(screen.getByText(/^Nice try/)).toBeTruthy();
  for (const tab of ['Home', 'Goals', 'Memories', 'Notes']) {
    await press(tab);
    await advance(16_000);
  }
  expect(heard).toContain('Hello from Lagos.');
  expect(heard).not.toMatch(/Zanzibar|Quillfeather|777, ?333/);

  // Ada writes one, and seals one.
  await press('Write a note');
  await type('to Tolu', 'Hello from Nashville.');
  await press('Send');
  expect(screen).toHavePathname('/notes');
  await press('Seal one');
  await type('to Tolu', 'For later.');
  await press('Later month');
  await fireEvent.press(screen.getAllByText('10').at(-1)!);
  await settle();
  await fireEvent.press(screen.getByTestId('Hour up', { includeHiddenElements: true }));
  await press('AM');
  expect(screen.getByText(/^It opens .* at 10:00 PM, your time\.$/)).toBeTruthy();
  await press('Seal it');
  expect(screen.getByText(/^sealed until .*, 10:00 PM$/)).toBeTruthy();
  const { notes } = await tolu.getNotes();
  // Without an order, because the clock stands still between some of them here.
  expect(notes.map((one) => (one.kind === 'note' ? one.words : Object.keys(one).join())).sort()).toEqual([
    'Hello from Lagos.',
    'Hello from Nashville.',
    'We move.',
    'Zanzibar at sunrise.',
    expect.stringMatching(/^(id|kind|opens_at)(,(id|kind|opens_at)){2}$/),
  ]);

  // Its day comes.
  await server.db.query(
    "update public.notes set opens_at = now() - interval '1 minute' where words like 'Zanzibar%'"
  );
  await advance(16_000);
  expect(screen.queryByText('Zanzibar at sunrise.')).toBeNull();
  const versionOf = async () => (await tolu.getNotes()).version;
  const before = await versionOf();
  await tap(/you can open it now$/);
  expect(screen.getByText('Zanzibar at sunrise.')).toBeTruthy();
  expect(screen.getByText('Quillfeather')).toBeTruthy();
  expect(screen.getByTestId('doodle', { includeHiddenElements: true })).toBeTruthy();
  // Tolu does not learn that it was opened.
  expect(await versionOf()).toBe(before);
  await press('Home');
  await advance(1_000);
  expect(screen.getByLabelText('Notes', { exact: true })).toBeTruthy();
  await press('Notes');
  expect(screen.queryByLabelText(/you can open it now$/)).toBeNull();
  expect(screen.getByText('Zanzibar at sunrise.')).toBeTruthy();

  await tap(/^You wrote, Hello from Nashville/);
  await pressAndConfirm('Delete');
  expect(screen.queryByText('Hello from Nashville.')).toBeNull();
  expect(JSON.stringify(await tolu.getNotes())).not.toContain('Nashville');

  // Each keeps their own.
  await tolu.unpair();
  await advance(17_000);
  expect(screen.getByText('Notes are for two.')).toBeTruthy();
  expect(screen.getByText('For later.')).toBeTruthy();
  expect(screen.queryByText(/sealed until|Lagos|Zanzibar/)).toBeNull();
  expect((await tolu.getNotes()).notes).toHaveLength(3);
});
