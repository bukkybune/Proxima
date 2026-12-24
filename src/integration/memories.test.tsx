import { act, cleanup, fireEvent, screen } from 'expo-router/testing-library';
import { Alert, Image } from 'react-native';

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

beforeAll(startServer, 60_000);
beforeEach(() => {
  jest.spyOn(Image, 'getSize').mockImplementation(() => undefined as never);
});
afterEach(async () => {
  await cleanup();
  await appClient().auth.signOut({ scope: 'local' });
});
afterAll(() => server.db.close());

async function pressAndConfirm(name: string) {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  alert.mockClear();
  await press(name);
  await act(async () => alert.mock.calls[0][2]?.[1].onPress?.());
  await settle();
}

/** The list adds rows once it knows how tall it is. */
async function openMemories() {
  await press('Memories');
  const list = screen.getByTestId('memories');
  const layout = { x: 0, y: 0, width: 390, height: 700 };
  await fireEvent(list, 'layout', { nativeEvent: { layout } });
  await advance(1_000);
}

const pictures = () =>
  screen.queryAllByRole('imagebutton').map((one) => one.props.accessibilityLabel);

it('gathers what both made, deletes for both, and keeps your own after an unpair', async () => {
  const tolu = otherPhone();
  await tolu.signUp('Tolu', 'tolu@example.com');
  await openApp();
  await signUpOnScreen('Ada', 'ada@example.com');
  await press('Create a code');
  await tolu.redeemInvite(codeOnScreen());
  await advance(3_000);

  // Both make something. Tolu also reaches a goal.
  await tolu.sendPicture('second coffee');
  await tolu.setMood('😴', 'so slow');
  const { mine } = await tolu.addGoal('Save money');
  await tolu.reach(mine.goals[0].id);
  await press('Your picture, Add a picture');
  await press('Choose a picture');
  await press('Send');
  await advance(1_000);
  await openMemories();
  expect(screen.getByText('Tolu did it!')).toBeTruthy();
  expect(screen.getByText('Save money, finished')).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Tolu, .*, so slow$/ })).toBeTruthy();
  expect(pictures()).toHaveLength(2);
  expect(pictures()).toEqual(expect.arrayContaining(['Your picture', "Tolu's picture, second coffee"]));
  expect(screen.getAllByTestId('taped-picture')).toHaveLength(2);

  // A delete reaches Tolu, the heart and the bucket.
  expect(server.fileNames).toHaveLength(2);
  await press('Your picture');
  await pressAndConfirm('Delete');
  expect(screen).toHavePathname('/memories');
  expect(pictures()).toEqual(["Tolu's picture, second coffee"]);
  expect(server.fileNames).toHaveLength(1);
  const { entries, gone } = await tolu.getMemories();
  expect(entries.filter(({ kind }) => kind === 'picture')).toHaveLength(1);
  expect(gone).toHaveLength(1);
  const status = await tolu.getMyStatus();
  expect(status).toMatchObject({ ok: true, data: { pair: { partner: { picture: null } } } });

  // Something of their own stays after the unpair, and nothing of Tolu's.
  await press('Home');
  await press('Loved');
  await advance(2_000);
  await tolu.unpair();
  await advance(16_000);
  await openMemories();
  expect(pictures()).toEqual([]);
  expect(screen.queryByText('Tolu did it!')).toBeNull();
  expect(screen.getByRole('button', { name: /^You, / })).toBeTruthy();
  expect(screen.queryByText('only you see this')).toBeNull();
  const { entries: tolus } = await tolu.getMemories();
  expect(tolus.map(({ kind, mine: isMine }) => [kind, isMine]).sort()).toEqual([
    ['goal', true],
    ['mood', true],
    ['picture', true],
  ]);
});
