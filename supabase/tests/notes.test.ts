import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PGlite } from '@electric-sql/pglite';

import type { Note, NotesPage } from '../../src/types/notes';
import type { DatabaseErrorCode } from '../../src/types/pairing';
import {
  addNote,
  count,
  dataOf,
  deleteNote,
  getGoals,
  getMyStatus,
  getNotes,
  notesOf,
  openDb,
  openNote,
  pairedAt,
  pairUp,
  redeemInvite,
  runAs,
  sealNote,
  sendPicture,
  setMood,
  signUp,
  unpair,
} from './db';

const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?[+-]\d\d:\d\d$/;
const VERSION = /^[0-9a-f]{32}$/;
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

/** A day counted from today in UTC, as the app sends it. */
const day = (ahead: number) => new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10);
type Options = Omit<NonNullable<Parameters<typeof addNote>[3]>, 'pairedAt' | 'id'>;
const write = async (who: string, words: string, options: Options = {}) => {
  const id = randomUUID();
  notesOf(await addNote(db, who, words, { ...options, id, pairedAt: await pairedAt(db, who) }));
  return id;
};
const seal = (who: string, words: string, options: Options = {}) => write(who, words, { opensOn: day(5), ...options });
/** As if its day had come this long ago. */
const comes = (id: string, ago = '1 minute') =>
  db.query('update public.notes set opens_at = now() - $2::interval where id = $1', [id, ago]);
/** Everything so far was written the day before, so what opens now comes after it. */
const dayPasses = () => db.exec("update public.notes set created_at = created_at - interval '1 day'");
const page = async (who: string) => notesOf(await getNotes(db, who));
const status = async (who: string) => dataOf(await getMyStatus(db, who));
const says = ({ ready, notes }: NotesPage) =>
  [...ready.map((note) => `ready ${note.words}`), ...notes.map((item) =>
    item.kind === 'envelope' ? 'envelope' : `${item.mine ? 'me' : 'them'}${item.shared ? '*' : ''}${item.waiting ? ' waiting' : ''} ${item.words}`)];
const sees = async (who: string) => says(await page(who));
const isNew = async (who: string) => (await status(who)).notes_new;

it('says not_signed_in, and has the exact shapes', async () => {
  for (const id of [null, randomUUID()]) {
    for (const result of [await getNotes(db, id), await getNotes(db, id, randomUUID()), await addNote(db, id, 'x'), await sealNote(db, id, 'x', null), await openNote(db, id, randomUUID()), await deleteNote(db, id, randomUUID())]) {
      expect(result).toEqual(failure('not_signed_in'));
    }
  }
  const version = expect.stringMatching(VERSION);
  expect(await getNotes(db, ada)).toEqual({ ok: true, data: { version, ready: [], notes: [], next: null } });
  await pairUp(db, ada, tolu);
  const plain = await write(ada, 'hello');
  const quote = await write(ada, 'be kind', { quote: true, saidBy: ' Mum ' });
  const sealed = await seal(ada, 'later');
  const opened = await seal(ada, 'surprise', { quote: true });
  await dayPasses();
  await comes(opened);
  const at = expect.stringMatching(ISO_TIME);
  const base = { kind: 'note', at, quote: false, said_by: null, opens_at: null, waiting: false, shared: true, has_words: true, doodle: null };
  const note = (mine: boolean) => ({
    plain: { ...base, id: plain, mine, words: 'hello' },
    quote: { ...base, id: quote, mine, words: 'be kind', quote: true, said_by: 'Mum' },
    opened: { ...base, id: opened, mine, words: 'surprise', quote: true, opens_at: at },
  });
  const [mine, theirs] = [note(true), note(false)];
  expect(await getNotes(db, ada)).toEqual({
    ok: true,
    data: {
      version,
      ready: [],
      notes: [mine.opened, { ...base, id: sealed, mine: true, words: 'later', opens_at: at, waiting: true }, mine.quote, mine.plain],
      next: null,
    },
  });
  const result = await getNotes(db, tolu);
  expect(result).toEqual({
    ok: true,
    data: {
      version,
      ready: [theirs.opened],
      notes: [{ kind: 'envelope', id: sealed, opens_at: at }, theirs.quote, theirs.plain],
      next: null,
    },
  });
  const { rows } = await db.query<{ id: string }>('select id from public.pairs');
  for (const secret of [ada, tolu, rows[0]!.id, '@']) expect(JSON.stringify([result, await getNotes(db, ada)])).not.toContain(secret);
  expect((await status(tolu)).notes_version).toBe(notesOf(result).version);
});

describe('words', () => {
  it('are cleaned, counted and refused', async () => {
    await pairUp(db, ada, tolu);
    const at = await pairedAt(db, ada);
    const add = (words: string | null, quote = false, saidBy: string | null = null) => addNote(db, ada, words, { quote, saidBy, pairedAt: at });
    for (const words of [null, '', ' \n\u200b\ufe0f\ue000 ']) expect(await add(words)).toEqual(failure('text_missing'));
    for (const words of ['x'.repeat(161), '🔥'.repeat(161), `${' '.repeat(4000)}x`]) expect(await add(words)).toEqual(failure('note_too_long'));
    for (const by of ['x'.repeat(41), `${' '.repeat(4000)}x`]) expect(await add('x', true, by)).toEqual(failure('words_too_long'));
    const first = async (words: string, quote?: boolean, by?: string) => notesOf(await add(words, quote, by)).notes[0];
    expect(await first('🔥'.repeat(160))).toMatchObject({ words: '🔥'.repeat(160) });
    expect(await first(' \u202ehi \n there\u200b ', true, ' \ue000 ')).toMatchObject({ words: 'hi there', quote: true, said_by: null });
    // Who said it is only for a quote, however long it is.
    expect(await first('x', false, 'y'.repeat(5000))).toMatchObject({ quote: false, said_by: null });
    expect(notesOf(await addNote(db, ada, 'x', { id: null, quote: null, pairedAt: at })).notes[0]).toMatchObject({ quote: false });
  });

  it('are written only for the person the writer saw', async () => {
    expect(await addNote(db, ada, 'x')).toEqual(failure('not_paired'));
    await pairUp(db, ada, tolu);
    const old = await pairedAt(db, ada);
    await unpair(db, ada);
    expect(await addNote(db, ada, 'x', { pairedAt: old })).toEqual(failure('not_paired'));
    await pairUp(db, ada, zoe);
    for (const at of [old, null, 'infinity']) expect(await addNote(db, ada, 'x', { pairedAt: at })).toEqual(failure('changed'));
    expect(await count(db, 'public.notes')).toBe(0);
  });

  it('are sent once for each id', async () => {
    await pairUp(db, ada, tolu);
    const id = await write(ada, 'once');
    const before = await getNotes(db, ada);
    const again = { id, pairedAt: await pairedAt(db, ada) };
    expect(await addNote(db, ada, 'other', again)).toEqual(before);
    expect(await addNote(db, tolu, 'mine', again)).toEqual(failure('gone'));
    notesOf(await deleteNote(db, ada, id));
    expect(notesOf(await addNote(db, ada, 'once', again)).notes).toEqual([]);
    expect(await sees(tolu)).toEqual([]);
    await unpair(db, ada);
    // A lost reply is still a success after the pair ended.
    expect((await addNote(db, ada, 'once', again)).ok).toBe(true);
  });
});

describe('a sealed note', () => {
  /** What each public function answers, with arguments that reach as far as they can. */
  const everyAnswer = async (who: string, id: string) => {
    const { rows } = await db.query<{ name: string; types: string[] }>(`
      select proname as name, array(select t::regtype::text from unnest(proargtypes) t) as types
      from pg_proc where pronamespace = 'public'::regnamespace order by proname = 'unpair', proname`);
    expect(rows).toHaveLength(50);
    const at = await pairedAt(db, who);
    const values: Record<string, unknown> = {
      uuid: id, text: `${id}`, integer: 1, boolean: true, date: null, 'timestamp with time zone': at,
    };
    const answers: string[] = [];
    for (const { name, types } of rows) {
      for (const uuid of [id, null]) {
        const args = types.map((type) => (type === 'uuid' ? uuid : values[type] ?? null));
        const marks = types.map((type, i) => `$${i + 1}::${type}`).join(', ');
        const result = await runAs<{ r: unknown }>(db, 'authenticated', who, `select public.${name}(${marks}) as r`, args);
        answers.push(`${name} ${JSON.stringify(result[0]!.r)}`);
      }
    }
    return answers;
  };

  it('tells nothing but that it is there and when it opens, whatever is asked', async () => {
    await pairUp(db, ada, tolu);
    const id = await seal(ada, 'xylophone', { quote: true, saidBy: 'Quetzalcoatl' });
    const { rows } = await db.query<{ made: string }>("select to_json(created_at) #>> '{}' as made from public.notes");
    for (const answer of await everyAnswer(tolu, id)) {
      for (const secret of ['xylophone', 'Quetzalcoatl', rows[0]!.made]) expect(answer).not.toContain(secret);
    }
  });

  it('sealed for a time tells no more, also to someone who seals with its id', async () => {
    await pairUp(db, ada, tolu);
    const pairAt = await pairedAt(db, ada);
    const id = randomUUID();
    const opensAt = new Date(Math.floor(Date.now() / 60_000) * 60_000 + 3_600_000).toISOString();
    notesOf(await sealNote(db, ada, 'xylophone', opensAt, { id, quote: true, saidBy: 'Quetzalcoatl', pairedAt: pairAt }));
    expect(await sealNote(db, tolu, 'x', opensAt, { id, pairedAt: pairAt })).toEqual(failure('gone'));
    const { rows } = await db.query<{ made: string }>("select to_json(created_at) #>> '{}' as made from public.notes");
    expect((await page(tolu)).notes).toEqual([{ kind: 'envelope', id, opens_at: expect.any(String) }]);
    for (const answer of await everyAnswer(tolu, id)) {
      for (const secret of ['xylophone', 'Quetzalcoatl', rows[0]!.made]) expect(answer).not.toContain(secret);
    }
  });

  it('looks the same whatever is in it', async () => {
    await pairUp(db, ada, tolu);
    const ids = [await seal(ada, 'x'), await seal(ada, 'y'.repeat(160), { quote: true, saidBy: 'z' })];
    const { notes, ready } = await page(tolu);
    const opens_at = `${day(5)}T12:00:00+00:00`;
    expect(notes).toEqual([...ids].reverse().map((id) => ({ kind: 'envelope', id, opens_at: expect.any(String) })));
    for (const note of notes) expect(Date.parse(note.kind === 'envelope' ? note.opens_at : '')).toBe(Date.parse(opens_at));
    expect(ready).toEqual([]);
  });

  it.each(['UTC', 'America/Chicago', 'Pacific/Kiritimati'])('opens at its moment for both, not before, in %s', async (zone) => {
    await pairUp(db, ada, tolu);
    const id = await seal(ada, 'surprise');
    await db.exec(`set timezone to '${zone}'`);
    try {
      expect(await count(db, "public.notes where opens_at = ($1::date + time '12:00') at time zone 'utc'", [day(5)])).toBe(1);
      // One transaction, so that now() stands still.
      await db.exec("begin; update public.notes set opens_at = now() + interval '1 microsecond'");
      expect(await sees(tolu)).toEqual(['envelope']);
      expect(await sees(ada)).toEqual(['me* waiting surprise']);
      expect(says(notesOf(await openNote(db, tolu, id)))).toEqual(['envelope']);
      const before = [(await status(ada)).notes_version, (await status(tolu)).notes_version];
      await db.exec('update public.notes set opens_at = now()');
      expect(await sees(tolu)).toEqual(['ready surprise']);
      expect(await sees(ada)).toEqual(['me* surprise']);
      const after = [(await status(ada)).notes_version, (await status(tolu)).notes_version];
      for (const i of [0, 1]) expect(after[i]).not.toBe(before[i]);
      expect(says(notesOf(await openNote(db, tolu, id)))).toEqual(['them* surprise']);
    } finally {
      await db.exec('rollback; reset timezone');
    }
  });

  it('is opened once, only by the one who got it, and the writer never learns it', async () => {
    await pairUp(db, ada, tolu);
    const id = await seal(ada, 'surprise');
    await write(ada, 'plain');
    await comes(id);
    const all = async () => [await getNotes(db, ada), await getMyStatus(db, ada), await getGoals(db, ada)];
    const before = await all();
    for (const who of [ada, zoe]) expect((await openNote(db, who, id)).ok).toBe(true);
    expect(await sees(tolu)).toEqual(['ready surprise', 'them* plain']);
    const { version } = await page(tolu);
    const opened = await openNote(db, tolu, id);
    expect(says(notesOf(opened))).toEqual(['them* plain', 'them* surprise']);
    expect(notesOf(opened).version).toBe(version);
    const { rows } = await db.query('select opened_at from public.notes where id = $1', [id]);
    expect(await openNote(db, tolu, id)).toEqual(opened);
    expect((await db.query('select opened_at from public.notes where id = $1', [id])).rows).toEqual(rows);
    expect(await all()).toEqual(before);
    for (const odd of [null, randomUUID()]) expect(await openNote(db, tolu, odd)).toEqual(opened);
  });

  it('takes a day from today to 366 ahead whose noon in UTC is still to come', async () => {
    await pairUp(db, ada, tolu);
    const at = await pairedAt(db, ada);
    const add = (opensOn: string | null) => addNote(db, ada, 'x', { opensOn, pairedAt: at });
    // Asked of the database, which decides what today is.
    const { rows } = await db.query<{ early: boolean }>("select (now() at time zone 'utc')::time < '12:00' as early");
    const today = await add(day(0));
    expect(rows[0]!.early ? today.ok : today).toEqual(rows[0]!.early ? true : failure('day_invalid'));
    for (const bad of [day(-1), day(367), 'infinity', '-infinity', '0001-01-01 BC', '5874897-12-31']) {
      expect(await add(bad)).toEqual(failure('day_invalid'));
    }
    await db.exec('delete from public.notes');
    for (const good of [day(1), day(366), null]) expect((await add(good)).ok).toBe(true);
  });

  it('today is taken before noon in UTC and refused from then on', async () => {
    await pairUp(db, ada, tolu);
    const name = "'public.add_note(uuid, text, boolean, text, date, timestamptz)'::regprocedure";
    const { rows } = await db.query<{ source: string }>(`select pg_get_functiondef(${name}) as source`);
    const { source } = rows[0]!;
    const at = await pairedAt(db, ada);
    try {
      for (const [now, opensOn, ok] of [
        ['2028-02-28T11:59:59.999Z', '2028-02-28', true],
        ['2028-02-28T12:00:00Z', '2028-02-28', false],
        ['2028-02-28T12:00:00Z', '2028-02-29', true],
        ['2028-02-28T12:00:00Z', '2029-02-28', true],
        ['2028-02-28T12:00:00Z', '2029-03-01', false],
        ['2028-02-28T00:00:00Z', '2028-02-27', false],
      ] as const) {
        await db.exec(source.replaceAll('now()', `'${now}'::timestamptz`));
        await db.exec('delete from public.notes');
        const result = await addNote(db, ada, 'x', { opensOn, pairedAt: at });
        expect([now, opensOn, result.ok]).toEqual([now, opensOn, ok]);
        if (!ok) expect(result).toEqual(failure('day_invalid'));
      }
    } finally {
      await db.exec(source);
    }
  });

  it.each(['UTC', 'America/Chicago'])('takes any minute after now, up to 367 days ahead, in %s', async (zone) => {
    await pairUp(db, ada, tolu);
    const pairAt = await pairedAt(db, ada);
    await db.exec(`set timezone to '${zone}'; begin`);
    try {
      /** From the start of this minute. now() stands still in the transaction. */
      const at = async (plus: string) =>
        (await db.query<{ t: string }>("select (date_trunc('minute', now()) + $1::interval)::text as t", [plus])).rows[0]!.t;
      const add = async (plus: string) => sealNote(db, ada, 'x', await at(plus), { pairedAt: pairAt });
      for (const early of ['-1 minute', '0', '59.999 seconds', '-9000 hours']) expect([early, await add(early)]).toEqual([early, failure('time_passed')]);
      for (const late of ['8808 hours 1 minute', '100000 hours']) expect([late, await add(late)]).toEqual([late, failure('day_invalid')]);
      for (const odd of [null, 'infinity', '-infinity', '294276-12-31 23:59Z']) {
        expect(await sealNote(db, ada, 'x', odd, { pairedAt: pairAt })).toEqual(failure('day_invalid'));
      }
      for (const [good, saved] of [['1 minute', '1 minute'], ['1 minute 42.5 seconds', '1 minute'], ['8808 hours', '8808 hours']] as const) {
        expect((await add(good)).ok).toBe(true);
        expect(await count(db, "public.notes where opens_at = date_trunc('minute', now()) + $1::interval", [saved])).toBe(1);
        await db.exec('delete from public.notes');
      }
    } finally {
      await db.exec('rollback; reset timezone');
    }
  });

  it('checks the words and the pair before the time, and the time before the limits', async () => {
    const past = '2020-01-01T00:00Z';
    expect(await sealNote(db, ada, 'x', past)).toEqual(failure('not_paired'));
    await pairUp(db, ada, tolu);
    const pairAt = await pairedAt(db, ada);
    expect(await sealNote(db, ada, 'x', past)).toEqual(failure('changed'));
    const add = (words: string, opensAt: string | null, options = {}) => sealNote(db, ada, words, opensAt, { pairedAt: pairAt, ...options });
    expect(await add(' ', past)).toEqual(failure('text_missing'));
    expect(await add('x'.repeat(161), past)).toEqual(failure('note_too_long'));
    expect(await add('x', past, { quote: true, saidBy: 'x'.repeat(41) })).toEqual(failure('words_too_long'));
    const later = new Date(Date.now() + 3_600_000).toISOString();
    for (let i = 0; i < 3; i += 1) notesOf(await add('x', later));
    expect(await add('x', past)).toEqual(failure('time_passed'));
    expect(await add('x', null)).toEqual(failure('day_invalid'));
    expect(await add('x', later)).toEqual(failure('too_many_sealed'));
    // Both ways of sealing count together.
    expect(await addNote(db, ada, 'x', { opensOn: day(3), pairedAt: pairAt })).toEqual(failure('too_many_sealed'));
    await db.query(
      `insert into public.notes (id, user_id, pair_id, words) select gen_random_uuid(), user_id, pair_id, 'x'
       from public.notes, generate_series(1, 16) where user_id = $1`,
      [ada],
    );
    await db.exec("update public.notes set opens_at = null");
    expect(await add('x', later)).toEqual(failure('daily_limit'));
  });

  it('sent again after its time has passed is still a success', async () => {
    await pairUp(db, ada, tolu);
    const id = randomUUID();
    const opensAt = new Date(Date.now() + 3_600_000).toISOString();
    const send = async () => sealNote(db, ada, 'once', opensAt, { id, pairedAt: await pairedAt(db, ada) });
    notesOf(await send());
    await comes(id);
    expect(says(notesOf(await sealNote(db, ada, 'other', '2020-01-01T00:00Z', { id })))).toEqual(['me* once']);
    expect(await sees(tolu)).toEqual(['ready once']);
    notesOf(await deleteNote(db, ada, id));
    expect(says(notesOf(await send()))).toEqual([]);
  });

  it('two a minute apart open one after the other, each with a new version', async () => {
    await pairUp(db, ada, tolu);
    const pairAt = await pairedAt(db, ada);
    const opensAt = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
    // The later one is sealed first.
    const [late, early] = [randomUUID(), randomUUID()];
    notesOf(await sealNote(db, ada, 'late', opensAt(11), { id: late, pairedAt: pairAt }));
    notesOf(await sealNote(db, ada, 'early', opensAt(10), { id: early, pairedAt: pairAt }));
    await dayPasses();
    const versions = new Set<string>();
    const look = async () => {
      const { notes_version, notes_new } = await status(tolu);
      expect((await status(ada)).notes_version).toBe(notes_version);
      versions.add(notes_version);
      return [notes_new, ...(await sees(tolu))];
    };
    await page(tolu);
    expect(await look()).toEqual([false, 'envelope', 'envelope']);
    const pass = (minutes: number) => db.exec(`update public.notes set opens_at = opens_at - interval '${minutes} minutes'`);
    await pass(10);
    expect(await look()).toEqual([true, 'ready early', 'envelope']);
    notesOf(await openNote(db, tolu, early));
    notesOf(await openNote(db, tolu, late));
    expect(await look()).toEqual([false, 'them* early', 'envelope']);
    expect(await sees(ada)).toEqual(['me* early', 'me* waiting late']);
    await pass(1);
    expect(await look()).toEqual([true, 'ready late', 'them* early']);
    notesOf(await openNote(db, tolu, late));
    expect(await look()).toEqual([false, 'them* late', 'them* early']);
    expect(await sees(ada)).toEqual(['me* late', 'me* early']);
    expect(versions.size).toBe(3);
  });

  it('can wait three at a time from each person', async () => {
    await pairUp(db, ada, tolu);
    const ids = [await seal(ada, 'a'), await seal(ada, 'b'), await seal(ada, 'c')];
    const fourth = async () => addNote(db, ada, 'd', { opensOn: day(9), pairedAt: await pairedAt(db, ada) });
    expect(await fourth()).toEqual(failure('too_many_sealed'));
    expect((await addNote(db, ada, 'plain', { pairedAt: await pairedAt(db, ada) })).ok).toBe(true);
    await seal(tolu, 'mine');
    notesOf(await deleteNote(db, ada, ids[0]!));
    expect((await fourth()).ok).toBe(true);
    expect(await fourth()).toEqual(failure('too_many_sealed'));
    await comes(ids[1]!);
    expect((await fourth()).ok).toBe(true);
    await unpair(db, ada);
    await pairUp(db, ada, zoe);
    expect((await fourth()).ok).toBe(true);
  });
});

it('50 can be written in 24 hours, deleted ones counted', async () => {
  await pairUp(db, ada, tolu);
  for (let i = 0; i < 50; i += 1) {
    const id = await write(ada, `${i}`);
    if (i % 2) notesOf(await deleteNote(db, ada, id));
  }
  const add = async (who: string) => addNote(db, who, 'x', { pairedAt: await pairedAt(db, who) });
  expect(await add(ada)).toEqual(failure('daily_limit'));
  expect((await add(tolu)).ok).toBe(true);
  await unpair(db, ada);
  await pairUp(db, ada, zoe);
  expect(await add(ada)).toEqual(failure('daily_limit'));
  await db.exec("update public.notes set created_at = created_at - interval '1 day'");
  expect((await add(ada)).ok).toBe(true);
});

describe('who sees what', () => {
  /** A plain note, one still sealed, one ready and one opened, from Ada. */
  const everyKind = async (to: string) => {
    const ids = { plain: await write(ada, 'plain'), sealed: await seal(ada, 'closed'), ready: await seal(ada, 'ready'), opened: await seal(ada, 'opened') };
    await dayPasses();
    await comes(ids.ready, '2 minutes');
    await comes(ids.opened, '3 minutes');
    notesOf(await openNote(db, to, ids.opened));
    return ids;
  };

  it.each(['someone new', 'the same person', 'someone new after the old account is deleted'])(
    'through an unpair and then %s',
    async (who) => {
      await pairUp(db, ada, tolu);
      const ids = await everyKind(tolu);
      expect(await sees(tolu)).toEqual(['ready ready', 'them* opened', 'envelope', 'them* plain']);
      expect(await sees(ada)).toEqual(['me* ready', 'me* opened', 'me* waiting closed', 'me* plain']);
      expect(await sees(zoe)).toEqual([]);
      if (who.endsWith('deleted')) await db.query('delete from auth.users where id = $1', [tolu]);
      else {
        await unpair(db, tolu);
        expect(await sees(tolu)).toEqual([]);
      }
      // Ordinary notes of her own, where they were written.
      const own = ['me opened', 'me ready', 'me closed', 'me plain'];
      const { ready, notes } = await page(ada);
      expect(says({ ready, notes } as NotesPage)).toEqual(own);
      for (const note of notes as Note[]) expect(note).toMatchObject({ opens_at: null, waiting: false, shared: false });
      const next = who === 'the same person' ? tolu : zoe;
      await pairUp(db, ada, next);
      // Its day comes, and still nobody gets it.
      await comes(ids.sealed);
      for (const id of Object.values(ids)) {
        expect(notesOf(await openNote(db, next, id))).toMatchObject({ ready: [], notes: [], next: null });
        expect(notesOf(await getNotes(db, next, id))).toMatchObject({ ready: [], notes: [], next: null });
      }
      expect(await isNew(next)).toBe(false);
      expect(await sees(ada)).toEqual(own);
      await write(ada, 'fresh');
      expect(await sees(next)).toEqual(['them* fresh']);
      expect(await sees(ada)).toEqual(['me* fresh', ...own]);
    },
  );
});

describe('deleting', () => {
  it('takes an own note away from both, sealed, ready or opened, and nobody else can', async () => {
    await pairUp(db, ada, tolu);
    const ids = [await write(ada, 'a', { quote: true, saidBy: 'b' }), await seal(ada, 'c'), await seal(ada, 'd'), await seal(ada, 'e')];
    await comes(ids[2]!);
    await comes(ids[3]!);
    notesOf(await openNote(db, tolu, ids[3]!));
    const kept = await write(tolu, 'kept');
    const before = await sees(ada);
    for (const id of ids) for (const who of [tolu, zoe]) expect((await deleteNote(db, who, id)).ok).toBe(true);
    expect(await sees(ada)).toEqual(before);
    for (const id of ids) {
      const { version } = await page(tolu);
      const result = await deleteNote(db, ada, id);
      expect(JSON.stringify(result)).not.toContain(id);
      expect(JSON.stringify(await getNotes(db, tolu))).not.toContain(id);
      expect((await status(tolu)).notes_version).not.toBe(version);
      expect(await deleteNote(db, ada, id)).toEqual(result);
      expect((await openNote(db, tolu, id)).ok).toBe(true);
    }
    expect((await page(ada)).notes.map(({ id }) => id)).toEqual([kept]);
    const { rows } = await db.query('select words, is_quote, said_by from public.notes where deleted_at is not null');
    expect(rows).toEqual(ids.map(() => ({ words: null, is_quote: false, said_by: null })));
    for (const odd of [null, randomUUID()]) expect((await deleteNote(db, ada, odd)).ok).toBe(true);
  });

  it('works for one from an old pair, while solo and in a new one', async () => {
    await pairUp(db, ada, tolu);
    const [first, second] = [await write(ada, 'first'), await write(ada, 'second')];
    await unpair(db, ada);
    expect(says(notesOf(await deleteNote(db, ada, first)))).toEqual(['me second']);
    await pairUp(db, ada, zoe);
    expect(says(notesOf(await deleteNote(db, ada, second)))).toEqual([]);
  });
});

describe('order and pages', () => {
  const walk = async (who: string, between: (at: number) => Promise<unknown> = async () => {}) => {
    const pages: NotesPage[] = [];
    let after: string | null = null;
    do {
      const result: NotesPage = notesOf(await getNotes(db, who, after));
      pages.push(result);
      after = result.next;
      await between(pages.length);
    } while (after && pages.length < 20);
    return pages;
  };
  const addMany = (rows: number) =>
    db.query(
      `insert into public.notes (id, user_id, pair_id, words, created_at)
       select gen_random_uuid(), case when i % 3 = 0 then $1::uuid else $2::uuid end,
         (select pair_id from public.pair_members where user_id = $1::uuid), 'n' || i, now() - (i / 4) * interval '1 hour' - interval '1 day'
       from generate_series(1, $3::int) i`,
      [ada, tolu, rows],
    );

  it('give every note once, also those of one moment, and end with null', async () => {
    await pairUp(db, ada, tolu);
    await addMany(95);
    for (const who of [ada, tolu]) {
      const pages = await walk(who);
      expect(pages.map(({ notes }) => notes.length)).toEqual([30, 30, 30, 5]);
      const all = pages.flatMap(({ notes }) => notes as Note[]);
      expect(new Set(all.map(({ id }) => id)).size).toBe(95);
      expect(all.map(({ at }) => at)).toEqual(all.map(({ at }) => at).sort().reverse());
    }
    await db.exec("delete from public.notes where id in (select id from public.notes order by created_at limit 65)");
    expect((await walk(ada)).map(({ notes }) => notes.length)).toEqual([30]);
  });

  it('lose nothing when an envelope opens, or the last one shown is deleted, between two pages', async () => {
    await pairUp(db, ada, tolu);
    await addMany(80);
    const { rows } = await db.query<{ id: string }>('select id from public.notes where user_id = $1 order by created_at desc, id desc', [tolu]);
    const place = (await page(ada)).next!;
    // One on the first page, one that ends it if it is Tolu's, and one on the second.
    const sealed = [rows[2]!.id, rows[30]!.id];
    await db.query("update public.notes set opens_at = now() + interval '1 day' where id = any($1)", [sealed]);
    const pages = await walk(ada, async (at) => {
      if (at !== 1) return;
      await db.query('update public.notes set opens_at = now() where id = any($1)', [sealed]);
      await db.query("update public.notes set words = null, deleted_at = now() where id = $1", [place]);
    });
    const seen = new Set(pages.flatMap(({ notes }) => notes.map(({ id }) => id)));
    const first = await page(ada);
    for (const { id } of first.ready) seen.add(id);
    expect(first.ready.map(({ id }) => id).sort()).toEqual([...sealed].sort());
    expect(seen.size).toBe(80);
    expect(pages.slice(1).flatMap(({ ready }) => ready)).toEqual([]);
  });

  it('put an opened one among the notes of its day, and ready ones newest first', async () => {
    await pairUp(db, ada, tolu);
    const ids = [await seal(ada, 'one'), await seal(ada, 'two'), await write(ada, 'plain')];
    await comes(ids[0]!, '1 day');
    await comes(ids[1]!, '3 days');
    expect(await sees(tolu)).toEqual(['ready one', 'ready two', 'them* plain']);
    await db.exec("update public.notes set created_at = created_at - interval '2 days'");
    for (const id of ids) notesOf(await openNote(db, tolu, id));
    for (const who of [ada, tolu]) expect((await page(who)).notes.map(({ id }) => id)).toEqual([ids[0], ids[2], ids[1]]);
  });

  it("answer someone else's, an unknown and an old id with nothing", async () => {
    await pairUp(db, ada, tolu);
    const id = await write(ada, 'x');
    for (const [who, after] of [[zoe, id], [tolu, randomUUID()], [ada, randomUUID()]] as const) {
      expect(notesOf(await getNotes(db, who, after))).toMatchObject({ ready: [], notes: [], next: null });
    }
  });
});

describe('notes_new', () => {
  it('is true for what came and was not had yet, and only the first page changes that', async () => {
    await pairUp(db, ada, tolu);
    for (const who of [ada, tolu]) expect(await isNew(who)).toBe(false);
    const first = await write(ada, 'hello');
    expect([await isNew(ada), await isNew(tolu)]).toEqual([false, true]);
    notesOf(await getNotes(db, tolu, first));
    expect(await isNew(tolu)).toBe(true);
    await page(tolu);
    expect(await isNew(tolu)).toBe(false);
    // Deleted before it was seen.
    const second = await write(ada, 'oops');
    expect(await isNew(tolu)).toBe(true);
    notesOf(await deleteNote(db, ada, second));
    expect(await isNew(tolu)).toBe(false);
    // An envelope is new when it comes, and again from its moment until it is opened.
    const sealed = await seal(ada, 'surprise');
    expect(await isNew(tolu)).toBe(true);
    await page(tolu);
    expect(await isNew(tolu)).toBe(false);
    await comes(sealed);
    for (let i = 0; i < 2; i += 1) {
      expect([await isNew(ada), await isNew(tolu)]).toEqual([false, true]);
      await page(tolu);
    }
    notesOf(await openNote(db, tolu, sealed));
    expect(await isNew(tolu)).toBe(false);
    // Writing answers with the first page too.
    await write(ada, 'again');
    await write(tolu, 'back');
    expect([await isNew(ada), await isNew(tolu)]).toEqual([true, false]);
    await write(ada, 'last');
    await unpair(db, ada);
    expect([await isNew(ada), await isNew(tolu)]).toEqual([false, false]);
    await pairUp(db, ada, tolu);
    expect([await isNew(ada), await isNew(tolu)]).toEqual([false, false]);
  });

  it('comes with a new version for everything on the page', async () => {
    await pairUp(db, ada, tolu);
    const seen = new Set<string>();
    const changed = async () => {
      const versions = [(await status(ada)).notes_version, (await status(tolu)).notes_version];
      expect([(await page(ada)).version, (await page(tolu)).version]).toEqual(versions);
      const isFresh = !seen.has(versions[0]!);
      versions.forEach((version) => seen.add(version));
      return isFresh;
    };
    expect(await changed()).toBe(true);
    const id = await write(ada, 'x');
    expect(await changed()).toBe(true);
    expect(await changed()).toBe(false);
    const sealed = await seal(tolu, 'y');
    expect(await changed()).toBe(true);
    await comes(sealed);
    expect(await changed()).toBe(true);
    notesOf(await openNote(db, ada, sealed));
    expect(await changed()).toBe(false);
    for (const [who, note] of [[ada, id], [tolu, sealed]] as const) {
      notesOf(await deleteNote(db, who, note));
      expect(await changed()).toBe(true);
    }
  });
});

it('the migration changes nothing in a database in use, or keeps nothing if it fails', async () => {
  const folder = join(__dirname, '..', 'migrations');
  const read = (path: string) => readFileSync(path, 'utf8');
  const migrations = readdirSync(folder).filter((name) => name.endsWith('.sql')).sort();
  const NOTES = migrations.indexOf('20261227000000_notes.sql');
  const old = await PGlite.create();
  try {
    for (const stub of ['auth-stub.sql', 'storage-stub.sql']) await old.exec(read(join(__dirname, stub)));
    for (const file of migrations.slice(0, NOTES)) await old.exec(read(join(folder, file)));
    const [one, two, three] = [await signUp(old, 'One'), await signUp(old, 'Two'), await signUp(old, 'Three')];
    await pairUp(old, one, three);
    await setMood(old, one, '🔥', 'old');
    await unpair(old, one);
    await pairUp(old, one, two);
    await sendPicture(old, one, 'look');
    const statuses = async () => {
      const all: unknown[] = [];
      for (const id of [one, two, three]) {
        const { level, notes_version, notes_new, ...rest } = dataOf(await getMyStatus(old, id));
        void [level, notes_version, notes_new];
        all.push(rest);
      }
      return all;
    };
    const rows = async () => {
      const all: unknown[] = [];
      for (const table of ['profiles', 'pairs', 'pair_members', 'moods', 'pictures']) {
        const { rows: found } = await old.query<{ x: Record<string, unknown> }>(`select to_jsonb(t) as x from public.${table} t order by 1`);
        all.push(found.map(({ x: { notes_seen_at, ...row } }) => (notes_seen_at ? 'seen' : JSON.stringify(row))).sort());
      }
      return all;
    };
    const before = [await rows(), await statuses()];
    const sql = read(join(folder, migrations[NOTES]!));
    await expect(old.exec(`${sql}\nselect 1 / 0;`)).rejects.toMatchObject({ code: '22012' });
    expect(await count(old, "pg_class where relname = 'notes'")).toBe(0);
    expect([await rows(), await statuses()]).toEqual(before);
    await old.exec(sql);
    expect([await rows(), await statuses()]).toEqual(before);
    // Pasted again by mistake.
    await expect(old.exec(sql)).rejects.toMatchObject({ code: '42P07' });
    expect([await rows(), await statuses()]).toEqual(before);
    const pairAt = await pairedAt(old, one);
    expect((await addNote(old, one, 'hello', { pairedAt: pairAt })).ok).toBe(true);

    // The next one, with notes there: sealed, ready and plain ones stay as they are.
    for (const words of ['closed', 'ready']) notesOf(await addNote(old, one, words, { opensOn: day(5), pairedAt: pairAt }));
    await old.exec("update public.notes set opens_at = now() where words = 'ready'");
    const noted = async () => [
      (await old.query('select * from public.notes order by id')).rows,
      await getNotes(old, one),
      notesOf(await getNotes(old, two)),
    ];
    const kept = await noted();
    const times = read(join(folder, '20261228000000_sealed_times.sql'));
    await expect(old.exec(`${times}\nselect 1 / 0;`)).rejects.toMatchObject({ code: '22012' });
    expect(dataOf(await getMyStatus(old, one)).level).toBe(6);
    await old.exec(times);
    await expect(old.exec(times)).rejects.toMatchObject({ code: '42723' });
    expect(dataOf(await getMyStatus(old, one)).level).toBe(7);
    expect(await noted()).toEqual(kept);
    notesOf(await addNote(old, one, 'old app', { opensOn: day(1), pairedAt: pairAt }));
    expect(await count(old, "public.notes where words = 'old app' and opens_at = ($1::date + time '12:00') at time zone 'utc'", [day(1)])).toBe(1);
    expect(dataOf(await getMyStatus(old, two)).notes_new).toBe(true);
    expect((await sealNote(old, one, 'new app', new Date(Date.now() + 3_600_000).toISOString(), { pairedAt: pairAt })).ok).toBe(true);
    expect((await unpair(old, one)).ok).toBe(true);
    expect(await redeemInvite(old, three, '22222222')).toEqual(failure('code_not_found'));
  } finally {
    await old.close();
  }
});
