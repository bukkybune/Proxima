import { act, cleanup, screen } from 'expo-router/testing-library';
import { Alert } from 'react-native';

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

/** From Goals, by someone without lists, and back there. */
async function addGoal(title: string) {
  await press('Add something');
  await press('A goal');
  await type('I want to', title);
  await press('This year');
  await press('Save');
  await press('Back');
}

/** From Goals, with the form open. */
async function writeTodo(words: string) {
  await press('Add something');
  await press('A to-do');
  await type('one small thing', words);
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
  await addGoal('Get a job');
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

it('goes from lists made alone to goals that two people share, and back', async () => {
  const tolu = otherPhone();
  await tolu.signUp('Tolu', 'tolu@example.com');
  await openApp();
  await signUpOnScreen('Ada', 'ada@example.com');
  await press('Back');

  // Alone: a list, a goal in it, and something loose.
  await press('Goals');
  await press('New list: Long term');
  await press('Save');
  expect(screen).toHavePathname('/goals/list');
  await press('add a goal');
  await type('I want to', 'Get a job');
  await press('Save');
  expect(screen.getByLabelText('Get a job')).toBeTruthy();
  await press('Back');
  await writeTodo('Fix my resume');
  await press('Friday');
  await press('Get a job');
  await press('Save');
  expect(screen.getByText('by Friday, for Get a job')).toBeTruthy();
  await press('Done: Fix my resume');
  expect(screen.getByText('The week is yours')).toBeTruthy();
  await press('Undo: Fix my resume');
  expect(screen.getByLabelText('Long term, 0 of 1 goals reached')).toBeTruthy();
  await writeTodo('Old secret');
  await press('Save');
  expect(screen.getByLabelText('Done: Old secret')).toBeTruthy();

  // Paired, and nothing seen until Ada shows it.
  await press('Home');
  await press('Invite');
  await press('Create a code');
  await tolu.redeemInvite(codeOnScreen());
  await advance(3_000);
  const theirs = async () => (await tolu.getGoals()).theirs!;
  expect(await theirs()).toMatchObject({ total: 0, lists: [], goals: [], loose: { todos: [] } });
  await press('Goals');
  expect(screen.getByText('only you see this')).toBeTruthy();
  await press('Long term, 0 of 1 goals reached');
  await press('Get a job, only you see this');
  await pressAndConfirm('Show it to Tolu?');
  expect(screen.queryByText('Only you see this goal.')).toBeNull();
  expect(await theirs()).toMatchObject({
    lists: [{ name: 'Long term' }],
    goals: [{ title: 'Get a job', todos: [{ words: 'Fix my resume' }] }],
    loose: { todos: [] },
  });

  // A loose one for both, a suggestion, and done with a picture that only they can open.
  await press('Back');
  await press('Back');
  await writeTodo('Call grandma');
  expect(screen.getByText('Tolu will see this')).toBeTruthy();
  await press('Save');
  expect((await theirs()).loose.todos).toMatchObject([{ words: 'Call grandma', state: 'open' }]);
  await tolu.suggest((await theirs()).goals[0].id, 'Ask for a referral');
  await advance(15_000);
  expect(screen.getByText('Tolu suggested for Get a job')).toBeTruthy();
  await advance(1_000);
  await press('Add: Ask for a referral');
  await press('I did it: Call grandma');
  await press('Choose a picture');
  await press('Tell Tolu');
  expect(screen).toHavePathname('/goals');
  const [waiting] = (await theirs()).loose.todos;
  expect(waiting).toMatchObject({ state: 'waiting', proof: expect.any(String) });
  expect(await tolu.see(waiting.proof!)).not.toBeNull();
  await tolu.move(waiting.id, 'check_off', waiting.said_at);
  await advance(15_000);
  expect(screen.getByLabelText('Call grandma, Tolu checked it')).toBeTruthy();

  // Moving a shown one keeps it shown. Moving a private one into a shown goal keeps it private.
  const wordsIn = async () => (await theirs()).goals[0].todos.map(({ words }) => words);
  await press('Old secret, to do, only you see this');
  await press('Get a job');
  expect(screen.getByText('Only you see this.')).toBeTruthy();
  await press('Save');
  expect(await wordsIn()).toEqual(['Fix my resume', 'Ask for a referral']);
  expect(screen.getByLabelText('Old secret, to do, only you see this, for Get a job')).toBeTruthy();
  await press('Fix my resume, to do, by Friday, for Get a job');
  await press('no');
  await press('Save');
  expect(await wordsIn()).toEqual(['Ask for a referral']);
  expect((await theirs()).loose.todos).toMatchObject([
    { words: 'Call grandma' },
    { words: 'Fix my resume' },
  ]);

  // Reached.
  await press('Long term, 0 of 1 goals reached');
  await pressAndConfirm('I reached it: Get a job');
  expect(screen.getByLabelText('Get a job, you got there!')).toBeTruthy();
  expect(await theirs()).toMatchObject({ goals: [], reached: [{ title: 'Get a job' }] });

  // Apart again.
  await tolu.unpair();
  const alone = await tolu.getGoals();
  expect(alone.theirs).toBeNull();
  expect(JSON.stringify(alone)).not.toMatch(/Get a job|Call grandma|Long term/);
  expect(await tolu.see(waiting.proof!)).toBeNull();
  await advance(15_000);
  // What was put away comes back with the goal.
  await press('Not reached yet: Get a job');
  await press('Back');
  expect(screen.getByLabelText('Old secret, to do, for Get a job')).toBeTruthy();
  expect(screen.queryByLabelText('You')).toBeNull();
  expect(screen.queryByText(/Tolu/)).toBeNull();
  expect(screen.queryByText(ERROR_MESSAGES.unexpected)).toBeNull();
}, 120_000);

it('never gives away a goal or to-do that only its owner sees', async () => {
  const tolu = await pairUp(7);
  await tolu.savePhone('ExponentPushToken[tolutolutolutolutolutol]');
  await writeTodo('Call grandma');
  await press('Save');
  /** Everything that Tolu's phone can ask for. */
  const heard = async () => {
    const all = [await tolu.getMyStatus(), await tolu.getGoals(), await tolu.getMemories(), await tolu.getNotes()];
    return JSON.stringify(all);
  };
  const waiting = async () =>
    (await server.db.query('select kind, item_id from public.pushes order by id')).rows;
  const before = { heard: await heard(), waiting: await waiting() };
  expect(before.heard).toContain('Call grandma');
  /** Not the words, not a count, not even that something changed. */
  const expectNothing = async () => {
    expect(await heard()).toBe(before.heard);
    expect(await waiting()).toEqual(before.waiting);
  };

  await writeTodo('Buy a present');
  await press('Friday');
  await press('Tolu will see this');
  await press('Save');
  expect(screen.getByText('by Friday, only you see this')).toBeTruthy();
  await expectNothing();
  await press('Done: Buy a present');
  await expectNothing();
  // Ada's own week has it, and Tolu's view of it does not.
  await press('Home');
  expect(screen.getByLabelText('This week, You 1 of 2')).toBeTruthy();
  expect((await tolu.getGoals()).theirs).toMatchObject({ done: 0, total: 1 });
  await press('Goals');

  // A goal, in a list of its own, with a to-do, and reached, which puts it in Memories.
  await press('Add something');
  await press('A goal');
  await type('I want to', 'Plan a surprise');
  await press('start a new list');
  await type('a list called', 'Shh');
  await press('Tolu will see this');
  await press('Save');
  await expectNothing();
  await press('Back');
  await writeTodo('Ask the baker');
  await press('Plan a surprise');
  expect(screen.getByText('Only you see this.')).toBeTruthy();
  await press('Save');
  await press('Done: Ask the baker');
  await press('Shh, 0 of 1 goals reached');
  await press('I reached it: Plan a surprise');
  await expectNothing();
  await press('Back');
  await press('Memories');
  // It is on Ada's own page, so there was something to give away.
  expect(screen.getByText('Plan a surprise, finished')).toBeTruthy();
  await expectNothing();
}, 120_000);

it('ends as last chosen when the reply to an earlier try was lost', async () => {
  const tolu = await pairUp(8);
  const theirs = async () => JSON.stringify((await tolu.getGoals()).theirs);
  await writeTodo('Buy a present');
  let back = loseReplyTo('add_week_todo');
  await press('Save');
  expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
  back();
  // It did arrive, and Tolu could see it until now.
  expect(await theirs()).toContain('Buy a present');
  await press('Tolu will see this');
  await press('Save');
  expect(await theirs()).not.toContain('Buy a present');
  expect(screen.getAllByLabelText(/^Done: Buy a present/)).toHaveLength(1);

  await press('Add something');
  await press('A goal');
  await type('I want to', 'Plan a surprise');
  await press('Tolu will see this');
  back = loseReplyTo('add_list_goal');
  await press('Save');
  back();
  expect(await theirs()).not.toContain('Plan a surprise');
  await press('Tolu will see this');
  await press('Save');
  expect(await theirs()).toContain('Plan a surprise');
}, 120_000);

it('keeps the newest words when the reply to an earlier try was lost', async () => {
  const tolu = await pairUp(1);
  const back = loseReplyTo('add_todo');
  await writeTodo('call Bob');
  await press('Get a job');
  await press('Save');
  await type('one small thing', 'call Alice');
  await press('Save');
  back();
  const words = async () => (await tolu.getGoals()).theirs!.goals[0].todos.map((todo) => todo.words);
  expect(await words()).toEqual(['call Alice']);

  await tolu.addGoal('Save money');
  await advance(16_000);
  await press('Tolu');
  await press('Suggest');
  await press('Save money');
  const backAgain = loseReplyTo('suggest_todo');
  await type('one small thing', 'idea one');
  await press('Suggest');
  await type('one small thing', 'idea two');
  await press('Suggest');
  backAgain();
  expect(screen.getByText('Suggested.')).toBeTruthy();
  const { rows } = await server.db.query("select words from public.suggestions where words like 'idea%'");
  expect(rows).toEqual([{ words: 'idea two' }]);
}, 120_000);

it('never leaves a removed picture with the other person', async () => {
  const tolu = await pairUp(2);
  await writeTodo('Fix my resume');
  await press('Get a job');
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
  await addGoal('Read more');
  await writeTodo('10 pages');
  await press('Save');
  await press('Done: 10 pages');
  await server.db.query("update public.todos set done_at = done_at - interval '7 days'");
  await advance(16_000);
  expect(screen.queryByText('10 pages')).toBeNull();
  expect(screen.getByText('Something small to start with?')).toBeTruthy();
}, 120_000);
