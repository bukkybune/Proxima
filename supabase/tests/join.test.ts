import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PGlite } from '@electric-sql/pglite';

import type { PairingResult } from '../../src/types/pairing';
import {
  addList,
  addListGoal,
  addNote,
  addTodo,
  addWeekTodo,
  answerSuggestion,
  callWith,
  changeGoal,
  count,
  createInvite,
  dataOf,
  deleteAccount,
  findTodo,
  getGoals,
  getMemories,
  getMyStatus,
  getNotes,
  goalsOf,
  moveTodo,
  notesOf,
  openDb,
  pairedAt,
  pairUp,
  redeemInvite,
  removeFiles,
  removeTodo,
  runAs,
  runAsStorage,
  saveCountdown,
  savePhone,
  savePlace,
  saveTimeZone,
  sealNote,
  sendNudge,
  sendPicture,
  setMood,
  signUp,
  startPath,
  startProof,
  suggestWeekTodo,
  unpair,
  upload,
} from './db';

const NONE_LEFT = { ok: true, data: { remove: [] } };
const failure = (error: string) => ({ ok: false, error });

// Starting the database can take more than the usual 5 seconds on a busy machine.
jest.setTimeout(60_000);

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
  await db.exec('delete from auth.users; delete from storage.objects; delete from public.pushes; delete from public.push_tickets; delete from public.push_requests; delete from public.push_times');
  [ada, tolu, zoe] = [await signUp(db, 'Ada'), await signUp(db, 'Tolu'), await signUp(db, 'Zoe')];
});

const signIn = async (who: string) =>
  (await db.query<{ id: string }>('insert into auth.sessions (user_id) values ($1) returning id', [who])).rows[0]!.id;
const statusWith = (who: string, claims: object) => callWith<PairingResult>(db, who, claims, 'public.get_my_status()');
const removeOf = (result: Awaited<ReturnType<typeof deleteAccount>>) => {
  if (!result.ok) throw new Error(`Expected success, got ${result.error}`);
  return result.data.remove;
};
const exists = (who: string) => count(db, 'auth.users where id = $1', [who]);
const proof = async (who: string) => {
  const id = randomUUID();
  goalsOf(await addWeekTodo(db, who, 'Run', null, await pairedAt(db, who), id));
  const started = await startProof(db, who, id);
  if (!started.ok) throw new Error(started.error);
  await upload(db, who, started.data.path);
  goalsOf(await moveTodo(db, who, id, 'did_it', { proof: started.data.path }));
  return { id, path: started.data.path };
};

/** Everything a pair can make, in every table, from both of them. */
const makeEverything = async () => {
  await pairUp(db, ada, tolu);
  const at = await pairedAt(db, ada);
  const [list, goal] = [randomUUID(), randomUUID()];
  for (const [who, other] of [[ada, tolu], [tolu, ada]] as const) {
    dataOf(await saveTimeZone(db, who, 'Africa/Lagos'));
    dataOf(await savePlace(db, who, 6.5, 3.4, at));
    dataOf(await savePhone(db, who, await signIn(who), `ExponentPushToken[${who}]`));
    dataOf(await setMood(db, who, '🔥', 'words'));
    await sendPicture(db, who, 'caption');
    await startPath(db, who);
    notesOf(await addNote(db, who, 'note', { pairedAt: at }));
    await callWith(db, who, {}, `public.answer_question('${randomUUID()}', private_day.day, 'answer', '${at}')`.replace('private_day.day', "(now() at time zone 'Africa/Lagos' - interval '4 hours')::date"));
    notesOf(await sealNote(db, who, 'sealed', new Date(Date.now() + 3_600_000).toISOString(), { pairedAt: at }));
    dataOf(await sendNudge(db, who, 'thinking', at));
    const myList = who === ada ? list : randomUUID();
    const myGoal = who === ada ? goal : randomUUID();
    goalsOf(await addList(db, who, 'List', myList));
    goalsOf(await addListGoal(db, who, myList, 'Goal', at, myGoal));
    goalsOf(await addTodo(db, who, myGoal, 'Step'));
    goalsOf(await suggestWeekTodo(db, other, 'Idea', null, at));
    const { id } = await proof(who);
    const said = findTodo(goalsOf(await getGoals(db, other)), id)!.said_at;
    goalsOf(await moveTodo(db, other, id, 'check_off', { seen: said }));
    // One whose to-do is gone, and one that was never finished.
    goalsOf(await removeTodo(db, who, (await proof(who)).id));
    const open = randomUUID();
    goalsOf(await addWeekTodo(db, who, 'Open', null, at, open));
    await startProof(db, who, open);
  }
  const waiting = (await db.query<{ id: string }>('select id from public.suggestions where to_user = $1', [tolu])).rows[0]!.id;
  goalsOf(await answerSuggestion(db, tolu, waiting, true));
  // Without foreign keys, and two of them with a token in it.
  for (const who of [ada, tolu]) {
    await db.query("insert into public.push_tickets (id, user_id, token) values ($1, $2, 'token')", [`ticket ${who}`, who]);
    await db.query("insert into public.push_requests (id, is_receipts, user_id, items) values ($1, false, $2, '{token}')", [who === ada ? 901 : 902, who]);
    await db.query('insert into public.push_times (user_id, pushed_at) values ($1, now())', [who]);
  }
  dataOf(await saveCountdown(db, ada, 'Trip', new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10), { pairedAt: at }));
};
const OWNED: Record<string, string> = {
  profiles: 'id', pair_members: 'user_id', invite_codes: 'user_id', redeem_attempts: 'user_id', moods: 'user_id',
  pictures: 'user_id', picture_uploads: 'user_id', forgotten_uploads: 'user_id', goals: 'user_id', lists: 'user_id',
  todos: 'user_id', suggestions: 'from_user', proofs: 'user_id', proof_uploads: 'user_id', notes: 'user_id',
  nudges: 'user_id', answers: 'user_id', phones: 'user_id', push_tickets: 'user_id', push_requests: 'user_id', push_times: 'user_id', pushes: 'user_id',
};
/** Rows by table. Who checked off a to-do goes with that person, so it is left out. */
const rowsOf = async (who: string) => {
  const found: Record<string, unknown[]> = {};
  for (const [table, column] of Object.entries(OWNED)) {
    found[table] = (await db.query(`select to_jsonb(t) - 'checked_by' as row from public.${table} t where ${column} = $1 order by 1`, [who])).rows;
  }
  return found;
};

describe('an ended sign-in', () => {
  it('is refused, and every other one is not', async () => {
    const [here, lost, theirs] = [await signIn(ada), await signIn(ada), await signIn(tolu)];
    for (const session_id of [here, lost]) expect((await statusWith(ada, { session_id })).ok).toBe(true);
    await db.query('delete from auth.sessions where id = $1', [lost]);
    expect((await statusWith(ada, { session_id: here })).ok).toBe(true);
    for (const session_id of [lost, theirs, randomUUID(), 'x', '']) {
      expect(await statusWith(ada, { session_id })).toEqual(failure('not_signed_in'));
    }
    // A token without one cannot be judged by it.
    for (const claims of [{}, { session_id: null }]) expect((await statusWith(ada, claims)).ok).toBe(true);
  });

  it('cannot delete the account either', async () => {
    const lost = await signIn(ada);
    await db.query('delete from auth.sessions where id = $1', [lost]);
    expect(await deleteAccount(db, ada, 0, { session_id: lost })).toEqual(failure('not_signed_in'));
    expect(await exists(ada)).toBe(1);
  });
});

describe('deleting an account', () => {
  it.each<[string, object]>([
    ['no amr', { amr: undefined }],
    ['null', { amr: null }],
    ['words', { amr: 'password' }],
    ['a list of words', { amr: ['password'] }],
    ['only a code', { amr: [{ method: 'otp', timestamp: Math.floor(Date.now() / 1000) }] }],
    ['a time that is words', { amr: [{ method: 'password', timestamp: `${Date.now()}` }] }],
    ['no time', { amr: [{ method: 'password' }] }],
    ['an old password and a new code', {
      amr: [{ method: 'otp', timestamp: Math.floor(Date.now() / 1000) }, { method: 'password', timestamp: Math.floor(Date.now() / 1000) - 660 }],
    }],
  ])('needs the password again with %s', async (_, claims) => {
    await sendPicture(db, ada);
    expect(await deleteAccount(db, ada, 0, claims)).toEqual(failure('password_needed'));
    expect(await count(db, 'public.pictures')).toBe(1);
  });

  it('works for ten minutes after the password', async () => {
    expect(await deleteAccount(db, ada, 11)).toEqual(failure('password_needed'));
    expect(await exists(ada)).toBe(1);
    expect(await deleteAccount(db, ada, 9)).toEqual(NONE_LEFT);
    expect(await exists(ada)).toBe(0);
    expect([await exists(tolu), await exists(zoe)]).toEqual([1, 1]);
  });

  it('is refused when signed out', async () => {
    const [row] = await runAs<{ r: unknown }>(db, 'authenticated', null, 'select public.delete_account() as r');
    expect(row!.r).toEqual(failure('not_signed_in'));
  });

  it('leaves nothing of theirs, and everything of the other person', async () => {
    await makeEverything();
    await createInvite(db, zoe);
    const before = await rowsOf(tolu);
    const zoes = await rowsOf(zoe);
    for (const [table, rows] of Object.entries(await rowsOf(ada))) {
      if (!['invite_codes', 'redeem_attempts', 'forgotten_uploads'].includes(table)) expect([table, rows.length]).not.toEqual([table, 0]);
    }
    const files = (await db.query<{ name: string }>('select name from storage.objects where owner_id = $1 order by 1', [ada])).rows.map(({ name }) => name);
    const theirs = await count(db, 'storage.objects where owner_id = $1', [tolu]);

    const first = removeOf(await deleteAccount(db, ada));
    expect([...first].sort()).toEqual(files);
    expect(files.length).toBeGreaterThan(2);
    // Already over for the other person, and for anyone with this phone.
    expect(dataOf(await getMyStatus(db, tolu)).pair).toBeNull();
    const left = dataOf(await getMyStatus(db, ada));
    expect([left.pair, left.me.mood, left.me.picture, left.me.has_history]).toEqual([null, null, null, false]);
    const read = (who: string) => runAsStorage<{ name: string }>(db, 'authenticated', who, 'storage.object.get_authenticated', 'select name from storage.objects where name = any($1) order by 1', [files]);
    expect((await read(ada)).map(({ name }) => name)).toEqual(files);
    for (const who of [tolu, zoe]) {
      expect(await read(who)).toEqual([]);
      expect(await removeFiles(db, who, files)).toEqual([]);
    }

    expect(await removeFiles(db, ada, first)).toEqual(files);
    expect(await deleteAccount(db, ada)).toEqual(NONE_LEFT);
    expect(await exists(ada)).toBe(0);
    expect(Object.values(await rowsOf(ada)).flat()).toEqual([]);
    expect(await count(db, 'auth.sessions where user_id = $1', [ada])).toBe(0);
    expect(await count(db, 'storage.objects where owner_id = $1', [ada])).toBe(0);

    const after = await rowsOf(tolu);
    // What ends with the pair: being in it, and what they suggested to someone who is gone.
    expect(after).toEqual({ ...before, pair_members: [], suggestions: [], redeem_attempts: before.redeem_attempts });
    expect(await rowsOf(zoe)).toEqual(zoes);
    expect(await count(db, 'storage.objects where owner_id = $1', [tolu])).toBe(theirs);
    for (const result of [await getGoals(db, tolu), await getNotes(db, tolu), await getMemories(db, tolu)]) expect(result.ok).toBe(true);
    await db.exec('select private.send_pushes()');
    expect(await count(db, 'public.pushes')).toBe(0);
    await pairUp(db, zoe, tolu);
  });

  it('gives a hundred files at a time', async () => {
    await pairUp(db, ada, tolu);
    await db.query(
      `with made as (insert into public.pictures (id, user_id, size_bytes, created_at)
         select gen_random_uuid(), $1, 1000, now() - interval '3 days' from generate_series(1, 230) returning id)
       insert into storage.objects (bucket_id, name, owner_id) select 'pictures', id || '.jpg', $1 from made`,
      [ada],
    );
    const sizes: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const names = removeOf(await deleteAccount(db, ada));
      sizes.push(names.length);
      if (names.length === 0) break;
      // The same again until they are gone. Half of one list going is enough to go on.
      expect(await exists(ada)).toBe(1);
      expect(await removeFiles(db, ada, names)).toHaveLength(names.length);
    }
    expect([sizes, await exists(ada), await count(db, 'storage.objects')]).toEqual([[100, 100, 30, 0], 0, 0]);
  });

  it('goes on after it was cut off, with what was made meanwhile, also from another phone', async () => {
    await pairUp(db, ada, tolu);
    const old = await sendPicture(db, ada);
    expect(removeOf(await deleteAccount(db, ada))).toEqual([old]);
    // They go on using the app, and pair again.
    expect(await deleteAccount(db, ada, 11)).toEqual(failure('password_needed'));
    await pairUp(db, ada, zoe);
    const added = await sendPicture(db, ada);
    notesOf(await addNote(db, ada, 'x', { pairedAt: await pairedAt(db, ada) }));
    const phone = await signIn(ada);
    expect(removeOf(await deleteAccount(db, ada, 0, { session_id: phone })).sort()).toEqual([old, added].sort());
    expect(dataOf(await getMyStatus(db, zoe)).pair).toBeNull();
    await removeFiles(db, ada, [old, added]);
    expect(await deleteAccount(db, ada, 0, { session_id: phone })).toEqual(NONE_LEFT);
    // The answer was lost: the token still works, its sign-in is gone, and the password is no longer new.
    for (const claims of [{ session_id: phone }, { amr: undefined }]) expect(await deleteAccount(db, ada, 0, claims)).toEqual(NONE_LEFT);
    expect(await getMyStatus(db, ada)).toEqual(failure('not_signed_in'));
    expect([await exists(tolu), await exists(zoe)]).toEqual([1, 1]);
  });

  it('works with a code open, and nobody can use it after', async () => {
    const { invite } = dataOf(await createInvite(db, ada));
    await sendPicture(db, ada);
    removeOf(await deleteAccount(db, ada));
    expect(await redeemInvite(db, tolu, invite!.code)).toEqual(failure('code_not_found'));
  });

  it('with a goal that was reached together', async () => {
    await makeEverything();
    const goal = goalsOf(await getGoals(db, ada)).mine.goals[0]!.id;
    goalsOf(await changeGoal(db, ada, goal, 'finish'));
    await unpair(db, tolu);
    await removeFiles(db, ada, removeOf(await deleteAccount(db, ada)));
    expect(await deleteAccount(db, ada)).toEqual(NONE_LEFT);
    expect(await exists(ada)).toBe(0);
  });

  it('never says it is gone when the database kept it', async () => {
    await setMood(db, ada, '🔥', null);
    await db.exec(`create function auth.keep() returns trigger language plpgsql as 'begin return null; end';
      create trigger keep before delete on auth.users for each row execute function auth.keep()`);
    try {
      await expect(deleteAccount(db, ada)).rejects.toThrow('could not be deleted');
    } finally {
      await db.exec('drop trigger keep on auth.users; drop function auth.keep()');
    }
    expect([await exists(ada), await count(db, 'public.moods')]).toEqual([1, 1]);
  });
});

describe('the migration', () => {
  const folder = join(__dirname, '..', 'migrations');
  const read = (path: string) => readFileSync(path, 'utf8');
  const migrations = readdirSync(folder).filter((name) => name.endsWith('.sql')).sort();
  const JOIN = migrations.indexOf('20270101000000_join.sql');
  const sql = read(join(folder, migrations[JOIN]!));
  let old: PGlite;
  const level = async () => (await old.query<{ level: number }>('select private.database_level() as level')).rows[0]!.level;

  beforeEach(async () => {
    old = await PGlite.create();
    for (const stub of ['auth-stub.sql', 'storage-stub.sql', 'push-stub.sql']) await old.exec(read(join(__dirname, stub)));
    for (const file of migrations.slice(0, JOIN)) await old.exec(read(join(folder, file)));
  });
  afterEach(async () => {
    await old.close();
  });

  it('runs on an empty database', async () => {
    await old.exec(sql);
    expect(await level()).toBe(10);
  });

  it.each([
    ['select on auth.sessions', 'who is signed in'],
    ['select on auth.users', 'delete accounts'],
    ['delete on auth.users', 'delete accounts'],
    ['the right to go past row security', 'who is signed in'],
  ])('stops at once without %s', async (right, words) => {
    await old.exec(`create role pasting createrole bypassrls; grant usage on schema auth, public, private to pasting;
      grant all on auth.users, auth.sessions to pasting; alter table auth.sessions enable row level security`);
    await old.exec(right.includes(' on ') ? `revoke ${right} from pasting` : 'alter role pasting nobypassrls');
    await old.exec('set role pasting');
    await expect(old.exec(sql)).rejects.toThrow(words);
    await old.exec('reset role');
    expect(await level()).toBe(9);
  });

  it('stops where nobody is signed in, and keeps nothing', async () => {
    const who = await signUp(old, 'Ada');
    await expect(old.exec(sql)).rejects.toThrow('Nobody seems to be signed in');
    expect(await level()).toBe(9);
    expect(await count(old, "pg_proc where proname in ('delete_account', 'is_signed_in')")).toBe(0);
    expect((await getMyStatus(old, who)).ok).toBe(true);
  });

  it('changes nothing in a database in use, and a second time stops', async () => {
    const [a, b] = [await signUp(old, 'Ada'), await signUp(old, 'Tolu')];
    await old.query('insert into auth.sessions (user_id) values ($1)', [b]);
    await pairUp(old, a, b);
    await sendPicture(old, a, 'x');
    const all = async () => [
      await getNotes(old, a), await getGoals(old, b), (await old.query('select * from auth.users order by 1')).rows, (await old.query('select * from public.pictures')).rows,
      ...[await getMyStatus(old, a), await getMyStatus(old, b)].map((result) => ({ ...dataOf(result), level: 0 })),
    ];
    const before = await all();
    await expect(old.exec(`${sql}\nselect 1 / 0;`)).rejects.toMatchObject({ code: '22012' });
    expect([await level(), await all()]).toEqual([9, before]);
    await old.exec(sql);
    expect([await level(), await all()]).toEqual([10, before]);
    await expect(old.exec(sql)).rejects.toMatchObject({ code: '42723' });
    expect([await level(), await all()]).toEqual([10, before]);
    expect((await old.query("select current_setting('request.jwt.claims', true) as claims")).rows).toEqual([{ claims: '' }]);
  });
});
