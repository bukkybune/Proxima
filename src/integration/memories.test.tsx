import { act, cleanup, fireEvent, screen } from 'expo-router/testing-library';
import { Alert } from 'react-native';

import {
  advance,
  appClient,
  appState,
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
afterEach(async () => {
  server.intercept = null;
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

let pairs = 0;

/** Ada on this phone and Tolu on another. */
async function pairUp() {
  pairs += 1;
  const tolu = otherPhone();
  await tolu.signUp('Tolu', `tolu-${pairs}@example.com`);
  await openApp();
  await signUpOnScreen('Ada', `ada-${pairs}@example.com`);
  await press('Create a code');
  await tolu.redeemInvite(codeOnScreen());
  await advance(3_000);
  return tolu;
}

/** From Home, with nothing in the heart yet. */
async function sendPicture() {
  await press('Your picture, Add a picture');
  await press('Choose a picture');
  await press('Send');
  await advance(1_000);
}

const EMPTY_HEART = 'Your picture, Add a picture';

it('gathers what both made, deletes for both, and keeps your own after an unpair', async () => {
  const tolu = await pairUp();

  // Both make something. Tolu also reaches a goal.
  await tolu.sendPicture('second coffee');
  await tolu.setMood('😴', 'so slow');
  const { mine } = await tolu.addGoal('Save money');
  await tolu.reach(mine.goals[0].id);
  await sendPicture();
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

it('finishes a delete whose reply and file removal were both lost', async () => {
  await pairUp();
  await sendPicture();
  const before = server.fileNames.length;
  await openMemories();
  await press('Your picture');
  server.intercept = async (path, init) => {
    if (path.includes('delete_memory')) await server.answer(path, init);
    else if (path !== '/storage/v1/object/pictures') return null;
    throw new TypeError('Network request failed');
  };
  await pressAndConfirm('Delete');
  await advance(1_000);
  expect(screen).toHavePathname('/memories');
  expect(pictures()).toEqual([]);
  expect(server.fileNames).toHaveLength(before);

  await cleanup();
  server.intercept = null;
  await openApp();
  expect(screen.getByLabelText(EMPTY_HEART)).toBeTruthy();
  await press('Memories');
  await advance(1_000);
  expect(server.fileNames).toHaveLength(before - 1);
});

it('keeps a deleted picture out of the heart when an older status arrives late', async () => {
  await pairUp();
  await sendPicture();
  await openMemories();
  await press('Your picture');
  let letGo!: () => void;
  const gate = new Promise<void>((resolve) => (letGo = resolve));
  let isHeld = false;
  server.intercept = async (path, init) => {
    if (isHeld || !path.includes('get_my_status')) return null;
    isHeld = true;
    const reply = await server.answer(path, init);
    await gate;
    return reply;
  };
  await appState('background');
  await appState('active');
  expect(isHeld).toBe(true);
  await pressAndConfirm('Delete');
  letGo();
  await advance(1_000);
  await press('Home');
  expect(screen.getByLabelText(EMPTY_HEART)).toBeTruthy();
});

it('loses what the other person deletes while it is open', async () => {
  const tolu = await pairUp();
  await tolu.sendPicture('oops');
  await advance(16_000);
  await openMemories();
  expect(pictures()).toEqual(["Tolu's picture, oops"]);
  const { entries } = await tolu.getMemories();
  await tolu.deletePicture(entries[0].id);
  await advance(16_000);
  expect(pictures()).toEqual([]);
  expect(screen.getByText('Your pictures and moods will gather here.')).toBeTruthy();
});
