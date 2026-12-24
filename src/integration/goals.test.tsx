import { act, cleanup, fireEvent, screen } from 'expo-router/testing-library';
import { Alert, Image } from 'react-native';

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

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

beforeAll(startServer, 60_000);
beforeEach(() => {
  jest.spyOn(Image, 'getSize').mockImplementation(() => undefined as never);
});
afterEach(async () => {
  server.intercept = null;
  await cleanup();
  await appClient().auth.signOut({ scope: 'local' });
});
afterAll(() => server.db.close());

/** The server does it, but its reply never comes, and nothing new does until `back` is called. */
function loseReplyTo(name: string) {
  let isLost = false;
  server.intercept = async (path, init) => {
    if (path.includes(name) && !isLost) {
      isLost = true;
      await server.answer(path, init);
      throw new TypeError('Network request failed');
    }
    if (isLost && /get_my_status|get_goals/.test(path)) throw new TypeError('Network request failed');
    return null;
  };
  return () => {
    server.intercept = null;
  };
}

/** Ada on this phone, on Goals with one goal, and Tolu on another. */
async function pairUp(count: number) {
  const tolu = otherPhone();
  await tolu.signUp('Tolu', `tolu-${count}@example.com`);
  await openApp();
  await signUpOnScreen('Ada', `ada-${count}@example.com`);
  await press('Create a code');
  await tolu.redeemInvite(codeOnScreen());
  await advance(3_000);
  await press('Goals');
  await fireEvent.press(screen.getAllByLabelText('Add a goal')[0]);
  await settle();
  await type('What do you want to get done?', 'Get a job');
  await press('Save');
  return tolu;
}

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
  await press('Tell Tolu');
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

it('keeps the newest words when the reply to an earlier try was lost', async () => {
  const tolu = await pairUp(1);
  const back = loseReplyTo('add_todo');
  await press('Add a to-do');
  await type('One small thing', 'call Bob');
  await press('Save');
  await type('One small thing', 'call Alice');
  await press('Save');
  back();
  const words = async () => (await tolu.getGoals()).theirs!.goals[0].todos.map((todo) => todo.words);
  expect(await words()).toEqual(['call Alice']);

  await tolu.addGoal('Save money');
  await advance(16_000);
  await press('Tolu');
  await press('Suggest');
  const backAgain = loseReplyTo('suggest_todo');
  await type('One small thing', 'idea one');
  await press('Suggest');
  await type('One small thing', 'idea two');
  await press('Suggest');
  backAgain();
  expect(screen.getByText('Suggested.')).toBeTruthy();
  const { rows } = await server.db.query("select words from public.suggestions where words like 'idea%'");
  expect(rows).toEqual([{ words: 'idea two' }]);
}, 120_000);

it('never leaves a removed picture with the other person', async () => {
  const tolu = await pairUp(2);
  await press('Add a to-do');
  await type('One small thing', 'Fix my resume');
  await press('Save');
  await press('I did it: Fix my resume');
  await press('Choose a picture');
  const back = loseReplyTo('move_todo');
  await press('Tell Tolu');
  const attached = await server.db.query('select * from public.proofs p join public.todos t on t.id = p.todo_id');
  expect(attached.rows.length).toBeGreaterThan(0);
  await press('Remove the picture');
  await press('Tell Tolu');
  back();
  expect(screen).toHavePathname('/goals');
  expect((await tolu.getGoals()).theirs!.goals[0].todos[0]).toMatchObject({ state: 'waiting', proof: null });
}, 120_000);

it('shows a new week to someone solo', async () => {
  await openApp();
  await signUpOnScreen('Ada', 'ada-3@example.com');
  await press('Back');
  await press('Goals');
  await fireEvent.press(screen.getAllByLabelText('Add a goal')[0]);
  await settle();
  await type('What do you want to get done?', 'Read more');
  await press('Save');
  await press('Add a to-do');
  await type('One small thing', '10 pages');
  await press('Save');
  await press('Done: 10 pages');
  await server.db.query("update public.todos set done_at = done_at - interval '7 days'");
  await advance(16_000);
  expect(screen.queryByText('10 pages')).toBeNull();
  expect(screen.getByLabelText('Add a small to-do for this week')).toBeTruthy();
}, 120_000);
