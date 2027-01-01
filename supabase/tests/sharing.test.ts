import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { PGlite } from '@electric-sql/pglite';

import { QUICK_MOODS } from '../../src/types/emoji';
import { EMOJI, NOT_EMOJI } from '../../src/types/emoji-cases';
import {
  type DatabaseErrorCode,
  type PairingResult,
} from '../../src/types/pairing';
import {
  DATABASE_LEVEL,
  count,
  createInvite,
  dataOf,
  finishPicture,
  getMyStatus,
  openDb,
  pairUp,
  redeemInvite,
  runAs,
  runAsStorage,
  sendPicture,
  setMood,
  signUp,
  signUpWithMetadata,
  startPath,
  startPicture,
  unpair,
  upload,
} from './db';

const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?[+-]\d\d:\d\d$/;
const PATH = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$/;
const DENIED = '42501';
const level = DATABASE_LEVEL;
const goals_version = expect.stringMatching(/^[0-9a-f]{32}$/);
const notes_version = expect.stringMatching(/^[0-9a-f]{32}$/);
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

/** What someone sees, reduced to the words and captions. */
const sees = async (userId: string) => {
  const { me, pair } = dataOf(await getMyStatus(db, userId));
  return {
    mine: [me.mood?.words ?? null, me.picture?.caption ?? null],
    theirs: pair && [pair.partner.mood?.words ?? null, pair.partner.picture?.caption ?? null],
  };
};

const filesSeenBy = async (userId: string | null, role: 'anon' | 'authenticated' = 'authenticated') => {
  const rows = await runAs<{ name: string }>(db, role, userId, 'select name from storage.objects order by name');
  return rows.map(({ name }) => name);
};

/** Sets a mood and sends a picture, both with the same words. */
const share = async (userId: string, words: string) => {
  dataOf(await setMood(db, userId, '🔥', words));
  return sendPicture(db, userId, words);
};

const addPictures = (userId: string, rows: number, bytes: number, age = '1 hour') =>
  db.query(
    `insert into public.pictures (id, user_id, size_bytes, created_at)
     select gen_random_uuid(), $1, $3, now() - $4::interval from generate_series(1, $2::int)`,
    [userId, rows, bytes, age],
  );

describe('not_signed_in', () => {
  it.each([
    ['no user', null],
    ['a user with no profile', randomUUID()],
  ])('is returned by every new function for %s', async (_, userId) => {
    const expected = failure('not_signed_in');
    expect(await setMood(db, userId, '🔥')).toEqual(expected);
    expect(await startPicture(db, userId)).toEqual(expected);
    expect(await finishPicture(db, userId, `${randomUUID()}.jpg`)).toEqual(expected);
  });
});

describe('one emoji', () => {
  const isEmoji = async (text: string | null) => {
    const { rows } = await db.query<{ yes: boolean }>('select private.is_emoji($1) as yes', [text]);
    return rows[0]!.yes;
  };

  it.each(EMOJI)('accepts %s', async (_, text) => expect(await isEmoji(text)).toBe(true));
  it.each(NOT_EMOJI)('refuses %s', async (_, text) => expect(await isEmoji(text)).toBe(false));
  it.each([
    ['tags after another emoji', '🔥\u{e0067}\u{e0062}\u{e007f}'],
    ['tags after a flag with a selector', '🏴\ufe0f\u{e0067}\u{e007f}'],
    ['tags with no end', '🏴\u{e0067}\u{e0062}'],
    ['too many tags', `🏴${'\u{e0067}'.repeat(7)}\u{e007f}`],
    ['tags after a joined emoji', '👩\u200d💻\u{e0067}\u{e007f}'],
  ])('refuses %s', async (_, text) => expect(await isEmoji(text)).toBe(false));
  it('refuses null', async () => expect(await isEmoji(null)).toBe(false));
  it('accepts the six quick ones', async () => {
    for (const { emoji } of QUICK_MOODS) expect(await isEmoji(emoji)).toBe(true);
  });
});

describe('words and captions', () => {
  const setWords = async (text: string | null) => dataOf(await setMood(db, ada, '🔥', text)).me.mood?.words;
  const setCaption = async (text: string | null) => {
    const path = await sendPicture(db, ada, text);
    const { picture } = dataOf(await getMyStatus(db, ada)).me;
    expect(picture?.path).toBe(path);
    return picture?.caption;
  };

  it.each([
    ['null', null, null],
    ['blank', ' \t\n\u00a0 ', null],
    ['only hidden characters', '\u200b\u2060\u3164\ufeff', null],
    ['only joiners', '\u200d\ufe0f', null],
    ['only selectors', '\ufe0f\ufe00\u{e0100}\u{e01ef}\u180b', null],
    ['only tags', '\u{e0067}\u{e007f}\u{e0001}', null],
    ['only selectors between spaces', ' \ufe0f \ufe0f \u200d ', null],
    ['only private-use characters', '\ue000\uf8ff\u{f0000}\u{10fffd}\u{1d159}\ufe0f', null],
    ['private-use characters inside', 'a\ue000b\u{1d159}c\u{100000}d', 'abcd'],
    ['a run of selectors', `❤${'\ufe0f'.repeat(500)}x`, '❤\ufe0fx'],
    ['mixed selectors and joiners', `a${'\ufe0f\u200d'.repeat(300)}b`, 'a\ufe0f\u200db'],
    ['hidden characters after a space', 'a \u200d\ufe0f \ufe0f b', 'a b'],
    ['tags hidden in words', 'hi\u{e0068}\u{e0069}\u{e007f} there', 'hi there'],
    ['a flag made of tags', 'go 🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}!', 'go 🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}!'],
    ['a Persian joiner', 'علی\u200cرضا', 'علی\u200cرضا'],
    ['a Hindi joiner', 'क्\u200dष', 'क्\u200dष'],
    ['extra spaces and a line break', '  job \n\n hunting ', 'job hunting'],
    ['a direction change', '\u202ehi\u202c', 'hi'],
    ['a joined emoji', '👩\u200d❤\ufe0f\u200d👩', '👩\u200d❤\ufe0f\u200d👩'],
    ['40 letters with spaces around them', ` ${'x'.repeat(40)} `, 'x'.repeat(40)],
    ['40 emoji', '🔥'.repeat(40), '🔥'.repeat(40)],
  ])('cleans %s', async (_, text, expected) => {
    expect(await setWords(text)).toBe(expected);
    expect(await setCaption(text)).toBe(expected);
  });

  it.each([
    ['41 letters', 'x'.repeat(41)],
    ['41 emoji', '🔥'.repeat(41)],
    ['14 joined emoji, which are 42 characters', '👩\u200d💻'.repeat(14)],
  ])('refuses %s', async (_, text) => {
    expect(await setMood(db, ada, '🔥', text)).toEqual(failure('words_too_long'));
    const path = await startPath(db, ada);
    await upload(db, ada, path);
    expect(await finishPicture(db, ada, path, text)).toEqual(failure('words_too_long'));
    expect(dataOf(await finishPicture(db, ada, path, 'ok')).me.picture?.caption).toBe('ok');
  });

  it('keeps every emoji whole inside words', async () => {
    for (const [, text] of EMOJI) expect(await setWords(`so ${text} now`)).toBe(`so ${text} now`);
  });

  it('refuses more than 4000 bytes before cleaning them', async () => {
    const path = await startPath(db, ada);
    await upload(db, ada, path);
    for (const text of [' '.repeat(4001), 'é'.repeat(2001)]) {
      expect(await setMood(db, ada, '🔥', text)).toEqual(failure('words_too_long'));
      expect(await finishPicture(db, ada, path, text)).toEqual(failure('words_too_long'));
    }
    expect(await setWords(`${' '.repeat(3998)}hi`)).toBe('hi');
    expect(dataOf(await finishPicture(db, ada, path, `${' '.repeat(3998)}hi`)).me.picture?.caption).toBe('hi');
  });

  it('cleans the same way as names', async () => {
    const messy = [' \u200dAda \u200b \u3164 Obi\u202c ', '\u200c\ufe0fعلی\u200cرضا', 'क्\u200dष\u0085x'];
    for (const text of messy) {
      const id = await signUpWithMetadata(db, { display_name: text });
      const { display_name } = dataOf(await getMyStatus(db, id)).me;
      expect(await setWords(text)).toBe(display_name);
    }
  });
});

describe('set_mood', () => {
  it('has the exact shape', async () => {
    const result = await setMood(db, ada, '🔥', 'job hunting');
    expect(result).toEqual({
      ok: true,
      data: {
        me: {
          display_name: 'Ada',
          mood: { emoji: '🔥', words: 'job hunting', set_at: expect.stringMatching(ISO_TIME) },
          picture: null,
          has_history: true,
        },
        pair: null,
        invite: null,
        level,
        goals_version,
        notes_version,
        notes_new: false,
      },
    });
    expect(await getMyStatus(db, ada)).toEqual(result);
  });

  it('refuses anything but one emoji', async () => {
    for (const emoji of [null, '', 'a', '🔥🔥']) {
      expect(await setMood(db, ada, emoji, 'x'.repeat(41))).toEqual(failure('emoji_invalid'));
    }
    expect(dataOf(await getMyStatus(db, ada)).me.has_history).toBe(false);
  });

  it('changes nothing when repeated, even with other contents or after a newer one', async () => {
    const clientId = randomUUID();
    const first = await setMood(db, ada, '🔥', 'first', clientId);
    expect(await setMood(db, ada, '🔥', 'first', clientId)).toEqual(first);
    expect(await setMood(db, ada, 'nonsense', 'other', clientId)).toEqual(first);
    const second = await setMood(db, ada, '😴', 'second');
    expect(await setMood(db, ada, '🔥', 'first', clientId)).toEqual(second);
    expect(await count(db, 'public.moods')).toBe(2);
  });

  it('keeps two people with the same client id apart', async () => {
    const clientId = randomUUID();
    await setMood(db, ada, '🔥', 'ada', clientId);
    expect(dataOf(await setMood(db, tolu, '😴', 'tolu', clientId)).me.mood?.words).toBe('tolu');
  });

  it('gives a missing client id a new one each time', async () => {
    await setMood(db, ada, '🔥', null, null);
    dataOf(await setMood(db, ada, '🔥', null, null));
    expect(await count(db, 'public.moods')).toBe(2);
  });

  it('allows 200 in 24 hours', async () => {
    const clientId = randomUUID();
    await setMood(db, ada, '🔥', 'retry', clientId);
    await db.query(
      `insert into public.moods (user_id, client_id, emoji, created_at)
       select $1, gen_random_uuid(), '🔥', now() - interval '23 hours' from generate_series(1, 198)`,
      [ada],
    );
    expect((await setMood(db, ada, '🔥')).ok).toBe(true);
    expect(await setMood(db, ada, '🔥')).toEqual(failure('daily_limit'));
    expect((await setMood(db, ada, '🔥', 'retry', clientId)).ok).toBe(true);
    expect((await setMood(db, tolu, '🔥')).ok).toBe(true);
    await db.exec("update public.moods set created_at = created_at - interval '2 hours'");
    expect((await setMood(db, ada, '🔥')).ok).toBe(true);
  });
});

describe('start_picture', () => {
  it('gives the same path until it is finished, then a new one', async () => {
    const result = await startPicture(db, ada);
    expect(result).toEqual({ ok: true, data: { path: expect.stringMatching(PATH) } });
    expect(await startPicture(db, ada)).toEqual(result);
    const path = await startPath(db, ada);
    await upload(db, ada, path);
    expect(await startPath(db, ada)).toBe(path);
    dataOf(await finishPicture(db, ada, path));
    expect(await startPath(db, ada)).not.toBe(path);
    expect(await startPath(db, tolu)).not.toBe(await startPath(db, ada));
  });

  it('allows 30 in 24 hours', async () => {
    await addPictures(ada, 29, 10);
    expect((await startPicture(db, ada)).ok).toBe(true);
    await addPictures(ada, 1, 10);
    expect(await startPicture(db, ada)).toEqual(failure('daily_limit'));
    expect((await startPicture(db, tolu)).ok).toBe(true);
    await db.exec("update public.pictures set created_at = created_at - interval '1 day'");
    expect((await startPicture(db, ada)).ok).toBe(true);
  });

  /** Pairs, starts and uploads, then unpairs, leaving a file behind once the next one starts. */
  const abandon = async () => {
    await pairUp(db, ada, tolu);
    const result = await startPicture(db, ada);
    if (result.ok) await upload(db, ada, result.data.path);
    await unpair(db, ada);
    return result;
  };

  it('counts files left behind in the 30, and stops the loop that makes them', async () => {
    let made = 0;
    while (made < 40 && (await abandon()).ok) made += 1;
    expect(made).toBe(30);
    expect(await startPicture(db, ada)).toEqual(failure('daily_limit'));
    expect(await count(db, 'storage.objects')).toBe(30);
    expect(await count(db, 'public.forgotten_uploads where user_id = $1', [ada])).toBe(30);
    await db.exec("update public.forgotten_uploads set created_at = created_at - interval '1 day'");
    expect((await startPicture(db, ada)).ok).toBe(true);
    await db.query('delete from auth.users where id = $1', [ada]);
    expect(await count(db, 'public.forgotten_uploads')).toBe(0);
  });

  it('counts files left behind in the space, at the largest size', async () => {
    await addPictures(ada, 248, 1_048_576, '2 days');
    await abandon();
    expect((await startPicture(db, ada)).ok).toBe(true);
    await abandon();
    expect(await startPicture(db, ada)).toEqual(failure('storage_full'));
    expect((await startPicture(db, tolu)).ok).toBe(true);
  });

  it('leaves nothing behind when the name is kept', async () => {
    await startPath(db, ada);
    await pairUp(db, ada, tolu);
    await startPath(db, ada);
    await startPath(db, ada);
    expect(await count(db, 'public.forgotten_uploads')).toBe(0);
  });

  it('allows 250 MB each', async () => {
    await addPictures(ada, 249, 1_048_576, '2 days');
    expect((await startPicture(db, ada)).ok).toBe(true);
    await addPictures(ada, 1, 1, '2 days');
    expect(await startPicture(db, ada)).toEqual(failure('storage_full'));
    expect((await startPicture(db, tolu)).ok).toBe(true);
  });
});

describe('finish_picture', () => {
  it('has the exact shape', async () => {
    const path = await startPath(db, ada);
    await upload(db, ada, path);
    expect(await finishPicture(db, ada, path, 'second coffee')).toEqual({
      ok: true,
      data: {
        me: {
          display_name: 'Ada',
          mood: null,
          picture: { path, caption: 'second coffee', sent_at: expect.stringMatching(ISO_TIME) },
          has_history: true,
        },
        pair: null,
        invite: null,
        level,
        goals_version,
        notes_version,
        notes_new: false,
      },
    });
  });

  it('changes nothing when repeated, even after a newer one', async () => {
    const path = await sendPicture(db, ada, 'first');
    const before = await getMyStatus(db, ada);
    expect(await finishPicture(db, ada, path, 'other')).toEqual(before);
    await sendPicture(db, ada, 'second');
    expect(dataOf(await finishPicture(db, ada, path, 'first')).me.picture?.caption).toBe('second');
    expect(await count(db, 'public.pictures')).toBe(2);
  });

  it('refuses a picture that was not uploaded', async () => {
    const path = await startPath(db, ada);
    expect(await finishPicture(db, ada, path)).toEqual(failure('picture_not_uploaded'));
    await upload(db, ada, path);
    expect((await finishPicture(db, ada, path)).ok).toBe(true);
  });

  it('refuses a file of that name in another bucket', async () => {
    const path = await startPath(db, ada);
    await db.exec("insert into storage.buckets (id, name) values ('other', 'other')");
    await db.query("insert into storage.objects (bucket_id, name) values ('other', $1)", [path]);
    expect(await finishPicture(db, ada, path)).toEqual(failure('picture_not_uploaded'));
    await db.exec("delete from storage.objects; delete from storage.buckets where id = 'other'");
  });

  it("refuses someone else's picture, started or finished", async () => {
    await pairUp(db, ada, tolu);
    const path = await startPath(db, ada);
    await upload(db, ada, path);
    expect(await finishPicture(db, tolu, path)).toEqual(failure('picture_not_uploaded'));
    await finishPicture(db, ada, path);
    expect(await finishPicture(db, tolu, path)).toEqual(failure('picture_not_uploaded'));
  });

  it.each([null, '', '.jpg', 'x.jpg', '../x.jpg', 'pictures/x.jpg', '%', `${'0'.repeat(36)}.jpg`, 'x'.repeat(5000)])(
    'refuses the path %j without raising',
    async (path) => {
      await startPath(db, ada);
      expect(await finishPicture(db, ada, path)).toEqual(failure('picture_not_uploaded'));
    },
  );

  it('refuses the right id written another way', async () => {
    const path = await startPath(db, ada);
    await upload(db, ada, path);
    for (const odd of [path.toUpperCase(), ` ${path}`, `${path}\n`, path.slice(0, -4), `a/${path}`]) {
      expect(await finishPicture(db, ada, odd)).toEqual(failure('picture_not_uploaded'));
    }
  });

  it.each([
    ['its size', { size: 1234 }, 1234],
    ['the largest size when there is no metadata', null, 1_048_576],
    ['the largest size when it is missing', {}, 1_048_576],
    ['the largest size when it is not a number', { size: 'big' }, 1_048_576],
  ])('records %s', async (_, metadata, expected) => {
    const path = await startPath(db, ada);
    await upload(db, ada, path, metadata);
    dataOf(await finishPicture(db, ada, path));
    expect(await count(db, 'public.pictures where size_bytes = $1', [expected])).toBe(1);
  });
});

describe('who sees what', () => {
  it('shows the exact shape to both people', async () => {
    await pairUp(db, ada, tolu);
    const path = await share(ada, 'from ada');
    const shown = {
      mood: { emoji: '🔥', words: 'from ada', set_at: expect.stringMatching(ISO_TIME) },
      picture: { path, caption: 'from ada', sent_at: expect.stringMatching(ISO_TIME) },
    };
    const paired_at = expect.stringMatching(ISO_TIME);
    const nothing = { mood: null, picture: null };
    const home = { time_zone: null, has_place: false, distance_km: null, both_up: false, countdown: null, since: null };
    const nudges = { sent: { thinking: null, did_it: null }, got: [] };
    const question = { day: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), words: expect.any(String), they_answered: false, todo: 'answer' };
    const expected: Record<string, unknown> = {
      [ada]: {
        me: { display_name: 'Ada', ...shown, has_history: true },
        pair: { paired_at, partner: { display_name: 'Tolu', ...nothing }, home, nudges, question },
        invite: null,
        level,
        goals_version,
        notes_version,
        notes_new: false,
      },
      [tolu]: {
        me: { display_name: 'Tolu', ...nothing, has_history: false },
        pair: { paired_at, partner: { display_name: 'Ada', ...shown }, home, nudges, question },
        invite: null,
        level,
        goals_version,
        notes_version,
        notes_new: false,
      },
    };
    for (const id of [ada, tolu]) expect(await getMyStatus(db, id)).toEqual({ ok: true, data: expected[id] });
  });

  it('keeps solo things private until pairing, then shows only the newest', async () => {
    const older = await share(ada, 'older');
    const newest = await share(ada, 'newest');
    for (const id of [tolu, zoe]) {
      expect(await sees(id)).toEqual({ mine: [null, null], theirs: null });
      expect(await filesSeenBy(id)).toEqual([]);
    }
    await pairUp(db, ada, tolu);
    expect(await sees(tolu)).toEqual({ mine: [null, null], theirs: ['newest', 'newest'] });
    expect(await sees(ada)).toEqual({ mine: ['newest', 'newest'], theirs: [null, null] });
    expect(await filesSeenBy(tolu)).toEqual([newest]);
    expect(await filesSeenBy(ada)).toEqual([older, newest].sort());
    expect(await filesSeenBy(zoe)).toEqual([]);
    expect(await count(db, 'public.moods where pair_id is null')).toBe(1);
    expect(await count(db, 'public.pictures where pair_id is null')).toBe(1);
  });

  it('works the same whoever made the code', async () => {
    await share(ada, 'ada');
    await share(tolu, 'tolu');
    await pairUp(db, tolu, ada);
    expect(await sees(ada)).toEqual({ mine: ['ada', 'ada'], theirs: ['tolu', 'tolu'] });
    expect(await sees(tolu)).toEqual({ mine: ['tolu', 'tolu'], theirs: ['ada', 'ada'] });
  });

  it('replaces the shown picture, and keeps the one before it for both', async () => {
    await pairUp(db, ada, tolu);
    const one = await share(ada, 'one');
    const two = await share(ada, 'two');
    expect((await sees(tolu)).theirs).toEqual(['two', 'two']);
    expect(await filesSeenBy(tolu)).toEqual([one, two].sort());
  });

  it('hides everything after an unpair, and gives each person their own', async () => {
    await share(ada, 'solo');
    await pairUp(db, ada, tolu);
    const path = await share(ada, 'together');
    const result: PairingResult = await unpair(db, tolu);
    expect(dataOf(result).pair).toBeNull();
    expect(await sees(tolu)).toEqual({ mine: [null, null], theirs: null });
    expect(await filesSeenBy(tolu)).toEqual([]);
    expect(await sees(ada)).toEqual({ mine: ['together', 'together'], theirs: null });
    expect(await filesSeenBy(ada)).toContain(path);
  });

  it.each(['someone new', 'the same person'])('starts clean with %s', async (who) => {
    await share(ada, 'older solo');
    await pairUp(db, ada, tolu);
    await share(ada, 'from ada');
    await share(tolu, 'from tolu');
    await unpair(db, ada);
    const next = who === 'someone new' ? zoe : tolu;
    await pairUp(db, ada, next);
    for (const id of [ada, next]) {
      expect(await sees(id)).toEqual({ mine: [null, null], theirs: [null, null] });
      expect(dataOf(await getMyStatus(db, id)).me.has_history).toBe(id !== zoe);
    }
    expect(await filesSeenBy(zoe)).toEqual([]);
    expect(await filesSeenBy(ada)).toHaveLength(2);
    expect(await filesSeenBy(tolu)).toHaveLength(1);
    const path = await share(ada, 'fresh');
    expect((await sees(next)).theirs).toEqual(['fresh', 'fresh']);
    expect(await filesSeenBy(next)).toContain(path);
  });

  it('shows the next person something made since the last pair ended', async () => {
    await pairUp(db, ada, tolu);
    await share(ada, 'together');
    await unpair(db, ada);
    await share(ada, 'between');
    await pairUp(db, ada, zoe);
    expect((await sees(zoe)).theirs).toEqual(['between', 'between']);
    expect(await sees(tolu)).toEqual({ mine: [null, null], theirs: null });
    expect(await filesSeenBy(tolu)).toEqual([]);
  });

  it("keeps old things hidden after the old partner's account is deleted", async () => {
    await pairUp(db, ada, tolu);
    const path = await share(ada, 'for tolu');
    await db.query('delete from auth.users where id = $1', [tolu]);
    expect(await sees(ada)).toEqual({ mine: ['for tolu', 'for tolu'], theirs: null });
    await pairUp(db, ada, zoe);
    expect(await sees(zoe)).toEqual({ mine: [null, null], theirs: [null, null] });
    expect(await sees(ada)).toEqual({ mine: [null, null], theirs: [null, null] });
    expect(await filesSeenBy(zoe)).toEqual([]);
    expect(await filesSeenBy(ada)).toEqual([path]);
  });

  it('never shows the next person a picture started in the last pair', async () => {
    await pairUp(db, ada, tolu);
    const path = await startPath(db, ada);
    await upload(db, ada, path);
    await unpair(db, ada);
    await pairUp(db, ada, zoe);
    dataOf(await finishPicture(db, ada, path, 'for tolu'));
    expect((await sees(zoe)).theirs).toEqual([null, null]);
    expect(await sees(tolu)).toEqual({ mine: [null, null], theirs: null });
    expect([...(await filesSeenBy(zoe)), ...(await filesSeenBy(tolu))]).toEqual([]);
  });

  it.each(['solo', 'paired again'])('leaves behind a file from the last pair when starting again %s', async (when) => {
    await pairUp(db, ada, tolu);
    const old = await startPath(db, ada);
    await upload(db, ada, old);
    await unpair(db, ada);
    if (when === 'paired again') await pairUp(db, ada, zoe);
    const path = await startPath(db, ada);
    expect(path).not.toBe(old);
    expect(await startPath(db, ada)).toBe(path);
    if (when === 'solo') await pairUp(db, ada, zoe);
    for (const each of [old, path]) {
      expect(await finishPicture(db, ada, each)).toEqual(failure('picture_not_uploaded'));
    }
    await expect(upload(db, ada, old)).rejects.toMatchObject({ code: DENIED });
    for (const id of [tolu, zoe]) expect(await filesSeenBy(id)).toEqual([]);
    // Its owner can, or Storage would not let them remove it.
    expect(await filesSeenBy(ada)).toEqual([old]);
  });

  it('keeps the path when starting again after pairing', async () => {
    const path = await startPath(db, ada);
    await pairUp(db, ada, tolu);
    expect(await startPath(db, ada)).toBe(path);
  });

  it('shares a picture started while solo and finished once paired', async () => {
    const path = await startPath(db, ada);
    await upload(db, ada, path);
    await pairUp(db, ada, tolu);
    expect(await filesSeenBy(tolu)).toEqual([]);
    dataOf(await finishPicture(db, ada, path, 'now'));
    expect((await sees(tolu)).theirs).toEqual([null, 'now']);
    expect(await filesSeenBy(tolu)).toEqual([path]);
  });

  it('keeps other pairs apart', async () => {
    const yemi = await signUp(db, 'Yemi');
    await pairUp(db, ada, tolu);
    await pairUp(db, zoe, yemi);
    await share(ada, 'ada');
    const path = await share(zoe, 'zoe');
    expect((await sees(yemi)).theirs).toEqual(['zoe', 'zoe']);
    expect(await filesSeenBy(yemi)).toEqual([path]);
  });

  it('returns the new fields from the older functions too', async () => {
    await share(ada, 'ada');
    const { me, invite } = dataOf(await createInvite(db, ada));
    expect(me).toMatchObject({ mood: { words: 'ada' }, picture: { caption: 'ada' }, has_history: true });
    const { pair } = dataOf(await redeemInvite(db, tolu, invite!.code));
    expect(pair?.partner).toMatchObject({ mood: { words: 'ada' }, picture: { caption: 'ada' } });
  });
});

describe('picture files', () => {
  it('can be replaced until the picture is finished', async () => {
    const path = await startPath(db, ada);
    await upload(db, ada, path);
    expect(await upload(db, ada, path, { size: 2000 })).toEqual([{ name: path }]);
    dataOf(await finishPicture(db, ada, path));
    await expect(upload(db, ada, path, { size: 3000 })).rejects.toMatchObject({ code: DENIED });
    const update = "update storage.objects set metadata = '{}' returning name";
    expect(await runAsStorage(db, 'authenticated', ada, 'storage.object.upload', update)).toEqual([]);
    expect(await count(db, "storage.objects where metadata ->> 'size' = '2000'")).toBe(1);
  });

  it('cannot be renamed or moved to another bucket', async () => {
    const path = await startPath(db, ada);
    await upload(db, ada, path);
    for (const change of ["name = 'x.jpg'", 'bucket_id = null']) {
      await expect(
        runAsStorage(db, 'authenticated', ada, 'storage.object.upload', `update storage.objects set ${change}`),
      ).rejects.toMatchObject({ code: DENIED });
    }
  });

  it.each([
    '',
    'storage.object.sign_upload_url',
    'storage.object.upload_signed',
    'storage.object.upload_update',
    'storage.object.copy',
    'storage.object.move',
    'storage.tus.upload.create',
    'storage.tus.upload.part',
    'storage.s3.upload',
    'storage.s3.upload.create_multipart',
    'storage.s3.object.copy',
  ])('cannot be sent or replaced by the operation "%s"', async (operation) => {
    const path = await startPath(db, ada);
    await expect(upload(db, ada, path, {}, { operation })).rejects.toMatchObject({ code: DENIED });
    await upload(db, ada, path);
    await expect(upload(db, ada, path, {}, { operation })).rejects.toMatchObject({ code: DENIED });
    const update = "update storage.objects set metadata = '{}' returning name";
    expect(await runAsStorage(db, 'authenticated', ada, operation, update)).toEqual([]);
  });

  it('cannot carry more than 100 bytes of extra data, new or replaced', async () => {
    const path = await startPath(db, ada);
    const extra = (bytes: number) => JSON.stringify({ a: 'x'.repeat(bytes - 9) }).replace(':', ': ');
    expect(extra(100)).toHaveLength(100);
    const send = (bytes: number) => upload(db, ada, path, { size: 1 }, { userMetadata: extra(bytes) });
    await expect(send(101)).rejects.toMatchObject({ code: DENIED });
    expect(await send(100)).toEqual([{ name: path }]);
    await expect(send(101)).rejects.toMatchObject({ code: DENIED });
    const update = 'update storage.objects set user_metadata = $1::text::jsonb';
    await expect(
      runAsStorage(db, 'authenticated', ada, 'storage.object.upload', update, [extra(101)]),
    ).rejects.toMatchObject({ code: DENIED });
  });

  it('can be read for a signed link by both people', async () => {
    await pairUp(db, ada, tolu);
    const path = await sendPicture(db, ada);
    for (const id of [ada, tolu]) {
      const sql = "select id from storage.objects where bucket_id = 'pictures' and name = $1";
      expect(await runAsStorage(db, 'authenticated', id, 'storage.object.sign', sql, [path])).toHaveLength(1);
      expect(await runAsStorage(db, 'authenticated', id, 'storage.object.sign_many', sql, [path])).toHaveLength(1);
    }
  });

  it('cannot use any name but the one started', async () => {
    await pairUp(db, ada, tolu);
    const mine = await startPath(db, ada);
    const theirs = await startPath(db, tolu);
    const names = [theirs, `${randomUUID()}.jpg`, 'x.jpg', '', `a/${mine}`, mine.toUpperCase(), `${mine}\n`];
    for (const name of names) {
      await expect(upload(db, ada, name)).rejects.toMatchObject({ code: DENIED });
    }
    expect(await count(db, 'storage.objects')).toBe(0);
  });

  it('cannot be deleted by anyone', async () => {
    await pairUp(db, ada, tolu);
    await sendPicture(db, ada);
    await upload(db, ada, await startPath(db, ada));
    for (const id of [ada, tolu, zoe]) {
      expect(await runAs(db, 'authenticated', id, 'delete from storage.objects returning name')).toEqual([]);
    }
    expect(await count(db, 'storage.objects')).toBe(2);
  });

  it('are hidden from the other person until finished', async () => {
    await pairUp(db, ada, tolu);
    const path = await startPath(db, ada);
    await upload(db, ada, path);
    expect(await filesSeenBy(tolu)).toEqual([]);
    expect(await filesSeenBy(ada)).toEqual([path]);
  });

  it('give anon nothing', async () => {
    const path = await startPath(db, ada);
    await upload(db, ada, path);
    expect(await filesSeenBy(null, 'anon')).toEqual([]);
    expect(await filesSeenBy(ada, 'anon')).toEqual([]);
    await expect(
      runAsStorage(
        db,
        'anon',
        ada,
        'storage.object.upload',
        "insert into storage.objects (bucket_id, name) values ('pictures', $1)",
        [path],
      ),
    ).rejects.toMatchObject({ code: DENIED });
  });

  it('with odd names cause no error and are seen by nobody', async () => {
    await db.exec(`insert into storage.objects (bucket_id, name) values
      ('pictures', null), ('pictures', ''), ('pictures', 'x.jpg'), ('pictures', 'a/b.jpg'),
      ('pictures', '${'-'.repeat(36)}.jpg')`);
    const path = await sendPicture(db, ada);
    expect(await filesSeenBy(ada)).toEqual([path]);
    expect(await filesSeenBy(tolu)).toEqual([]);
  });
});

describe('the pictures bucket', () => {
  const bucket = async () =>
    (await db.query('select id, name, public, file_size_limit, allowed_mime_types from storage.buckets')).rows;
  const expected = [
    { id: 'pictures', name: 'pictures', public: false, file_size_limit: 1_048_576, allowed_mime_types: ['image/jpeg'] },
  ];

  it('is private, with both limits, and is put right if it was there already', async () => {
    expect(await bucket()).toEqual(expected);
    const file = join(__dirname, '..', 'migrations', '20261223000000_moods_and_pictures.sql');
    const insert = /insert into storage\.buckets[^;]*;/.exec(readFileSync(file, 'utf8'))![0];
    await db.exec('update storage.buckets set public = true, file_size_limit = null, allowed_mime_types = null');
    await db.exec(insert);
    expect(await bucket()).toEqual(expected);
  });

  it('has exactly four policies, for signed-in people only', async () => {
    const { rows } = await db.query(`
      select cmd, roles::text as roles from pg_policies where schemaname = 'storage' order by cmd`);
    expect(rows).toEqual(['DELETE', 'INSERT', 'SELECT', 'UPDATE'].map((cmd) => ({ cmd, roles: '{authenticated}' })));
  });
});
