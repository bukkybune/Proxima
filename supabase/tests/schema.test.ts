import { randomUUID } from 'node:crypto';

import type { PGlite } from '@electric-sql/pglite';

import {
  count,
  createInvite,
  dataOf,
  finishPicture,
  getMyStatus,
  newCode,
  openDb,
  pairUp,
  redeemInvite,
  runAs,
  sendPicture,
  setMood,
  signUp,
  signUpWithMetadata,
  startPicture,
  unpair,
  type Role,
} from './db';

const ROLES: Role[] = ['anon', 'authenticated'];
const TABLES = [
  'answers',
  'countdowns',
  'forgotten_uploads',
  'goals',
  'invite_codes',
  'lists',
  'moods',
  'notes',
  'nudges',
  'pair_members',
  'pairs',
  'phones',
  'picture_uploads',
  'pictures',
  'profiles',
  'proof_uploads',
  'proofs',
  'push_problems',
  'push_requests',
  'push_tickets',
  'push_times',
  'pushes',
  'questions',
  'redeem_attempts',
  'since_days',
  'suggestions',
  'todos',
];
const POLICY_FUNCTIONS = ['can_delete_picture', 'can_read_picture', 'can_write_picture'];
// get_notes is not one of them: it marks what it gives as seen.
const STABLE = ['get_goals', 'get_memories', 'get_my_status', 'get_scrapbook'];
const DENIED = '42501';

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
  await db.exec('delete from auth.users');
  ada = await signUp(db, 'Ada');
  tolu = await signUp(db, 'Tolu');
  zoe = await signUp(db, 'Zoe');
});

describe('names at sign up', () => {
  it.each<[string, unknown, string]>([
    ['no metadata', null, 'Friend'],
    ['metadata without a name', {}, 'Friend'],
    ['metadata that is not an object', 'hello', 'Friend'],
    ['a null name', { display_name: null }, 'Friend'],
    ['an empty name', { display_name: '' }, 'Friend'],
    ['a blank name', { display_name: ' \t\n\u00a0 ' }, 'Friend'],
    ['extra spaces', { display_name: '  Ada \n\t Lovelace ' }, 'Ada Lovelace'],
    ['a long name', { display_name: 'x'.repeat(500) }, 'x'.repeat(40)],
    ['a cut that lands on a space', { display_name: `${'x'.repeat(39)} yz` }, 'x'.repeat(39)],
    ['a number', { display_name: 42 }, '42'],
    ['zero-width characters only', { display_name: '\u200b\u2060\ufeff' }, 'Friend'],
    ['fillers only', { display_name: '\u3164\u115f\u1160\uffa0\u2800' }, 'Friend'],
    ['direction changes only', { display_name: '\u202e \u2066\u2069 \u200f' }, 'Friend'],
    ['joiners and selectors only', { display_name: '\u200d \u200c\ufe0f \u{e0067}' }, 'Friend'],
    ['more than 40 joiners before a name', { display_name: `${'\u200d'.repeat(50)}Ada` }, 'Ada'],
    ['a direction change', { display_name: '\u202eAda\u202c \u2067Obi\u2069' }, 'Ada Obi'],
    ['control characters', { display_name: 'A\u0001d\u007fa\u009f' }, 'Ada'],
    ['hidden characters between spaces', { display_name: 'Ada \u200b \u3164 Obi \u200b' }, 'Ada Obi'],
    ['a joined emoji', { display_name: 'Ada 👩\u200d❤\ufe0f\u200d👩' }, 'Ada 👩\u200d❤\ufe0f\u200d👩'],
    ['a flag made of tags', { display_name: '🏴\u{e0067}\u{e0062}\u{e007f}' }, '🏴\u{e0067}\u{e0062}\u{e007f}'],
    ['private-use characters only', { display_name: '\ue000\u{f0000}\u{1d159}' }, 'Friend'],
    ['a very long name', { display_name: `Ada ${'x'.repeat(100_000)}` }, `Ada ${'x'.repeat(36)}`],
    ['a Persian joiner', { display_name: 'علی\u200cرضا' }, 'علی\u200cرضا'],
    ['a Hindi joiner', { display_name: 'क्\u200dष' }, 'क्\u200dष'],
    ['accents and emoji', { display_name: 'Bùkọ́lá 🌻' }, 'Bùkọ́lá 🌻'],
  ])('handles %s', async (_, metadata, expected) => {
    const id = await signUpWithMetadata(db, metadata);
    expect(dataOf(await getMyStatus(db, id)).me.display_name).toBe(expected);
  });
});

describe('pairs table rules, even for a direct insert by the owner', () => {
  const insertPair = (one: string, two: string) => {
    const [low, high] = [one, two].sort();
    return db.query('insert into public.pairs (user_a, user_b) values ($1, $2)', [low, high]);
  };

  it('refuses either person who is already paired', async () => {
    await insertPair(ada, tolu);
    await expect(insertPair(ada, zoe)).rejects.toMatchObject({ code: '23505' });
    await expect(insertPair(zoe, tolu)).rejects.toMatchObject({ code: '23505' });
    await expect(insertPair(ada, tolu)).rejects.toMatchObject({ code: '23505' });
    expect(await count(db, 'public.pairs')).toBe(1);
  });

  it('refuses a self-pair and ids in the wrong order', async () => {
    await expect(insertPair(ada, ada)).rejects.toMatchObject({ code: '23514' });
    const [low, high] = [ada, tolu].sort();
    await expect(
      db.query('insert into public.pairs (user_a, user_b) values ($1, $2)', [high, low]),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('refuses a missing person', async () => {
    await expect(insertPair(ada, randomUUID())).rejects.toMatchObject({ code: '23503' });
    await expect(
      db.query('insert into public.pairs (user_a) values ($1)', [ada]),
    ).rejects.toMatchObject({ code: '23502' });
  });
});

it('leaves the other person unpaired when an account is deleted', async () => {
  await pairUp(db, ada, tolu);
  await db.query('delete from auth.users where id = $1', [ada]);
  expect(dataOf(await getMyStatus(db, tolu)).pair).toBeNull();
  expect(await count(db, 'public.pairs')).toBe(0);
  await pairUp(db, zoe, tolu);
});

describe('privacy', () => {
  it('checks every table there is', async () => {
    const { rows } = await db.query<{ name: string; rls: boolean; forced: boolean }>(`
      select relname as name, relrowsecurity as rls, relforcerowsecurity as forced
      from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p', 'v', 'm', 'f')
      order by relname`);
    expect(rows).toEqual(TABLES.map((name) => ({ name, rls: true, forced: false })));
    expect(await count(db, "pg_policies where schemaname = 'public'")).toBe(0);
  });

  describe.each(ROLES)('%s', (role) => {
    it.each(TABLES)('cannot select, insert, update or delete on %s', async (table) => {
      await pairUp(db, ada, tolu);
      const { rows } = await db.query<{ name: string }>(
        `select attname as name from pg_attribute
         where attrelid = $1::regclass and attnum > 0 and attidentity = '' order by attnum limit 1`,
        [`public.${table}`],
      );
      const column = rows[0]!.name;
      for (const sql of [
        `select * from public.${table}`,
        `insert into public.${table} default values`,
        `update public.${table} set ${column} = ${column}`,
        `delete from public.${table}`,
      ]) {
        await expect(runAs(db, role, ada, sql)).rejects.toMatchObject({ code: DENIED });
      }
    });

    it('has no leftover privilege of any kind on any table', async () => {
      const { rows } = await db.query(
        `select t.name, p.privilege from unnest($2::text[]) as t(name),
           unnest(array['select','insert','update','delete','truncate','references','trigger']) as p(privilege)
         where has_table_privilege($1, 'public.' || t.name, p.privilege)`,
        [role, TABLES],
      );
      expect(rows).toEqual([]);
    });

    it('has no privilege on any sequence', async () => {
      const { rows } = await db.query(
        `select sequencename from pg_sequences where schemaname = 'public'
         and has_sequence_privilege($1, format('%I.%I', schemaname, sequencename), 'usage, select, update')`,
        [role],
      );
      expect(rows).toEqual([]);
    });

    it('can run only what the storage policies need in private, and reach none of it', async () => {
      const { rows } = await db.query<{ name: string; can_run: boolean }>(
        `select proname as name, has_function_privilege($1, oid, 'execute') as can_run
         from pg_proc where pronamespace = 'private'::regnamespace order by proname`,
        [role],
      );
      expect(rows.length).toBeGreaterThanOrEqual(2);
      expect(rows.filter((row) => row.can_run).map((row) => row.name)).toEqual(
        role === 'authenticated' ? POLICY_FUNCTIONS : [],
      );
      for (const name of POLICY_FUNCTIONS) {
        await expect(runAs(db, role, ada, `select private.${name}('x.jpg')`)).rejects.toMatchObject({
          code: DENIED,
        });
      }
      await expect(runAs(db, role, ada, 'select private.new_code()')).rejects.toMatchObject({ code: DENIED });
      await expect(
        runAs(db, role, ada, 'select private.status_of($1)', [tolu]),
      ).rejects.toMatchObject({ code: DENIED });
    });

    it('cannot read auth.users', async () => {
      await expect(runAs(db, role, ada, 'select email from auth.users')).rejects.toMatchObject({ code: DENIED });
    });
  });

  it.each([
    'get_my_status()',
    'create_invite()',
    "redeem_invite('22222222')",
    'unpair()',
    "set_mood(null, '🔥', null)",
    'start_picture()',
    "finish_picture('x.jpg', null)",
    'get_goals()',
    "add_goal(null, 'x', null)",
    "edit_goal(null, 'x')",
    "change_goal(null, 'show', null)",
    "add_todo(null, null, 'x', null)",
    "edit_todo(null, 'x', null)",
    'remove_todo(null)',
    "suggest_todo(null, null, 'x', null)",
    'answer_suggestion(null, true)',
    'start_proof(null)',
    "move_todo(null, 'undo', null, null)",
    "add_list(null, 'x')",
    "edit_list(null, 'x')",
    'remove_list(null)',
    "add_list_goal(null, null, 'x', null)",
    "save_goal(null, 'x', null)",
    "add_week_todo(null, 'x', null, null)",
    "save_todo(null, 'x', null, null)",
    "suggest_week_todo(null, 'x', null, null)",
    "get_memories('UTC', null)",
    "delete_memory('mood', 'x', 'UTC')",
    'get_notes(null)',
    "add_note(null, 'x', false, null, null, null)",
    "seal_note(null, 'x', false, null, null, null)",
    'open_note(null)',
    "save_time_zone('UTC')",
    'save_place(0, 0, null)',
    'remove_place()',
    "save_countdown('x', null, null, null)",
    'remove_countdown(null)',
    "send_nudge(null, 'thinking', null)",
    'see_nudges(null)',
    "save_phone('x')",
    "remove_phone('x')",
    'delete_note(null)',
    'delete_account()',
    "save_since('x', null, null, null)",
    'remove_since(null)',
    'get_questions()',
    "answer_question(null, null, 'x', null)",
    'take_back_answer(null)',
    "get_scrapbook('UTC', null)",
    "send_note(null, 'x', false, null, null, null, null)",
  ])('does not let anon run %s', async (call) => {
    await expect(runAs(db, 'anon', ada, `select public.${call}`)).rejects.toMatchObject({ code: DENIED });
  });

  it('exposes exactly the fifty functions, each set up as the contract says', async () => {
    const { rows } = await db.query(`
      select proname as name, provolatile as volatility, prosecdef as definer, proconfig as config
      from pg_proc where pronamespace = 'public'::regnamespace order by proname`);
    const setup = { definer: true, config: ['search_path=""'] };
    const names = [
      'add_goal',
      'add_list',
      'add_list_goal',
      'add_note',
      'add_todo',
      'add_week_todo',
      'answer_question',
      'answer_suggestion',
      'change_goal',
      'create_invite',
      'delete_account',
      'delete_memory',
      'delete_note',
      'edit_goal',
      'edit_list',
      'edit_todo',
      'finish_picture',
      'get_goals',
      'get_memories',
      'get_my_status',
      'get_notes',
      'get_questions',
      'get_scrapbook',
      'move_todo',
      'open_note',
      'redeem_invite',
      'remove_countdown',
      'remove_list',
      'remove_phone',
      'remove_place',
      'remove_since',
      'remove_todo',
      'save_countdown',
      'save_goal',
      'save_phone',
      'save_place',
      'save_since',
      'save_time_zone',
      'save_todo',
      'seal_note',
      'see_nudges',
      'send_note',
      'send_nudge',
      'set_mood',
      'start_picture',
      'start_proof',
      'suggest_todo',
      'suggest_week_todo',
      'take_back_answer',
      'unpair',
    ];
    expect(rows).toEqual(
      names.map((name) => ({ name, volatility: STABLE.includes(name) ? 's' : 'v', ...setup })),
    );
  });

  describe('things added to public later', () => {
    beforeAll(async () => {
      await db.exec(`
        create table public.later_table (id integer);
        create view public.later_view as select 1 as id;
        create sequence public.later_sequence;
        create function public.later_function() returns integer language sql as 'select 1';
      `);
    });
    afterAll(async () => {
      await db.exec(`
        drop table public.later_table;
        drop view public.later_view;
        drop sequence public.later_sequence;
        drop function public.later_function();
      `);
    });

    describe.each(ROLES)('%s', (role) => {
      it.each([
        ['read a table', 'select * from public.later_table'],
        ['write to a table', 'insert into public.later_table values (1)'],
        ['read a view', 'select * from public.later_view'],
        ['use a sequence', "select nextval('public.later_sequence')"],
        ['run a function', 'select public.later_function()'],
      ])('cannot %s', async (_, sql) => {
        await expect(runAs(db, role, ada, sql)).rejects.toMatchObject({ code: DENIED });
      });
    });
  });

  it('never returns an email or a user id', async () => {
    const code = await newCode(db, ada);
    await sendPicture(db, ada);
    const results = [
      await setMood(db, ada, '🔥', 'hello'),
      await startPicture(db, tolu),
      await finishPicture(db, ada, 'x.jpg'),
      await createInvite(db, tolu),
      await redeemInvite(db, tolu, '22222222'),
      await redeemInvite(db, tolu, code),
      await getMyStatus(db, ada),
      await getMyStatus(db, tolu),
      await createInvite(db, ada),
      await unpair(db, ada),
      await unpair(db, tolu),
    ];
    expect(results.filter((result) => result.ok)).toHaveLength(7);
    const text = JSON.stringify(results);
    expect(text).not.toContain('@');
    for (const id of [ada, tolu, zoe]) expect(text).not.toContain(id);
  });
});
