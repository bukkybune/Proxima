import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PGlite } from '@electric-sql/pglite';

import type { Goals, GoalsResult } from '../../src/types/goals';
import { NEEDED_DATABASE_LEVEL, type DatabaseErrorCode } from '../../src/types/pairing';
import {
  addGoal,
  addList,
  addListGoal,
  addTodo,
  addWeekTodo,
  answerSuggestion,
  changeGoal,
  count,
  dataOf,
  editGoal,
  editList,
  editTodo,
  findGoal,
  findTodo,
  getGoals,
  getMyStatus,
  goalsOf,
  moveTodo,
  openDb,
  pairedAt,
  pairUp,
  removeList,
  removeTodo,
  runAs,
  saveGoal,
  saveTodo,
  signUp,
  startProof,
  suggestTodo,
  suggestWeekTodo,
  unpair,
  upload,
} from './db';

const failure = (error: DatabaseErrorCode) => ({ ok: false, error });

// Starting the database can take more than the usual 5 seconds on a busy machine.
jest.setTimeout(30_000);

let db: PGlite;
let ada: string;
let tolu: string;
let zoe: string;

beforeAll(async () => {
  db = await openDb();
});
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.exec('delete from auth.users; delete from storage.objects');
  ada = await signUp(db, 'Ada');
  tolu = await signUp(db, 'Tolu');
  zoe = await signUp(db, 'Zoe');
});

const goals = async (userId: string) => goalsOf(await getGoals(db, userId));
const newList = async (userId: string, name = 'This year') => {
  const id = randomUUID();
  goalsOf(await addList(db, userId, name, id));
  return id;
};
/** Shared if the owner is paired, unless told otherwise. */
const at = async (userId: string, shared = true) =>
  (shared && dataOf(await getMyStatus(db, userId)).pair?.paired_at) || null;
const newGoal = async (userId: string, listId: string, title = 'run', shared = true) => {
  const id = randomUUID();
  goalsOf(await addListGoal(db, userId, listId, title, await at(userId, shared), id));
  return id;
};
const newWeekTodo = async (userId: string, words = 'laundry', shared = true) => {
  const id = randomUUID();
  goalsOf(await addWeekTodo(db, userId, words, null, await at(userId, shared), id));
  return id;
};
const newTodo = async (userId: string, goalId: string, words = 'shoes') => {
  const id = randomUUID();
  goalsOf(await addTodo(db, userId, goalId, words, null, id));
  return id;
};
const files = async (userId: string) => {
  const rows = await runAs<{ name: string }>(db, 'authenticated', userId, 'select name from storage.objects order by name');
  return rows.map(({ name }) => name);
};
const didIt = async (userId: string, todoId: string, withProof = false) => {
  let proof: string | null = null;
  if (withProof) {
    const started = await startProof(db, userId, todoId);
    if (!started.ok) throw new Error(started.error);
    proof = started.data.path;
    await upload(db, userId, proof);
  }
  goalsOf(await moveTodo(db, userId, todoId, 'did_it', { proof }));
  return proof;
};
const checkOff = async (userId: string, todoId: string) =>
  goalsOf(await moveTodo(db, userId, todoId, 'check_off', { seen: findTodo(await goals(userId), todoId)!.said_at }));
/** Everything a person can get, as one text. */
const all = async (userId: string) =>
  JSON.stringify([await getGoals(db, userId), await getMyStatus(db, userId), await files(userId)]);
const expectHidden = async (userId: string, words: string[]) => {
  const text = await all(userId);
  for (const word of words) expect(text).not.toContain(word);
};

it('says how far the database has got', async () => {
  const { rows } = await db.query<{ level: number }>('select private.database_level() as level');
  expect(rows).toEqual([{ level: NEEDED_DATABASE_LEVEL }]);
  expect(dataOf(await getMyStatus(db, ada)).level).toBe(NEEDED_DATABASE_LEVEL);
});

const NEW_FUNCTIONS = (id: string | null): [string, () => Promise<GoalsResult>][] => {
  const thing = randomUUID();
  return [
    ['add_list', () => addList(db, id, 'x')],
    ['edit_list', () => editList(db, id, thing, 'x')],
    ['remove_list', () => removeList(db, id, thing)],
    ['add_list_goal', () => addListGoal(db, id, thing, 'x')],
    ['save_goal', () => saveGoal(db, id, thing, 'x', thing)],
    ['add_week_todo', () => addWeekTodo(db, id, 'x')],
    ['save_todo', () => saveTodo(db, id, thing, 'x')],
    ['suggest_week_todo', () => suggestWeekTodo(db, id, 'x')],
  ];
};

it('every new function returns not_signed_in, and gone for a missing thing', async () => {
  for (const id of [null, randomUUID()]) {
    for (const [name, run] of NEW_FUNCTIONS(id)) expect([name, await run()]).toEqual([name, failure('not_signed_in')]);
  }
  const gone = ['edit_list', 'add_list_goal', 'save_goal', 'save_todo'];
  for (const [name, run] of NEW_FUNCTIONS(ada)) {
    if (gone.includes(name)) expect([name, await run()]).toEqual([name, failure('gone')]);
  }
  expect((await removeList(db, ada, null)).ok).toBe(true);
  expect(await editList(db, ada, null, 'x')).toEqual(failure('gone'));
  expect(await saveTodo(db, ada, null, 'x')).toEqual(failure('gone'));
  const goal = await newGoal(ada, await newList(ada));
  expect(await saveGoal(db, ada, goal, 'x', null)).toEqual(failure('gone'));
  expect(await addListGoal(db, ada, null, 'x')).toEqual(failure('gone'));
  expect(await changeGoal(db, ada, null, 'reopen')).toEqual(failure('gone'));
  expect(await suggestTodo(db, ada, null, 'x')).toEqual(failure('gone'));
});

it('answers with the exact shape', async () => {
  await pairUp(db, ada, tolu);
  const list = await newList(ada, 'This year');
  const empty = await newList(ada, 'Empty');
  const [goal, reached] = [await newGoal(ada, list, 'run'), await newGoal(ada, list, 'read')];
  goalsOf(await changeGoal(db, ada, reached, 'finish'));
  const [todo, idea] = [randomUUID(), randomUUID()];
  goalsOf(await addWeekTodo(db, ada, 'laundry', 5, await at(ada), todo));
  goalsOf(await suggestWeekTodo(db, tolu, 'nap', 2, await at(tolu), idea));
  const oneGoal = (id: string, title: string) => ({
    id, list_id: list, title, shared: true, done: 0, total: 0, todos: [], suggestions: [],
  });
  const loose = {
    id: todo, words: 'laundry', day: 5, state: 'open', shared: true, said_at: null, checked_by: null, proof: null,
  };
  const side = (lists: unknown[], suggestions: unknown[]) => ({
    done: 0, total: 1, lists, goals: [oneGoal(goal, 'run')], reached: [oneGoal(reached, 'read')],
    loose: { todos: [loose], suggestions },
  });
  const version = expect.stringMatching(/^[0-9a-f]{32}$/);
  const nothing = { done: 0, total: 0, lists: [], goals: [], reached: [], loose: { todos: [], suggestions: [] } };
  const first = { id: list, name: 'This year' };
  expect(await getGoals(db, ada)).toEqual({
    ok: true,
    data: { version, mine: side([first, { id: empty, name: 'Empty' }], [{ id: idea, words: 'nap', day: 2 }]), theirs: nothing },
  });
  expect(await getGoals(db, tolu)).toEqual({ ok: true, data: { version, mine: nothing, theirs: side([first], []) } });
  const { rows } = await db.query<{ id: string }>('select id from public.pairs');
  const text = (await all(ada)) + (await all(tolu));
  for (const id of [ada, tolu, rows[0]!.id]) expect(text).not.toContain(id);
});

describe('lists', () => {
  it('have clean names of up to 40 characters', async () => {
    const list = await newList(ada);
    for (const write of [(name: string | null) => addList(db, ada, name), (name: string | null) => editList(db, ada, list, name)]) {
      for (const [name, error] of [
        [null, 'text_missing'],
        [' \u200b\ufe0f\ue000\n', 'text_missing'],
        ['x'.repeat(41), 'words_too_long'],
        [`${' '.repeat(4000)}x`, 'words_too_long'],
      ] as const) {
        expect(await write(name)).toEqual(failure(error));
      }
      expect(goalsOf(await write('  Long\u202e \n term ')).mine.lists.some(({ name }) => name === 'Long term')).toBe(true);
      expect((await write('🔥'.repeat(40))).ok).toBe(true);
    }
  });

  it('are made once for each id, and belong to one person', async () => {
    await pairUp(db, ada, tolu);
    const list = await newList(ada);
    const goal = await newGoal(ada, list);
    const before = await getGoals(db, ada);
    expect(await addList(db, ada, 'other', list)).toEqual(before);
    for (const id of [tolu, zoe]) {
      expect(await addList(db, id, 'x', list)).toEqual(failure('gone'));
      expect(await editList(db, id, list, 'x')).toEqual(failure('gone'));
      expect(await addListGoal(db, id, list, 'x')).toEqual(failure('gone'));
      expect(await saveGoal(db, id, goal, 'x', list)).toEqual(failure('gone'));
      expect((await removeList(db, id, list)).ok).toBe(true);
    }
    expect(await saveGoal(db, ada, goal, 'x', await newList(tolu))).toEqual(failure('gone'));
    expect(await getGoals(db, ada)).toEqual(before);
    expect((await addList(db, ada, 'x', null)).ok).toBe(true);
  });

  it('are not removed while they hold a goal, reached or not', async () => {
    const [list, other] = [await newList(ada), await newList(ada, 'Other')];
    const [open, reached] = [await newGoal(ada, list), await newGoal(ada, list)];
    goalsOf(await changeGoal(db, ada, reached, 'finish'));
    expect(await removeList(db, ada, list)).toEqual(failure('list_not_empty'));
    goalsOf(await changeGoal(db, ada, open, 'remove'));
    expect(await removeList(db, ada, list)).toEqual(failure('list_not_empty'));
    goalsOf(await saveGoal(db, ada, reached, 'read', other));
    for (let i = 0; i < 2; i += 1) {
      expect(goalsOf(await removeList(db, ada, list)).mine.lists.map(({ id }) => id)).toEqual([other]);
    }
    expect(findGoal(await goals(ada), reached)).toMatchObject({ list_id: other, title: 'read' });
  });

  it('show their name only while they hold a goal the other person sees', async () => {
    const [list, quiet] = [await newList(ada, 'PLANS'), await newList(ada, 'QUIET')];
    const goal = await newGoal(ada, list, 'GOAL');
    const hidden = await newGoal(ada, list, 'HIDDEN');
    await pairUp(db, ada, tolu);
    await expectHidden(tolu, ['PLANS', 'QUIET', 'GOAL', list]);
    goalsOf(await changeGoal(db, ada, goal, 'show', await at(ada)));
    const names = async () => (await goals(tolu)).theirs!.lists.map(({ name }) => name);
    expect(await names()).toEqual(['PLANS']);
    await expectHidden(tolu, ['HIDDEN', 'QUIET', quiet, hidden]);
    goalsOf(await editList(db, ada, list, 'RENAMED'));
    expect(await names()).toEqual(['RENAMED']);
    goalsOf(await changeGoal(db, ada, goal, 'finish'));
    expect(await names()).toEqual(['RENAMED']);
    goalsOf(await saveGoal(db, ada, goal, 'GOAL', quiet));
    expect(await names()).toEqual(['QUIET']);
    goalsOf(await saveGoal(db, ada, hidden, 'HIDDEN', quiet));
    await expectHidden(tolu, ['HIDDEN', 'RENAMED', list]);
    await expectHidden(zoe, ['QUIET', 'GOAL']);
    await unpair(db, tolu);
    await expectHidden(tolu, ['QUIET', 'GOAL', goal]);
    await pairUp(db, ada, tolu);
    await expectHidden(tolu, ['QUIET', 'GOAL', goal]);
  });
});

describe('goals in lists', () => {
  it('are made once, cleaned, and shared only with the person the owner saw', async () => {
    const list = await newList(ada);
    await pairUp(db, ada, tolu);
    const old = await pairedAt(db, ada);
    const id = randomUUID();
    goalsOf(await addListGoal(db, ada, list, '  run ', old, id));
    const before = await getGoals(db, ada);
    expect(await addListGoal(db, ada, list, 'other', null, id)).toEqual(before);
    expect(await addListGoal(db, tolu, await newList(tolu), 'x', null, id)).toEqual(failure('gone'));
    for (const [title, error] of [[' ', 'text_missing'], ['x'.repeat(61), 'text_too_long'], [' '.repeat(4001), 'text_too_long']] as const) {
      expect(await addListGoal(db, ada, list, title)).toEqual(failure(error));
      expect(await saveGoal(db, ada, id, title, list)).toEqual(failure(error));
    }
    await unpair(db, ada);
    await pairUp(db, ada, zoe);
    goalsOf(await addListGoal(db, ada, list, 'STALE', old));
    goalsOf(await addListGoal(db, ada, list, 'NONE', null));
    await expectHidden(zoe, ['STALE', 'NONE', 'run']);
    goalsOf(await addListGoal(db, ada, list, 'NOW', await at(ada)));
    expect((await goals(zoe)).theirs!.goals.map(({ title }) => title)).toEqual(['NOW']);
  });

  it('keep who sees them when renamed or moved, reached or not', async () => {
    const [list, other] = [await newList(ada), await newList(ada, 'Other')];
    await pairUp(db, ada, tolu);
    for (const shared of [true, false]) {
      const goal = await newGoal(ada, list, 'run', shared);
      const todo = await newTodo(ada, goal);
      for (const action of ['finish', 'reopen'] as const) {
        goalsOf(await changeGoal(db, ada, goal, action));
        goalsOf(await saveGoal(db, ada, goal, action, action === 'finish' ? other : list));
        expect(findGoal(await goals(ada), goal)).toMatchObject({ title: action, shared });
        expect(findGoal(await goals(tolu), goal)?.title).toBe(shared ? action : undefined);
      }
      expect(findTodo(await goals(tolu), todo)?.state).toBe(shared ? 'open' : undefined);
    }
  });

  it('allow 10 in a list, reached ones too, and 10 lists', async () => {
    const [list, other] = [await newList(ada), await newList(ada, 'Other')];
    for (let i = 0; i < 10; i += 1) {
      const goal = await newGoal(ada, list);
      if (i % 2) goalsOf(await changeGoal(db, ada, goal, 'finish'));
    }
    expect(await addListGoal(db, ada, list, 'x')).toEqual(failure('too_many_goals'));
    const goal = await newGoal(ada, other);
    expect(await saveGoal(db, ada, goal, 'x', list)).toEqual(failure('too_many_goals'));
    const inside = (await goals(ada)).mine.goals[0]!.id;
    expect((await saveGoal(db, ada, inside, 'renamed', list)).ok).toBe(true);
    for (let i = 0; i < 9; i += 1) await newGoal(ada, other);
    expect(await addListGoal(db, ada, await newList(ada), 'x')).toEqual(failure('daily_limit'));
    for (let i = 3; i < 10; i += 1) await newList(ada);
    expect(await addList(db, ada, 'x')).toEqual(failure('too_many_lists'));
    expect((await addList(db, tolu, 'x')).ok).toBe(true);
  });
});

describe('reaching a goal', () => {
  it('puts its open to-dos away and brings them back, for both people', async () => {
    await pairUp(db, ada, tolu);
    const goal = await newGoal(ada, await newList(ada));
    const [open, waiting, done] = [await newTodo(ada, goal), await newTodo(ada, goal), await newTodo(ada, goal)];
    const proof = await didIt(ada, waiting, true);
    await didIt(ada, done);
    await checkOff(tolu, done);
    const idea = randomUUID();
    goalsOf(await suggestTodo(db, tolu, goal, 'nap', null, idea));
    const before = [await getGoals(db, ada), await getGoals(db, tolu)];
    for (let i = 0; i < 2; i += 1) goalsOf(await changeGoal(db, ada, goal, 'finish'));
    for (const id of [ada, tolu]) {
      const seen = await goals(id);
      expect(findTodo(seen, done)?.state).toBe('done');
      for (const todo of [open, waiting]) expect(findTodo(seen, todo)).toBeUndefined();
      expect(findGoal(seen, goal)!.suggestions).toEqual([]);
    }
    expect(await files(tolu)).toEqual([]);
    for (const result of [
      await saveTodo(db, ada, open, 'x'),
      await saveTodo(db, ada, done, 'x'),
      await saveTodo(db, ada, await newWeekTodo(ada), 'x', null, goal),
      await addTodo(db, ada, goal, 'x'),
      await moveTodo(db, tolu, waiting, 'check_off'),
      await moveTodo(db, tolu, done, 'undo'),
      await answerSuggestion(db, ada, idea, true),
      await suggestTodo(db, tolu, goal, 'x'),
      await changeGoal(db, ada, goal, 'remove'),
      await editGoal(db, ada, goal, 'x'),
    ]) {
      expect(result).toEqual(failure('gone'));
    }
    await db.exec('delete from public.todos where goal_id is null');
    for (const id of [tolu, zoe]) expect(await changeGoal(db, id, goal, 'reopen')).toEqual(failure('gone'));
    for (let i = 0; i < 2; i += 1) goalsOf(await changeGoal(db, ada, goal, 'reopen'));
    expect([await getGoals(db, ada), await getGoals(db, tolu)]).toEqual(before);
    expect(await files(tolu)).toEqual([proof]);
    await checkOff(tolu, waiting);
  });

  it('never brings a waiting to-do back for a new person', async () => {
    await pairUp(db, ada, tolu);
    const goal = await newGoal(ada, await newList(ada), 'GOAL');
    const waiting = await newTodo(ada, goal, 'WAIT');
    const proof = await didIt(ada, waiting, true);
    goalsOf(await changeGoal(db, ada, goal, 'finish'));
    await unpair(db, ada);
    await pairUp(db, ada, zoe);
    goalsOf(await changeGoal(db, ada, goal, 'reopen'));
    await expectHidden(zoe, ['GOAL', 'WAIT', proof!]);
    goalsOf(await changeGoal(db, ada, goal, 'show', await at(ada)));
    expect(findTodo(await goals(zoe), waiting)).toMatchObject({ state: 'open', proof: null });
    expect(await files(zoe)).toEqual([]);
  });

  it('can be taken back up to 100 to-dos not done, whatever stands alone', async () => {
    const list = await newList(ada);
    const goal = await newGoal(ada, list);
    const add = (goalId: string | null, rows: number) =>
      db.query(
        `insert into public.todos (id, user_id, goal_id, words, created_at)
         select gen_random_uuid(), $1, $2, 'x', now() - interval '2 days' from generate_series(1, $3::int)`,
        [ada, goalId, rows],
      );
    await add(goal, 9);
    goalsOf(await changeGoal(db, ada, goal, 'finish'));
    await add(null, 19);
    // 28 would be too many in one place, but these are in two.
    expect((await changeGoal(db, ada, goal, 'reopen')).ok).toBe(true);
    goalsOf(await changeGoal(db, ada, goal, 'finish'));
    for (let i = 0; i < 8; i += 1) await add(await newGoal(ada, list), 9);
    expect((await changeGoal(db, ada, goal, 'reopen')).ok).toBe(true);
    expect((await changeGoal(db, ada, goal, 'reopen')).ok).toBe(true);
    // 19 + 9 * 9 makes 100.
    expect(await addWeekTodo(db, ada, 'x')).toEqual(failure('too_many_todos'));
    goalsOf(await changeGoal(db, ada, goal, 'finish'));
    goalsOf(await addWeekTodo(db, ada, 'x'));
    expect(await changeGoal(db, ada, goal, 'reopen')).toEqual(failure('too_many_todos'));
    expect((await goals(ada)).mine.reached.map(({ id }) => id)).toEqual([goal]);
  });
});

describe('loose to-dos', () => {
  it('are made once, cleaned, and shared only with the person the owner saw', async () => {
    const solo = await newWeekTodo(ada, 'SOLO');
    await pairUp(db, ada, tolu);
    const old = await pairedAt(db, ada);
    const id = randomUUID();
    goalsOf(await addWeekTodo(db, ada, ' for two ', 9, old, id));
    const before = await getGoals(db, ada);
    expect(await addWeekTodo(db, ada, 'other', 1, null, id)).toEqual(before);
    expect(await addWeekTodo(db, tolu, 'x', 1, null, id)).toEqual(failure('gone'));
    for (const [words, error] of [[null, 'text_missing'], ['x'.repeat(61), 'text_too_long'], [' '.repeat(4001), 'text_too_long']] as const) {
      expect(await addWeekTodo(db, ada, words)).toEqual(failure(error));
      expect(await saveTodo(db, ada, id, words)).toEqual(failure(error));
    }
    expect((await goals(tolu)).theirs).toMatchObject({ total: 1, loose: { todos: [{ id, words: 'for two', day: null }] } });
    await expectHidden(tolu, ['SOLO', solo]);
    await unpair(db, ada);
    await pairUp(db, ada, zoe);
    goalsOf(await addWeekTodo(db, ada, 'STALE', null, old));
    await expectHidden(zoe, ['SOLO', 'for two', 'STALE']);
    expect((await goals(ada)).mine.loose.todos.map(({ shared }) => shared)).toEqual([false, false, false]);
  });

  it('go through "I did it", with a proof only the other person sees', async () => {
    await pairUp(db, ada, tolu);
    const todo = await newWeekTodo(ada);
    expect(await moveTodo(db, ada, todo, 'check_off')).toEqual(failure('changed'));
    expect(await moveTodo(db, tolu, todo, 'check_off')).toEqual(failure('changed'));
    for (const action of ['take_back', 'not_yet'] as const) {
      const proof = await didIt(ada, todo, true);
      expect(await files(tolu)).toEqual([proof]);
      expect(await files(zoe)).toEqual([]);
      expect(await moveTodo(db, zoe, todo, 'check_off')).toEqual(failure('gone'));
      expect(await moveTodo(db, tolu, todo, 'check_off', { seen: null })).toEqual(failure('changed'));
      const seen = findTodo(await goals(tolu), todo)!.said_at;
      goalsOf(await moveTodo(db, action === 'not_yet' ? tolu : ada, todo, action, { seen }));
      expect(await files(tolu)).toEqual([]);
    }
    const proof = await didIt(ada, todo, true);
    await checkOff(tolu, todo);
    expect(findTodo(await goals(ada), todo)).toMatchObject({ state: 'done', checked_by: 'them', proof });
    expect(await moveTodo(db, ada, todo, 'undo')).toEqual(failure('changed'));
    goalsOf(await moveTodo(db, tolu, todo, 'undo'));
    expect(findTodo(await goals(tolu), todo)!.state).toBe('waiting');
    await unpair(db, tolu);
    await expectHidden(tolu, ['laundry', todo, proof!]);
    expect(await moveTodo(db, tolu, todo, 'check_off')).toEqual(failure('gone'));
    expect(findTodo(await goals(ada), todo)).toMatchObject({ state: 'open', proof: null, shared: false });
    goalsOf(await moveTodo(db, ada, todo, 'check_off'));
    await pairUp(db, ada, zoe);
    await expectHidden(zoe, ['laundry', todo, proof!]);
    expect((await goals(ada)).mine.done).toBe(1);
  });

  it('are checked off alone when solo or private, edited while open, and removed in any state', async () => {
    const todo = await newWeekTodo(ada);
    expect(await startProof(db, ada, todo)).toEqual(failure('changed'));
    expect(await moveTodo(db, ada, todo, 'did_it')).toEqual(failure('changed'));
    goalsOf(await moveTodo(db, ada, todo, 'check_off'));
    expect(await saveTodo(db, ada, todo, 'x')).toEqual(failure('changed'));
    goalsOf(await moveTodo(db, ada, todo, 'undo'));
    expect(findTodo(goalsOf(await editTodo(db, ada, todo, 'old app', 2)), todo)).toMatchObject({ words: 'old app', day: 2 });
    await pairUp(db, ada, tolu);
    expect(await saveTodo(db, tolu, todo, 'x')).toEqual(failure('gone'));
    for (const id of [tolu, ada]) goalsOf(await removeTodo(db, id, todo));
    expect(findTodo(await goals(ada), todo)).toBeUndefined();
  });

  it('allow 20 not done, also through undo, moving and an answer', async () => {
    await pairUp(db, ada, tolu);
    const goal = await newGoal(ada, await newList(ada));
    const inGoal = await newTodo(ada, goal);
    const done = await newWeekTodo(ada);
    await didIt(ada, done);
    await checkOff(tolu, done);
    const idea = randomUUID();
    goalsOf(await suggestWeekTodo(db, tolu, 'nap', null, await at(tolu), idea));
    const ids: string[] = [];
    for (let i = 0; i < 20; i += 1) ids.push(await newWeekTodo(ada));
    const full = failure('too_many_todos');
    expect(await addWeekTodo(db, ada, 'x')).toEqual(full);
    expect(await saveTodo(db, ada, inGoal, 'x')).toEqual(full);
    expect(await answerSuggestion(db, ada, idea, true)).toEqual(full);
    expect(await moveTodo(db, tolu, done, 'undo')).toEqual(full);
    expect((await saveTodo(db, ada, ids[0]!, 'same place')).ok).toBe(true);
    for (let i = 0; i < 9; i += 1) goalsOf(await saveTodo(db, ada, ids[i]!, 'x', null, goal));
    expect(await saveTodo(db, ada, ids[9]!, 'x', null, goal)).toEqual(full);
    for (const result of [await saveTodo(db, ada, inGoal, 'x'), await answerSuggestion(db, ada, idea, true), await moveTodo(db, tolu, done, 'undo')]) {
      expect(result.ok).toBe(true);
    }
    await db.query(
      `insert into public.todos (id, user_id, words, done_at)
       select gen_random_uuid(), $1, 'x', now() from generate_series(1, 30)`,
      [ada],
    );
    expect(await addWeekTodo(db, ada, 'x')).toEqual(failure('daily_limit'));
  });
});

describe('moving a to-do', () => {
  type Place = 'loose' | 'shown' | 'private';
  const PLACES: Place[] = ['loose', 'shown', 'private'];
  const KINDS = ['shared', 'private', 'from an earlier pair', 'from an earlier person', 'suggested now'] as const;
  const cases = PLACES.flatMap((from) => PLACES.flatMap((to) => KINDS.map((kind) => [kind, from, to] as const)));

  it.each(cases)('%s: %s to %s', async (kind, from, to) => {
    await pairUp(db, ada, zoe);
    await unpair(db, ada);
    const old = (await db.query<{ id: string }>('select id from public.pairs')).rows[0]!.id;
    await pairUp(db, ada, tolu);
    const now = (await db.query<{ id: string }>('select id from public.pairs where ended_at is null')).rows[0]!.id;
    const list = await newList(ada);
    const place = { loose: null, shown: await newGoal(ada, list, 'SHOWN'), private: await newGoal(ada, list, 'SECRET', false) };
    const id = randomUUID();
    const isOld = kind.startsWith('from');
    const pairId = isOld ? old : kind === 'private' ? null : now;
    const fromPair = kind === 'from an earlier person' ? old : kind === 'suggested now' ? now : null;
    await db.query(
      `insert into public.todos (id, user_id, goal_id, pair_id, from_pair_id, words, said_at)
       values ($1, $2, $3, $4, $5, 'WORDS', case when $6 then now() end)`,
      [id, ada, place[from], pairId, fromPair, isOld],
    );
    const proof = `${randomUUID()}.jpg`;
    if (isOld) {
      await db.query('insert into public.proofs (picture_id, user_id, todo_id, pair_id, size_bytes) values ($1, $2, $3, $4, 1)', [proof.slice(0, 36), ada, id, old]);
      await db.query("insert into storage.objects (bucket_id, name) values ('pictures', $1)", [proof]);
    }
    const sawIt = findTodo(await goals(tolu), id) !== undefined;
    expect(sawIt).toBe(pairId === now && from !== 'private');
    for (let i = 0; i < 2; i += 1) goalsOf(await saveTodo(db, ada, id, 'WORDS', 3, place[to]));
    const seesIt = sawIt && to !== 'private';
    expect(findTodo(await goals(tolu), id)?.words).toBe(seesIt ? 'WORDS' : undefined);
    if (!seesIt) await expectHidden(tolu, ['WORDS', id]);
    expect(findTodo(await goals(ada), id)).toMatchObject({ state: 'open', shared: seesIt, proof: null, said_at: null, day: 3 });
    for (const who of [tolu, zoe]) expect(await files(who)).toEqual([]);
    await expectHidden(zoe, ['WORDS', id]);
    if (from !== to) {
      expect(await count(db, 'public.proofs where todo_id is not null')).toBe(0);
      const { rows } = await db.query('select pair_id, said_at, from_pair_id from public.todos where id = $1', [id]);
      expect(rows).toEqual([{ pair_id: seesIt ? now : null, said_at: null, from_pair_id: fromPair }]);
    }

    // Its owner's next "I did it", or their own check, carries nothing old either.
    if (seesIt) {
      goalsOf(await moveTodo(db, ada, id, 'did_it'));
      expect(findTodo(await goals(tolu), id)).toMatchObject({ state: 'waiting', proof: null });
      expect(await saveTodo(db, ada, id, 'x', null, place.private)).toEqual(failure('changed'));
      goalsOf(await moveTodo(db, ada, id, 'take_back'));
    } else {
      expect(await moveTodo(db, ada, id, 'did_it')).toEqual(failure('changed'));
      expect(await moveTodo(db, tolu, id, 'check_off')).toEqual(failure('gone'));
    }

    // A new person: nothing before Show, and after it never what an earlier person suggested.
    await unpair(db, ada);
    await pairUp(db, ada, zoe);
    await expectHidden(zoe, ['WORDS', 'SHOWN', 'SECRET', proof]);
    for (const goal of [place.shown, place.private]) goalsOf(await changeGoal(db, ada, goal, 'show', await at(ada)));
    const inGoal = to !== 'loose';
    expect(findTodo(await goals(zoe), id) !== undefined).toBe(inGoal && fromPair === null);
    expect(await files(zoe)).toEqual([]);
    await expectHidden(tolu, ['WORDS', proof]);
  });

  it('shows the current person their own idea again when its goal is shown', async () => {
    await pairUp(db, ada, tolu);
    const goal = await newGoal(ada, await newList(ada), 'SECRET', false);
    const idea = randomUUID();
    goalsOf(await suggestWeekTodo(db, tolu, 'IDEA', null, await at(tolu), idea));
    goalsOf(await answerSuggestion(db, ada, idea, true));
    goalsOf(await saveTodo(db, ada, idea, 'IDEA', null, goal));
    await expectHidden(tolu, ['IDEA', 'SECRET']);
    goalsOf(await changeGoal(db, ada, goal, 'show', await at(ada)));
    expect(findTodo(await goals(tolu), idea)).toMatchObject({ words: 'IDEA', state: 'open' });

    // The next person never gets it.
    await unpair(db, ada);
    await pairUp(db, ada, zoe);
    goalsOf(await changeGoal(db, ada, goal, 'show', await at(ada)));
    await expectHidden(zoe, ['IDEA']);
  });

  it('refuses another person, their goal, and a to-do that is waiting or done', async () => {
    await pairUp(db, ada, tolu);
    const [mine, theirs] = [await newGoal(ada, await newList(ada)), await newGoal(tolu, await newList(tolu))];
    const todo = await newWeekTodo(ada);
    expect(await saveTodo(db, ada, todo, 'x', null, theirs)).toEqual(failure('gone'));
    for (const id of [tolu, zoe]) expect(await saveTodo(db, id, todo, 'x', null, id === tolu ? theirs : null)).toEqual(failure('gone'));
    await didIt(ada, todo);
    expect(await saveTodo(db, ada, todo, 'x', null, mine)).toEqual(failure('changed'));
    await checkOff(tolu, todo);
    expect(await saveTodo(db, ada, todo, 'x', null, mine)).toEqual(failure('changed'));
    expect(findTodo(await goals(tolu), todo)).toMatchObject({ words: 'laundry', state: 'done' });
  });

  it('changes nothing when the words or the new place are refused', async () => {
    const todo = await newWeekTodo(ada);
    const goal = await newGoal(ada, await newList(ada));
    const before = await goals(ada);
    expect(await saveTodo(db, ada, todo, '', 1, goal)).toEqual(failure('text_missing'));
    expect(await saveTodo(db, ada, todo, 'new', 1, randomUUID())).toEqual(failure('gone'));
    for (let i = 0; i < 10; i += 1) await newTodo(ada, goal);
    expect(await saveTodo(db, ada, todo, 'new', 1, goal)).toEqual(failure('too_many_todos'));
    expect((await goals(ada)).mine.loose).toEqual(before.mine.loose);
  });
});

describe('suggestions for "just this week"', () => {
  it('need the pair the person saw', async () => {
    expect(await suggestWeekTodo(db, tolu, 'x')).toEqual(failure('changed'));
    await pairUp(db, ada, tolu);
    const old = await pairedAt(db, tolu);
    await unpair(db, ada);
    expect(await suggestWeekTodo(db, tolu, 'x', null, old)).toEqual(failure('changed'));
    await pairUp(db, tolu, zoe);
    for (const stale of [old, null]) expect(await suggestWeekTodo(db, tolu, 'x', null, stale)).toEqual(failure('changed'));
    await expectHidden(zoe, ['"x"']);
  });

  it('can be changed until answered, and become a loose to-do for both', async () => {
    await pairUp(db, ada, tolu);
    const pair = await at(tolu);
    const goal = await newGoal(ada, await newList(ada));
    const [id, no] = [randomUUID(), randomUUID()];
    const suggest = (words: string | null, day: number | null = null, idea = id) => suggestWeekTodo(db, tolu, words, day, pair, idea);
    goalsOf(await suggest('nap'));
    for (let i = 0; i < 2; i += 1) goalsOf(await suggest('long nap', 4));
    goalsOf(await suggest('eat', null, no));
    expect((await goals(ada)).mine.loose.suggestions).toEqual([{ id, words: 'long nap', day: 4 }, { id: no, words: 'eat', day: null }]);
    expect((await goals(tolu)).theirs!.loose.suggestions).toEqual([]);
    expect(await suggest(' ')).toEqual(failure('text_missing'));
    expect(await suggest('x'.repeat(61))).toEqual(failure('text_too_long'));
    // Another place needs another id.
    expect(await suggestTodo(db, tolu, goal, 'long nap', 4, id)).toEqual(failure('gone'));
    expect(await addWeekTodo(db, ada, 'x', null, null, id)).toEqual(failure('gone'));
    expect(await suggestWeekTodo(db, ada, 'x', null, pair, id)).toEqual(failure('gone'));
    for (const who of [tolu, zoe]) expect(await answerSuggestion(db, who, id, true)).toEqual(failure('gone'));
    for (let i = 0; i < 2; i += 1) {
      goalsOf(await answerSuggestion(db, ada, id, true));
      goalsOf(await answerSuggestion(db, ada, no, false));
    }
    expect(await answerSuggestion(db, ada, no, true)).toEqual(failure('gone'));
    expect((await suggest('long nap', 4)).ok).toBe(true);
    expect(await suggest('later')).toEqual(failure('gone'));
    expect((await goals(tolu)).theirs!.loose.todos).toMatchObject([{ id, words: 'long nap', day: 4, shared: true }]);
    // Moved and back, an accepted idea is still answered.
    goalsOf(await saveTodo(db, ada, id, 'x', null, goal));
    expect((await answerSuggestion(db, ada, id, true)).ok).toBe(true);
  });

  it('count together with those for goals', async () => {
    await pairUp(db, ada, tolu);
    const goal = await newGoal(ada, await newList(ada));
    const pair = await at(tolu);
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    goalsOf(await suggestWeekTodo(db, tolu, 'a', null, pair, ids[0]));
    goalsOf(await suggestTodo(db, tolu, goal, 'b', null, ids[1]));
    goalsOf(await suggestWeekTodo(db, tolu, 'c', null, pair, ids[2]));
    expect(await suggestWeekTodo(db, tolu, 'd', null, pair)).toEqual(failure('too_many_suggestions'));
    expect(await suggestTodo(db, tolu, goal, 'd')).toEqual(failure('too_many_suggestions'));
    for (const id of ids) goalsOf(await answerSuggestion(db, ada, id, false));
    for (let made = 3; made < 10; made += 1) {
      const id = randomUUID();
      goalsOf(await suggestWeekTodo(db, tolu, 'x', null, pair, id));
      goalsOf(await answerSuggestion(db, ada, id, false));
    }
    expect(await suggestWeekTodo(db, tolu, 'x', null, pair)).toEqual(failure('daily_limit'));
    expect(await suggestTodo(db, tolu, goal, 'x')).toEqual(failure('daily_limit'));
  });

  it('are gone with the pair', async () => {
    await pairUp(db, ada, tolu);
    const id = randomUUID();
    goalsOf(await suggestWeekTodo(db, tolu, 'IDEA', null, await at(tolu), id));
    await unpair(db, ada);
    expect(await answerSuggestion(db, ada, id, true)).toEqual(failure('gone'));
    await pairUp(db, ada, tolu);
    expect(await answerSuggestion(db, ada, id, true)).toEqual(failure('gone'));
    expect(await suggestWeekTodo(db, tolu, 'other', null, await at(tolu), id)).toEqual(failure('gone'));
    await expectHidden(ada, ['IDEA']);
  });
});

it('deleting an account removes its lists, goals and loose to-dos, and shows nothing of the other person\'s', async () => {
  await pairUp(db, ada, tolu);
  for (const id of [ada, tolu]) {
    const goal = await newGoal(id, await newList(id, 'PLANS'), 'GOAL');
    await didIt(id, await newTodo(id, goal, 'INSIDE'), true);
    const loose = await newWeekTodo(id, 'LOOSE');
    await didIt(id, loose);
    await checkOff(id === ada ? tolu : ada, loose);
    goalsOf(await suggestWeekTodo(db, id, 'IDEA', null, await at(id)));
    goalsOf(await changeGoal(db, id, await newGoal(id, await newList(id, 'MORE')), 'finish'));
  }
  await db.query('delete from auth.users where id = $1', [tolu]);
  for (const table of ['lists', 'goals', 'todos']) expect(await count(db, `public.${table} where user_id <> $1`, [ada])).toBe(0);
  expect(await count(db, 'public.suggestions')).toBe(0);
  const { mine } = await goals(ada);
  expect([mine.lists.length, mine.goals.length, mine.reached.length, mine.loose.todos.length]).toEqual([2, 1, 1, 1]);
  await pairUp(db, ada, zoe);
  await expectHidden(zoe, ['PLANS', 'GOAL', 'INSIDE', 'LOOSE', 'IDEA', 'MORE']);
});

it('goals_version changes for whoever sees a change to lists and loose to-dos, and nobody else', async () => {
  await pairUp(db, ada, tolu);
  let last: Record<string, string> = {};
  const step = async (run: () => Promise<{ ok: boolean }>, changedFor: string[]) => {
    expect((await run()).ok).toBe(true);
    const now: Record<string, string> = {};
    for (const id of [ada, tolu, zoe]) {
      now[id] = dataOf(await getMyStatus(db, id)).goals_version;
      expect((await goals(id)).version).toBe(now[id]);
    }
    expect([ada, tolu, zoe].filter((id) => now[id] !== last[id])).toEqual(changedFor);
    last = now;
  };
  const both = [ada, tolu];
  const [list, goal, hidden, todo, idea] = Array.from({ length: 5 }, () => randomUUID()) as [string, string, string, string, string];
  const pair = await at(ada);
  await step(() => getGoals(db, ada), [ada, tolu, zoe]);
  await step(() => addList(db, ada, 'a', list), [ada]);
  await step(() => addListGoal(db, ada, list, 'hidden', null, hidden), [ada]);
  await step(() => editList(db, ada, list, 'b'), [ada]);
  await step(() => addListGoal(db, ada, list, 'g', pair, goal), both);
  await step(() => editList(db, ada, list, 'c'), both);
  await step(() => addWeekTodo(db, ada, 'w', null, pair, todo), both);
  await step(() => saveTodo(db, ada, todo, 'w', null, goal), both);
  await step(() => saveTodo(db, ada, todo, 'w', null, hidden), both);
  await step(() => saveTodo(db, ada, todo, 'w2', null, null), [ada]);
  await step(() => suggestWeekTodo(db, tolu, 'i', null, pair, idea), [ada]);
  await step(() => answerSuggestion(db, ada, idea, true), both);
  await step(() => changeGoal(db, ada, goal, 'finish'), both);
  await step(() => changeGoal(db, ada, goal, 'reopen'), both);
  await step(() => changeGoal(db, ada, hidden, 'finish'), [ada]);
});

it('the app from before lists never puts a goal in a list whose name it cannot warn about', async () => {
  const other = await newList(ada, 'PRIVATE NAME');
  await pairUp(db, ada, tolu);
  goalsOf(await addGoal(db, ada, 'run', await at(ada)));
  await expectHidden(tolu, ['PRIVATE NAME', other]);
  expect((await goals(tolu)).theirs!.lists.map(({ name }) => name)).toEqual(['My goals']);
  for (let i = 0; i < 8; i += 1) await newList(ada, 'x');
  goalsOf(await editList(db, ada, (await goals(tolu)).theirs!.lists[0]!.id, 'renamed'));
  expect(await addGoal(db, ada, 'read')).toEqual(failure('too_many_goals'));
});

describe('the migration on a database in use', () => {
  const folder = join(__dirname, '..', 'migrations');
  const read = (path: string) => readFileSync(path, 'utf8');
  const migrations = readdirSync(folder).filter((name) => name.endsWith('.sql')).sort();
  const LISTS = migrations.indexOf('20261225000000_lists.sql');

  /** What the app from before lists reads: everything but the new fields. */
  const oldFields = ({ mine, theirs }: Goals) =>
    [mine, theirs].map((side) =>
      side && {
        done: side.done,
        total: side.total,
        goals: side.goals.map(({ list_id, ...goal }) => {
          void list_id;
          return goal;
        }),
      },
    );

  it('keeps every row and what everyone sees, or keeps nothing if it fails', async () => {
    const old = await PGlite.create();
    const good = <T extends { ok: boolean }>(result: T) => {
      expect(result).toMatchObject({ ok: true });
      return result;
    };
    try {
      for (const stub of ['auth-stub.sql', 'storage-stub.sql']) await old.exec(read(join(__dirname, stub)));
      for (const file of migrations.slice(0, LISTS)) await old.exec(read(join(folder, file)));
      const people: string[] = [];
      for (const name of ['One', 'Two', 'Three', 'Four', 'None', 'Solo']) people.push(await signUp(old, name));
      const [one, two, three, four, none, solo] = people as [string, string, string, string, string, string];
      const goal = async (user: string, title: string, pair: string | null) => {
        const id = randomUUID();
        good(await addGoal(old, user, title, pair, id));
        return id;
      };
      const todo = async (user: string, goalId: string, words: string) => {
        const id = randomUUID();
        good(await addTodo(old, user, goalId, words, 5, id));
        return id;
      };
      const say = async (user: string, id: string) => {
        const started = good(await startProof(old, user, id));
        if (!started.ok) return;
        await upload(old, user, started.data.path);
        good(await moveTodo(old, user, id, 'did_it', { proof: started.data.path }));
      };
      const check = async (user: string, id: string) => {
        const seen = goalsOf(await getGoals(old, user)).theirs!.goals.flatMap(({ todos }) => todos).find((item) => item.id === id)!.said_at;
        good(await moveTodo(old, user, id, 'check_off', { seen }));
      };
      // An ended pair, then a pair with everything in it.
      await pairUp(old, one, three);
      const again = await goal(one, 'again', await pairedAt(old, one));
      await say(one, await todo(one, again, 'was waiting'));
      await goal(one, 'left behind', await pairedAt(old, one));
      good(await unpair(old, one));
      await pairUp(old, one, two);
      const pair = await pairedAt(old, one);
      good(await changeGoal(old, one, again, 'show', pair));
      const [shown, reached] = [await goal(one, 'shown', pair), await goal(one, 'finished', pair)];
      const secret = await goal(one, 'private', null);
      await todo(one, secret, 'private');
      for (const id of [shown, reached]) {
        await say(one, await todo(one, id, 'waiting'));
        const done = await todo(one, id, 'done');
        await say(one, done);
        await check(two, done);
        await todo(one, id, 'open');
      }
      good(await suggestTodo(old, two, shown, 'idea'));
      good(await changeGoal(old, one, reached, 'finish'));
      await todo(two, await goal(two, 'theirs', pair), 'theirs');
      await goal(solo, 'alone', null);

      const seen = async () => {
        const all: unknown[] = [];
        for (const id of people) {
          const { goals_version, level, ...status } = dataOf(await getMyStatus(old, id));
          void [goals_version, level];
          const names = await runAs(old, 'authenticated', id, 'select name from storage.objects order by name');
          all.push([status, oldFields(goalsOf(await getGoals(old, id))), names]);
        }
        return all;
      };
      const rows = async () => {
        const all: unknown[] = [];
        for (const [table, added] of [['goals', 'list_id'], ['todos', 'user_id'], ['suggestions', 'to_user'], ['proofs', ''], ['proof_uploads', ''], ['forgotten_uploads', ''], ['profiles', ''], ['pairs', ''], ['pair_members', '']]) {
          const drop = added && (await count(old, 'pg_attribute where attrelid = $1::regclass and attname = $2', [`public.${table}`, added])) ? ` - '${added}'` : '';
          all.push((await old.query(`select to_jsonb(x)${drop} as x from public.${table} x order by 1`)).rows);
        }
        return all;
      };
      const before = [await rows(), await seen()];
      const sql = read(join(folder, migrations[LISTS]!));
      await expect(old.exec(`${sql}\nselect 1 / 0;`)).rejects.toMatchObject({ code: '22012' });
      expect(await count(old, "pg_class where relname = 'lists'")).toBe(0);
      expect([await rows(), await seen()]).toEqual(before);
      await old.exec(sql);
      expect([await rows(), await seen()]).toEqual(before);

      const lists = (await old.query<{ user_id: string; name: string }>('select user_id, name from public.lists')).rows;
      expect(lists.map(({ name }) => name)).toEqual(['My goals', 'My goals', 'My goals']);
      expect(lists.map(({ user_id }) => user_id).sort()).toEqual([one, two, solo].sort());
      expect(await count(old, 'public.todos t join public.goals g on g.id = t.goal_id where t.user_id <> g.user_id')).toBe(0);
      expect(await count(old, 'public.suggestions s join public.goals g on g.id = s.goal_id where s.to_user <> g.user_id')).toBe(0);
      for (const id of [none, three, four]) expect(goalsOf(await getGoals(old, id)).mine.lists).toEqual([]);

      // Finished goals come back as reached, for the person who could see them.
      for (const side of [goalsOf(await getGoals(old, one)).mine, goalsOf(await getGoals(old, two)).theirs!]) {
        expect(side.reached.map(({ title }) => title)).toEqual(['finished']);
      }
      good(await changeGoal(old, one, reached, 'reopen'));
      const back = findGoal(goalsOf(await getGoals(old, two)), reached)!;
      expect(back.todos.map(({ state }) => state)).toEqual(['done', 'waiting', 'open']);
      good(await editGoal(old, one, shown, 'renamed'));
      good(await addGoal(old, four, 'first', null));
    } finally {
      await old.close();
    }
  });
});
