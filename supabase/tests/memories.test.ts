import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PGlite } from '@electric-sql/pglite';

import type { Memory } from '../../src/types/memories';
import type { DatabaseErrorCode } from '../../src/types/pairing';
import {
  addGoal,
  addList,
  addListGoal,
  addTodo,
  addWeekTodo,
  changeGoal,
  count,
  dataOf,
  deleteMemory,
  findTodo,
  finishPicture,
  getGoals,
  getMemories,
  getMyStatus,
  goalsOf,
  memoriesOf,
  moveTodo,
  openDb,
  pairedAt,
  pairUp,
  removeFiles,
  removeTodo,
  runAs,
  runAsStorage,
  saveGoal,
  sendPicture,
  setMood,
  signUp,
  startPath,
  startPicture,
  startProof,
  unpair,
  upload,
} from './db';

const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?[+-]\d\d:\d\d$/;
const failure = (error: DatabaseErrorCode) => ({ ok: false, error });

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
  await db.exec('delete from auth.users; delete from storage.objects');
  ada = await signUp(db, 'Ada');
  tolu = await signUp(db, 'Tolu');
  zoe = await signUp(db, 'Zoe');
});

const files = async (userId: string) => {
  const rows = await runAs<{ name: string }>(db, 'authenticated', userId, 'select name from storage.objects order by name');
  return rows.map(({ name }) => name);
};
const everyFile = async () => (await db.query<{ name: string }>('select name from storage.objects')).rows.map(({ name }) => name);
/** What an entry says, short enough to compare. A star is what the other person sees too. */
const brief = (entry: Memory) => {
  const what = entry.kind === 'mood' ? `${entry.emoji}${entry.words ?? ''}` : entry.kind === 'picture' ? entry.caption : entry.kind === 'goal' ? entry.title : entry.question;
  return `${entry.mine ? 'me' : 'them'}${entry.shared ? '*' : ''} ${what}`;
};
const sees = async (userId: string, zone = 'UTC') => (await memoriesOf(db, userId, zone)).entries.map(brief);
const entry = async (userId: string, says: string) => {
  const found = (await memoriesOf(db, userId)).entries.find((item) => brief(item).endsWith(says));
  if (!found) throw new Error(`No ${says}`);
  return found;
};
const remove = async (userId: string, says: string) => {
  const { kind, id } = await entry(userId, says);
  const result = await deleteMemory(db, userId, kind as 'mood' | 'picture', id);
  if (!result.ok) throw new Error(result.error);
  return result.data.remove;
};
const mood = async (userId: string, emoji: string, words: string | null = null, at?: string) => {
  const id = randomUUID();
  dataOf(await setMood(db, userId, emoji, words, id));
  if (at) await db.query('update public.moods set created_at = $2 where client_id = $1', [id, at]);
  return id;
};
const heart = async (userId: string) => {
  const { me, pair } = dataOf(await getMyStatus(db, userId));
  return [me.mood?.emoji, me.picture?.caption, pair?.partner.mood?.emoji, pair?.partner.picture?.caption].map((x) => x ?? null);
};
const at = async (userId: string) => dataOf(await getMyStatus(db, userId)).pair?.paired_at ?? null;
const newGoal = async (userId: string, title: string, shared = true) => {
  const [list, goal] = [randomUUID(), randomUUID()];
  goalsOf(await addList(db, userId, 'Plans', list));
  goalsOf(await addListGoal(db, userId, list, title, shared ? await at(userId) : null, goal));
  return goal;
};
const newTodo = async (userId: string, goal: string | null, words = 'step') => {
  const id = randomUUID();
  goalsOf(goal ? await addTodo(db, userId, goal, words, null, id) : await addWeekTodo(db, userId, words, null, await at(userId), id));
  return id;
};
const didIt = async (userId: string, todo: string) => {
  const started = await startProof(db, userId, todo);
  if (!started.ok) throw new Error(started.error);
  await upload(db, userId, started.data.path);
  goalsOf(await moveTodo(db, userId, todo, 'did_it', { proof: started.data.path }));
  return started.data.path;
};
const checkOff = async (userId: string, todo: string) =>
  goalsOf(await moveTodo(db, userId, todo, 'check_off', { seen: findTodo(goalsOf(await getGoals(db, userId)), todo)!.said_at }));
/** A to-do in a goal, done with a proof. */
const step = async (owner: string, other: string, goal: string) => {
  const todo = await newTodo(owner, goal);
  const proof = await didIt(owner, todo);
  await checkOff(other, todo);
  return { todo, proof };
};

it('says not_signed_in, and has the exact shape', async () => {
  for (const id of [null, randomUUID()]) {
    expect(await getMemories(db, id)).toEqual(failure('not_signed_in'));
    expect(await deleteMemory(db, id, 'mood', 'x')).toEqual(failure('not_signed_in'));
  }
  const empty = { ok: true, data: { entries: [], next: null, remove: [], gone: [] } };
  expect(await getMemories(db, ada)).toEqual(empty);
  await pairUp(db, ada, tolu);
  expect(await getMemories(db, ada)).toEqual(empty);
  const picture = await sendPicture(db, ada, 'stirring');
  const id = await mood(ada, '🔥', 'hot');
  const goal = await newGoal(ada, 'Save');
  const { proof } = await step(ada, tolu, goal);
  goalsOf(await changeGoal(db, ada, goal, 'finish'));
  for (const [who, mine] of [[ada, true], [tolu, false]] as const) {
    const base = { at: expect.stringMatching(ISO_TIME), mine, shared: true };
    const result = await getMemories(db, who);
    expect(result).toEqual({
      ok: true,
      data: {
        entries: [
          { ...base, kind: 'goal', id: goal, title: 'Save', weeks: 0, todos: 1, pictures: [proof] },
          { ...base, kind: 'mood', id, emoji: '🔥', words: 'hot' },
          { ...base, kind: 'picture', id: picture, caption: 'stirring' },
        ],
        next: null,
        remove: [],
        gone: [],
      },
    });
    const { rows } = await db.query<{ id: string }>('select id from public.pairs');
    for (const secret of [ada, tolu, rows[0]!.id, '@']) expect(JSON.stringify(result)).not.toContain(secret);
  }
  expect(await deleteMemory(db, ada, 'picture', picture)).toEqual({ ok: true, data: { remove: [picture] } });
});

describe('who sees what', () => {
  it('through pairs, an unpair, a new person, the same one again and a deleted account', async () => {
    const pictures: Record<string, string> = {};
    const make = async (who: string, name: string) => {
      pictures[name] = await sendPicture(db, who, name);
      await mood(who, '🔥', name);
    };
    const names = async (who: string) => {
      const [seen, readable] = [await sees(who), await files(who)];
      const own = seen.filter((text) => text.startsWith('me')).map((text) => text.split(/[ 🔥]+/u)[1]!);
      const theirs = seen.filter((text) => text.startsWith('them')).map((text) => text.split(/[ 🔥]+/u)[1]!);
      expect(theirs.length + own.length).toBe(seen.length);
      const captions = [...new Set([...own, ...theirs])].map((name) => pictures[name]!);
      expect(readable).toEqual(captions.sort());
      return { own: [...new Set(own)].sort(), theirs: [...new Set(theirs)].sort() };
    };
    /** Moods show three a day at most, so each thing gets its own day. */
    const age = () => db.exec(`
      update public.moods set created_at = created_at - interval '1 day';
      update public.pictures set created_at = created_at - interval '1 day';`);
    for (const name of ['older', 'newest']) {
      await make(ada, name);
      await age();
    }
    expect(await names(tolu)).toEqual({ own: [], theirs: [] });
    await pairUp(db, ada, tolu);
    expect(await names(tolu)).toEqual({ own: [], theirs: ['newest'] });
    for (const name of ['one', 'two']) {
      await make(ada, name);
      await age();
    }
    await make(tolu, 'back');
    await age();
    expect(await names(tolu)).toEqual({ own: ['back'], theirs: ['newest', 'one', 'two'] });
    expect(await names(ada)).toEqual({ own: ['newest', 'older', 'one', 'two'], theirs: ['back'] });
    expect(await names(zoe)).toEqual({ own: [], theirs: [] });
    expect((await sees(ada)).filter((text) => !text.includes('*')).length).toBe(2);
    await unpair(db, ada);
    expect(await names(tolu)).toEqual({ own: ['back'], theirs: [] });
    expect(await names(ada)).toEqual({ own: ['newest', 'older', 'one', 'two'], theirs: [] });
    expect((await sees(ada)).some((text) => text.includes('*'))).toBe(false);
    await make(ada, 'between');
    await age();
    await pairUp(db, ada, zoe);
    expect(await names(zoe)).toEqual({ own: [], theirs: ['between'] });
    await unpair(db, ada);
    await pairUp(db, ada, tolu);
    expect((await names(tolu)).theirs).toEqual([]);
    expect((await names(ada)).theirs).toEqual([]);
    await db.query('delete from auth.users where id = $1', [tolu]);
    expect((await names(ada)).own).toEqual(['between', 'newest', 'older', 'one', 'two']);
    await pairUp(db, ada, zoe);
    expect((await names(zoe)).theirs).toEqual([]);
  });

  it('deleting everything newer never brings something older to a new person', async () => {
    // On days of their own: a deleted mood keeps its place among the three of its day.
    for (const [name, day] of [['PRIVATE', '2026-06-01'], ['also private', '2026-06-02']] as const) {
      await sendPicture(db, ada, name);
      await mood(ada, '😴', name, day);
    }
    await pairUp(db, ada, tolu);
    await sendPicture(db, ada, 'for tolu');
    await mood(ada, '🔥', 'for tolu');
    await unpair(db, ada);
    await sendPicture(db, ada, 'newest');
    await mood(ada, '🔥', 'newest');
    for (const says of ['newest', 'newest', 'for tolu', 'for tolu', 'also private', 'also private']) await remove(ada, says);
    expect(await sees(ada)).toEqual(['me PRIVATE', 'me 😴PRIVATE']);
    expect(await heart(ada)).toEqual([null, null, null, null]);
    for (const next of [zoe, tolu]) {
      await pairUp(db, ada, next);
      expect(await heart(next)).toEqual([null, null, null, null]);
      const page = await memoriesOf(db, next);
      // Not even the name of what was deleted before they paired.
      expect([page.entries, page.gone, await files(next)]).toEqual([[], [], []]);
      expect(await count(db, 'public.pictures where deleted_at is not null and pair_id in (select id from public.pairs where ended_at is null)')).toBe(0);
      expect(await count(db, 'public.moods where deleted_at is not null and pair_id in (select id from public.pairs where ended_at is null)')).toBe(0);
      await unpair(db, ada);
    }
  });
});

describe('deleting', () => {
  it('empties the heart for both, says so to the other phone, and stays gone on a retry', async () => {
    const client = randomUUID();
    await sendPicture(db, ada, 'before');
    await mood(ada, '😴', 'before');
    await pairUp(db, ada, tolu);
    const path = await sendPicture(db, ada, 'now');
    dataOf(await setMood(db, ada, '🔥', 'now', client));
    expect(await heart(tolu)).toEqual([null, null, '🔥', 'now']);
    // Nobody else can.
    for (const who of [tolu, zoe]) {
      for (const [kind, id] of [['picture', path], ['mood', client], ['proof', path]] as const) {
        expect(await deleteMemory(db, who, kind, id)).toEqual({ ok: true, data: { remove: [] } });
      }
    }
    expect(await heart(tolu)).toEqual([null, null, '🔥', 'now']);
    for (let i = 0; i < 2; i += 1) {
      expect(await deleteMemory(db, ada, 'picture', path)).toEqual({ ok: true, data: { remove: [path] } });
      expect((await deleteMemory(db, ada, 'mood', client)).ok).toBe(true);
    }
    dataOf(await finishPicture(db, ada, path, 'again'));
    dataOf(await setMood(db, ada, '🔥', 'again', client));
    for (const who of [ada, tolu]) expect(await heart(who)).toEqual([null, null, null, null]);
    expect(await sees(tolu)).toEqual(['them* 😴before', 'them* before']);
    expect(dataOf(await getMyStatus(db, ada)).me).toMatchObject({ mood: null, picture: null });
    expect(dataOf(await getMyStatus(db, tolu)).pair!.partner).toMatchObject({ mood: null, picture: null });
    expect((await memoriesOf(db, tolu)).gone).toEqual([path]);
    expect((await memoriesOf(db, ada)).gone).toEqual([]);
    expect((await memoriesOf(db, tolu, 'UTC', '2030-01-01')).gone).toEqual([]);
    expect(dataOf(await getMyStatus(db, ada)).me.has_history).toBe(true);
    expect(await files(tolu)).not.toContain(path);
    const { rows } = await db.query("select caption from public.pictures where deleted_at is not null union all select words || emoji from public.moods where deleted_at is not null");
    expect(rows).toEqual([{ caption: null }, { caption: null }]);
    dataOf(await setMood(db, ada, '😊', null));
    expect(await heart(tolu)).toEqual([null, null, '😊', null]);
  });

  it('does nothing for a missing, odd or unknown thing', async () => {
    await sendPicture(db, ada, 'x');
    await mood(ada, '🔥');
    const before = await getMemories(db, ada);
    for (const kind of ['picture', 'mood', 'proof', 'goal', '', null]) {
      for (const id of [null, '', 'x', randomUUID(), `${randomUUID()}.jpg`, "'", 'x'.repeat(100_000)]) {
        expect(await deleteMemory(db, ada, kind as 'mood', id)).toEqual({ ok: true, data: { remove: [] } });
      }
    }
    expect(await getMemories(db, ada)).toEqual(before);
  });

  it('takes a proof off a done to-do, which stays done, but not off one still waiting', async () => {
    await pairUp(db, ada, tolu);
    const goal = await newGoal(ada, 'Save');
    const { todo, proof } = await step(ada, tolu, goal);
    const waiting = await newTodo(ada, null);
    const inUse = await didIt(ada, waiting);
    for (const path of [proof, inUse]) expect((await deleteMemory(db, tolu, 'proof', path)).ok).toBe(true);
    expect(await deleteMemory(db, ada, 'proof', inUse)).toEqual({ ok: true, data: { remove: [] } });
    expect(await deleteMemory(db, ada, 'proof', proof)).toEqual({ ok: true, data: { remove: [proof] } });
    const goals = goalsOf(await getGoals(db, tolu));
    expect(findTodo(goals, todo)).toMatchObject({ state: 'done', proof: null });
    expect(findTodo(goals, waiting)).toMatchObject({ state: 'waiting', proof: inUse });
    expect((await memoriesOf(db, tolu)).gone).toEqual([proof]);
    expect(await files(tolu)).toEqual([inUse]);
  });
});

it('gone names the latest 300', async () => {
  await pairUp(db, ada, tolu);
  await db.query(
    `insert into public.pictures (id, user_id, pair_id, size_bytes, created_at, deleted_at)
     select gen_random_uuid(), $1, (select pair_id from public.pair_members where user_id = $1), 1, now() - interval '30 days', now() - i * interval '1 hour'
     from generate_series(1, 310) i`,
    [ada],
  );
  const todo = await newTodo(ada, null);
  const proof = await didIt(ada, todo);
  goalsOf(await moveTodo(db, ada, todo, 'take_back'));
  const { rows } = await db.query<{ name: string }>(
    "select id || '.jpg' as name from public.pictures order by deleted_at desc limit 299");
  expect((await memoriesOf(db, tolu)).gone).toEqual([proof, ...rows.map(({ name }) => name)]);
});

describe('files', () => {
  it('can be removed only when nothing shows them, and only by their owner', async () => {
    await pairUp(db, ada, tolu);
    const [shown, deleted] = [await sendPicture(db, ada, 'shown'), await sendPicture(db, ada, 'deleted')];
    const theirs = await sendPicture(db, tolu, 'theirs');
    await remove(ada, ' deleted');
    const [back, waiting, removed] = [await newTodo(ada, null), await newTodo(ada, null), await newTodo(ada, null)];
    const taken = await didIt(ada, back);
    goalsOf(await moveTodo(db, ada, back, 'take_back'));
    const inUse = await didIt(ada, waiting);
    const orphan = await didIt(ada, removed);
    goalsOf(await removeTodo(db, ada, removed));
    const slot = await startPath(db, ada);
    await upload(db, ada, slot);
    const proofSlot = await startProof(db, ada, back);
    if (!proofSlot.ok) throw new Error(proofSlot.error);
    await upload(db, ada, proofSlot.data.path);
    const dead = [deleted, taken, orphan].sort();
    const all = await everyFile();
    expect((await memoriesOf(db, ada)).remove.sort()).toEqual(dead);
    expect((await memoriesOf(db, tolu)).remove).toEqual([]);
    expect(await files(tolu)).toEqual([shown, theirs, inUse].sort());
    const sql = 'delete from storage.objects returning name';
    expect(await runAsStorage(db, 'anon', ada, 'storage.object.delete_many', sql)).toEqual([]);
    for (const who of [tolu, zoe]) expect(await removeFiles(db, who, all)).toEqual([]);
    expect(await removeFiles(db, ada, all)).toEqual(dead);
    expect((await memoriesOf(db, ada)).remove).toEqual([]);
    expect((await everyFile()).sort()).toEqual([shown, theirs, inUse, slot, proofSlot.data.path].sort());
    // A removed name cannot be filled again.
    for (const path of dead) await expect(upload(db, ada, path)).rejects.toMatchObject({ code: '42501' });
    // Nor a file in another bucket, whatever its name.
    await db.exec("insert into storage.buckets (id, name) values ('other', 'other')");
    await db.query("insert into storage.objects (bucket_id, name) values ('other', $1)", [deleted]);
    expect(await runAsStorage(db, 'authenticated', ada, 'storage.object.delete', sql)).toEqual([]);
    await db.exec("delete from storage.objects where bucket_id = 'other'; delete from storage.buckets where id = 'other'");
  });

  it('left behind by an ended pair are named and can be removed, at most 100 at a time', async () => {
    await pairUp(db, ada, tolu);
    const old = await startPath(db, ada);
    await upload(db, ada, old);
    await unpair(db, ada);
    expect((await memoriesOf(db, ada)).remove).toEqual([]);
    await startPath(db, ada);
    expect((await memoriesOf(db, ada)).remove).toEqual([old]);
    expect(await removeFiles(db, ada, [old])).toEqual([old]);
    await db.query(
      `with made as (
         insert into public.forgotten_uploads (picture_id, user_id)
         select gen_random_uuid(), $1 from generate_series(1, 150) returning picture_id)
       insert into storage.objects (bucket_id, name) select 'pictures', picture_id || '.jpg' from made`,
      [ada],
    );
    for (const left of [100, 50, 0]) {
      const names = (await memoriesOf(db, ada)).remove;
      expect(names).toHaveLength(left);
      expect(await removeFiles(db, ada, names)).toHaveLength(left);
    }
  });

  it('give their space back only once removed, and never the day limit', async () => {
    const add = (rows: number, age: string) =>
      db.query(
        `with made as (
           insert into public.pictures (id, user_id, size_bytes, caption, created_at)
           select gen_random_uuid(), $1, 1048576, 'old', now() - $3::interval - i * interval '1 hour' from generate_series(1, $2::int) i returning id)
         insert into storage.objects (bucket_id, name) select 'pictures', id || '.jpg' from made`,
        [ada, rows, age],
      );
    await add(250, '2 days');
    const full = failure('storage_full');
    expect(await startPicture(db, ada)).toEqual(full);
    // Removing a file that is still shown does not work, so it frees nothing.
    expect(await removeFiles(db, ada, await everyFile())).toEqual([]);
    const names = await remove(ada, 'old');
    expect(await startPicture(db, ada)).toEqual(full);
    expect(await removeFiles(db, ada, names)).toEqual(names);
    expect((await startPicture(db, ada)).ok).toBe(true);

    await db.exec('delete from auth.users; delete from storage.objects');
    ada = await signUp(db, 'Ada');
    for (let i = 0; i < 30; i += 1) {
      await sendPicture(db, ada, 'loop');
      await removeFiles(db, ada, await remove(ada, 'loop'));
    }
    expect(await everyFile()).toEqual([]);
    expect(await startPicture(db, ada)).toEqual(failure('daily_limit'));
  });
});

describe('choosing moods', () => {
  const day = '2026-06-10';
  /** Sets moods on one day, an hour apart, oldest first. */
  const setAll = async (moods: [string, string | null][], start = 1) => {
    for (const [i, [emoji, words]] of moods.entries()) await mood(ada, emoji, words, `${day} ${String(start + i).padStart(2, '0')}:00Z`);
  };

  it('shows the last one, and the last with each different words, three at most', async () => {
    await setAll([['😴', 'a'], ['😊', null], ['🔥', 'b'], ['🥰', 'b'], ['🤒', null]]);
    expect(await sees(ada)).toEqual(['me 🤒', 'me 🥰b', 'me 😴a']);
    await setAll([['😩', 'c'], ['😊', 'd']], 10);
    expect(await sees(ada)).toEqual(['me 😊d', 'me 😩c', 'me 🥰b']);
  });

  it.each(['d', 'c', 'b'])('brings nothing older up when %s is deleted', async (words) => {
    await setAll([['😴', 'a'], ['🔥', 'b'], ['🥰', 'b'], ['😩', 'c'], ['😊', null], ['😊', 'd']]);
    await remove(ada, words);
    const left = ['me 😊d', 'me 😩c', 'me 🥰b'].filter((text) => !text.endsWith(words));
    expect(await sees(ada)).toEqual(left);
    for (const text of left) await remove(ada, text.slice(3));
    expect(await sees(ada)).toEqual([]);
    expect(await heart(ada)).toEqual([null, null, null, null]);
    await mood(ada, '🔥', 'b', `${day} 20:00Z`);
    expect(await sees(ada)).toEqual(['me 🔥b']);
  });

  it('deletes the taps one stood for, on that day only and never later ones', async () => {
    await mood(ada, '🔥', 'nap', '2026-06-09 20:00Z');
    await setAll([['😴', 'nap'], ['😊', 'other'], ['😩', 'nap']]);
    const stale = await entry(ada, '😩nap');
    await mood(ada, '🥰', 'nap', `${day} 12:00Z`);
    expect((await deleteMemory(db, ada, 'mood', stale.id)).ok).toBe(true);
    expect(await count(db, 'public.moods where deleted_at is not null')).toBe(2);
    expect((await sees(ada)).slice(0, 2)).toEqual(['me 🥰nap', 'me 😊other']);
    await remove(ada, '🥰nap');
    expect(await sees(ada)).toEqual(['me 😊other', 'me 🔥nap']);
  });

  it('uses the day of the phone', async () => {
    await pairUp(db, ada, tolu);
    await mood(ada, '😴', 'x', '2026-06-10 03:00Z');
    await mood(ada, '🔥', 'x', '2026-06-10 12:00Z');
    expect(await sees(tolu)).toEqual(['them* 🔥x']);
    expect(await sees(ada, 'America/Chicago')).toEqual(['me* 🔥x', 'me* 😴x']);
    const { id } = await entry(ada, '🔥x');
    await deleteMemory(db, ada, 'mood', id, 'America/Chicago');
    expect(await sees(ada, 'America/Chicago')).toEqual(['me* 😴x']);
  });

  it.each([
    ['America/Chicago', '2026-03-08'],
    ['America/Chicago', '2026-11-01'],
    // Here clocks change at midnight, so that hour comes twice, or never.
    ['America/Havana', '2026-11-01'],
    ['America/Havana', '2026-03-08'],
    ['Africa/Cairo', '2026-04-24'],
    ['America/Santiago', '2026-04-05'],
  ])('keeps days whole in %s around %s', async (zone, change) => {
    await db.query(
      `insert into public.moods (user_id, client_id, emoji, words, created_at)
       select $1, gen_random_uuid(), '🔥', null, $2::timestamptz + i * interval '20 minutes' from generate_series(-150, 150) i`,
      [ada, `${change} 04:00Z`],
    );
    await db.query(
      `insert into public.pictures (id, user_id, size_bytes, created_at)
       select gen_random_uuid(), $1, 1, $2::timestamptz + i * interval '20 minutes' from generate_series(-150, 150) i`,
      [ada, `${change} 04:00Z`],
    );
    const seen: Memory[] = [];
    let before: string | null = null;
    do {
      const page = await memoriesOf(db, ada, zone, before);
      if (before) for (const { at: time } of page.entries) expect(localDay(time, zone) < before).toBe(true);
      seen.push(...page.entries);
      before = page.next;
    } while (before);
    expect(seen.filter(({ kind }) => kind === 'picture')).toHaveLength(301);
    expect(new Set(seen.map(({ id }) => id)).size).toBe(seen.length);
    const days = seen.filter(({ kind }) => kind === 'mood').map(({ at: time }) => localDay(time, zone));
    expect(new Set(days).size).toBe(days.length);
    // Deleting one mood empties exactly its day.
    for (const item of seen.filter(({ kind }) => kind === 'mood')) await deleteMemory(db, ada, 'mood', item.id, zone);
    expect(await count(db, 'public.moods where deleted_at is null')).toBe(0);
  });

  const localDay = (time: string, zone: string) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date(time));

  it('counts a zone it does not know as UTC, and odd dates as the first or last there are', async () => {
    const id = await mood(ada, '🔥', 'x', '2026-06-10 03:00Z');
    const utc = await getMemories(db, ada);
    for (const zone of [null, '', 'Mars/Base', '../../etc/passwd', '+99:99', 'x'.repeat(100_000), "UTC'; select 1", '\u202e']) {
      expect(await getMemories(db, ada, zone)).toEqual(utc);
    }
    for (const date of ['infinity', '5874897-12-31', '9999-12-31']) expect((await memoriesOf(db, ada, 'Asia/Tokyo', date)).entries).toHaveLength(1);
    for (const date of ['-infinity', '4713-01-01 BC', '0001-01-01']) expect((await memoriesOf(db, ada, 'America/Chicago', date)).entries).toEqual([]);
    expect((await deleteMemory(db, ada, 'mood', id, 'Mars/Base')).ok).toBe(true);
    expect(await sees(ada)).toEqual([]);
  });
});

describe('goal pages', () => {
  const page = async (who: string, goal: string) =>
    (await memoriesOf(db, who)).entries.find((item) => item.kind === 'goal' && item.id === goal);

  /** Makes everything there is this many days older. */
  const passDays = (days: number) =>
    db.exec(Object.entries({
      goals: ['created_at', 'shown_at', 'finished_at'],
      todos: ['created_at', 'said_at', 'done_at'],
      proofs: ['created_at'],
      pairs: ['created_at'],
    }).map(([table, columns]) =>
      `update public.${table} set ${columns.map((name) => `${name} = ${name} - interval '${days} days'`).join(', ')};`,
    ).join('\n'));
  const show = async (goal: string) => goalsOf(await changeGoal(db, ada, goal, 'show', await pairedAt(db, ada)));
  const doAlone = async (goal: string) => goalsOf(await moveTodo(db, ada, await newTodo(ada, goal), 'check_off'));

  it('show only what each person may know', async () => {
    await pairUp(db, ada, zoe);
    const goal = await newGoal(ada, 'Save');
    const secret = await newGoal(ada, 'Secret', false);
    const old = await step(ada, zoe, goal);
    await unpair(db, ada);
    await passDays(40);
    await pairUp(db, ada, tolu);
    // Private in this pair for two weeks, with one thing done.
    await doAlone(goal);
    await passDays(14);
    await show(goal);
    const steps = [];
    for (let i = 0; i < 4; i += 1) {
      steps.push(await step(ada, tolu, goal));
      await passDays(4);
    }
    const proofs = steps.map(({ proof }) => proof);
    expect(await page(tolu, goal)).toBeUndefined();
    for (const id of [goal, secret]) goalsOf(await changeGoal(db, ada, id, 'finish'));
    expect(await page(ada, goal)).toMatchObject({ mine: true, shared: true, weeks: 10, todos: 6, pictures: proofs.slice(1) });
    expect(await page(tolu, goal)).toMatchObject({ mine: false, shared: true, weeks: 2, todos: 4, pictures: proofs.slice(1) });
    expect(await page(ada, secret)).toMatchObject({ shared: false, todos: 0, pictures: [] });
    expect(await page(tolu, secret)).toBeUndefined();
    // The proofs stay readable when their week is over, all but the one from the earlier pair.
    await passDays(14);
    expect(await files(tolu)).toEqual([...proofs].sort());
    expect(await files(ada)).toContain(old.proof);
    expect(await files(zoe)).toEqual([]);

    await deleteMemory(db, ada, 'proof', proofs[3]!);
    for (const who of [ada, tolu]) expect(await page(who, goal)).toMatchObject({ pictures: proofs.slice(0, 3) });
    goalsOf(await changeGoal(db, ada, goal, 'reopen'));
    for (const who of [ada, tolu]) expect(await page(who, goal)).toBeUndefined();
    expect(await files(tolu)).toEqual([]);
    goalsOf(await changeGoal(db, ada, goal, 'finish'));
    expect(await page(tolu, goal)).toMatchObject({ todos: 4 });
    await unpair(db, tolu);
    expect(await page(tolu, goal)).toBeUndefined();
    expect(await files(tolu)).toEqual([]);
    expect(await page(ada, goal)).toMatchObject({ shared: false, todos: 6 });
  });

  it('say nothing about the time before the goal was shown, which every way of showing marks', async () => {
    const late = await newGoal(ada, 'Late');
    await doAlone(late);
    await passDays(30);
    await pairUp(db, ada, tolu);
    await doAlone(late);
    await passDays(10);
    const list = goalsOf(await getGoals(db, ada)).mine.lists[0]!.id;
    const [shared, oldApp] = [randomUUID(), randomUUID()];
    goalsOf(await addListGoal(db, ada, list, 'Shared', await at(ada), shared));
    goalsOf(await addGoal(db, ada, 'Old app', await at(ada), oldApp));
    const shownAt = async (id: string) =>
      (await db.query<{ t: Date | null }>('select shown_at as t from public.goals where id = $1', [id])).rows[0]!.t;
    expect(await shownAt(late)).toBeNull();
    for (const id of [shared, oldApp]) expect(await shownAt(id)).not.toBeNull();
    await show(late);
    const first = await shownAt(late);
    // Again, a new name and another list are not a new showing.
    await show(late);
    goalsOf(await saveGoal(db, ada, late, 'Later', goalsOf(await getGoals(db, ada)).mine.lists[1]!.id));
    expect(await shownAt(late)).toEqual(first);
    // Tolu sees this week's to-do on Goals, but the page must not say 40 days or two to-dos.
    goalsOf(await changeGoal(db, ada, late, 'finish'));
    expect(await page(tolu, late)).toMatchObject({ title: 'Later', weeks: 0, todos: 0, pictures: [] });
    expect(await page(ada, late)).toMatchObject({ weeks: 5, todos: 2 });
    // A new pair counts from its own showing.
    goalsOf(await changeGoal(db, ada, late, 'reopen'));
    await step(ada, tolu, late);
    await unpair(db, ada);
    await passDays(21);
    await pairUp(db, ada, tolu);
    await show(late);
    await step(ada, tolu, late);
    await passDays(8);
    goalsOf(await changeGoal(db, ada, late, 'finish'));
    expect(await page(tolu, late)).toMatchObject({ weeks: 1, todos: 1 });
  });

  it('never give a proof from before the goal was shown, even if a row said so', async () => {
    await pairUp(db, ada, tolu);
    const goal = await newGoal(ada, 'Save');
    const { todo, proof } = await step(ada, tolu, goal);
    await passDays(14);
    goalsOf(await changeGoal(db, ada, goal, 'finish'));
    expect(await files(tolu)).toEqual([proof]);
    await db.query("update public.todos set done_at = (select shown_at from public.goals where id = $2) - interval '1 microsecond' where id = $1", [todo, goal]);
    expect(await files(tolu)).toEqual([]);
    expect(await page(tolu, goal)).toMatchObject({ todos: 0, pictures: [] });
  });
});

it('a proof from another pair is never on the other person\'s page, even if a row said so', async () => {
  await pairUp(db, ada, tolu);
  const goal = await newGoal(ada, 'Save');
  await step(ada, tolu, goal);
  goalsOf(await changeGoal(db, ada, goal, 'finish'));
  // The functions never leave rows like this one.
  await db.exec('update public.proofs set pair_id = gen_random_uuid()');
  expect((await memoriesOf(db, tolu)).entries).toMatchObject([{ kind: 'goal', todos: 1, pictures: [] }]);
  expect(await files(tolu)).toEqual([]);
});

describe('paging', () => {
  const addPictures = (owner: string, rows: number, every: string) =>
    db.query(
      `insert into public.pictures (id, user_id, pair_id, size_bytes, created_at)
       select gen_random_uuid(), $1, (select pair_id from public.pair_members where user_id = $1), 1,
         '2026-06-10 12:00Z'::timestamptz - i * $3::interval from generate_series(0, $2::int - 1) i`,
      [owner, rows, every],
    );
  const addMoods = (owner: string, rows: number, every: string) =>
    db.query(
      `insert into public.moods (client_id, user_id, pair_id, emoji, created_at)
       select gen_random_uuid(), $1, (select pair_id from public.pair_members where user_id = $1), '🔥',
         '2026-06-10 12:00Z'::timestamptz - i * $3::interval from generate_series(0, $2::int - 1) i`,
      [owner, rows, every],
    );
  const walk = async (who: string) => {
    const pages: Memory[][] = [];
    let before: string | null = null;
    do {
      const page = await memoriesOf(db, who, 'UTC', before);
      pages.push(page.entries);
      expect(before === null || page.next === null || page.next < before).toBe(true);
      before = page.next;
    } while (before);
    return pages;
  };

  it('gives every entry once and never splits a day, past the 200 and 1,000 read at a time', async () => {
    await pairUp(db, ada, tolu);
    await addPictures(ada, 450, '5 hours');
    await addPictures(tolu, 230, '7 hours');
    await addMoods(tolu, 2500, '10 minutes');
    await addMoods(ada, 1000, '3 hours');
    for (const who of [ada, tolu]) {
      const pages = await walk(who);
      const all = pages.flat();
      expect(all.filter(({ kind }) => kind === 'picture')).toHaveLength(680);
      expect(new Set(all.map(({ id }) => id)).size).toBe(all.length);
      const moodDays = async (owner: string) =>
        (await db.query<{ n: number }>('select count(distinct (created_at at time zone $2)::date)::int as n from public.moods where user_id = $1', [owner, 'UTC'])).rows[0]!.n;
      expect(all.filter(({ kind }) => kind === 'mood')).toHaveLength((await moodDays(ada)) + (await moodDays(tolu)));
      const days = pages.map((entries) => [...new Set(entries.map(({ at: time }) => time.slice(0, 10)))]);
      expect(new Set(days.flat()).size).toBe(days.flat().length);
      expect(all.map(({ at: time }) => time)).toEqual(all.map(({ at: time }) => time).sort().reverse());
      for (const entries of pages.slice(0, -1)) expect(entries.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('keeps a day of over 30 in one piece, and ends with null', async () => {
    await addPictures(ada, 40, '10 minutes');
    await db.query("insert into public.pictures (id, user_id, size_bytes, created_at) values (gen_random_uuid(), $1, 1, '2026-06-01')", [ada]);
    const first = await memoriesOf(db, ada);
    expect(first.entries).toHaveLength(40);
    expect(first.next).toBe('2026-06-10');
    const second = await memoriesOf(db, ada, 'UTC', first.next);
    expect([second.entries.length, second.next]).toEqual([1, null]);
  });

  it('gets past a thousand deleted moods to what is older', async () => {
    await addMoods(ada, 1500, '10 minutes');
    await db.exec("update public.moods set deleted_at = now(), emoji = null where created_at > '2026-06-01'");
    await db.query("insert into public.moods (client_id, user_id, emoji, words, created_at) values (gen_random_uuid(), $1, '🔥', 'oldest', '2026-01-01')", [ada]);
    expect((await walk(ada)).flat().map(brief)).toContain('me 🔥oldest');
  });
});

describe('the migration on a database in use', () => {
  it('changes no value and nothing the installed app gets, or keeps nothing if it fails', async () => {
    const folder = join(__dirname, '..', 'migrations');
    const read = (path: string) => readFileSync(path, 'utf8');
    const migrations = readdirSync(folder).filter((name) => name.endsWith('.sql')).sort();
    const MEMORIES = migrations.indexOf('20261226000000_memories.sql');
    const old = await PGlite.create();
    const [main, people] = [db, [ada, tolu, zoe]];
    try {
      for (const stub of ['auth-stub.sql', 'storage-stub.sql']) await old.exec(read(join(__dirname, stub)));
      for (const file of migrations.slice(0, MEMORIES)) await old.exec(read(join(folder, file)));
      // The helpers above use `db`.
      db = old;
      for (const [i, name] of ['Ada', 'Tolu', 'Zoe'].entries()) people[i] = await signUp(old, name);
      [ada, tolu, zoe] = people as [string, string, string];
      const names: Record<string, string> = {};
      const send = async (who: string, name: string) => {
        names[await sendPicture(old, who, name)] = name;
        await mood(who, '🔥', name);
      };
      await send(ada, 'solo older');
      await send(ada, 'solo newest');
      await pairUp(old, ada, zoe);
      await send(ada, 'old pair');
      const kept = await newGoal(ada, 'Kept');
      const before = await step(ada, zoe, kept);
      await unpair(old, ada);
      await pairUp(old, ada, tolu);
      for (const name of ['one', 'two']) await send(ada, name);
      await send(tolu, 'back');
      const goal = await newGoal(ada, 'Reached');
      const now = await step(ada, tolu, goal);
      // One that was private at first, and one shown to Tolu of which nothing proves when.
      const [late, unknown] = [await newGoal(ada, 'Late', false), await newGoal(ada, 'Unknown', false)];
      for (const id of [late, unknown]) {
        goalsOf(await moveTodo(old, ada, await newTodo(ada, id), 'check_off'));
        goalsOf(await changeGoal(old, ada, id, 'show', await pairedAt(old, ada)));
      }
      await step(ada, tolu, late);
      await old.exec("update public.goals set created_at = created_at - interval '50 days'");
      for (const id of [kept, goal, late, unknown]) goalsOf(await changeGoal(old, ada, id, 'finish'));
      const waiting = await newTodo(ada, null);
      await didIt(ada, waiting);

      const statuses = async () => {
        const all: unknown[] = [];
        for (const id of people) {
          const { level, ...status } = dataOf(await getMyStatus(old, id));
          void level;
          all.push([status, await getGoals(old, id)]);
        }
        return all;
      };
      const tables = ['moods', 'pictures', 'picture_uploads', 'forgotten_uploads', 'goals', 'lists', 'todos', 'suggestions', 'proofs', 'proof_uploads', 'profiles', 'pairs', 'pair_members'];
      const rows = async () => {
        const all: unknown[] = [(await old.query('select * from storage.objects order by name')).rows];
        for (const table of tables) {
          const { rows: found } = await old.query<{ x: Record<string, unknown> }>(`select to_jsonb(t) as x from public.${table} t order by 1`);
          all.push(found.map(({ x: { deleted_at, shown_at, ...row } }) => (deleted_at ? [shown_at] : row)));
        }
        return JSON.stringify(all.map((found) => (Array.isArray(found) ? found.map((row) => JSON.stringify(row)).sort() : found)));
      };
      const snapshot = [await rows(), await statuses()];
      const sql = read(join(folder, migrations[MEMORIES]!));
      await expect(old.exec(`${sql}\nselect 1 / 0;`)).rejects.toMatchObject({ code: '22012' });
      expect(await count(old, "pg_proc where proname in ('get_memories', 'can_delete_picture')")).toBe(0);
      expect([await rows(), await statuses()]).toEqual(snapshot);
      await old.exec(sql);
      expect([await rows(), await statuses()]).toEqual(snapshot);

      const readable = (await files(tolu)).map((name) => names[name] ?? 'proof');
      expect(readable.sort()).toEqual(['back', 'one', 'proof', 'proof', 'proof', 'two']);
      expect(await files(tolu)).not.toContain(before.proof);
      expect(await files(tolu)).toContain(now.proof);
      // Goals shared before count from what proves they were shown. Nothing says they are older.
      const pages = async (who: string) =>
        (await memoriesOf(old, who)).entries.flatMap((item) => (item.kind === 'goal' ? [[item.title, item.weeks, item.todos]] : [])).sort();
      expect(await pages(tolu)).toEqual([['Late', 0, 1], ['Reached', 0, 1], ['Unknown', 0, 0]]);
      expect(await pages(ada)).toEqual([['Kept', 7, 1], ['Late', 7, 2], ['Reached', 7, 1], ['Unknown', 7, 1]]);
      expect(await count(old, 'public.goals where shown_at is null')).toBe(0);
      expect((await memoriesOf(old, ada)).entries.filter(({ kind }) => kind === 'picture')).toHaveLength(6);
    } finally {
      db = main;
      await old.close();
    }
  });
});
