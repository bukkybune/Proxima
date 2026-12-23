import { act, cleanup, fireEvent, screen } from 'expo-router/testing-library';
import { Alert, Image } from 'react-native';

import { ERROR_MESSAGES } from '@/types/pairing';

import {
  advance,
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
beforeEach(() => {
  jest.spyOn(Image, 'getSize').mockImplementation(() => undefined as never);
});
afterAll(async () => {
  await cleanup();
  await server.db.close();
});

/** Presses a button that asks first, then the one that confirms. */
async function pressAndConfirm(name: string) {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  alert.mockClear();
  await press(name);
  await act(async () => alert.mock.calls[0][2]?.[1].onPress?.());
  await settle();
}

it('goes from a goal alone to one that two people share, and back', async () => {
  const tolu = otherPhone();
  await tolu.signUp('Tolu', 'tolu@example.com');
  await openApp();
  await signUpOnScreen('Ada', 'ada@example.com');
  await press('Back');

  // Alone.
  await press('Goals');
  // There is one at the top and one in the middle.
  await fireEvent.press(screen.getAllByLabelText('Add a goal')[0]);
  await settle();
  await type('What do you want to get done?', 'Get a job');
  await press('Save');
  await press('Add a to-do');
  await type('One small thing', 'Fix my resume');
  await press('Friday');
  await press('Save');
  expect(screen.getByLabelText('Fix my resume, to do, by Friday')).toBeTruthy();
  await press('Done: Fix my resume');
  expect(screen.getByText('The week is yours')).toBeTruthy();
  await press('Undo: Fix my resume');

  // Paired, and nothing seen until Ada shows it.
  await press('Home');
  await press('Invite');
  await press('Create a code');
  await tolu.redeemInvite(codeOnScreen());
  await advance(3_000);
  expect((await tolu.getGoals()).theirs?.goals).toEqual([]);
  await press('Goals');
  expect(screen.getByText('Only you see this goal')).toBeTruthy();
  await pressAndConfirm('Show');
  expect(screen.queryByText('Only you see this goal')).toBeNull();
  const shown = (await tolu.getGoals()).theirs!.goals[0];
  expect(shown).toMatchObject({ title: 'Get a job', todos: [{ words: 'Fix my resume' }] });

  // A suggestion.
  await tolu.suggest(shown.id, 'Ask for a referral');
  await advance(15_000);
  expect(screen.getByText('Tolu suggested')).toBeTruthy();
  await press('Add: Ask for a referral');
  expect(screen.getByText('2 to go and the week is yours')).toBeTruthy();

  // Done, with a picture that only the two of them can open.
  await press('I did it: Fix my resume');
  await press('Choose a picture');
  await press('I did it');
  expect(screen).toHavePathname('/goals');
  expect(screen.getByLabelText('Fix my resume, waiting for Tolu')).toBeTruthy();
  const [waiting] = (await tolu.getGoals()).theirs!.goals[0].todos;
  expect(waiting).toMatchObject({ state: 'waiting', proof: expect.any(String) });
  expect(await tolu.see(waiting.proof!)).not.toBeNull();
  await tolu.move(waiting.id, 'check_off', waiting.said_at);
  await advance(15_000);
  expect(screen.getByLabelText('Fix my resume, Tolu checked it')).toBeTruthy();

  // Apart again.
  await tolu.unpair();
  const alone = await tolu.getGoals();
  expect(alone.theirs).toBeNull();
  expect(JSON.stringify(alone)).not.toContain('Get a job');
  expect(await tolu.see(waiting.proof!)).toBeNull();
  await advance(15_000);
  expect(screen.getByText('Get a job')).toBeTruthy();
  expect(screen.queryByLabelText('You')).toBeNull();
  expect(screen.queryByText(/Tolu/)).toBeNull();
  expect(screen.queryByText(ERROR_MESSAGES.unexpected)).toBeNull();
}, 120_000);
