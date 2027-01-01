import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PGlite } from '@electric-sql/pglite';

import type { DatabaseErrorCode, PairingResult } from '../../src/types/pairing';
import {
  addNote,
  count,
  dataOf,
  deleteMemory,
  getMyStatus,
  openDb,
  pairedAt,
  pairUp,
  removeCountdown,
  removePlace,
  runAs,
  saveCountdown,
  savePlace,
  saveTimeZone,
  setMood,
  signUp,
  unpair,
} from './db';

const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?[+-]\d\d:\d\d$/;
const failure = (error: DatabaseErrorCode) => ({ ok: false, error });
const EMPTY = { time_zone: null, has_place: false, distance_km: null, both_up: false, countdown: null, since: null };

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
  await db.exec('delete from auth.users');
  ada = await signUp(db, 'Ada');
  tolu = await signUp(db, 'Tolu');
  zoe = await signUp(db, 'Zoe');
});

const homeIn = (result: PairingResult) => dataOf(result).pair!.home;
const home = async (who: string) => homeIn(await getMyStatus(db, who));
const place = async (who: string, latitude: number, longitude: number) =>
  savePlace(db, who, latitude, longitude, await pairedAt(db, who));
const distance = async (one: [number, number], two: [number, number]) => {
  for (const [who, [north, east]] of [[ada, one], [tolu, two]] as const) dataOf(await place(who, north, east));
  await db.exec("update public.pair_members set place_changes = '{}'");
  const [mine, theirs] = [(await home(ada)).distance_km, (await home(tolu)).distance_km];
  expect(mine).toBe(theirs);
  return mine;
};
/** A date counted from the first one that is still today somewhere on earth, as the database does. */
const day = (ahead: number) => new Date(Date.now() - 43_200_000 + ahead * 86_400_000).toISOString().slice(0, 10);
const countDown = async (who: string, words: string | null, on: string | null, seen: string | null = null) =>
  saveCountdown(db, who, words, on, { seen, pairedAt: await pairedAt(db, who) });

it('says not_signed_in, and when solo does nothing or says not_paired', async () => {
  const all = (id: string | null) =>
    Promise.all([saveTimeZone(db, id, 'UTC'), savePlace(db, id, 1, 1, null), removePlace(db, id), saveCountdown(db, id, 'x', day(1)), removeCountdown(db, id, null)]);
  for (const id of [null, randomUUID()]) for (const result of await all(id)) expect(result).toEqual(failure('not_signed_in'));
  const solo = await getMyStatus(db, ada);
  expect(dataOf(solo).pair).toBeNull();
  expect(await all(ada)).toEqual([solo, failure('not_paired'), solo, failure('not_paired'), solo]);
});

describe('a place', () => {
  it('is never told to the other person, nor their zone, by any function', async () => {
    await pairUp(db, ada, tolu);
    dataOf(await saveTimeZone(db, ada, 'Africa/Lagos'));
    dataOf(await saveTimeZone(db, tolu, 'America/Chicago'));
    dataOf(await place(ada, 6.55, 3.35));
    dataOf(await place(tolu, 36.15, -86.8));
    const { rows } = await db.query<{ name: string; types: string[] }>(`
      select proname as name, array(select t::regtype::text from unnest(proargtypes) t) as types
      from pg_proc where pronamespace = 'public'::regnamespace
      order by proname in ('save_place', 'remove_place'), proname = 'unpair', proname`);
    expect(rows).toHaveLength(50);
    const at = await pairedAt(db, tolu);
    const id = randomUUID();
    const values: Record<string, unknown> = {
      uuid: id, text: id, integer: 1, boolean: true, date: day(1), 'timestamp with time zone': at, 'double precision': 36.15,
    };
    for (const { name, types } of rows) {
      const marks = types.map((type, i) => `$${i + 1}::${type}`).join(', ');
      const [answer] = await runAs<{ r: unknown }>(db, 'authenticated', tolu, `select public.${name}(${marks}) as r`, types.map((type) => values[type]));
      const text = JSON.stringify(answer!.r);
      // Steps and degrees, and every name of what is stored.
      for (const secret of ['Lagos', '6.55', '3.35', '131', ':67', 'north', 'east', 'latitude', 'place_changes']) {
        expect([name, text.replaceAll(/"[0-9a-f-]{36}(\.jpg)?"|"[0-9a-f]{32}"|"\d{4}-[^"]*"/g, '')]).not.toEqual([name, expect.stringContaining(secret)]);
      }
    }
  });

  it('looks the same from the other side whichever place gives that distance', async () => {
    await pairUp(db, ada, tolu);
    dataOf(await place(tolu, 0, 0));
    const answers: PairingResult[] = [];
    // The same steps north and south, and east: each as far away.
    for (const [north, east] of [[10, 0], [-10, 0], [0, 10], [0, -10]] as const) {
      dataOf(await place(ada, north, east));
      answers.push(await getMyStatus(db, tolu));
    }
    for (const answer of answers) expect(answer).toEqual(answers[0]);
    // Saving the same place again, as a phone that shares does, changes nothing either.
    dataOf(await place(ada, 0, -10));
    expect(await getMyStatus(db, tolu)).toEqual(answers[0]);
  });

  it('gives a distance only when both have one', async () => {
    await pairUp(db, ada, tolu);
    expect(await home(ada)).toEqual(EMPTY);
    expect(homeIn(await place(ada, 6.5, 3.4))).toEqual({ ...EMPTY, has_place: true });
    expect(await home(tolu)).toEqual(EMPTY);
    expect(homeIn(await place(tolu, 36.15, -86.8))).toMatchObject({ has_place: true, distance_km: 9600 });
    expect(await home(ada)).toMatchObject({ distance_km: 9600 });
    expect(homeIn(await removePlace(db, ada))).toEqual(EMPTY);
    expect(await home(tolu)).toEqual({ ...EMPTY, has_place: true });
    expect((await removePlace(db, ada)).ok).toBe(true);
    expect(await count(db, 'public.pair_members where north is not null')).toBe(1);
  });

  it('is kept in steps of 0.05 degrees, and nothing finer can be stored', async () => {
    await pairUp(db, ada, tolu);
    dataOf(await place(ada, 36.162664, -86.781602));
    const stored = async () => (await db.query('select north, east from public.pair_members where user_id = $1', [ada])).rows;
    expect(await stored()).toEqual([{ north: 723, east: -1736 }]);
    const { rows } = await db.query("select attname, atttypid::regtype::text as type from pg_attribute where attrelid = 'public.pair_members'::regclass and attname in ('north', 'east') order by attname");
    expect(rows).toEqual([{ attname: 'east', type: 'smallint' }, { attname: 'north', type: 'smallint' }]);
    for (const change of ['north = 1801', 'east = -3601', 'north = null']) {
      await expect(db.query(`update public.pair_members set ${change} where user_id = $1`, [ada])).rejects.toMatchObject({ code: '23514' });
    }
  });

  it('refuses what is not on the globe, and another pair', async () => {
    await pairUp(db, ada, tolu);
    const at = await pairedAt(db, ada);
    for (const [north, east] of [[null, 0], [0, null], ['NaN', 0], [0, 'NaN'], ['Infinity', 0], [0, '-Infinity'], [90.001, 0], [-90.001, 0], [0, 180.001], [0, -180.001], ['1e308', 0]] as const) {
      expect(await savePlace(db, ada, north, east, at)).toEqual(failure('place_invalid'));
    }
    for (const wrong of [null, '2020-01-01T00:00Z', 'infinity']) expect(await savePlace(db, ada, 1, 1, wrong)).toEqual(failure('changed'));
    for (const [north, east] of [[90, 180], [-90, -180]] as const) expect((await savePlace(db, ada, north, east, at)).ok).toBe(true);
    await unpair(db, ada);
    expect(await savePlace(db, ada, 1, 1, at)).toEqual(failure('not_paired'));
    await pairUp(db, ada, zoe);
    expect(await savePlace(db, ada, 1, 1, at)).toEqual(failure('changed'));
  });

  it('is measured across the date line, at the poles and to the other side', async () => {
    await pairUp(db, ada, tolu);
    expect(await distance([0, 179.95], [0, -179.95])).toBe(11);
    expect(await distance([0, 180], [0, -180])).toBe(0);
    expect(await distance([90, 0], [90, 120])).toBe(0);
    expect(await distance([90, 0], [-90, 50])).toBe(20020);
    expect(await distance([0, 0], [0, 180])).toBe(20020);
    expect(await distance([45, 10], [-45, -170])).toBe(20020);
  });

  it('comes in steps that get wider', async () => {
    // On the equator a step of 0.05 degrees is 5.56 km.
    const { rows } = await db.query<{ km: number; rough: number }>(`
      select 6371 * radians(i / 20.0) as km, private.rough_distance(0::smallint, 0::smallint, 0::smallint, i::smallint) as rough
      from generate_series(0, 3600) i`);
    for (const { km, rough } of rows) {
      const step = km < 30 ? 1 : km < 100 ? 5 : 10;
      expect([km, rough]).toEqual([km, km < 6 ? 0 : Math.round(km / step) * step]);
    }
    expect(rows.slice(0, 20).map(({ rough }) => rough)).toEqual([0, 0, 11, 17, 22, 28, 35, 40, 45, 50, 55, 60, 65, 70, 80, 85, 90, 95, 100, 110]);
    // A missing place is never a distance.
    const { rows: missing } = await db.query('select private.rough_distance(null, null, 1::smallint, 1::smallint) as a, private.rough_distance(1::smallint, 1::smallint, 1::smallint, null) as b');
    expect(missing).toEqual([{ a: null, b: null }]);
  });

  it('can change 12 times in any 24 hours, however it is done', async () => {
    await pairUp(db, ada, tolu);
    for (let i = 1; i <= 12; i += 1) {
      expect((await place(ada, i, 0)).ok).toBe(true);
      // The same square, also a little beside it, does not count.
      expect((await place(ada, i + 0.02, 0)).ok).toBe(true);
      if (i % 4 === 0) dataOf(await removePlace(db, ada));
    }
    expect(await place(ada, 50, 0)).toEqual(failure('place_limit'));
    dataOf(await removePlace(db, ada));
    expect(await place(ada, 12, 0)).toEqual(failure('place_limit'));
    expect((await place(tolu, 1, 0)).ok).toBe(true);
    /** As if the changes had been made this long ago, the first given one first. */
    const madeAgo = (...ago: string[]) =>
      db.query(
        `update public.pair_members set place_changes = array(select now() - t::interval from unnest($2::text[]) t)
         where user_id = $1`,
        [ada, ago],
      );
    await madeAgo(...Array<string>(12).fill('23 hours 59 minutes'));
    expect(await place(ada, 50, 0)).toEqual(failure('place_limit'));
    // One late change, then eleven just before the first is a day old: only that one comes back.
    await madeAgo('24 hours', ...Array<string>(11).fill('1 second'));
    expect((await place(ada, 50, 0)).ok).toBe(true);
    expect(await place(ada, 51, 0)).toEqual(failure('place_limit'));
    // Spread over the day, each comes back in its own time.
    await madeAgo(...Array.from({ length: 12 }, (_, i) => `${26 - i} hours 1 minute`));
    for (let i = 1; i <= 3; i += 1) expect((await place(ada, -i, 0)).ok).toBe(true);
    expect(await place(ada, 50, 0)).toEqual(failure('place_limit'));
    await madeAgo(...Array<string>(12).fill('24 hours'));
    for (let i = 1; i <= 12; i += 1) expect((await place(ada, -i, 0)).ok).toBe(true);
    expect(await place(ada, 50, 0)).toEqual(failure('place_limit'));
  });
});

describe('a time zone', () => {
  it('is saved for its owner, and one the database does not know is none', async () => {
    await pairUp(db, ada, tolu);
    for (const zone of ['Africa/Lagos', 'America/Argentina/Buenos_Aires', 'Etc/GMT+5', 'UTC']) {
      expect(homeIn(await saveTimeZone(db, ada, zone)).time_zone).toBe(zone);
      expect((await home(tolu)).time_zone).toBeNull();
      for (const odd of [null, '', 'Mars/Base', '+05:00', "UTC'; select 1", 'UTC\n', '../../etc/passwd', 'x'.repeat(100_000)]) {
        dataOf(await saveTimeZone(db, ada, zone));
        expect(homeIn(await saveTimeZone(db, ada, odd)).time_zone).toBeNull();
      }
    }
  });
});

describe("you're both up", () => {
  /** Runs with the clock standing at a moment. */
  const atTime = async (now: string, run: () => Promise<void>) => {
    const { rows } = await db.query<{ source: string }>("select pg_get_functiondef('private.seems_up(public.pair_members)'::regprocedure) as source");
    await db.exec(rows[0]!.source.replaceAll('now()', `'${now}'::timestamptz`));
    try {
      await run();
    } finally {
      await db.exec(rows[0]!.source);
    }
  };
  const up = async () => {
    const [mine, theirs] = [(await home(ada)).both_up, (await home(tolu)).both_up];
    expect(mine).toBe(theirs);
    return mine;
  };
  const zones = async (one: string | null, two: string | null) => {
    dataOf(await saveTimeZone(db, ada, one));
    dataOf(await saveTimeZone(db, tolu, two));
  };

  it.each([
    ['06:59:59.999', false],
    ['07:00', true],
    ['21:59:59.999', true],
    ['22:00', false],
  ])('at %s for either one is %s', async (time, expected) => {
    await pairUp(db, ada, tolu);
    await atTime(`2026-06-10T${time}Z`, async () => {
      for (const [one, two] of [['UTC', 'UTC'], ['UTC', 'Etc/GMT+1'], ['Etc/GMT-1', 'UTC']] as const) {
        await zones(one, two);
        const hours = [one, two].map((zone) => (Number(time.slice(0, 2)) + (zone === 'Etc/GMT+1' ? -1 : zone === 'Etc/GMT-1' ? 1 : 0)));
        expect([one, two, await up()]).toEqual([one, two, hours.every((hour) => hour >= 7 && hour < 22)]);
      }
      await zones('UTC', 'UTC');
      expect(await up()).toBe(expected);
    });
  });

  it.each([
    // Chicago is at 7 AM an hour earlier in UTC from the day clocks go forward, and later again.
    ['2026-03-07T12:59Z', false], ['2026-03-07T13:00Z', true],
    ['2026-03-08T11:59Z', false], ['2026-03-08T12:00Z', true],
    ['2026-10-31T11:59Z', false], ['2026-10-31T12:00Z', true],
    ['2026-11-01T12:59Z', false], ['2026-11-01T13:00Z', true],
    // Lagos never changes: 10 PM there is 21:00 in UTC.
    ['2026-03-08T20:59Z', true], ['2026-03-08T21:00Z', false],
    ['2026-11-01T20:59Z', true], ['2026-11-01T21:00Z', false],
  ])('Chicago and Lagos at %s: %s', async (now, expected) => {
    await pairUp(db, ada, tolu);
    await zones('America/Chicago', 'Africa/Lagos');
    await atTime(now, async () => expect(await up()).toBe(expected));
  });

  it('is never so without both zones', async () => {
    await pairUp(db, ada, tolu);
    await atTime('2026-06-10T12:00Z', async () => {
      for (const [one, two] of [[null, null], ['UTC', null], [null, 'UTC'], ['UTC', 'Mars/Base']] as const) {
        await zones(one, two);
        expect(await up()).toBe(false);
      }
    });
  });

  it('is not so with a sleeping mood from their own today', async () => {
    await pairUp(db, ada, tolu);
    await zones('America/Chicago', 'Africa/Lagos');
    const mood = async (who: string, emoji: string, at: string) => {
      const id = randomUUID();
      dataOf(await setMood(db, who, emoji, null, id));
      await db.query('update public.moods set created_at = $2 where client_id = $1', [id, at]);
      return id;
    };
    // 9 AM in Chicago and 3 PM in Lagos.
    await atTime('2026-06-10T14:00Z', async () => {
      expect(await up()).toBe(true);
      // Midnight in Chicago is 05:00 in UTC, in Lagos 23:00 the day before.
      for (const [who, at, expected] of [
        [ada, '2026-06-10T04:59Z', true],
        [ada, '2026-06-10T05:00Z', false],
        [tolu, '2026-06-09T22:59Z', true],
        [tolu, '2026-06-09T23:00Z', false],
      ] as const) {
        for (const sleeping of ['😴', '😴\ufe0f']) {
          await mood(who, sleeping, at);
          expect([at, await up()]).toEqual([at, expected]);
        }
        await mood(who, '😊', '2026-06-10T13:00Z');
        expect(await up()).toBe(true);
      }
      const id = await mood(ada, '😴', '2026-06-10T13:00Z');
      expect(await up()).toBe(false);
      expect((await deleteMemory(db, ada, 'mood', id)).ok).toBe(true);
      expect(await up()).toBe(true);
    });
  });

  it('does not count a mood from an earlier pair, which nobody sees', async () => {
    await pairUp(db, ada, zoe);
    const id = randomUUID();
    dataOf(await setMood(db, ada, '😴', null, id));
    await db.query("update public.moods set created_at = '2026-06-10T11:00Z' where client_id = $1", [id]);
    await unpair(db, ada);
    await pairUp(db, ada, tolu);
    await zones('UTC', 'UTC');
    await atTime('2026-06-10T12:00Z', async () => expect(await up()).toBe(true));
  });
});

describe('the countdown', () => {
  it('is one for both, which either can change or remove', async () => {
    await pairUp(db, ada, tolu);
    const first = homeIn(await countDown(ada, " Tolu's  birthday\u200b ", day(12))).countdown!;
    expect(first).toEqual({ words: "Tolu's birthday", day: day(12), changed_at: expect.stringMatching(ISO_TIME) });
    expect((await home(tolu)).countdown).toEqual(first);
    const second = homeIn(await countDown(tolu, 'the beach', day(20), first.changed_at)).countdown!;
    expect(second).toMatchObject({ words: 'the beach', day: day(20) });
    expect((await home(ada)).countdown).toEqual(second);
    expect(homeIn(await removeCountdown(db, ada, second.changed_at)).countdown).toBeNull();
    expect((await home(tolu)).countdown).toBeNull();
    for (const seen of [null, first.changed_at, second.changed_at]) expect((await removeCountdown(db, tolu, seen)).ok).toBe(true);
  });

  it('is never written over by someone who has not seen it', async () => {
    await pairUp(db, ada, tolu);
    const first = homeIn(await countDown(ada, 'one', day(1))).countdown!;
    for (const seen of [null, '2020-01-01T00:00Z']) expect(await countDown(tolu, 'two', day(1), seen)).toEqual(failure('changed'));
    const second = homeIn(await countDown(tolu, 'two', day(1), first.changed_at)).countdown!;
    expect(await countDown(ada, 'three', day(1), first.changed_at)).toEqual(failure('changed'));
    for (const seen of [null, first.changed_at]) expect(await removeCountdown(db, ada, seen)).toEqual(failure('changed'));
    // A retry, or the same thing from both, is a success and keeps its time.
    for (const seen of [null, first.changed_at, second.changed_at]) {
      expect(homeIn(await countDown(ada, ' two ', day(1), seen)).countdown).toEqual(second);
    }
    dataOf(await removeCountdown(db, tolu, second.changed_at));
    expect(await countDown(ada, 'four', day(1), second.changed_at)).toEqual(failure('changed'));
    expect((await countDown(ada, 'four', day(1))).ok).toBe(true);
  });

  it('refuses bad words, days and pairs, in that order after the pair', async () => {
    await pairUp(db, ada, tolu);
    const add = (words: string | null, on: string | null = 'infinity') => countDown(ada, words, on);
    for (const words of [null, ' \n\u200b\ue000 ']) expect(await add(words)).toEqual(failure('text_missing'));
    for (const words of ['x'.repeat(25), '🔥'.repeat(25), `${' '.repeat(4000)}x`]) expect(await add(words)).toEqual(failure('countdown_too_long'));
    for (const bad of [null, 'infinity', '-infinity', '0001-01-01 BC', '5874897-12-31', day(-1), day(369)]) expect(await add('x', bad)).toEqual(failure('day_invalid'));
    expect(await saveCountdown(db, ada, null, null, { pairedAt: '2020-01-01T00:00Z' })).toEqual(failure('changed'));
    expect(await saveCountdown(db, ada, null, null)).toEqual(failure('changed'));
    expect(await count(db, 'public.countdowns')).toBe(0);
    for (const good of [day(0), day(368)]) {
      const { countdown } = homeIn(await countDown(ada, '🔥'.repeat(24), good));
      expect(countdown).toMatchObject({ day: good });
      dataOf(await removeCountdown(db, ada, countdown!.changed_at));
    }
  });

  it('is over by itself, and then in nobody\'s way', async () => {
    await pairUp(db, ada, tolu);
    const old = homeIn(await countDown(ada, 'old', day(3))).countdown!;
    const passes = (on: string) => db.query('update public.countdowns set day = $1', [on]);
    await passes(day(0));
    expect((await home(tolu)).countdown).toMatchObject({ words: 'old', day: day(0) });
    await passes(day(-1));
    for (const who of [ada, tolu]) expect((await home(who)).countdown).toBeNull();
    for (const seen of [null, '2020-01-01T00:00Z']) expect((await removeCountdown(db, tolu, seen)).ok).toBe(true);
    expect(await countDown(tolu, 'new', day(5), old.changed_at)).toEqual(failure('changed'));
    expect(homeIn(await countDown(tolu, 'new', day(5))).countdown).toMatchObject({ words: 'new' });
    expect(await count(db, 'public.countdowns')).toBe(1);
  });
});

it.each(['an unpair', 'a deleted account'])('%s leaves nothing for the next pair, or the same one again', async (how) => {
  await pairUp(db, ada, tolu);
  for (const who of [ada, tolu]) {
    dataOf(await saveTimeZone(db, who, 'UTC'));
    dataOf(await place(who, 6.5, 3.4));
  }
  const old = homeIn(await countDown(ada, 'SECRET', day(5))).countdown!;
  if (how === 'an unpair') await unpair(db, tolu);
  else await db.query('delete from auth.users where id = $1', [tolu]);
  expect(await count(db, 'public.countdowns')).toBe(0);
  expect(await count(db, 'public.pair_members')).toBe(0);
  expect(dataOf(await getMyStatus(db, ada)).pair).toBeNull();
  for (const next of how === 'an unpair' ? [tolu, zoe] : [zoe]) {
    await pairUp(db, ada, next);
    for (const who of [ada, next]) expect(await home(who)).toEqual(EMPTY);
    expect((await removeCountdown(db, next, old.changed_at)).ok).toBe(true);
    await unpair(db, ada);
  }
});

it('the migration changes nothing in a database in use, or keeps nothing if it fails', async () => {
  const folder = join(__dirname, '..', 'migrations');
  const read = (path: string) => readFileSync(path, 'utf8');
  const migrations = readdirSync(folder).filter((name) => name.endsWith('.sql')).sort();
  const HOME = migrations.indexOf('20261229000000_home_extras.sql');
  const old = await PGlite.create();
  try {
    for (const stub of ['auth-stub.sql', 'storage-stub.sql']) await old.exec(read(join(__dirname, stub)));
    for (const file of migrations.slice(0, HOME)) await old.exec(read(join(folder, file)));
    const [one, two, three] = [await signUp(old, 'One'), await signUp(old, 'Two'), await signUp(old, 'Three')];
    await pairUp(old, one, three);
    await unpair(old, one);
    await pairUp(old, one, two);
    await setMood(old, one, '🔥', 'hello');
    await addNote(old, one, 'note', { pairedAt: await pairedAt(old, one) });
    const everything = async () => {
      const all: unknown[] = [];
      for (const id of [one, two, three]) {
        const { level, pair, ...rest } = dataOf(await getMyStatus(old, id));
        void level;
        all.push([rest, pair && [pair.paired_at, pair.partner]]);
      }
      for (const table of ['profiles', 'pairs', 'moods', 'notes']) all.push((await old.query(`select * from public.${table} order by 1`)).rows);
      all.push((await old.query('select user_id, pair_id, notes_seen_at from public.pair_members order by 1')).rows);
      return all;
    };
    const before = await everything();
    const sql = read(join(folder, migrations[HOME]!));
    await expect(old.exec(`${sql}\nselect 1 / 0;`)).rejects.toMatchObject({ code: '22012' });
    expect(await count(old, "pg_class where relname = 'countdowns'")).toBe(0);
    expect(await everything()).toEqual(before);
    await old.exec(sql);
    expect(await everything()).toEqual(before);
    await expect(old.exec(sql)).rejects.toMatchObject({ code: '42701' });
    expect(await everything()).toEqual(before);
    expect(EMPTY).toMatchObject(homeIn(await getMyStatus(old, one)));
    expect(homeIn(await savePlace(old, one, 1, 1, await pairedAt(old, one))).has_place).toBe(true);
  } finally {
    await old.close();
  }
});
