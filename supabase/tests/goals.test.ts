import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PGlite } from '@electric-sql/pglite';

import type { Goals, GoalsResult, TodoAction } from '../../src/types/goals';
import type { DatabaseErrorCode } from '../../src/types/pairing';
import {
  addGoal,
  addTodo,
  answerSuggestion,
  changeGoal,
  count,
  dataOf,
  editGoal,
  editTodo,
  findGoal,
  findTodo,
  finishPicture,
  getGoals,
  getMyStatus,
  goalsOf,
  moveTodo,
  openDb,
  pairedAt,
  pairUp,
  redeemInvite,
  removeTodo,
  runAs,
  runAsStorage,
  sendPicture,
  setMood,
  signUp,
  startPath,
  startPicture,
  startProof,
  suggestTodo,
  unpair,
  upload,
} from './db';

const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?[+-]\d\d:\d\d$/;
const VERSION = /^[0-9a-f]{32}$/;
const DENIED = '42501';
const EMPTY = { lists: [], goals: [], reached: [], loose: { todos: [], suggestions: [] } };
const NOTHING = { done: 0, total: 0, ...EMPTY };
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

/** Adds a goal, shared if the owner is paired, and returns its id. */
const newGoal = async (userId: string, title = 'run', shared = true) => {
  const id = randomUUID();
  const { pair } = dataOf(await getMyStatus(db, userId));
  goalsOf(await addGoal(db, userId, title, shared ? (pair?.paired_at ?? null) : null, id));
  return id;
};
const newTodo = async (userId: string, goalId: string, words = 'shoes', day: number | null = null) => {
  const id = randomUUID();
  goalsOf(await addTodo(db, userId, goalId, words, day, id));
  return id;
};
const show = async (userId: string, goalId: string) =>
  goalsOf(await changeGoal(db, userId, goalId, 'show', await pairedAt(db, userId)));

/** Pairs Ada and Tolu and gives Ada a shown goal with one to-do. */
const shownTodo = async () => {
  await pairUp(db, ada, tolu);
  const goal = await newGoal(ada);
  return { goal, todo: await newTodo(ada, goal) };
};

const uploadProof = async (userId: string, todoId: string) => {
  const result = await startProof(db, userId, todoId);
  if (!result.ok) throw new Error(result.error);
  await upload(db, userId, result.data.path);
  return result.data.path;
};
const seen = async (userId: string, todoId: string) => findTodo(await goals(userId), todoId)!.said_at;
const didIt = async (userId: string, todoId: string, proof: string | null = null) =>
  findTodo(goalsOf(await moveTodo(db, userId, todoId, 'did_it', { proof })), todoId)!.said_at!;
const checkOff = async (userId: string, todoId: string) =>
  goalsOf(await moveTodo(db, userId, todoId, 'check_off', { seen: await seen(userId, todoId) }));

const files = async (userId: string) => {
  const rows = await runAs<{ name: string }>(db, 'authenticated', userId, 'select name from storage.objects order by name');
  return rows.map(({ name }) => name);
};

const setTodo = (id: string, change: string) => db.query(`update public.todos set ${change} where id = $1`, [id]);

const EVERYTHING = (id: string | null): [string, () => Promise<unknown>][] => {
  const thing = randomUUID();
  return [
    ['get_goals', () => getGoals(db, id)],
    ['add_goal', () => addGoal(db, id, 'x')],
    ['edit_goal', () => editGoal(db, id, thing, 'x')],
    ['change_goal', () => changeGoal(db, id, thing, 'show')],
    ['add_todo', () => addTodo(db, id, thing, 'x')],
    ['edit_todo', () => editTodo(db, id, thing, 'x')],
    ['remove_todo', () => removeTodo(db, id, thing)],
    ['suggest_todo', () => suggestTodo(db, id, thing, 'x')],
    ['answer_suggestion', () => answerSuggestion(db, id, thing, true)],
    ['start_proof', () => startProof(db, id, thing)],
    ['move_todo', () => moveTodo(db, id, thing, 'did_it')],
  ];
};

it.each([
  ['no user', null],
  ['a user with no profile', randomUUID()],
])('every function returns not_signed_in for %s', async (_, userId) => {
  for (const [name, run] of EVERYTHING(userId)) expect([name, await run()]).toEqual([name, failure('not_signed_in')]);
});

it('every function that needs a thing says gone for a missing one, or a missing id', async () => {
  const removes = ['get_goals', 'add_goal', 'remove_todo'];
  for (const [name, run] of EVERYTHING(ada)) {
    if (!removes.includes(name)) expect([name, await run()]).toEqual([name, failure('gone')]);
  }
  for (const result of [
    await editGoal(db, ada, null, 'x'),
    await changeGoal(db, ada, null, 'finish'),
    await addTodo(db, ada, null, 'x'),
    await editTodo(db, ada, null, 'x'),
    await suggestTodo(db, ada, null, 'x'),
    await answerSuggestion(db, ada, null, false),
    await startProof(db, ada, null),
    await moveTodo(db, ada, null, 'undo'),
  ]) {
    expect(result).toEqual(failure('gone'));
  }
  expect((await removeTodo(db, ada, null)).ok).toBe(true);
  expect((await changeGoal(db, ada, null, 'remove')).ok).toBe(true);
});

describe('exact shapes', () => {
  it('with nothing', async () => {
    const version = expect.stringMatching(VERSION);
    expect(await getGoals(db, ada)).toEqual({ ok: true, data: { version, mine: NOTHING, theirs: null } });
    await pairUp(db, ada, tolu);
    expect(await getGoals(db, ada)).toEqual({ ok: true, data: { version, mine: NOTHING, theirs: NOTHING } });
  });

  it('with everything, from both sides, and no id of a person or a pair', async () => {
    const { goal, todo } = await shownTodo();
    const [done, open, waitingIdea] = [await newTodo(ada, goal, 'laces', 7), await newTodo(ada, goal, 'stretch', 3), randomUUID()];
    const path = await uploadProof(ada, todo);
    await didIt(ada, todo, path);
    await didIt(ada, done);
    await checkOff(tolu, done);
    await suggestTodo(db, tolu, goal, 'nap', 2, waitingIdea);
    const list = (await goals(ada)).mine.lists[0]!.id;
    const todos = (checkedBy: string) => [
      { id: done, words: 'laces', day: 7, state: 'done', shared: true, said_at: null, checked_by: checkedBy, proof: null },
      { id: todo, words: 'shoes', day: null, state: 'waiting', shared: true, said_at: expect.stringMatching(ISO_TIME), checked_by: null, proof: path },
      { id: open, words: 'stretch', day: 3, state: 'open', shared: true, said_at: null, checked_by: null, proof: null },
    ];
    const side = (checkedBy: string, suggestions: unknown[]) => ({
      done: 1,
      total: 3,
      ...EMPTY,
      lists: [{ id: list, name: 'My goals' }],
      goals: [
        { id: goal, list_id: list, title: 'run', shared: true, done: 1, total: 3, todos: todos(checkedBy), suggestions },
      ],
    });
    const version = expect.stringMatching(VERSION);
    const mine = await getGoals(db, ada);
    const theirs = await getGoals(db, tolu);
    expect(mine).toEqual({
      ok: true,
      data: { version, mine: side('them', [{ id: waitingIdea, words: 'nap', day: 2 }]), theirs: NOTHING },
    });
    expect(theirs).toEqual({ ok: true, data: { version, mine: NOTHING, theirs: side('me', []) } });
    const { rows } = await db.query<{ id: string }>('select id from public.pairs');
    const text = JSON.stringify([mine, theirs, await getMyStatus(db, ada), await getMyStatus(db, tolu)]);
    for (const id of [ada, tolu, rows[0]!.id]) expect(text).not.toContain(id);
    expect(text).not.toContain('@');
  });

  it('start_proof', async () => {
    const { todo } = await shownTodo();
    expect(await startProof(db, ada, todo)).toEqual({
      ok: true,
      data: { path: expect.stringMatching(/^[0-9a-f-]{36}\.jpg$/) },
    });
  });
});

describe('titles and words', () => {
  /** Every function that takes words, with what it saved. */
  const writers = async (): Promise<[string, (text: string | null) => Promise<GoalsResult>, () => Promise<string>][]> => {
    const { goal, todo } = await shownTodo();
    const last = async (sql: string) => (await db.query<{ t: string }>(sql)).rows[0]!.t;
    return [
      ['add_goal', (text) => addGoal(db, ada, text), () => last('select title as t from public.goals order by seq desc limit 1')],
      ['edit_goal', (text) => editGoal(db, ada, goal, text), async () => findGoal(await goals(ada), goal)!.title],
      ['add_todo', (text) => addTodo(db, ada, goal, text), () => last('select words as t from public.todos order by seq desc limit 1')],
      ['edit_todo', (text) => editTodo(db, ada, todo, text), async () => findTodo(await goals(ada), todo)!.words],
      ['suggest_todo', (text) => suggestTodo(db, tolu, goal, text), () => last('select words as t from public.suggestions order by created_at desc limit 1')],
    ];
  };

  it('are cleaned, counted and refused the same way everywhere', async () => {
    for (const [name, write, saved] of await writers()) {
      for (const [text, error] of [
        [null, 'text_missing'],
        [' \n\u200b\ufe0f\ue000 ', 'text_missing'],
        ['x'.repeat(61), 'text_too_long'],
        ['🔥'.repeat(61), 'text_too_long'],
        [`${' '.repeat(4000)}hi`, 'text_too_long'],
      ] as const) {
        expect([name, text, await write(text)]).toEqual([name, text, failure(error)]);
      }
      for (const [text, expected] of [
        ['🔥'.repeat(60), '🔥'.repeat(60)],
        [' \u202egpj\ufe0f\ufe0f  a\u200b ', 'gpj\ufe0f a'],
      ] as const) {
        expect([name, (await write(text)).ok]).toEqual([name, true]);
        expect([name, await saved()]).toEqual([name, expected]);
      }
    }
  });

  it('saves a day outside the week as none', async () => {
    const goal = await newGoal(ada);
    for (const [day, saved] of [[1, 1], [7, 7], [0, null], [8, null], [-1, null], [2_000_000_000, null], [null, null]]) {
      const todo = await newTodo(ada, goal, 'x', day);
      expect(findTodo(await goals(ada), todo)!.day).toBe(saved);
      goalsOf(await editTodo(db, ada, todo, 'x', 3));
      expect(findTodo(goalsOf(await editTodo(db, ada, todo, 'x', day)), todo)!.day).toBe(saved);
      await removeTodo(db, ada, todo);
    }
  });
});

describe('ids made on the phone', () => {
  it('make a retry change nothing', async () => {
    await pairUp(db, ada, tolu);
    const [goal, todo, idea] = [randomUUID(), randomUUID(), randomUUID()];
    const at = await pairedAt(db, ada);
    for (let i = 0; i < 2; i += 1) {
      goalsOf(await addGoal(db, ada, 'run', at, goal));
      goalsOf(await addTodo(db, ada, goal, 'shoes', null, todo));
      goalsOf(await suggestTodo(db, tolu, goal, 'nap', null, idea));
    }
    const before = await getGoals(db, ada);
    expect(await addGoal(db, ada, 'other', null, goal)).toEqual(before);
    expect(await addTodo(db, ada, goal, '', null, todo)).toEqual(before);
    expect(await getGoals(db, ada)).toEqual(before);
  });

  it("are refused when they are someone else's", async () => {
    const { goal, todo } = await shownTodo();
    const idea = randomUUID();
    goalsOf(await suggestTodo(db, tolu, goal, 'nap', null, idea));
    const own = await newGoal(tolu);
    const adas = await newTodo(ada, goal);
    expect(await addGoal(db, tolu, 'x', null, goal)).toEqual(failure('gone'));
    expect(await addTodo(db, tolu, own, 'x', null, todo)).toEqual(failure('gone'));
    expect(await suggestTodo(db, ada, own, 'x', null, idea)).toEqual(failure('gone'));
    expect(await suggestTodo(db, tolu, goal, 'x', null, adas)).toEqual(failure('gone'));
    for (const id of [ada, tolu]) {
      expect(await addTodo(db, id, id === ada ? goal : own, 'x', null, idea)).toEqual(failure('gone'));
    }
    expect(findTodo(goalsOf(await answerSuggestion(db, ada, idea, true)), idea)?.words).toBe('nap');
  });

  it('may be missing when adding', async () => {
    const goal = await newGoal(ada);
    expect((await addGoal(db, ada, 'x', null, null)).ok).toBe(true);
    expect((await addTodo(db, ada, goal, 'x', null, null)).ok).toBe(true);
    await pairUp(db, ada, tolu);
    await show(ada, goal);
    expect((await suggestTodo(db, tolu, goal, 'x', null, null)).ok).toBe(true);
  });
});

describe('goals', () => {
  it('are shared at once only with the person the owner saw', async () => {
    await pairUp(db, ada, tolu);
    const old = await pairedAt(db, ada);
    await unpair(db, ada);
    await addGoal(db, ada, 'solo', old);
    await pairUp(db, ada, zoe);
    await addGoal(db, ada, 'stale', old);
    await addGoal(db, ada, 'none', null);
    expect((await goals(zoe)).theirs).toEqual(NOTHING);
    expect((await goals(ada)).mine.goals.map(({ shared }) => shared)).toEqual([false, false, false]);
    await addGoal(db, ada, 'now', await pairedAt(db, ada));
    expect((await goals(zoe)).theirs!.goals.map(({ title }) => title)).toEqual(['now']);
  });

  it('are shown only with the right pair, and showing twice is a success', async () => {
    const goal = await newGoal(ada);
    expect(await changeGoal(db, ada, goal, 'show', null)).toEqual(failure('changed'));
    await pairUp(db, ada, tolu);
    const old = await pairedAt(db, ada);
    await unpair(db, ada);
    expect(await changeGoal(db, ada, goal, 'show', old)).toEqual(failure('changed'));
    await pairUp(db, ada, zoe);
    for (const at of [old, null]) expect(await changeGoal(db, ada, goal, 'show', at)).toEqual(failure('changed'));
    expect((await goals(zoe)).theirs).toEqual(NOTHING);
    const shown = await show(ada, goal);
    expect(await show(ada, goal)).toEqual(shown);
    expect((await goals(zoe)).theirs!.goals).toHaveLength(1);
  });

  it('cannot be touched by anyone but their owner', async () => {
    const { goal } = await shownTodo();
    const before = await goals(ada);
    for (const id of [tolu, zoe]) {
      expect(await editGoal(db, id, goal, 'x')).toEqual(failure('gone'));
      expect(await changeGoal(db, id, goal, 'finish')).toEqual(failure('gone'));
      expect(await changeGoal(db, id, goal, 'show', await pairedAt(db, ada))).toEqual(failure('gone'));
      expect(await addTodo(db, id, goal, 'x')).toEqual(failure('gone'));
      expect((await changeGoal(db, id, goal, 'remove')).ok).toBe(true);
    }
    for (const id of [ada, zoe]) expect(await suggestTodo(db, id, goal, 'x')).toEqual(failure('gone'));
    expect(await goals(ada)).toEqual(before);
  });

  it('refuse an unknown action', async () => {
    const goal = await newGoal(ada);
    for (const action of ['hide', '', null]) {
      expect(await changeGoal(db, ada, goal, action as 'show')).toEqual(failure('changed'));
    }
  });

  it('leave the page when finished, but keep what was done and its count', async () => {
    const { goal, todo } = await shownTodo();
    const open = await newTodo(ada, goal);
    const idea = randomUUID();
    await suggestTodo(db, tolu, goal, 'nap', null, idea);
    await didIt(ada, todo);
    await checkOff(tolu, todo);
    for (let i = 0; i < 2; i += 1) goalsOf(await changeGoal(db, ada, goal, 'finish'));
    for (const side of [(await goals(ada)).mine, (await goals(tolu)).theirs!]) {
      expect(side).toMatchObject({ done: 1, total: 1, goals: [], reached: [{ id: goal, done: 1, total: 1, suggestions: [] }] });
      expect(side.reached[0]!.todos.map(({ id }) => id)).toEqual([todo]);
    }
    for (const result of [
      await editGoal(db, ada, goal, 'x'),
      await changeGoal(db, ada, goal, 'show', await pairedAt(db, ada)),
      await changeGoal(db, ada, goal, 'remove'),
      await addTodo(db, ada, goal, 'x'),
      await editTodo(db, ada, open, 'x'),
      await startProof(db, ada, open),
      await moveTodo(db, ada, open, 'did_it'),
      await moveTodo(db, tolu, todo, 'undo'),
      await suggestTodo(db, tolu, goal, 'x'),
      await answerSuggestion(db, ada, idea, true),
    ]) {
      expect(result).toEqual(failure('gone'));
    }
    expect(await count(db, 'public.todos')).toBe(2);
  });

  it('take their to-dos and suggestions with them when removed, but not the proof', async () => {
    const { goal, todo } = await shownTodo();
    const path = await uploadProof(ada, todo);
    await didIt(ada, todo, path);
    await suggestTodo(db, tolu, goal, 'nap');
    for (let i = 0; i < 2; i += 1) goalsOf(await changeGoal(db, ada, goal, 'remove'));
    expect(await count(db, 'public.todos')).toBe(0);
    expect(await count(db, 'public.suggestions')).toBe(0);
    expect(await count(db, 'public.proofs where todo_id is null')).toBe(1);
    expect(await files(ada)).toEqual([path]);
    expect(await files(tolu)).toEqual([]);
  });

  it('come in the order they were made, with to-dos done, waiting, then open', async () => {
    const { goal } = await shownTodo();
    const second = await newGoal(ada, 'read');
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) ids.push(await newTodo(ada, second, `${i}`));
    await didIt(ada, ids[4]!);
    await didIt(ada, ids[3]!);
    await didIt(ada, ids[2]!);
    await checkOff(tolu, ids[2]!);
    for (const side of [(await goals(ada)).mine, (await goals(tolu)).theirs!]) {
      expect(side.goals.map(({ id }) => id)).toEqual([goal, second]);
      expect(side.goals[1]!.todos.map(({ words }) => words)).toEqual(['2', '4', '3', '0', '1']);
      expect([side.done, side.total]).toEqual([1, 6]);
      expect([side.goals[1]!.done, side.goals[1]!.total]).toEqual([1, 5]);
    }
  });
});

describe('to-dos', () => {
  it('can be edited only by their owner, and only while open', async () => {
    const { todo } = await shownTodo();
    for (const id of [tolu, zoe]) expect(await editTodo(db, id, todo, 'x')).toEqual(failure('gone'));
    expect(findTodo(goalsOf(await editTodo(db, ada, todo, 'laces', 2)), todo)).toMatchObject({ words: 'laces', day: 2 });
    await didIt(ada, todo);
    expect(await editTodo(db, ada, todo, 'x')).toEqual(failure('changed'));
    await checkOff(tolu, todo);
    expect(await editTodo(db, ada, todo, 'x')).toEqual(failure('changed'));
  });

  it('can be removed by their owner in any state, and by nobody else', async () => {
    const { goal, todo: open } = await shownTodo();
    const waiting = await newTodo(ada, goal);
    const done = await newTodo(ada, goal);
    await didIt(ada, waiting);
    await didIt(ada, done);
    await checkOff(tolu, done);
    for (const todo of [open, waiting, done]) {
      for (const id of [tolu, zoe]) expect((await removeTodo(db, id, todo)).ok).toBe(true);
      expect(findTodo(await goals(ada), todo)).toBeDefined();
      for (let i = 0; i < 2; i += 1) expect(findTodo(goalsOf(await removeTodo(db, ada, todo)), todo)).toBeUndefined();
    }
  });
});

describe('move_todo', () => {
  type State = 'open' | 'waiting' | 'done';
  type Who = 'owner' | 'other' | 'third';
  const ACTIONS: TodoAction[] = ['did_it', 'take_back', 'check_off', 'not_yet', 'undo'];
  // Everything not here must be refused.
  const ALLOWED: Record<string, State> = {
    'shared owner open did_it': 'waiting',
    'shared owner waiting take_back': 'open',
    'shared other waiting check_off': 'done',
    'shared other waiting not_yet': 'open',
    'shared other done undo': 'waiting',
    'private owner open check_off': 'done',
    'private owner done undo': 'open',
    // Already as asked.
    'shared owner waiting did_it': 'waiting',
    'shared owner open take_back': 'open',
    'shared owner open undo': 'open',
    'shared other open not_yet': 'open',
    'shared other done check_off': 'done',
    'shared other waiting undo': 'waiting',
    'private owner open take_back': 'open',
    'private owner open undo': 'open',
    'private owner done check_off': 'done',
  };
  const cases = (['shared', 'private'] as const).flatMap((kind) =>
    (['owner', 'other', 'third'] as Who[]).flatMap((who) =>
      (['open', 'waiting', 'done'] as State[])
        .filter((state) => kind === 'shared' || state !== 'waiting')
        .flatMap((state) => ACTIONS.map((action) => [kind, who, state, action] as const)),
    ),
  );

  it.each(cases)('%s, %s, %s: %s', async (kind, who, state, action) => {
    await pairUp(db, ada, tolu);
    const goal = await newGoal(ada, 'run', kind === 'shared');
    const todo = await newTodo(ada, goal);
    if (kind === 'shared') {
      if (state !== 'open') await didIt(ada, todo);
      if (state === 'done') await checkOff(tolu, todo);
    } else if (state === 'done') {
      goalsOf(await moveTodo(db, ada, todo, 'check_off'));
    }
    const before = await goals(ada);
    const caller = { owner: ada, other: tolu, third: zoe }[who];
    const result = await moveTodo(db, caller, todo, action, { seen: findTodo(before, todo)!.said_at });
    const expected = ALLOWED[`${kind} ${who} ${state} ${action}`];
    const after = await goals(ada);
    if (expected) {
      expect(result).toEqual(await getGoals(db, caller));
      expect(findTodo(after, todo)!.state).toBe(expected);
      if (expected === state) expect(after).toEqual(before);
    } else {
      const hidden = who === 'third' || (who === 'other' && kind === 'private');
      expect(result).toEqual(failure(hidden ? 'gone' : 'changed'));
      expect(after).toEqual(before);
    }
  });

  it('refuses an unknown action', async () => {
    const { todo } = await shownTodo();
    for (const action of ['done', '', null]) {
      expect(await moveTodo(db, ada, todo, action as 'undo')).toEqual(failure('changed'));
    }
  });

  it.each(['check_off', 'not_yet'] as const)('refuses %s for an "I did it" the person has not seen', async (action) => {
    const { todo } = await shownTodo();
    const first = await didIt(ada, todo);
    goalsOf(await moveTodo(db, ada, todo, 'take_back'));
    const second = await didIt(ada, todo);
    expect(second).not.toBe(first);
    for (const old of [first, null]) {
      expect(await moveTodo(db, tolu, todo, action, { seen: old })).toEqual(failure('changed'));
    }
    expect((await moveTodo(db, tolu, todo, action, { seen: second })).ok).toBe(true);
  });

  it('lets only the person who checked it take that back', async () => {
    const solo = await newGoal(ada);
    const todo = await newTodo(ada, solo);
    goalsOf(await moveTodo(db, ada, todo, 'check_off'));
    await pairUp(db, ada, tolu);
    await show(ada, solo);
    expect(findTodo(await goals(tolu), todo)).toMatchObject({ state: 'done', shared: true, checked_by: 'them' });
    expect(await moveTodo(db, tolu, todo, 'undo')).toEqual(failure('changed'));
    expect(await moveTodo(db, tolu, todo, 'check_off')).toEqual(failure('changed'));
    expect(findTodo(goalsOf(await moveTodo(db, ada, todo, 'undo')), todo)!.state).toBe('open');
  });
});

describe('proofs', () => {
  it('reach the other person only with "I did it", and stop after "not yet" or taking back', async () => {
    const { todo } = await shownTodo();
    for (const [who, action] of [[tolu, 'not_yet'], [ada, 'take_back']] as const) {
      const path = await uploadProof(ada, todo);
      expect(await files(tolu)).toEqual([]);
      const said = await didIt(ada, todo, path);
      expect(await files(tolu)).toEqual([path]);
      expect(await files(zoe)).toEqual([]);
      expect(findTodo(await goals(tolu), todo)!.proof).toBe(path);
      goalsOf(await moveTodo(db, who, todo, action, { seen: said }));
      expect(await files(tolu)).toEqual([]);
      expect(await files(ada)).toContain(path);
      for (const id of [ada, tolu]) expect(findTodo(await goals(id), todo)!.proof).toBeNull();
    }
    expect(await count(db, 'public.proofs where todo_id is null')).toBe(2);
  });

  it('stay with a done to-do for that week', async () => {
    const { todo } = await shownTodo();
    const path = await uploadProof(ada, todo);
    await didIt(ada, todo, path);
    expect(findTodo(await checkOff(tolu, todo), todo)).toMatchObject({ state: 'done', proof: path });
    expect(await files(tolu)).toEqual([path]);
    await setTodo(todo, "done_at = private.week_start() - interval '1 second'");
    expect(await files(tolu)).toEqual([]);
    expect(await files(ada)).toEqual([path]);
  });

  it('can be replaced until attached, by a plain upload only, and never after', async () => {
    const { todo } = await shownTodo();
    const path = await uploadProof(ada, todo);
    expect(await upload(db, ada, path, { size: 5 })).toHaveLength(1);
    for (const operation of ['', 'storage.object.upload_signed', 'storage.tus.upload.create', 'storage.s3.upload', 'storage.object.copy']) {
      await expect(upload(db, ada, path, {}, { operation })).rejects.toMatchObject({ code: DENIED });
    }
    await expect(upload(db, ada, path, {}, { userMetadata: JSON.stringify('x'.repeat(99)) })).rejects.toMatchObject({ code: DENIED });
    await expect(upload(db, tolu, path)).rejects.toMatchObject({ code: DENIED });
    await didIt(ada, todo, path);
    const attempts = [() => upload(db, ada, path), () => upload(db, tolu, path)];
    for (const attempt of attempts) await expect(attempt()).rejects.toMatchObject({ code: DENIED });
    const remove = 'delete from storage.objects returning name';
    for (const id of [ada, tolu]) {
      expect(await runAsStorage(db, 'authenticated', id, 'storage.object.delete_many', remove)).toEqual([]);
    }
    goalsOf(await moveTodo(db, ada, todo, 'take_back'));
    for (const attempt of attempts) await expect(attempt()).rejects.toMatchObject({ code: DENIED });
    expect(await count(db, 'public.proofs where size_bytes = 5')).toBe(1);
  });

  it('are never a picture, and a picture is never a proof', async () => {
    const { todo } = await shownTodo();
    const proof = await uploadProof(ada, todo);
    expect(await finishPicture(db, ada, proof)).toEqual(failure('picture_not_uploaded'));
    const picture = await startPath(db, ada);
    await upload(db, ada, picture);
    expect(await moveTodo(db, ada, todo, 'did_it', { proof: picture })).toEqual(failure('picture_not_uploaded'));
    await didIt(ada, todo, proof);
    expect(await finishPicture(db, ada, proof)).toEqual(failure('picture_not_uploaded'));
    expect(dataOf(await getMyStatus(db, tolu)).pair!.partner.picture).toBeNull();
    expect((await finishPicture(db, ada, picture)).ok).toBe(true);
  });

  it('must be the one started, and uploaded', async () => {
    const { goal, todo } = await shownTodo();
    const result = await startProof(db, ada, todo);
    const path = result.ok ? result.data.path : '';
    expect(await startProof(db, ada, todo)).toEqual(result);
    const own = await newTodo(tolu, await newGoal(tolu));
    const tolus = await uploadProof(tolu, own);
    for (const proof of [path, tolus, '', 'x.jpg', `${randomUUID()}.jpg`, path.toUpperCase(), 'x'.repeat(100_000)]) {
      expect(await moveTodo(db, ada, todo, 'did_it', { proof })).toEqual(failure('picture_not_uploaded'));
    }
    await upload(db, ada, path);
    await didIt(ada, todo, path);
    // The same again is a retry. Another path, or the same one on another to-do, is not.
    expect(await moveTodo(db, ada, todo, 'did_it', { proof: path })).toEqual(await getGoals(db, ada));
    expect(await moveTodo(db, ada, todo, 'did_it', { proof: 'x.jpg' })).toEqual(failure('changed'));
    const second = await newTodo(ada, goal);
    expect(await moveTodo(db, ada, second, 'did_it', { proof: path })).toEqual(failure('picture_not_uploaded'));
    const next = await startProof(db, ada, second);
    expect(next.ok && next.data.path).not.toBe(path);
  });

  it('are never kept or dropped unnoticed by saying "I did it" again', async () => {
    const { todo } = await shownTodo();
    const say = (proof: string | null) => moveTodo(db, ada, todo, 'did_it', { proof });
    const path = await uploadProof(ada, todo);
    await didIt(ada, todo, path);
    const withProof = await getGoals(db, ada);
    // The picture was removed or swapped on the screen after a lost reply.
    for (const other of [null, '', 'x.jpg', `${randomUUID()}.jpg`]) {
      expect(await say(other)).toEqual(failure('changed'));
    }
    expect(await say(path)).toEqual(withProof);
    expect(await getGoals(db, ada)).toEqual(withProof);

    goalsOf(await moveTodo(db, ada, todo, 'take_back'));
    expect(await files(tolu)).toEqual([]);
    const next = await uploadProof(ada, todo);
    await didIt(ada, todo);
    const without = await getGoals(db, ada);
    expect(await say(null)).toEqual(without);
    expect(await say(next)).toEqual(failure('changed'));
    expect(await getGoals(db, ada)).toEqual(without);
    expect(await files(tolu)).toEqual([]);

    await checkOff(tolu, todo);
    for (const proof of [null, next]) expect(await say(proof)).toEqual(failure('changed'));
  });

  it('can be started only for an own, shown and open to-do', async () => {
    const { todo } = await shownTodo();
    const hidden = await newTodo(ada, await newGoal(ada, 'secret', false));
    expect(await startProof(db, ada, hidden)).toEqual(failure('changed'));
    for (const id of [tolu, zoe]) expect(await startProof(db, id, todo)).toEqual(failure('gone'));
    await didIt(ada, todo);
    expect(await startProof(db, ada, todo)).toEqual(failure('changed'));
    await checkOff(tolu, todo);
    expect(await startProof(db, ada, todo)).toEqual(failure('changed'));
  });

  it('started in one pair never reach the next', async () => {
    const { goal, todo } = await shownTodo();
    const path = await uploadProof(ada, todo);
    await unpair(db, ada);
    await pairUp(db, ada, zoe);
    await show(ada, goal);
    expect(await moveTodo(db, ada, todo, 'did_it', { proof: path })).toEqual(failure('picture_not_uploaded'));
    const next = await uploadProof(ada, todo);
    expect(next).not.toBe(path);
    expect(await count(db, 'public.forgotten_uploads')).toBe(1);
    await expect(upload(db, ada, path)).rejects.toMatchObject({ code: DENIED });
    await didIt(ada, todo, next);
    expect(await files(zoe)).toEqual([next]);
    expect(await files(tolu)).toEqual([]);
  });
});

describe('suggestions', () => {
  it('become a to-do with the same id, or nothing, and the other person is not told', async () => {
    const { goal } = await shownTodo();
    const [yes, no] = [randomUUID(), randomUUID()];
    goalsOf(await suggestTodo(db, tolu, goal, 'nap', 4, yes));
    const before = await goals(tolu);
    goalsOf(await suggestTodo(db, tolu, goal, 'eat', null, no));
    for (const id of [tolu, zoe]) expect(await answerSuggestion(db, id, yes, true)).toEqual(failure('gone'));
    expect(await answerSuggestion(db, ada, yes, null)).toEqual(failure('gone'));
    for (let i = 0; i < 2; i += 1) goalsOf(await answerSuggestion(db, ada, no, false));
    expect(await goals(tolu)).toEqual(before);
    for (let i = 0; i < 2; i += 1) goalsOf(await answerSuggestion(db, ada, yes, true));
    expect(findTodo(await goals(tolu), yes)).toMatchObject({ words: 'nap', day: 4, state: 'open', shared: true });
    expect(await answerSuggestion(db, ada, no, true)).toEqual(failure('gone'));
    expect(await answerSuggestion(db, ada, yes, false)).toEqual(failure('gone'));
    expect(findGoal(await goals(ada), goal)!.suggestions).toEqual([]);
  });

  it('take new words and a new day until they are answered, without counting again', async () => {
    const { goal } = await shownTodo();
    const other = await newGoal(ada, 'read');
    const [id, second, third] = [randomUUID(), randomUUID(), randomUUID()];
    const suggest = (words: string | null, day: number | null = null, to = goal) =>
      suggestTodo(db, tolu, to, words, day, id);
    const waiting = async () => findGoal(await goals(ada), goal)!.suggestions;
    goalsOf(await suggest('nap', 2));
    goalsOf(await suggestTodo(db, tolu, goal, 'eat', null, second));
    goalsOf(await suggestTodo(db, tolu, goal, 'read', null, third));
    // Three wait and ten were made today, so a new one is refused, but a change is not.
    await db.query(
      `insert into public.suggestions (id, goal_id, to_user, from_user, pair_id, words, answered_at)
       select gen_random_uuid(), goal_id, to_user, from_user, pair_id, 'x', now()
       from public.suggestions, generate_series(1, 7) where id = $1`,
      [id],
    );
    const made = await db.query('select id, created_at from public.suggestions order by id');
    for (const [words, day, saved, savedDay] of [
      [' long​  nap ', 5, 'long nap', 5],
      ['long nap', null, 'long nap', null],
      ['long nap', 9, 'long nap', null],
      ['long nap', 1, 'long nap', 1],
    ] as const) {
      for (let i = 0; i < 2; i += 1) goalsOf(await suggest(words, day));
      expect((await waiting())[0]).toEqual({ id, words: saved, day: savedDay });
    }
    expect((await waiting()).map((idea) => idea.id)).toEqual([id, second, third]);
    expect(await db.query('select id, created_at from public.suggestions order by id')).toEqual(made);

    const before = await waiting();
    for (const [text, error] of [
      [' ', 'text_missing'],
      [null, 'text_missing'],
      ['x'.repeat(61), 'text_too_long'],
      [' '.repeat(4001), 'text_too_long'],
    ] as const) {
      expect(await suggest(text)).toEqual(failure(error));
    }
    expect(await suggest('other goal', null, other)).toEqual(failure('gone'));
    for (const who of [ada, zoe]) expect(await suggestTodo(db, who, goal, 'mine', null, id)).toEqual(failure('gone'));
    expect(await waiting()).toEqual(before);

    goalsOf(await answerSuggestion(db, ada, id, true));
    expect(findTodo(await goals(tolu), id)).toMatchObject({ words: 'long nap', day: 1 });
  });

  it.each([true, false])('keep their words once answered with %s', async (add) => {
    const { goal } = await shownTodo();
    const id = randomUUID();
    goalsOf(await suggestTodo(db, tolu, goal, 'nap', 2, id));
    goalsOf(await answerSuggestion(db, ada, id, add));
    const before = await goals(ada);
    expect((await suggestTodo(db, tolu, goal, 'nap', 2, id)).ok).toBe(true);
    for (const [words, day] of [['run', 2], ['nap', 3]] as const) {
      expect(await suggestTodo(db, tolu, goal, words, day, id)).toEqual(failure('gone'));
    }
    expect(await goals(ada)).toEqual(before);
    expect(await count(db, "public.suggestions where words = 'nap' and day = 2")).toBe(1);
  });

  it('cannot be changed on a finished goal, or after the pair has ended', async () => {
    const { goal } = await shownTodo();
    const id = randomUUID();
    const change = () => suggestTodo(db, tolu, goal, 'run', null, id);
    goalsOf(await suggestTodo(db, tolu, goal, 'nap', null, id));
    await unpair(db, ada);
    expect(await change()).toEqual(failure('gone'));
    await pairUp(db, ada, tolu);
    expect(await change()).toEqual(failure('gone'));
    await show(ada, goal);
    expect(await change()).toEqual(failure('gone'));
    expect(findGoal(await goals(ada), goal)!.suggestions).toEqual([]);
    const next = randomUUID();
    goalsOf(await suggestTodo(db, tolu, goal, 'nap', null, next));
    await changeGoal(db, ada, goal, 'finish');
    expect(await suggestTodo(db, tolu, goal, 'run', null, next)).toEqual(failure('gone'));
  });

  it('need a goal that is shown', async () => {
    await pairUp(db, ada, tolu);
    const hidden = await newGoal(ada, 'secret', false);
    expect(await suggestTodo(db, tolu, hidden, 'x')).toEqual(failure('gone'));
  });

  it('allow 3 waiting and 10 a day, and tidy up old ones', async () => {
    const { goal } = await shownTodo();
    const suggest = async () => {
      const id = randomUUID();
      return { id, result: await suggestTodo(db, tolu, goal, 'x', null, id) };
    };
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) ids.push((await suggest()).id);
    expect((await suggest()).result).toEqual(failure('too_many_suggestions'));
    for (let made = 3; made < 10; made += 1) {
      await answerSuggestion(db, ada, ids.shift()!, false);
      const { id, result } = await suggest();
      expect(result.ok).toBe(true);
      ids.push(id);
    }
    await answerSuggestion(db, ada, ids.shift()!, false);
    expect((await suggest()).result).toEqual(failure('daily_limit'));
    await db.exec(`update public.suggestions set created_at = created_at - interval '1 day',
      answered_at = answered_at - interval '1 day 1 second'`);
    expect((await suggest()).result.ok).toBe(true);
    expect(await count(db, 'public.suggestions')).toBe(3);
  });

  it('on a finished goal do not use up the 3', async () => {
    const { goal } = await shownTodo();
    for (let i = 0; i < 3; i += 1) goalsOf(await suggestTodo(db, tolu, goal, 'x'));
    await changeGoal(db, ada, goal, 'finish');
    expect((await suggestTodo(db, tolu, await newGoal(ada), 'x')).ok).toBe(true);
  });
});

describe('limits', () => {
  it('allows 20 new goals a day, and the app from before lists fills lists named "My goals"', async () => {
    for (let i = 0; i < 20; i += 1) await newGoal(ada);
    expect(await addGoal(db, ada, 'x')).toEqual(failure('daily_limit'));
    expect((await addGoal(db, tolu, 'x')).ok).toBe(true);
    await db.exec("update public.goals set created_at = created_at - interval '1 day'");
    await newGoal(ada);
    const { mine } = await goals(ada);
    expect(mine.lists.map(({ name }) => name)).toEqual(['My goals', 'My goals', 'My goals']);
    expect(mine.lists.map(({ id }) => mine.goals.filter((goal) => goal.list_id === id).length)).toEqual([10, 10, 1]);
  });

  it('does not let undo go past 10 to-dos not done', async () => {
    const goal = await newGoal(ada);
    const done = await newTodo(ada, goal);
    goalsOf(await moveTodo(db, ada, done, 'check_off'));
    const others: string[] = [];
    for (let i = 0; i < 10; i += 1) others.push(await newTodo(ada, goal));
    expect(await moveTodo(db, ada, done, 'undo')).toEqual(failure('too_many_todos'));
    goalsOf(await moveTodo(db, ada, others[0], 'check_off'));
    expect((await moveTodo(db, ada, done, 'undo')).ok).toBe(true);
  });

  it('allows 10 to-dos not done in a goal and 50 a day, suggestions included', async () => {
    const { goal } = await shownTodo();
    const idea = randomUUID();
    goalsOf(await suggestTodo(db, tolu, goal, 'nap', null, idea));
    for (let i = 1; i < 10; i += 1) await newTodo(ada, goal);
    expect(await addTodo(db, ada, goal, 'x')).toEqual(failure('too_many_todos'));
    expect(await answerSuggestion(db, ada, idea, true)).toEqual(failure('too_many_todos'));
    const second = await newGoal(ada);
    await db.query(
      `insert into public.todos (id, user_id, goal_id, words, done_at)
       select gen_random_uuid(), $2, $1, 'x', now() from generate_series(1, 40)`,
      [second, ada],
    );
    expect(await addTodo(db, ada, second, 'x')).toEqual(failure('daily_limit'));
    await db.query('update public.todos set done_at = now() where goal_id = $1', [goal]);
    expect(await answerSuggestion(db, ada, idea, true)).toEqual(failure('daily_limit'));
    await db.exec("update public.todos set created_at = created_at - interval '1 day'");
    expect((await answerSuggestion(db, ada, idea, true)).ok).toBe(true);
    expect((await addTodo(db, ada, second, 'x')).ok).toBe(true);
  });

  const add = (table: 'pictures' | 'proofs', rows: number, bytes: number, age: string) =>
    db.query(
      table === 'pictures'
        ? `insert into public.pictures (id, user_id, size_bytes, created_at)
           select gen_random_uuid(), $1, $3, now() - $4::interval from generate_series(1, $2::int)`
        : `insert into public.proofs (picture_id, user_id, pair_id, size_bytes, created_at)
           select gen_random_uuid(), $1, gen_random_uuid(), $3, now() - $4::interval from generate_series(1, $2::int)`,
      [ada, rows, bytes, age],
    );

  it('counts pictures and proofs together', async () => {
    const { todo } = await shownTodo();
    await add('pictures', 14, 1, '1 hour');
    await add('proofs', 15, 1, '1 hour');
    expect((await startPicture(db, ada)).ok).toBe(true);
    expect((await startProof(db, ada, todo)).ok).toBe(true);
    await db.query('insert into public.forgotten_uploads (picture_id, user_id) values (gen_random_uuid(), $1)', [ada]);
    expect(await startPicture(db, ada)).toEqual(failure('daily_limit'));
    expect(await startProof(db, ada, todo)).toEqual(failure('daily_limit'));
  });

  it('counts their space together', async () => {
    const { todo } = await shownTodo();
    await add('pictures', 120, 1_048_576, '2 days');
    await add('proofs', 129, 1_048_576, '2 days');
    // Taken back, so they count only while their files are there.
    expect((await startPicture(db, ada)).ok).toBe(true);
    const store = `insert into storage.objects (bucket_id, name)
      select 'pictures', picture_id || '.jpg' from public.proofs on conflict do nothing`;
    await db.exec(store);
    expect((await startPicture(db, ada)).ok).toBe(true);
    expect((await startProof(db, ada, todo)).ok).toBe(true);
    await add('proofs', 1, 1, '2 days');
    await db.exec(store);
    expect(await startPicture(db, ada)).toEqual(failure('storage_full'));
    expect(await startProof(db, ada, todo)).toEqual(failure('storage_full'));
  });

  it('cannot be dodged by taking a proof back, removing its to-do, or changing pairs', async () => {
    await pairUp(db, ada, tolu);
    let made = 0;
    for (let i = 0; i < 40; i += 1) {
      const goal = await newGoal(ada, `${i}`);
      const todo = await newTodo(ada, goal);
      const result = await startProof(db, ada, todo);
      if (!result.ok) {
        expect(result).toEqual(failure('daily_limit'));
        break;
      }
      made += 1;
      await upload(db, ada, result.data.path);
      if (i % 3 === 0) {
        await unpair(db, ada);
        await pairUp(db, ada, tolu);
      } else {
        await didIt(ada, todo, result.data.path);
        await (i % 3 === 1 ? moveTodo(db, ada, todo, 'take_back') : removeTodo(db, ada, todo));
      }
      await changeGoal(db, ada, goal, 'remove');
    }
    expect(made).toBe(30);
    expect(await count(db, 'storage.objects')).toBe(30);
  });
});

describe('who sees what', () => {
  /** Everything a person can get, as one text. */
  const all = async (userId: string) =>
    JSON.stringify([await getGoals(db, userId), await getMyStatus(db, userId), await files(userId)]);
  const expectHidden = async (userId: string, words: string[]) => {
    const text = await all(userId);
    for (const word of words) expect(text).not.toContain(word);
  };

  /** A goal with a to-do in every state, made with Tolu. */
  const together = async () => {
    await pairUp(db, ada, tolu);
    const goal = await newGoal(ada, 'GOAL');
    const [open, waiting, done] = [await newTodo(ada, goal, 'OPEN'), await newTodo(ada, goal, 'WAIT'), await newTodo(ada, goal, 'DONE')];
    const waitProof = await uploadProof(ada, waiting);
    await didIt(ada, waiting, waitProof);
    const doneProof = await uploadProof(ada, done);
    await didIt(ada, done, doneProof);
    await checkOff(tolu, done);
    const [idea, taken] = [randomUUID(), randomUUID()];
    goalsOf(await suggestTodo(db, tolu, goal, 'IDEA', null, idea));
    goalsOf(await suggestTodo(db, tolu, goal, 'TAKEN', null, taken));
    goalsOf(await answerSuggestion(db, ada, taken, true));
    return { goal, open, waiting, done, idea, taken, proofs: [waitProof, doneProof] };
  };
  const WORDS = ['GOAL', 'OPEN', 'WAIT', 'DONE', 'IDEA', 'TAKEN'];

  it('solo things are private, stay so after pairing, and are shared by Show', async () => {
    const goal = await newGoal(ada, 'GOAL');
    const [open, done] = [await newTodo(ada, goal, 'OPEN'), await newTodo(ada, goal, 'DONE')];
    goalsOf(await moveTodo(db, ada, done, 'check_off'));
    await pairUp(db, ada, tolu);
    for (const id of [tolu, zoe]) await expectHidden(id, ['GOAL', 'OPEN', 'DONE', goal, open, done]);
    expect((await goals(ada)).mine.goals[0]).toMatchObject({ shared: false, total: 2 });
    const later = await newTodo(ada, goal, 'LATER');
    await expectHidden(tolu, ['LATER']);
    // Not shown yet, so the owner still checks it off alone.
    expect(await moveTodo(db, ada, later, 'did_it')).toEqual(failure('changed'));
    await show(ada, goal);
    const { theirs } = await goals(tolu);
    expect(theirs!.goals[0]!.todos.map(({ words, state }) => [words, state])).toEqual([
      ['DONE', 'done'],
      ['OPEN', 'open'],
      ['LATER', 'open'],
    ]);
    await expectHidden(zoe, ['GOAL']);
  });

  it('a third person never sees or touches anything', async () => {
    const { goal, open, waiting, done, idea, proofs } = await together();
    await expectHidden(zoe, [...WORDS, ...proofs, goal, open]);
    for (const id of [open, waiting, done]) {
      for (const action of ['did_it', 'take_back', 'check_off', 'not_yet', 'undo'] as const) {
        expect(await moveTodo(db, zoe, id, action, { seen: await seen(ada, waiting) })).toEqual(failure('gone'));
      }
    }
    expect(await answerSuggestion(db, zoe, idea, true)).toEqual(failure('gone'));
  });

  it('an unpair hides everything at once, and keeps it for its owner', async () => {
    const { goal, waiting, done, idea, proofs } = await together();
    const said = await seen(tolu, waiting);
    await unpair(db, tolu);
    await expectHidden(tolu, [...WORDS, ...proofs]);
    for (const [id, action] of [[waiting, 'check_off'], [waiting, 'not_yet'], [done, 'undo']] as const) {
      expect(await moveTodo(db, tolu, id, action, { seen: said })).toEqual(failure('gone'));
    }
    expect(await suggestTodo(db, tolu, goal, 'x')).toEqual(failure('gone'));
    const { mine, theirs } = await goals(ada);
    expect(theirs).toBeNull();
    expect(mine.goals[0]!.suggestions).toEqual([]);
    expect(findTodo({ version: '', mine, theirs }, waiting)).toMatchObject({ state: 'open', shared: false, said_at: null, proof: null });
    expect(findTodo({ version: '', mine, theirs }, done)).toMatchObject({ state: 'done', checked_by: null, proof: proofs[1] });
    expect(await files(ada)).toEqual([...proofs].sort());
    expect(await answerSuggestion(db, ada, idea, true)).toEqual(failure('gone'));
    expect((await moveTodo(db, ada, waiting, 'check_off')).ok).toBe(true);
  });

  it.each(['someone new', 'the same person', 'someone new after the old account is deleted'])(
    'with %s nothing old is seen before Show, and only what was not theirs after',
    async (who) => {
      const { goal, open, waiting, done, idea, taken, proofs } = await together();
      if (who.endsWith('deleted')) await db.query('delete from auth.users where id = $1', [tolu]);
      else await unpair(db, ada);
      const next = who === 'the same person' ? tolu : zoe;
      await pairUp(db, ada, next);
      await expectHidden(next, [...WORDS, ...proofs, goal]);
      await show(ada, goal);
      const { theirs } = await goals(next);
      expect(theirs!.goals[0]!.todos.map(({ id, state, proof }) => [id, state, proof])).toEqual([
        [open, 'open', null],
        [waiting, 'open', null],
      ]);
      expect([theirs!.done, theirs!.total]).toEqual([0, 2]);
      await expectHidden(next, ['DONE', 'IDEA', 'TAKEN', ...proofs]);
      const { mine } = await goals(ada);
      const flags = Object.fromEntries(mine.goals[0]!.todos.map(({ id, shared }) => [id, shared]));
      expect(flags).toEqual({ [open]: true, [waiting]: true, [done]: false, [taken]: false });
      // The owner does not get the old idea back either.
      expect(mine.goals[0]!.suggestions).toEqual([]);
      expect(await answerSuggestion(db, ada, idea, true)).toEqual(failure('gone'));
      expect((await moveTodo(db, ada, taken, 'check_off')).ok).toBe(true);
      await expectHidden(next, ['TAKEN']);
      // A to-do that had a proof starts without it.
      await didIt(ada, waiting);
      expect(findTodo(await goals(next), waiting)).toMatchObject({ state: 'waiting', proof: null });
      goalsOf(await moveTodo(db, ada, waiting, 'take_back'));
      const proof = await uploadProof(ada, waiting);
      await didIt(ada, waiting, proof);
      expect(await files(next)).toEqual([proof]);
    },
  );

  // The functions never leave rows like these. Reading must be safe even if one did.
  it.each([
    ['a to-do shown on a goal that is not', 'update public.goals set pair_id = null'],
    ['a to-do not shown on a goal that is', 'update public.todos set pair_id = null'],
    ['an open to-do with a proof', 'update public.todos set said_at = null, done_at = null'],
    ['a proof from another pair', 'update public.proofs set pair_id = gen_random_uuid()'],
  ])('%s never gives the other person the proof', async (_, change) => {
    const { proofs } = await together();
    expect(await files(tolu)).toEqual([...proofs].sort());
    await db.exec(change);
    expect(await files(tolu)).toEqual([]);
    if (change.includes('pair_id = null')) await expectHidden(tolu, ['OPEN', 'WAIT', 'DONE', ...proofs]);
  });

  it('something checked off alone with an old proof never carries it to the next person', async () => {
    const { goal, waiting, proofs } = await together();
    await unpair(db, ada);
    goalsOf(await moveTodo(db, ada, waiting, 'check_off'));
    expect(findTodo(await goals(ada), waiting)!.proof).toBe(proofs[0]);
    await pairUp(db, ada, zoe);
    await show(ada, goal);
    await expectHidden(zoe, ['WAIT', ...proofs]);
    goalsOf(await moveTodo(db, ada, waiting, 'undo'));
    await expectHidden(zoe, ['WAIT', ...proofs]);
  });
});

describe('the week', () => {
  const source = async () =>
    (await db.query<{ s: string }>("select pg_get_functiondef('private.week_start()'::regprocedure) as s")).rows[0]!.s;

  it.each([
    ['2026-12-28T11:59:59.999Z', '2026-12-21T12:00:00Z'],
    ['2026-12-28T12:00:00Z', '2026-12-28T12:00:00Z'],
    ['2026-12-28T00:00:00Z', '2026-12-21T12:00:00Z'],
    ['2027-01-03T23:59:59Z', '2026-12-28T12:00:00Z'],
    ['2027-01-04T12:00:00Z', '2027-01-04T12:00:00Z'],
  ])('at %s began at %s, whatever the time zone', async (now, start) => {
    const original = await source();
    expect(original).toContain('now()');
    await db.exec(original.replace('now()', `'${now}'::timestamptz`));
    try {
      for (const zone of ['UTC', 'America/Chicago', 'Pacific/Kiritimati']) {
        await db.exec(`set timezone to '${zone}'`);
        const { rows } = await db.query<{ same: boolean }>('select private.week_start() = $1::timestamptz as same', [start]);
        expect(rows[0]!.same).toBe(true);
      }
    } finally {
      await db.exec(`reset timezone; ${original}`);
    }
  });

  it('keeps what is done from its first moment, drops what was done before, and keeps what is not', async () => {
    const { goal, todo } = await shownTodo();
    const [inTime, before, waiting] = [await newTodo(ada, goal), await newTodo(ada, goal), await newTodo(ada, goal)];
    for (const id of [inTime, before]) {
      await didIt(ada, id);
      await checkOff(tolu, id);
    }
    await didIt(ada, waiting);
    const version = (await goals(ada)).version;
    await setTodo(inTime, 'done_at = private.week_start()');
    await setTodo(before, "done_at = private.week_start() - interval '1 microsecond'");
    await setTodo(waiting, "said_at = said_at - interval '30 days', created_at = created_at - interval '30 days'");
    for (const side of [(await goals(ada)).mine, (await goals(tolu)).theirs!]) {
      expect(side.goals[0]!.todos.map(({ id }) => id)).toEqual([inTime, waiting, todo]);
      expect([side.done, side.total]).toEqual([1, 3]);
    }
    expect((await goals(ada)).version).not.toBe(version);
    for (const id of [ada, tolu]) expect(await moveTodo(db, id, before, 'undo')).toEqual(failure('gone'));
    expect((await removeTodo(db, ada, before)).ok).toBe(true);
  });
});

it('goals_version is the version, and changes with everything either person can see', async () => {
  const versions = new Set<string>();
  let last: Record<string, string> = {};
  /** Runs a step, and checks whose version changed. */
  const step = async (run: () => Promise<{ ok: boolean }>, changedFor: string[]) => {
    expect((await run()).ok).toBe(true);
    const now: Record<string, string> = {};
    for (const id of [ada, tolu, zoe]) {
      now[id] = dataOf(await getMyStatus(db, id)).goals_version;
      expect((await goals(id)).version).toBe(now[id]);
    }
    expect([ada, tolu, zoe].filter((id) => now[id] !== last[id])).toEqual(changedFor);
    changedFor.forEach((id) => versions.add(now[id]!));
    last = now;
  };
  const both = [ada, tolu];
  const [goal, todo, idea, no] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await step(() => getGoals(db, ada), [ada, tolu, zoe]);
  await step(() => addGoal(db, ada, 'run', null, goal), [ada]);
  await step(() => addTodo(db, ada, goal, 'shoes', null, todo), [ada]);
  await pairUp(db, ada, tolu);
  await step(() => getGoals(db, ada), both);
  const at = await pairedAt(db, ada);
  await step(() => changeGoal(db, ada, goal, 'show', at), both);
  await step(() => editGoal(db, ada, goal, 'walk'), both);
  await step(() => editTodo(db, ada, todo, 'shoes', 5), both);
  await step(() => suggestTodo(db, tolu, goal, 'nap', null, idea), [ada]);
  await step(() => answerSuggestion(db, ada, idea, true), both);
  await step(() => suggestTodo(db, tolu, goal, 'eat', null, no), [ada]);
  await step(() => answerSuggestion(db, ada, no, false), [ada]);
  const path = await uploadProof(ada, todo);
  await step(() => moveTodo(db, ada, todo, 'did_it', { proof: path }), both);
  const said = await seen(ada, todo);
  await step(() => moveTodo(db, tolu, todo, 'check_off', { seen: said }), both);
  await step(() => moveTodo(db, tolu, todo, 'undo'), both);
  await step(() => moveTodo(db, tolu, todo, 'not_yet', { seen: said }), both);
  await step(() => removeTodo(db, ada, idea), both);
  await step(() => changeGoal(db, ada, goal, 'finish'), both);
  await step(() => unpair(db, ada), both);
  expect(versions.size).toBeGreaterThan(15);
});

describe('the migration on a database in use', () => {
  const folder = join(__dirname, '..', 'migrations');
  const migrations = readdirSync(folder).filter((name) => name.endsWith('.sql')).sort();
  const read = (path: string) => readFileSync(path, 'utf8');

  it('changes nothing that was there, or nothing at all if it fails, and the old functions still work', async () => {
    const old = await PGlite.create();
    try {
      for (const stub of ['auth-stub.sql', 'storage-stub.sql']) await old.exec(read(join(__dirname, stub)));
      for (const file of migrations.slice(0, 2)) await old.exec(read(join(folder, file)));
      const [one, two, three] = [await signUp(old, 'One'), await signUp(old, 'Two'), await signUp(old, 'Three')];
      await pairUp(old, one, two);
      await setMood(old, one, '🔥', 'hello');
      const sent = await sendPicture(old, one, 'look');
      const started = await startPath(old, two);
      await upload(old, two, started);
      const tables = ['profiles', 'pairs', 'pair_members', 'invite_codes', 'redeem_attempts', 'moods', 'pictures', 'picture_uploads', 'forgotten_uploads'];
      const snapshot = async () => {
        const rows: unknown[] = [];
        for (const table of tables) rows.push((await old.query(`select * from public.${table} order by 1`)).rows);
        rows.push((await old.query('select * from storage.objects order by name')).rows);
        rows.push((await old.query('select * from storage.buckets')).rows);
        rows.push((await old.query("select * from pg_policies order by policyname")).rows);
        return rows;
      };
      const statuses = async () => {
        const all: Record<string, unknown>[] = [];
        for (const id of [one, two, three]) {
          const { goals_version, level, ...rest } = dataOf(await getMyStatus(old, id));
          void [goals_version, level];
          all.push(rest);
        }
        return all;
      };
      const before = [await snapshot(), await statuses()];
      const sql = migrations.slice(2, 4).map((file) => read(join(folder, file))).join('\n');
      await expect(old.exec(`${sql}\nselect 1 / 0;`)).rejects.toMatchObject({ code: '22012' });
      expect(await count(old, "pg_class where relname = 'goals'")).toBe(0);
      expect([await snapshot(), await statuses()]).toEqual(before);
      await old.exec(sql);
      expect([await snapshot(), await statuses()]).toEqual(before);

      expect((await finishPicture(old, two, started, 'back')).ok).toBe(true);
      expect(dataOf(await getMyStatus(old, one)).pair!.partner.picture!.path).toBe(started);
      const next = await sendPicture(old, one, 'again');
      const visible = await runAs<{ name: string }>(old, 'authenticated', two, 'select name from storage.objects');
      expect(visible.map(({ name }) => name).sort()).toEqual([started, next].sort());
      expect(visible.map(({ name }) => name)).not.toContain(sent);
      expect((await unpair(old, one)).ok).toBe(true);
      expect(await redeemInvite(old, three, '22222222')).toEqual(failure('code_not_found'));
      expect((await addGoal(old, one, 'run')).ok).toBe(true);
    } finally {
      await old.close();
    }
  });
});

it('keeps private words out of the other person\'s version while they are hidden', async () => {
  await pairUp(db, ada, tolu);
  const goal = await newGoal(ada, 'secret', false);
  const before: Goals = await goals(tolu);
  await newTodo(ada, goal, 'hidden');
  await editGoal(db, ada, goal, 'still secret');
  expect(await goals(tolu)).toEqual(before);
});
