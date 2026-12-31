import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PGlite } from '@electric-sql/pglite';

import { NOTIFICATION_PAGES } from '../../src/types/nudges';
import { NEEDED_DATABASE_LEVEL, type DatabaseErrorCode, type PairingResult } from '../../src/types/pairing';
import {
  addList,
  addListGoal,
  addNote,
  addTodo,
  addWeekTodo,
  answerSuggestion,
  changeGoal,
  count,
  dataOf,
  deleteMemory,
  deleteNote,
  findTodo,
  getGoals,
  getMyStatus,
  getNotes,
  goalsOf,
  moveTodo,
  notesOf,
  openDb,
  openNote,
  pairedAt,
  pairUp,
  removePhone,
  runAs,
  savePhone,
  saveTimeZone,
  sealNote,
  seeNudges,
  sendNudge,
  sendPicture,
  setMood,
  signUp,
  suggestWeekTodo,
  unpair,
} from './db';

const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?[+-]\d\d:\d\d$/;
const failure = (error: DatabaseErrorCode) => ({ ok: false, error });
const NONE = { sent: { thinking: null, did_it: null }, got: [] };

// Starting the database can take more than the usual 5 seconds on a busy machine.
jest.setTimeout(60_000);

type Message = {
  to: string; title: string; body: string; channelId: string; ttl: number; priority: string; sound: string;
  data: { to: string };
};
type Request = { id: number; url: string; body: Message[] };

let db: PGlite;
let ada: string;
let tolu: string;
let zoe: string;
const sessions = new Map<string, string>();

beforeAll(async () => {
  db = await openDb();
});
afterAll(async () => {
  await db.close();
});
const TABLES = ['nudges', 'phones', 'pushes', 'push_times', 'push_requests', 'push_tickets', 'push_problems'];
beforeEach(async () => {
  await db.exec(`delete from auth.users; delete from storage.objects; ${TABLES.map((table) => `delete from public.${table};`).join('')}
    delete from net.http_request_queue; delete from net._http_response;`);
  [ada, tolu, zoe] = [await signUp(db, 'Ada'), await signUp(db, 'Tolu'), await signUp(db, 'Zoe')];
  for (const id of [ada, tolu, zoe]) await signIn(id);
});

const rows = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
const signIn = async (who: string) => {
  const [session] = await rows<{ id: string }>('insert into auth.sessions (user_id) values ($1) returning id', [who]);
  sessions.set(who, session!.id);
  return session!.id;
};
const token = (name: string) => `ExponentPushToken[${name.padEnd(22, 'x')}]`;
const phone = async (who: string, name: string) => savePhone(db, who, sessions.get(who)!, token(name));
/** A zone where it is this hour now. */
const zoneAt = (hour: number) => {
  const ahead = ((hour - new Date().getUTCHours() + 36) % 24) - 12;
  return `Etc/GMT${ahead > 0 ? `-${ahead}` : `+${-ahead}`}`;
};
/** Pairs Ada and Tolu at noon, each with a phone. */
const together = async () => {
  await pairUp(db, ada, tolu);
  for (const who of [ada, tolu]) dataOf(await saveTimeZone(db, who, zoneAt(12)));
  dataOf(await phone(ada, 'ada'));
  dataOf(await phone(tolu, 'tolu'));
};
const nudge = async (who: string, kind = 'thinking', id = randomUUID()) =>
  sendNudge(db, who, kind, dataOf(await getMyStatus(db, who)).pair?.paired_at ?? null, id);
const nudges = async (who: string) => dataOf(await getMyStatus(db, who)).pair!.nudges;
/** One minute of the sender. Returns what it asked of Expo. */
const tick = async (): Promise<Request[]> => {
  const [last] = await rows<{ id: number }>('select coalesce(max(id), 0) as id from net.http_request_queue');
  await db.exec('select private.send_pushes()');
  return rows<Request>('select id, url, body from net.http_request_queue where id > $1 order by id', [last!.id]);
};
const bodies = async () => (await tick()).flatMap(({ body }) => body.map((message) => message.body));
const answer = (id: number, content: unknown, status: number | null = 200) =>
  db.query('insert into net._http_response (id, status_code, content, timed_out) values ($1, $2, $3, $4)', [
    id, status, typeof content === 'string' ? content : JSON.stringify(content), status === null,
  ]);
const hourPasses = () => db.exec("update public.push_times set pushed_at = pushed_at - interval '61 minutes'");
const problems = async () => (await rows<{ code: string }>('select code from public.push_problems order by code')).map(({ code }) => code);
const waiting = () => count(db, 'public.pushes');
const note = async (who: string, words = 'SECRET') => {
  const id = randomUUID();
  notesOf(await addNote(db, who, words, { id, pairedAt: await pairedAt(db, who) }));
  return id;
};
const soon = () => new Date(Date.now() + 3_600_000).toISOString();
const seal = async (who: string) => {
  const id = randomUUID();
  notesOf(await sealNote(db, who, 'SECRET', soon(), { id, quote: true, saidBy: 'SECRET', pairedAt: await pairedAt(db, who) }));
  return id;
};
const opens = async (id: string) => {
  await db.query('update public.notes set opens_at = now() where id = $1', [id]);
  await db.query('update public.pushes set due_at = now() where item_id = $1', [id]);
};
const idea = async (who: string) => {
  const id = randomUUID();
  goalsOf(await suggestWeekTodo(db, who, 'SECRET', null, await pairedAt(db, who), id));
  return id;
};
const said = async (who: string) => {
  const id = randomUUID();
  goalsOf(await addWeekTodo(db, who, 'SECRET', null, await pairedAt(db, who), id));
  goalsOf(await moveTodo(db, who, id, 'did_it'));
  return id;
};

describe('nudges', () => {
  it('are refused when signed out, solo, stale or odd', async () => {
    for (const id of [null, randomUUID()]) {
      for (const result of [await sendNudge(db, id, 'thinking', null), await seeNudges(db, id, soon()), await savePhone(db, id, randomUUID(), token('x')), await removePhone(db, id, 'x')]) {
        expect(result).toEqual(failure('not_signed_in'));
      }
    }
    expect(await nudge(ada)).toEqual(failure('not_paired'));
    expect((await seeNudges(db, ada, soon())).ok).toBe(true);
    await pairUp(db, ada, tolu);
    const old = await pairedAt(db, ada);
    for (const kind of [null, '', 'boo']) expect(await sendNudge(db, ada, kind, old)).toEqual(failure('changed'));
    expect(await sendNudge(db, ada, 'thinking', old, null)).toEqual(failure('changed'));
    for (const at of [null, '2020-01-01T00:00Z']) expect(await sendNudge(db, ada, 'thinking', at)).toEqual(failure('changed'));
    await unpair(db, ada);
    await pairUp(db, ada, zoe);
    expect(await sendNudge(db, ada, 'thinking', old)).toEqual(failure('changed'));
    expect(await count(db, 'public.nudges')).toBe(0);
  });

  it('can be sent again after a minute, each kind apart, seen or not', async () => {
    await pairUp(db, ada, tolu);
    expect(await nudges(ada)).toEqual(NONE);
    const id = randomUUID();
    const first = await nudge(ada, 'thinking', id);
    expect(dataOf(first).pair!.nudges).toEqual({ sent: { thinking: expect.stringMatching(ISO_TIME), did_it: null }, got: [] });
    expect(await nudge(ada, 'thinking', id)).toEqual(first);
    expect(await nudge(tolu, 'thinking', id)).toEqual(failure('changed'));
    expect(await nudge(ada)).toEqual(failure('nudge_limit'));
    expect((await nudge(ada, 'did_it')).ok).toBe(true);
    expect((await nudge(tolu)).ok).toBe(true);
    const before = await getMyStatus(db, ada);
    // The other person looks: nothing the sender gets changes, now or by trying.
    dataOf(await seeNudges(db, tolu, soon()));
    expect((await nudges(tolu)).got).toEqual([]);
    expect(await getMyStatus(db, ada)).toEqual(before);
    expect(await nudge(ada)).toEqual(failure('nudge_limit'));
    const age = (time: string) => db.query('update public.nudges set created_at = now() - $1::interval', [time]);
    await age('59 seconds');
    expect(await nudge(ada)).toEqual(failure('nudge_limit'));
    await age('1 minute');
    expect((await nudges(ada)).sent).toEqual(NONE.sent);
    expect((await nudge(ada)).ok).toBe(true);
  });

  it('are 100 in 24 hours at most, both kinds and all pairs together', async () => {
    const fill = (who: string, pair: string, number: number, age: string) =>
      db.query(
        `insert into public.nudges (id, user_id, pair_id, kind, created_at, seen_at)
         select gen_random_uuid(), $1, ${pair}, case when i % 2 = 0 then 'thinking' else 'did_it' end, now() - $3::interval, now()
         from generate_series(1, $2::int) i`,
        [who, number, age],
      );
    const now = "(select pair_id from public.pair_members where user_id = $1)";
    await pairUp(db, ada, zoe);
    await fill(ada, now, 60, '23 hours 59 minutes');
    await unpair(db, ada);
    await pairUp(db, ada, tolu);
    await fill(ada, now, 39, '2 hours');
    // The sender's cleaning keeps what still counts.
    await tick();
    const id = randomUUID();
    expect((await nudge(ada, 'thinking', id)).ok).toBe(true);
    expect(await nudge(ada, 'did_it')).toEqual(failure('nudge_limit'));
    expect((await nudge(ada, 'thinking', id)).ok).toBe(true);
    // The button does not tell of it, and the other person has their own.
    expect((await nudges(ada)).sent.did_it).toBeNull();
    expect((await nudge(tolu)).ok).toBe(true);
    await db.exec("update public.nudges set created_at = now() - interval '24 hours' where created_at < now() - interval '23 hours'");
    expect((await nudge(ada, 'did_it')).ok).toBe(true);
  });

  it('show the newest of each kind for a day, until what was on the screen is seen', async () => {
    await pairUp(db, ada, tolu);
    await nudge(ada);
    await db.exec("update public.nudges set created_at = created_at - interval '1 minute'");
    await nudge(ada);
    await nudge(ada, 'did_it');
    const { got } = await nudges(tolu);
    expect(got.map(({ kind }) => kind)).toEqual(['did_it', 'thinking']);
    for (const until of [null, '2020-01-01T00:00Z']) dataOf(await seeNudges(db, tolu, until));
    // Neither the sender nor a third person can mark it.
    for (const who of [ada, zoe]) expect((await seeNudges(db, who, soon())).ok).toBe(true);
    expect((await nudges(tolu)).got).toEqual(got);
    expect(dataOf(await seeNudges(db, tolu, got[1]!.sent_at)).pair!.nudges.got).toEqual([got[0]]);
    await db.exec("update public.nudges set created_at = created_at - interval '1 day'");
    expect((await nudges(tolu)).got).toEqual([]);
    await db.exec("update public.nudges set created_at = created_at - interval '1 day'");
    await tick();
    expect(await count(db, 'public.nudges')).toBe(0);
  });

  it('are hidden at once by an unpair, also from the same person paired again', async () => {
    await pairUp(db, ada, tolu);
    await nudge(ada);
    await unpair(db, tolu);
    for (const next of [zoe, tolu]) {
      await pairUp(db, ada, next);
      for (const who of [ada, next]) expect(await nudges(who)).toEqual(NONE);
      await unpair(db, ada);
    }
  });
});

it('no answer of any function has a token, a sign-in, whether a nudge was seen, or what waits', async () => {
  await together();
  await nudge(ada);
  dataOf(await seeNudges(db, tolu, soon()));
  await note(ada, 'hello');
  const functions = await rows<{ name: string; types: string[] }>(`
    select proname as name, array(select t::regtype::text from unnest(proargtypes) t) as types
    from pg_proc where pronamespace = 'public'::regnamespace order by proname in ('remove_phone', 'unpair'), proname = 'unpair', proname`);
  expect(functions).toHaveLength(42);
  const at = await pairedAt(db, ada);
  const values: Record<string, unknown> = {
    uuid: randomUUID(), integer: 1, boolean: true, date: null, 'timestamp with time zone': at, 'double precision': 1,
  };
  for (const { name, types } of functions) {
    const marks = types.map((type, i) => `$${i + 1}::${type}`).join(', ');
    const args = types.map((type) => (type === 'text' ? token('ada') : values[type]));
    const [result] = await runAs<{ r: unknown }>(db, 'authenticated', ada, `select public.${name}(${marks}) as r`, args);
    // What Ada typed herself may come back to her. Nobody else's phone, and no sign of what was seen.
    const text = JSON.stringify(result!.r);
    for (const secret of [token('tolu'), ...sessions.values(), 'seen', 'push', 'phones', 'waits']) {
      expect([name, secret, text.includes(secret)]).toEqual([name, secret, false]);
    }
  }
});

describe('phones', () => {
  it('are saved only by a real sign-in and with a real token', async () => {
    const saved = failure('phone_not_saved');
    for (const odd of [null, '', 'x', 'https://evil.example', token('a b'), `${token('x')}\n`, `ExponentPushToken[${'x'.repeat(101)}]`, 'x'.repeat(100_000)]) {
      expect(await savePhone(db, ada, sessions.get(ada)!, odd)).toEqual(saved);
    }
    for (const session of [null, '', 'x', randomUUID(), sessions.get(tolu)!]) expect(await savePhone(db, ada, session, token('x'))).toEqual(saved);
    expect((await savePhone(db, ada, sessions.get(ada)!, `ExpoPushToken[${'x'.repeat(10)}]`)).ok).toBe(true);
    expect(await count(db, 'public.phones')).toBe(1);
  });

  it('belong to whoever saved them last, five each', async () => {
    dataOf(await phone(ada, 'shared'));
    dataOf(await phone(tolu, 'shared'));
    dataOf(await removePhone(db, ada, token('shared')));
    expect(await rows('select user_id from public.phones')).toEqual([{ user_id: tolu }]);
    for (let i = 1; i <= 6; i += 1) dataOf(await phone(ada, `ada${i}`));
    const left = await rows<{ token: string }>('select token from public.phones where user_id = $1 order by token', [ada]);
    expect(left.map((row) => row.token)).toEqual([2, 3, 4, 5, 6].map((i) => token(`ada${i}`)));
    dataOf(await removePhone(db, ada, token('ada2')));
    expect(await count(db, 'public.phones where user_id = $1', [ada])).toBe(4);
  });

  it.each(['the app signs out', 'the sign-in ends elsewhere', 'the account is deleted'])('get nothing more when %s', async (how) => {
    await together();
    await nudge(ada);
    if (how === 'the app signs out') dataOf(await removePhone(db, tolu, token('tolu')));
    else if (how === 'the sign-in ends elsewhere') await db.query('delete from auth.sessions where user_id = $1', [tolu]);
    else await db.query('delete from auth.users where id = $1', [tolu]);
    expect(await tick()).toEqual([]);
    expect(await count(db, 'public.phones where user_id = $1', [tolu])).toBe(0);
    expect(await waiting()).toBe(0);
  });

  it('of another account never get what was for the one before', async () => {
    await together();
    await nudge(ada);
    dataOf(await phone(zoe, 'tolu'));
    expect(await tick()).toEqual([]);
  });
});

describe('what a notification says', () => {
  it('is a name and fixed words, with its page and channel, for each thing alone', async () => {
    await together();
    const cases: [() => Promise<unknown>, string, keyof typeof NOTIFICATION_PAGES, string][] = [
      [() => nudge(ada), '💭 Thinking of you', 'them', 'nudges'],
      [() => nudge(ada, 'did_it'), '👀 Did you do it?', 'them', 'nudges'],
      [() => note(ada), 'A new note', 'notes', 'news'],
      [async () => opens(await seal(ada)), 'An envelope to open', 'notes', 'news'],
      [() => said(ada), 'A to-do to check off', 'goals', 'news'],
      [() => idea(ada), 'A to-do for you?', 'goals', 'news'],
      [() => sendPicture(db, ada, 'SECRET'), 'A new picture', 'them', 'news'],
    ];
    for (const [make, body, to, channelId] of cases) {
      await make();
      const requests = await tick();
      expect(requests).toEqual([
        {
          id: expect.any(Number),
          url: 'https://exp.host/--/api/v2/push/send',
          body: [{ to: token('tolu'), title: 'Ada', body, channelId, data: { to }, ttl: expect.any(Number), priority: 'high', sound: 'default' }],
        },
      ]);
      await answer(requests[0]!.id, { data: [{ status: 'ok', id: randomUUID() }] });
      await db.exec('delete from public.push_times');
      expect(await tick()).toEqual([]);
    }
    // A mood is never one.
    dataOf(await setMood(db, ada, '🔥', 'SECRET'));
    expect(await waiting()).toBe(0);
  });

  it('is one for several, which opens Home, and never has a word somebody typed', async () => {
    await together();
    for (let i = 0; i < 2; i += 1) {
      await note(ada);
      await opens(await seal(ada));
      await said(ada);
      await idea(ada);
      await sendPicture(db, ada, 'SECRET');
    }
    await nudge(ada);
    await nudge(ada, 'did_it');
    dataOf(await setMood(db, ada, '🔥', 'SECRET'));
    const requests = await tick();
    expect(requests).toHaveLength(1);
    expect(requests[0]!.body[0]).toMatchObject({
      body: '💭 Thinking of you · 👀 Did you do it? · 2 envelopes to open · 2 new notes · A new picture · 2 to-dos to check off · 2 to-dos for you?',
      channelId: 'nudges',
      data: { to: 'home' },
    });
    const all = JSON.stringify(await rows('select * from net.http_request_queue'));
    for (const secret of ['SECRET', ada, tolu, '@', '.jpg', ...sessions.values()]) expect(all).not.toContain(secret);
    // Nor do the tables of the sender hold any of it.
    for (const table of TABLES) expect(JSON.stringify(await rows(`select * from public.${table}`))).not.toContain('SECRET');
  });

  it('goes to each of a person\'s phones, never to the sender\'s, and apart for each person', async () => {
    await together();
    dataOf(await phone(tolu, 'tablet'));
    await nudge(ada);
    await nudge(tolu);
    const requests = await tick();
    expect(requests.map(({ body }) => body.map(({ to }) => to)).sort()).toEqual([[token('ada')], [token('tablet'), token('tolu')]]);
  });
});

describe('what is not news any more', () => {
  it.each<[string, () => Promise<unknown>]>([
    ['a nudge that was seen', async () => { await nudge(ada); await seeNudges(db, tolu, soon()); }],
    ['a note that was read', async () => { await note(ada); await getNotes(db, tolu); }],
    ['a note that was deleted', async () => deleteNote(db, ada, await note(ada))],
    ['an envelope that was opened', async () => { const id = await seal(ada); await opens(id); await openNote(db, tolu, id); }],
    ['an envelope that was deleted', async () => { const id = await seal(ada); await opens(id); await deleteNote(db, ada, id); }],
    ['an envelope that is still closed', () => seal(ada)],
    ['a suggestion that was answered', async () => answerSuggestion(db, tolu, await idea(ada), false)],
    ['an "I did it" that was taken back', async () => moveTodo(db, ada, await said(ada), 'take_back')],
    ['one that was checked off', async () => {
      const id = await said(ada);
      goalsOf(await moveTodo(db, tolu, id, 'check_off', { seen: findTodo(goalsOf(await getGoals(db, tolu)), id)!.said_at }));
    }],
    ['one in a goal that was reached', async () => {
      const [list, goal, todo] = [randomUUID(), randomUUID(), randomUUID()];
      goalsOf(await addList(db, ada, 'L', list));
      goalsOf(await addListGoal(db, ada, list, 'G', await pairedAt(db, ada), goal));
      goalsOf(await addTodo(db, ada, goal, 'T', null, todo));
      goalsOf(await moveTodo(db, ada, todo, 'did_it'));
      goalsOf(await changeGoal(db, ada, goal, 'finish'));
    }],
    ['a picture that was deleted', async () => deleteMemory(db, ada, 'picture', await sendPicture(db, ada))],
    ['anything after an unpair', async () => { await nudge(ada); await note(ada); await unpair(db, ada); }],
    ['anything for a new pair', async () => { await nudge(ada); await note(ada); await unpair(db, ada); await pairUp(db, ada, tolu); await saveTimeZone(db, tolu, zoneAt(12)); }],
    ['anything over a day old', async () => { await note(ada); await db.exec("update public.pushes set due_at = due_at - interval '25 hours'"); }],
  ])('%s sends nothing', async (_, make) => {
    await together();
    await make();
    expect(await tick()).toEqual([]);
  });

  it('leaves out only what is over', async () => {
    await together();
    await note(ada);
    const id = await note(ada);
    await nudge(ada);
    notesOf(await deleteNote(db, ada, id));
    expect(await bodies()).toEqual(['💭 Thinking of you · A new note']);
  });

  it('pairing, a picture made alone, and moving a to-do send nothing', async () => {
    await sendPicture(db, ada, 'solo');
    await together();
    expect(await waiting()).toBe(0);
  });
});

describe('how often', () => {
  it('a nudge comes at once and takes the rest along, everything else once an hour', async () => {
    await together();
    await note(ada);
    expect(await bodies()).toEqual(['A new note']);
    await note(ada);
    expect(await bodies()).toEqual([]);
    const id = randomUUID();
    await nudge(ada, 'thinking', id);
    expect(await bodies()).toEqual(['💭 Thinking of you · A new note']);
    await note(ada);
    expect(await bodies()).toEqual([]);
    // One that was looked at before it was sent does not open the way for the rest.
    await nudge(ada, 'did_it');
    dataOf(await seeNudges(db, tolu, soon()));
    expect(await bodies()).toEqual([]);
    await hourPasses();
    expect(await bodies()).toEqual(['A new note']);
  });

  it('many nudges waiting are one line in one notification', async () => {
    await together();
    dataOf(await saveTimeZone(db, tolu, zoneAt(23)));
    for (let i = 0; i < 20; i += 1) {
      for (const kind of i % 5 ? ['thinking'] : ['thinking', 'did_it']) dataOf(await nudge(ada, kind));
      await db.exec("update public.nudges set created_at = created_at - interval '1 minute'");
    }
    expect([await waiting(), (await nudges(tolu)).got.map(({ kind }) => kind).sort()]).toEqual([24, ['did_it', 'thinking']]);
    dataOf(await saveTimeZone(db, tolu, zoneAt(9)));
    expect(await bodies()).toEqual(['💭 Thinking of you · 👀 Did you do it?']);
    expect(await bodies()).toEqual([]);
  });

  it('nudges a minute apart each come, and open the way only for what waits with them', async () => {
    await together();
    for (let i = 0; i < 3; i += 1) {
      dataOf(await nudge(ada));
      if (i === 1) await note(ada);
      expect(await bodies()).toEqual([i === 1 ? '💭 Thinking of you · A new note' : '💭 Thinking of you']);
      await note(ada);
      await getNotes(db, tolu);
      expect(await bodies()).toEqual([]);
      await db.exec("update public.nudges set created_at = created_at - interval '1 minute'");
    }
    // After the last one, the rest waits its hour, and no longer.
    await note(ada);
    expect(await bodies()).toEqual([]);
    await hourPasses();
    expect(await bodies()).toEqual(['A new note']);
  });

  it('a chatty pair never holds up the others, also when more wait than go in a minute', async () => {
    await together();
    await nudge(ada);
    // 250 pairs more, each with a note waiting. The sender takes 200 people a minute.
    await db.exec(`
      insert into auth.users (email, raw_user_meta_data) select 'crowd' || i, '{"display_name": "C"}' from generate_series(1, 500) i;
      insert into auth.sessions (user_id) select id from auth.users where email like 'crowd%';
      insert into public.phones (token, user_id, session_id)
        select 'ExponentPushToken[' || replace(user_id::text, '-', '') || ']', user_id, id from auth.sessions
        where user_id in (select id from auth.users where email like 'crowd%');
      insert into public.pairs (user_a, user_b)
        select least(a.id, b.id), greatest(a.id, b.id) from generate_series(1, 499, 2) i
        join auth.users a on a.email = 'crowd' || i join auth.users b on b.email = 'crowd' || (i + 1);
      update public.pair_members set time_zone = '${zoneAt(12)}';
      insert into public.notes (id, user_id, pair_id, words)
        select gen_random_uuid(), user_a, id, 'x' from public.pairs where user_a in (select id from auth.users where email like 'crowd%')`);
    const minute = async () => {
      const said = await bodies();
      return [said.filter((words) => words === 'A new note').length, said.filter((words) => words !== 'A new note')];
    };
    expect(await minute()).toEqual([199, ['💭 Thinking of you']]);
    await db.exec("update public.nudges set created_at = created_at - interval '1 minute'");
    dataOf(await nudge(ada));
    expect(await minute()).toEqual([51, ['💭 Thinking of you']]);
    expect(await minute()).toEqual([0, []]);
  });

  it('counts a whole evening as one in the morning', async () => {
    await together();
    dataOf(await saveTimeZone(db, tolu, zoneAt(23)));
    for (let i = 0; i < 5; i += 1) await note(ada);
    await nudge(ada);
    expect(await tick()).toEqual([]);
    dataOf(await saveTimeZone(db, tolu, zoneAt(9)));
    expect(await bodies()).toEqual(['💭 Thinking of you · 5 new notes']);
  });

  it('someone without a phone never gets old ones later', async () => {
    await together();
    dataOf(await removePhone(db, tolu, token('tolu')));
    await note(ada);
    expect(await tick()).toEqual([]);
    dataOf(await phone(tolu, 'tolu'));
    expect(await tick()).toEqual([]);
  });
});

describe('quiet hours', () => {
  const definition = async (name: string) =>
    (await rows<{ source: string }>('select pg_get_functiondef($1::regproc) as source', [`private.${name}`]))[0]!.source;

  it.each([
    ['UTC', '2026-06-10T07:59:59Z', true], ['UTC', '2026-06-10T08:00Z', false],
    ['UTC', '2026-06-10T21:59:59Z', false], ['UTC', '2026-06-10T22:00Z', true],
    [null, '2026-06-10T07:59Z', true], [null, '2026-06-10T08:00Z', false],
    // Chicago's 8 AM moves by an hour with the clocks. Lagos stays an hour ahead of UTC.
    ['America/Chicago', '2026-03-07T13:59Z', true], ['America/Chicago', '2026-03-07T14:00Z', false],
    ['America/Chicago', '2026-03-08T12:59Z', true], ['America/Chicago', '2026-03-08T13:00Z', false],
    ['America/Chicago', '2026-10-31T13:00Z', false], ['America/Chicago', '2026-11-01T13:59Z', true],
    ['America/Chicago', '2026-11-01T14:00Z', false], ['America/Chicago', '2026-11-02T04:00Z', true],
    ['Africa/Lagos', '2026-03-08T06:59Z', true], ['Africa/Lagos', '2026-03-08T07:00Z', false],
    ['Africa/Lagos', '2026-11-01T20:59Z', false], ['Africa/Lagos', '2026-11-01T21:00Z', true],
  ])('%s at %s: %s', async (zone, now, quiet) => {
    const source = await definition('is_quiet');
    await db.exec(source.replaceAll('now()', `'${now}'::timestamptz`));
    try {
      expect(await rows('select private.is_quiet($1) as quiet', [zone])).toEqual([{ quiet }]);
    } finally {
      await db.exec(source);
    }
  });

  it('are the receiver\'s, and end what could not be delivered at 10 PM', async () => {
    await together();
    dataOf(await saveTimeZone(db, ada, zoneAt(3)));
    const source = await definition('send_pushes');
    const clock = 'now() at time zone coalesce(v_person.time_zone';
    expect(source.split(clock)).toHaveLength(3);
    try {
      for (const [time, ttl] of [['08:00', 14 * 3600], ['12:30', 9.5 * 3600], ['21:00', 3600], ['21:59:30', 60]] as const) {
        await db.exec(source.replaceAll(clock, `('2026-06-10T${time}'::timestamp at time zone v_person.time_zone) at time zone coalesce(v_person.time_zone`));
        await db.exec('delete from public.nudges');
        await nudge(ada);
        expect((await tick())[0]!.body[0]!.ttl).toBe(ttl);
      }
    } finally {
      await db.exec(source);
    }
  });
});

describe('answers', () => {
  /** Sends a nudge and gives Expo's answer to it. */
  const send = async (content: unknown, status: number | null = 200) => {
    await nudge(ada);
    const [request] = await tick();
    await answer(request!.id, content, status);
    return request!;
  };
  const phones = async () => (await rows<{ token: string }>('select token from public.phones order by token')).map((row) => row.token);

  it('ok ends it, and a receipt is asked for after 15 minutes', async () => {
    await together();
    await send({ data: [{ status: 'ok', id: 'ticket-1' }] });
    expect(await tick()).toEqual([]);
    expect([await waiting(), await count(db, 'public.push_requests'), await problems()]).toEqual([0, 0, []]);
    await db.exec("update public.push_tickets set sent_at = sent_at - interval '15 minutes 1 second'");
    const [request] = await tick();
    expect(request).toMatchObject({ url: 'https://exp.host/--/api/v2/push/getReceipts', body: { ids: ['ticket-1'] } });
    expect(await tick()).toEqual([]);
    await answer(request!.id, { data: { 'ticket-1': { status: 'ok' } } });
    await tick();
    expect([await count(db, 'public.push_tickets'), await phones()]).toEqual([0, [token('ada'), token('tolu')]]);
  });

  it('a phone that is not registered goes, unless it was saved again since', async () => {
    await together();
    dataOf(await phone(tolu, 'tablet'));
    const gone = { status: 'error', message: `"${token('tolu')}" is not registered`, details: { error: 'DeviceNotRegistered' } };
    await send({ data: [gone, { status: 'ok', id: 'ticket-1' }] });
    await tick();
    // Sorted by token: the tablet comes first.
    expect(await phones()).toEqual([token('ada'), token('tolu')]);
    const receipt = async (savedAgain: boolean) => {
      await db.exec("update public.push_tickets set sent_at = sent_at - interval '20 minutes'; update public.phones set saved_at = saved_at - interval '1 hour'");
      if (savedAgain) await db.exec("update public.phones set saved_at = now() - interval '10 minutes'");
      const [request] = await tick();
      await answer(request!.id, { data: { 'ticket-1': gone } });
      await tick();
    };
    await receipt(true);
    expect(await phones()).toEqual([token('ada'), token('tolu')]);
    await db.query("insert into public.push_tickets (id, user_id, token) values ('ticket-1', $1, $2)", [tolu, token('tolu')]);
    await receipt(false);
    expect(await phones()).toEqual([token('ada')]);
    expect(await problems()).toEqual([]);
  });

  it('a phone saved again while the message was on its way stays', async () => {
    await together();
    await send({ data: [{ status: 'error', details: { error: 'DeviceNotRegistered' } }] });
    dataOf(await phone(tolu, 'tolu'));
    await tick();
    expect(await phones()).toContain(token('tolu'));
  });

  it.each([429, 500, 503])('%i is tried three times at most', async (status) => {
    await together();
    await nudge(ada);
    for (let i = 0; i < 3; i += 1) {
      const [request] = await tick();
      expect(request!.body[0]!.body).toBe('💭 Thinking of you');
      await answer(request!.id, 'busy', status);
    }
    expect(await tick()).toEqual([]);
    expect([await waiting(), await problems()]).toEqual([0, [`http_${status}`]]);
  });

  it.each<[string, unknown, number | null, string]>([
    ['a bad request', { errors: [{ code: 'PUSH_TOO_MANY_EXPERIENCE_IDS', message: token('tolu') }] }, 400, 'http_400'],
    ['nonsense', '<html>', 200, 'unreadable'],
    ['too few answers', { data: [] }, 200, 'no_ticket'],
    ['no data', {}, 200, 'no_ticket'],
    ['another error', { data: [{ status: 'error', message: token('tolu'), details: { error: 'InvalidCredentials' } }] }, 200, 'InvalidCredentials'],
    ['an error without a name', { data: [{ status: 'error', message: token('tolu') }] }, 200, 'unknown'],
    ['a timeout', '', null, 'timed_out'],
  ])('%s is not tried again, and noted without a token', async (_, content, status, code) => {
    await together();
    await send(content, status);
    expect(await tick()).toEqual([]);
    expect([await waiting(), await count(db, 'public.push_requests'), await problems()]).toEqual([0, 0, [code]]);
    expect(JSON.stringify(await rows('select * from private.push_check()'))).not.toContain('PushToken');
  });

  it('none at all is given up after ten minutes', async () => {
    await together();
    await nudge(ada);
    await tick();
    for (let i = 0; i < 2; i += 1) expect(await tick()).toEqual([]);
    expect(await waiting()).toBe(1);
    await db.exec("update public.push_requests set sent_at = sent_at - interval '11 minutes'");
    expect(await tick()).toEqual([]);
    expect([await waiting(), await problems()]).toEqual([0, ['no_answer']]);
  });

  it('a receipt that is missing is asked for again after an hour, and dropped after a day', async () => {
    await together();
    await send({ data: [{ status: 'ok', id: 'ticket-1' }] });
    await tick();
    await db.exec("update public.push_tickets set sent_at = sent_at - interval '20 minutes'");
    const [request] = await tick();
    await answer(request!.id, { data: {} });
    expect(await tick()).toEqual([]);
    await db.exec("update public.push_tickets set asked_at = asked_at - interval '61 minutes'");
    expect(await tick()).toHaveLength(1);
    await db.exec("update public.push_tickets set sent_at = sent_at - interval '1 day', asked_at = null");
    expect(await tick()).toEqual([]);
    expect(await count(db, 'public.push_tickets')).toBe(0);
  });
});

describe('when the sender is broken', () => {
  const everything = async () => {
    const results: { ok: boolean }[] = [await nudge(ada)];
    const at = await pairedAt(db, ada);
    results.push(await addNote(db, ada, 'x', { pairedAt: at }), await suggestWeekTodo(db, ada, 'x', null, at));
    await said(ada);
    await sendPicture(db, ada);
    return results.map(({ ok }) => ok);
  };

  it('without its table, everything people do still works', async () => {
    await together();
    await db.exec('alter table public.pushes rename to elsewhere');
    try {
      expect(await everything()).toEqual([true, true, true]);
    } finally {
      await db.exec('alter table public.elsewhere rename to pushes');
    }
    expect((await nudges(tolu)).got).toHaveLength(1);
    expect((await getNotes(db, tolu)).ok).toBe(true);
  });

  it('with pg_net failing, nobody notices, nothing is lost, and it goes out when that is over', async () => {
    await together();
    await db.query("insert into public.push_tickets (id, user_id, token, sent_at) values ('old', $1, 'x', now() - interval '1 hour')", [ada]);
    const [{ source }] = (await rows<{ source: string }>("select pg_get_functiondef('net.http_post'::regproc) as source")) as [{ source: string }];
    await db.exec("alter function net.http_post rename to http_post_away; create function net.http_post(url text, body jsonb, params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 1) returns bigint language plpgsql as 'begin raise exception ''down''; end'");
    try {
      expect(await everything()).toEqual([true, true, true]);
      expect(await tick()).toEqual([]);
      expect(await problems()).toEqual(['receipts_P0001', 'sending_P0001']);
      expect(await waiting()).toBe(5);
    } finally {
      await db.exec('drop function net.http_post; alter function net.http_post_away rename to http_post');
    }
    expect(source).toContain('http_request_queue');
    // The message and the old receipt.
    expect(await tick()).toHaveLength(2);
  });

  it('a failing receipt or answer never undoes what was sent', async () => {
    await together();
    await db.exec('alter table net._http_response rename to away');
    try {
      await nudge(ada);
      await tick();
      await nudge(tolu);
      expect(await tick()).toHaveLength(1);
      expect(await problems()).toEqual(['reading_42P01']);
    } finally {
      await db.exec('alter table net.away rename to _http_response');
    }
    expect(await count(db, 'net.http_request_queue')).toBe(2);
  });

  it('without the list of sign-ins it sends nothing at all', async () => {
    await together();
    await nudge(ada);
    await db.exec('alter table auth.sessions rename to away');
    try {
      await expect(tick()).rejects.toMatchObject({ code: '42P01' });
    } finally {
      await db.exec('alter table auth.away rename to sessions');
    }
    expect(await count(db, 'net.http_request_queue')).toBe(0);
  });
});

it('push_check says in plain words how it is', async () => {
  const check = async () => Object.fromEntries((await rows<{ what: string; answer: string }>('select * from private.push_check()')).map(({ what, answer: words }) => [what, words]));
  await together();
  await nudge(ada);
  expect(await check()).toEqual({
    'Database level': String(NEEDED_DATABASE_LEVEL),
    'Wakes up every minute': 'yes',
    'Last woke up': 'not yet, look again in two minutes',
    'Phones with notifications on': '2',
    'Waiting to be sent now': '1',
  });
  const run = (status: string, message: string) =>
    db.query("insert into cron.job_run_details (jobid, status, return_message, start_time) select jobid, $1, $2, '2026-12-31T12:05Z' from cron.job", [status, message]);
  await run('succeeded', '1 row');
  expect((await check())['Last woke up']).toBe('Dec 31 12:05 UTC');
  await run('failed', 'ERROR: permission denied');
  expect((await check())['Last woke up']).toBe('Dec 31 12:05 UTC, FAILED: ERROR: permission denied');
  await db.exec('delete from cron.job_run_details');
});

it('the migration changes nothing in a database in use, or keeps nothing if it fails', async () => {
  const folder = join(__dirname, '..', 'migrations');
  const read = (path: string) => readFileSync(path, 'utf8');
  const migrations = readdirSync(folder).filter((name) => name.endsWith('.sql')).sort();
  const NUDGES = migrations.indexOf('20261230000000_nudges.sql');
  const old = await PGlite.create();
  const main = db;
  try {
    for (const stub of ['auth-stub.sql', 'storage-stub.sql', 'push-stub.sql']) await old.exec(read(join(__dirname, stub)));
    for (const file of migrations.slice(0, NUDGES)) await old.exec(read(join(folder, file)));
    db = old;
    [ada, tolu, zoe] = [await signUp(old, 'Ada'), await signUp(old, 'Tolu'), await signUp(old, 'Zoe')];
    await pairUp(old, ada, zoe);
    const lost = await seal(ada);
    await unpair(old, ada);
    await pairUp(old, ada, tolu);
    await note(ada);
    const [sealed, deleted, open] = [await seal(ada), await seal(ada), await seal(tolu)];
    notesOf(await deleteNote(old, ada, deleted));
    await old.query('update public.notes set opens_at = now() where id = $1', [open]);
    const everything = async () => {
      const all: unknown[] = [];
      for (const id of [ada, tolu, zoe]) {
        const { level, pair, ...rest } = dataOf((await getMyStatus(old, id)) as PairingResult);
        void level;
        all.push([rest, pair && [pair.paired_at, pair.partner, pair.home]]);
      }
      for (const table of ['profiles', 'pairs', 'pair_members', 'notes', 'moods']) all.push((await old.query(`select * from public.${table} order by 1`)).rows);
      return all;
    };
    const before = await everything();
    const sql = read(join(folder, migrations[NUDGES]!));
    await expect(old.exec(`${sql}\nselect 1 / 0;`)).rejects.toMatchObject({ code: '22012' });
    expect(await count(old, "pg_class where relname in ('nudges', 'pushes')")).toBe(0);
    expect(await count(old, 'cron.job')).toBe(0);
    expect(await everything()).toEqual(before);
    // A missing right stops it, also one it needs only once there is something to send.
    for (const [away, back] of [
      ['alter table auth.sessions rename to away', 'alter table auth.away rename to sessions'],
      ['alter table net._http_response rename to away', 'alter table net.away rename to _http_response'],
      ['alter table net.http_request_queue rename to away', 'alter table net.away rename to http_request_queue'],
    ] as const) {
      await old.exec(away);
      await expect(old.exec(sql)).rejects.toMatchObject({ code: '42P01' });
      await old.exec(back);
      expect(await count(old, "pg_class where relname = 'nudges'")).toBe(0);
    }
    await old.exec(sql);
    expect(await everything()).toEqual(before);
    // Only the one that is still closed, in the pair there is now.
    expect((await old.query('select user_id, kind, item_id from public.pushes')).rows).toEqual([{ user_id: tolu, kind: 'envelope', item_id: sealed }]);
    expect(lost).not.toBe(sealed);
    // Trying pg_net out was taken back.
    expect(await count(old, 'net.http_request_queue')).toBe(0);
    expect((await old.query('select jobname, schedule, command from cron.job')).rows).toEqual([
      { jobname: 'proxima-pushes', schedule: '* * * * *', command: 'select private.send_pushes()' },
    ]);
    await expect(old.exec(sql)).rejects.toMatchObject({ code: '42P07' });
    expect(await count(old, 'cron.job')).toBe(1);
    expect(await everything()).toEqual(before);
    expect((await nudge(ada)).ok).toBe(true);
  } finally {
    db = main;
    await old.close();
  }
});
