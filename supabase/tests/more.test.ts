import { randomUUID } from 'node:crypto';

import type { PGlite } from '@electric-sql/pglite';

import type { Memory } from '../../src/types/memories';
import type { QuestionsPage, QuestionsResult } from '../../src/types/more';
import type { Note } from '../../src/types/notes';
import type { PairingResult } from '../../src/types/pairing';
import {
  addNote,
  dataOf,
  deleteNote,
  getMemories,
  getMyStatus,
  getNotes,
  notesOf,
  openDb,
  openNote,
  pairedAt,
  pairUp,
  runAs,
  saveTimeZone,
  sealNote,
  signUp,
  unpair,
} from './db';

// Starting the database can take more than the usual 5 seconds on a busy machine.
jest.setTimeout(120_000);

let db: PGlite;
let ada: string;
let tolu: string;
let zoe: string;
const failure = (error: string) => ({ ok: false, error });
const rows = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
const ask = async <T>(who: string | null, name: string, args: unknown[] = [], types: string[] = []) => {
  const marks = args.map((_, i) => `$${i + 1}${types[i] ? `::${types[i]}` : ''}`).join(', ');
  return (await runAs<{ r: T }>(db, 'authenticated', who, `select public.${name}(${marks}) as r`, args))[0]!.r;
};
const pageOf = (result: QuestionsResult): QuestionsPage => {
  if (!result.ok) throw new Error(`Expected success, got ${result.error}`);
  return result.data;
};
const read = async (who: string) => pageOf(await ask<QuestionsResult>(who, 'get_questions'));
const stateOf = async (who: string) => dataOf(await getMyStatus(db, who)).pair!.question;
const answer = async (who: string, words: string | null, day?: string | null, id: string | null = randomUUID(), at?: string) =>
  ask<QuestionsResult>(who, 'answer_question', [id, day === undefined ? await today(who) : day, words, at ?? (await pairedAt(db, who))]);
const today = async (who: string) =>
  (await rows<{ day: string }>('select private.question_day(time_zone)::text as day from public.pair_members where user_id = $1', [who]))[0]!.day;
const dayBefore = (day: string) => new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);
const takeBack = (who: string, id: string) => ask<{ ok: boolean }>(who, 'take_back_answer', [id]);
const book = async (who: string, before: string | null = null) => {
  const result = await ask<{ data: { entries: Memory[]; next: string | null } }>(who, 'get_scrapbook', ['UTC', before]);
  return result.data.entries.filter((one) => one.kind === 'question');
};
let realDay: string;
/** Moves only the clock that decides which question it is. */
const clock = (now: string) => db.exec(realDay.replace('now()', `('${now}'::timestamptz)`));
const words = () =>
  rows<{ words: string }>("select private.push_words(user_id, array_agg(id)) ->> 'body' as words from public.pushes where due_at <= now() group by user_id");

beforeAll(async () => {
  db = await openDb();
  realDay = (await rows<{ s: string }>("select pg_get_functiondef('private.question_day'::regproc) as s"))[0]!.s;
});
afterAll(() => db.close());
beforeEach(async () => {
  await db.exec('delete from auth.users; delete from public.pushes; delete from public.questions where id > 150');
  await db.exec(realDay);
  [ada, tolu, zoe] = [await signUp(db, 'Ada'), await signUp(db, 'Tolu'), await signUp(db, 'Zoe')];
  await pairUp(db, ada, tolu);
});

describe('the question of the day', () => {
  it('no function of any kind gives a word of the other answer before one\'s own', async () => {
    const day = await today(ada);
    const [now, before] = [randomUUID(), randomUUID()];
    pageOf(await answer(tolu, 'SECRET today', day, now));
    pageOf(await answer(tolu, 'SECRET yesterday', dayBefore(day), before));
    const at = await pairedAt(db, ada);
    const functions = await rows<{ name: string; types: string[] }>(`
      select proname as name, array(select t::regtype::text from unnest(proargtypes) t) as types
      from pg_proc where pronamespace = 'public'::regnamespace and proname not in ('delete_account', 'unpair') order by proname`);
    expect(functions).toHaveLength(48);
    const days = [day, dayBefore(day), '2030-01-01', null];
    for (const { name, types } of functions) {
      for (const id of [now, before, null]) {
        for (const date of types.includes('date') ? days : [null]) {
          for (const paired of [at, '2020-01-01T00:00Z']) {
            const values: Record<string, unknown> = { uuid: id, date, 'timestamp with time zone': paired, integer: 1, smallint: 1, boolean: true, 'double precision': 1, jsonb: '[[0,1,2]]', text: 'question' };
            const args = types.map((type) => values[type]);
            const said = JSON.stringify(await ask(ada, name, args, types)) + JSON.stringify(await stateOf(ada));
            expect([name, said.includes('SECRET')]).toEqual([name, false]);
          }
        }
      }
    }
    await db.exec('update public.pushes set due_at = now()');
    expect(JSON.stringify(await words())).not.toContain('SECRET');
    expect(JSON.stringify(await ask(zoe, 'get_questions'))).not.toContain('SECRET');

    // Only the day she answers.
    const page = pageOf(await answer(ada, 'mine', dayBefore(day)));
    expect([page.today.theirs, page.today.they_answered, page.yesterday!.theirs]).toEqual([null, true, { words: 'SECRET yesterday' }]);
    // Taking hers back keeps what she has seen, and gives no second try.
    await takeBack(ada, page.yesterday!.mine!.id);
    expect((await read(ada)).yesterday!.mine!.words).toBeNull();
    expect(await answer(ada, 'again', dayBefore(day))).toEqual(failure('changed'));
    expect((await read(ada)).today.theirs).toBeNull();
    expect(await book(ada)).toEqual([]);
  });

  it('refuses what it should, and a retry changes nothing', async () => {
    for (const who of [null, randomUUID()]) {
      for (const [name, args] of [['get_questions', []], ['answer_question', [null, null, 'x', null]], ['take_back_answer', [null]], ['get_scrapbook', ['UTC', null]], ['save_since', ['x', null, null, null]], ['remove_since', [null]]] as const) {
        expect([name, await ask(who, name, [...args])]).toEqual([name, failure('not_signed_in')]);
      }
    }
    expect(await ask(zoe, 'get_questions')).toEqual(failure('not_paired'));
    expect(await ask(zoe, 'answer_question', [randomUUID(), null, 'x', null])).toEqual(failure('not_paired'));
    const day = await today(ada);
    for (const empty of [null, '', ' \n ']) expect(await answer(ada, empty)).toEqual(failure('text_missing'));
    for (const long of ['x'.repeat(81), 'x'.repeat(100_000)]) expect(await answer(ada, long)).toEqual(failure('answer_too_long'));
    for (const odd of [dayBefore(dayBefore(day)), '2030-01-01', null, 'infinity']) expect(await answer(ada, 'x', odd)).toEqual(failure('question_over'));
    expect(await answer(ada, 'x', day, null)).toEqual(failure('changed'));
    expect(await answer(ada, 'x', day, randomUUID(), '2020-01-01T00:00Z')).toEqual(failure('changed'));
    const id = randomUUID();
    const first = await answer(ada, `${'🌻'.repeat(80)}`, day, id);
    expect(await answer(ada, 'other', day, id)).toEqual(first);
    expect(await answer(ada, 'other', day)).toEqual(failure('changed'));
    expect(await answer(tolu, 'x', day, id)).toEqual(failure('changed'));
  });

  it('tells each what is to do, and nothing about what was taken back', async () => {
    const todo = async () => [(await stateOf(ada))?.todo ?? null, (await stateOf(tolu))?.todo ?? null];
    expect(await stateOf(ada)).toEqual(await stateOf(tolu));
    expect(await todo()).toEqual(['answer', 'answer']);
    const mine = pageOf(await answer(ada, 'hi')).today.mine!.id;
    expect(await todo()).toEqual([null, 'answer']);
    expect((await stateOf(tolu))!.they_answered).toBe(true);
    const theirs = pageOf(await answer(tolu, 'hey')).today.mine!.id;
    expect(await todo()).toEqual(['read', null]);
    expect((await read(ada)).today.theirs).toEqual({ words: 'hey' });
    expect(await todo()).toEqual([null, null]);
    expect((await takeBack(tolu, mine)).ok).toBe(true);
    expect((await read(ada)).today.mine!.words).toBe('hi');
    await takeBack(tolu, theirs);
    expect((await read(ada)).today).toMatchObject({ they_answered: true, theirs: { words: null } });
    await rows('update public.answers set read_at = null');
    expect(await todo()).toEqual([null, 'read']);
  });

  it.each([
    ['America/Chicago', '2026-06-10T08:59:59Z', '2026-06-09'], ['America/Chicago', '2026-06-10T09:00Z', '2026-06-10'],
    ['Africa/Lagos', '2026-06-10T02:59:59Z', '2026-06-09'], ['Africa/Lagos', '2026-06-10T03:00Z', '2026-06-10'],
    [null, '2026-06-10T03:59Z', '2026-06-09'], [null, '2026-06-10T04:00Z', '2026-06-10'],
    // The clocks change at 2 in the morning, so 4 o'clock comes an hour sooner or later.
    ['America/Chicago', '2026-03-08T08:59Z', '2026-03-07'], ['America/Chicago', '2026-03-08T09:00Z', '2026-03-08'],
    ['America/Chicago', '2026-11-01T09:59Z', '2026-10-31'], ['America/Chicago', '2026-11-01T10:00Z', '2026-11-01'],
  ])('in %s at %s it is %s', async (zone, now, day) => {
    await clock(now);
    expect(await rows('select private.question_day($1)::text as day', [zone])).toEqual([{ day }]);
  });

  it('is the same one for both, though Lagos gets it first, and is open another day', async () => {
    dataOf(await saveTimeZone(db, ada, 'America/Chicago'));
    dataOf(await saveTimeZone(db, tolu, 'Africa/Lagos'));
    await clock('2026-06-10T05:00Z');
    const early = (await read(tolu)).today;
    expect([early.day, (await read(ada)).today.day]).toEqual(['2026-06-10', '2026-06-09']);
    pageOf(await answer(tolu, 'from Lagos'));
    // Nothing of it for Ada yet, not even that it was answered.
    expect((await stateOf(ada))!.they_answered).toBe(false);
    await clock('2026-06-10T10:00Z');
    expect((await read(ada)).today).toEqual({ ...early, mine: null, they_answered: true, theirs: null });
    // A day later for both, it is yesterday's, and can still be answered.
    await clock('2026-06-11T10:00Z');
    const page = await read(ada);
    expect([page.today.day, page.yesterday]).toEqual(['2026-06-11', { ...early, mine: null, they_answered: true, theirs: null }]);
    pageOf(await answer(ada, 'late', '2026-06-10'));
    expect((await stateOf(tolu))).toMatchObject({ day: '2026-06-10', todo: 'read' });
    await clock('2026-06-12T10:00Z');
    expect((await read(ada)).yesterday).toBeNull();
    expect(await answer(ada, 'x', '2026-06-10')).toEqual(failure('question_over'));
  });

  it('comes back only after all were asked, also with new ones added', async () => {
    const [{ pair }] = (await rows<{ pair: string }>('select id as pair from public.pairs')) as [{ pair: string }];
    const ask150 = async (from: number, count: number) =>
      (await rows<{ q: number }>('select private.question_for($1, (now() at time zone \'UTC\')::date + i) as q from generate_series($2::int, $3::int) i order by i', [pair, from, from + count - 1])).map(({ q }) => q);
    const first = await ask150(0, 150);
    expect(new Set(first).size).toBe(150);
    expect((await ask150(150, 5))).toEqual(first.slice(0, 5));
    // Ten more on day 201. Nothing until then changes, and they come before anything comes back again.
    const before = await ask150(-1, 204);
    await rows("insert into public.questions (id, added_on, words) select i, (now() at time zone 'UTC')::date + 201, 'New ' || i from generate_series(151, 160) i");
    expect(await ask150(-1, 204)).toEqual(before);
    expect((await ask150(203, 10)).sort()).toEqual(Array.from({ length: 10 }, (_, i) => 151 + i));
    const around = await ask150(203, 160);
    expect(new Set(around).size).toBe(160);
    expect(around.slice(10)).toEqual([...first.slice(53), ...first.slice(0, 53)]);
    expect(await ask150(363, 160)).toEqual(around);
    // And two more batches on the same day later.
    await rows("insert into public.questions (id, added_on, words) select i, (now() at time zone 'UTC')::date + 400, 'Newer ' || i from generate_series(161, 163) i");
    expect(await ask150(203, 199)).toEqual([...around, ...around].slice(0, 199));
    expect((await ask150(402, 3)).sort()).toEqual([161, 162, 163]);
    await unpair(db, ada);
    await pairUp(db, ada, zoe);
    const [other] = await rows<{ pair: string }>('select id as pair from public.pairs where ended_at is null');
    const theirs = (await rows<{ q: number }>('select private.question_for($1, (now() at time zone \'UTC\')::date + i) as q from generate_series(0, 9) i order by i', [other!.pair])).map(({ q }) => q);
    expect(theirs).not.toEqual(first.slice(0, 10));
  });

  it.each([0, 149, 150, 201])('new ones added in the middle of day %i change no question anyone may have seen', async (age) => {
    await rows("update public.pairs set created_at = created_at - $1 * interval '1 day'", [age]);
    dataOf(await saveTimeZone(db, ada, 'Pacific/Kiritimati'));
    dataOf(await saveTimeZone(db, tolu, 'Pacific/Pago_Pago'));
    const all = async () =>
      rows(`select d, private.question_for(p.id, (now() at time zone 'UTC')::date + d) as q from public.pairs p, generate_series(-3, 1) d`);
    const before = [await all(), await stateOf(ada), await stateOf(tolu)];
    await rows("insert into public.questions (id, words) select i, 'New ' || i from generate_series(151, 160) i");
    expect([await all(), await stateOf(ada), await stateOf(tolu)]).toEqual(before);
  });

  it('ends with the pair: everyone keeps their own, also the same two again', async () => {
    pageOf(await answer(ada, 'from ada'));
    pageOf(await answer(tolu, 'from tolu'));
    expect(await book(ada)).toEqual([expect.objectContaining({ my_words: 'from ada', their_words: 'from tolu', shared: true, mine: true })]);
    // An older app would not understand them.
    expect(JSON.stringify(await getMemories(db, ada))).not.toContain('from ada');
    await unpair(db, tolu);
    for (const again of [false, true]) {
      if (again) await pairUp(db, ada, tolu);
      expect(await book(ada)).toEqual([expect.objectContaining({ my_words: 'from ada', their_words: null, shared: false })]);
      if (again) expect((await read(ada)).today).toMatchObject({ mine: null, they_answered: false, theirs: null });
    }
    await rows('delete from auth.users where id = $1', [ada]);
    expect(await rows('select words from public.answers')).toEqual([{ words: 'from tolu' }]);
  });

  it('only whole days are in Memories, and none twice', async () => {
    await rows(`insert into public.answers (id, user_id, pair_id, day, question_id, words, created_at)
      select gen_random_uuid(), u.id, p.id, current_date - i, i, 'a' || i, now() - i * interval '1 day'
      from generate_series(1, 60) i, public.pairs p, unnest(array[$1::uuid, $2]) u (id)`, [ada, tolu]);
    await rows("insert into public.moods (client_id, user_id, pair_id, emoji, created_at) select gen_random_uuid(), $1, p.id, '🔥', now() - i * interval '1 day' from generate_series(1, 60) i, public.pairs p", [ada]).catch(() => undefined);
    const seen: string[] = [];
    let before: string | null = null;
    do {
      const { data }: { data: { entries: Memory[]; next: string | null } } = await ask(ada, 'get_scrapbook', ['UTC', before]);
      seen.push(...data.entries.filter((one) => one.kind === 'question').map((one) => one.id));
      before = data.next;
    } while (before);
    expect([seen.length, new Set(seen).size]).toEqual([60, 60]);
  });

  it('a notification says only that, unless it was read or taken back', async () => {
    const id = pageOf(await answer(ada, 'SECRET')).today.mine!.id;
    await db.exec('update public.pushes set due_at = now()');
    expect(await words()).toEqual([{ words: 'Answered the question of the day' }]);
    await takeBack(ada, id);
    expect(await words()).toEqual([{ words: null }]);
  });
});

it('no notification comes before that question is there', async () => {
  dataOf(await saveTimeZone(db, tolu, 'Pacific/Kiritimati'));
  dataOf(await saveTimeZone(db, ada, 'Pacific/Pago_Pago'));
  pageOf(await answer(tolu, 'early'));
  expect(await rows(`select p.due_at > now() and p.due_at = (a.day + time '08:00') at time zone 'Pacific/Pago_Pago' as is_later
    from public.pushes p join public.answers a on a.id = p.item_id where p.user_id = $1`, [ada])).toEqual([{ is_later: true }]);
  // Where it is there already, at once.
  pageOf(await answer(ada, 'me too'));
  expect(await rows('select due_at <= now() as is_now from public.pushes where user_id = $1', [tolu])).toEqual([{ is_now: true }]);
});

it('a notification that waits for 8 is not sent once it was read or taken back', async () => {
  dataOf(await saveTimeZone(db, tolu, 'Pacific/Kiritimati'));
  dataOf(await saveTimeZone(db, ada, 'Pacific/Pago_Pago'));
  const { id } = pageOf(await answer(tolu, 'early')).today.mine!;
  await takeBack(tolu, id);
  await db.exec('update public.pushes set due_at = now()');
  expect(await words()).toEqual([{ words: null }]);
});

describe('the days together', () => {
  const since = async (who: string, text: string | null, day: string | null, seen: string | null = null, at?: string) =>
    ask<PairingResult>(who, 'save_since', [text, day, seen, at ?? (await pairedAt(db, who))]);
  const now = async (who: string) => dataOf(await getMyStatus(db, who)).pair!.home.since;
  const far = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

  it('are one day for both, changed by either, and gone after an unpair', async () => {
    dataOf(await since(ada, ' we  met ', '2019-05-04'));
    const first = (await now(tolu))!;
    expect(first).toMatchObject({ words: 'we met', day: '2019-05-04' });
    expect((await since(ada, 'we met', '2019-05-04')).ok).toBe(true);
    expect(await since(tolu, 'we talked', '2018-01-01')).toEqual(failure('changed'));
    dataOf(await since(tolu, 'we talked', '2018-01-01', first.changed_at));
    expect(await ask(ada, 'remove_since', [first.changed_at])).toEqual(failure('changed'));
    const second = (await now(ada))!;
    expect(second.words).toBe('we talked');
    await unpair(db, ada);
    await pairUp(db, ada, tolu);
    expect(await now(ada)).toBeNull();
    dataOf(await since(ada, 'x', far(0)));
    dataOf(await ask<PairingResult>(tolu, 'remove_since', [(await now(tolu))!.changed_at]));
    expect(await now(ada)).toBeNull();
  });

  it('are refused when odd', async () => {
    for (const day of [null, far(3), '1899-12-31', 'infinity', '-infinity']) expect(await since(ada, 'x', day)).toEqual(failure('day_not_past'));
    expect(await since(ada, ' ', '2020-01-01')).toEqual(failure('text_missing'));
    expect(await since(ada, 'x'.repeat(25), '2020-01-01')).toEqual(failure('countdown_too_long'));
    expect(await since(ada, 'x', '2020-01-01', null, '2020-01-01T00:00Z')).toEqual(failure('changed'));
    expect(await now(ada)).toBeNull();
  });
});

describe('doodles', () => {
  const LINE = [[0, 1, 2, 30, 40], [1, 1000, 600]];
  const send = async (who: string, text: string | null, doodle: unknown, { opensAt = null as string | null, quote = false } = {}) =>
    ask<Awaited<ReturnType<typeof getNotes>>>(who, 'send_note', [randomUUID(), text, quote, null, opensAt, await pairedAt(db, who), doodle === undefined ? null : JSON.stringify(doodle)], ['uuid', 'text', 'boolean', 'text', 'timestamptz', 'timestamptz', 'jsonb']);
  const newest = async (who: string) => notesOf(await getNotes(db, who)).notes[0] as Note;

  it('come alone or with words, and an older app gets a line', async () => {
    notesOf(await send(ada, null, LINE));
    expect(await newest(tolu)).toMatchObject({ has_words: false, doodle: LINE, words: '(a doodle, update Proxima to see it)' });
    notesOf(await send(ada, 'look', LINE));
    expect(await newest(tolu)).toMatchObject({ has_words: true, doodle: LINE, words: 'look' });
    notesOf(await send(ada, 'plain', undefined));
    expect(await newest(tolu)).toMatchObject({ has_words: true, doodle: null });
    const at = await pairedAt(db, ada);
    notesOf(await addNote(db, ada, 'old', { pairedAt: at }));
    notesOf(await sealNote(db, ada, 'old sealed', new Date(Date.now() + 3_600_000).toISOString(), { pairedAt: at }));
    for (const [text, doodle, quote] of [[null, undefined, false], [null, null, false], [null, LINE, true]] as const) {
      expect(await send(ada, text, doodle, { quote })).toEqual(failure('text_missing'));
    }
  });

  it.each<[string, unknown]>([
    ['nothing', []], ['an object', { a: 1 }], ['a word', 'x'], ['a number', 3], ['an empty stroke', [[]]], ['only a color', [[0]]],
    ['half a point', [[0, 1]]], ['half a point more', [[0, 1, 2, 3]]], ['another color', [[2, 1, 2]]], ['too far right', [[0, 1001, 2]]],
    ['too far down', [[0, 1, 601]]], ['below zero', [[0, -1, 2]]], ['a fraction', [[0, 1.5, 2]]], ['a power', [[0, 1e300, 2]]], ['a text in it', [[0, '1', 2]]],
    ['null in it', [[0, null, 2]]], ['a list in it', [[0, [1], 2]]], ['41 strokes', Array(41).fill([0, 1, 2])], ['1001 points', [[0, ...Array(2002).fill(1)]]],
    ['huge', [[0, ...Array(60_000).fill(1)]]],
  ])('are refused with %s', async (_, doodle) => {
    expect(await send(ada, 'words', doodle)).toEqual(failure('doodle_invalid'));
  });

  it('may be as large as 40 strokes and 1000 points, 20 times a day', async () => {
    const large = Array.from({ length: 40 }, () => [1, ...Array.from({ length: 25 }, () => [1000, 600]).flat()]);
    notesOf(await send(ada, null, large));
    expect((await newest(ada)).doodle).toEqual(large);
    for (let i = 0; i < 19; i += 1) notesOf(await send(ada, null, LINE));
    expect(await send(ada, null, LINE)).toEqual(failure('daily_limit'));
    notesOf(await send(ada, 'words', undefined));
  });

  it('in an envelope tell nothing until it is opened, and are gone when deleted', async () => {
    notesOf(await send(ada, null, LINE, { opensAt: new Date(Date.now() + 3_600_000).toISOString() }));
    const mine = await newest(ada);
    expect(mine).toMatchObject({ doodle: LINE, waiting: true });
    expect(notesOf(await getNotes(db, tolu)).notes).toEqual([{ kind: 'envelope', id: mine.id, opens_at: expect.any(String) }]);
    await rows('update public.notes set opens_at = now()');
    expect(notesOf(await getNotes(db, tolu)).ready[0]).toMatchObject({ doodle: LINE, has_words: false });
    notesOf(await openNote(db, tolu, mine.id));
    expect(await newest(tolu)).toMatchObject({ doodle: LINE });
    notesOf(await deleteNote(db, ada, mine.id));
    expect(await rows('select words, doodle from public.notes')).toEqual([{ words: null, doodle: null }]);
  });
});
