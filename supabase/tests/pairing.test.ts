import { randomUUID } from 'node:crypto';

import type { PGlite } from '@electric-sql/pglite';

import { type PairingErrorCode } from '../../src/types/pairing';
import {
  DATABASE_LEVEL,
  count,
  createInvite,
  dataOf,
  getMyStatus,
  newCode,
  openDb,
  pairUp,
  redeemInvite,
  signUp,
  unpair,
} from './db';

const CODE = /^[2-9FHKLMRWXY]{8}$/;
const NOBODYS_CODE = '22222222';
const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?[+-]\d\d:\d\d$/;
const level = DATABASE_LEVEL;
const goals_version = expect.stringMatching(/^[0-9a-f]{32}$/);
const notes_version = expect.stringMatching(/^[0-9a-f]{32}$/);
const failure = (error: PairingErrorCode) => ({ ok: false, error });
const partner = (display_name: string) => ({ display_name, mood: null, picture: null });
const home = { time_zone: null, has_place: false, distance_km: null, both_up: false, countdown: null, since: null };
const nudges = { sent: { thinking: null, did_it: null }, got: [] };
const question = { day: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), words: expect.any(String), they_answered: false, todo: 'answer' };
const me = (display_name: string) => ({ ...partner(display_name), has_history: false });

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

const expire = (userId: string) =>
  db.query("update public.invite_codes set expires_at = now() - interval '1 second' where user_id = $1", [userId]);

const wrongCount = async (userId: string) => {
  const { rows } = await db.query<{ wrong_count: number }>(
    'select wrong_count from public.redeem_attempts where user_id = $1',
    [userId],
  );
  return rows[0]?.wrong_count ?? 0;
};

describe('not_signed_in', () => {
  it.each([
    ['no user', null],
    ['a user with no profile', randomUUID()],
  ])('is returned by every function for %s', async (_, userId) => {
    const expected = failure('not_signed_in');
    expect(await getMyStatus(db, userId)).toEqual(expected);
    expect(await createInvite(db, userId)).toEqual(expected);
    expect(await redeemInvite(db, userId, NOBODYS_CODE)).toEqual(expected);
    expect(await unpair(db, userId)).toEqual(expected);
  });
});

describe('get_my_status', () => {
  it('has the exact shape when there is nothing to show', async () => {
    expect(await getMyStatus(db, ada)).toEqual({
      ok: true,
      data: { me: me('Ada'), pair: null, invite: null, level, goals_version, notes_version, notes_new: false },
    });
  });

  it('has the exact shape with a live code, and shows it only to its owner', async () => {
    const code = await newCode(db, ada);
    expect(await getMyStatus(db, ada)).toEqual({
      ok: true,
      data: {
        me: me('Ada'),
        pair: null,
        invite: { code, expires_at: expect.stringMatching(ISO_TIME) },
        level,
        goals_version,
        notes_version,
        notes_new: false,
      },
    });
    expect(dataOf(await getMyStatus(db, tolu)).invite).toBeNull();
  });

  it('hides an expired code', async () => {
    await newCode(db, ada);
    await expire(ada);
    expect(dataOf(await getMyStatus(db, ada)).invite).toBeNull();
  });
});

describe('create_invite', () => {
  it('returns the fresh status with a code that lasts 24 hours', async () => {
    const result = await createInvite(db, ada);
    expect(result).toEqual({
      ok: true,
      data: {
        me: me('Ada'),
        pair: null,
        invite: { code: expect.stringMatching(CODE), expires_at: expect.stringMatching(ISO_TIME) },
        level,
        goals_version,
        notes_version,
        notes_new: false,
      },
    });
    const hours = (Date.parse(dataOf(result).invite!.expires_at) - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThan(24.1);
  });

  it('cancels the old code when a new one is made', async () => {
    const oldCode = await newCode(db, ada);
    const code = await newCode(db, ada);
    expect(code).not.toBe(oldCode);
    expect(await redeemInvite(db, tolu, oldCode)).toEqual(failure('code_not_found'));
    expect((await redeemInvite(db, tolu, code)).ok).toBe(true);
  });

  it('replaces an expired code', async () => {
    await newCode(db, ada);
    await expire(ada);
    const code = await newCode(db, ada);
    expect((await redeemInvite(db, tolu, code)).ok).toBe(true);
  });

  it('is refused for both people once paired', async () => {
    await pairUp(db, ada, tolu);
    expect(await createInvite(db, ada)).toEqual(failure('already_paired'));
    expect(await createInvite(db, tolu)).toEqual(failure('already_paired'));
  });

  it('tries again when the code is taken', async () => {
    const taken = await newCode(db, ada);
    const { rows } = await db.query<{ source: string }>(
      "select pg_get_functiondef('private.new_code()'::regprocedure) as source",
    );
    await db.exec(`
      create sequence private.test_calls;
      create or replace function private.new_code() returns text language sql volatile as
      $$ select case when nextval('private.test_calls') < 3 then '${taken}' else '99999999' end $$;
    `);
    try {
      expect(await newCode(db, tolu)).toBe('99999999');
      expect(dataOf(await getMyStatus(db, ada)).invite?.code).toBe(taken);
    } finally {
      await db.exec(`${rows[0]!.source}; drop sequence private.test_calls;`);
    }
  });

  it('uses the whole alphabet in every position', async () => {
    const { rows } = await db.query<{ code: string }>(
      'select private.new_code() as code from generate_series(1, 2000)',
    );
    expect(rows.every(({ code }) => CODE.test(code))).toBe(true);
    for (let position = 0; position < 8; position += 1) {
      expect(new Set(rows.map(({ code }) => code[position])).size).toBe(17);
    }
  });
});

describe('redeem_invite', () => {
  it('pairs both people, and each sees the other', async () => {
    const result = await redeemInvite(db, tolu, await newCode(db, ada));
    expect(result).toEqual({
      ok: true,
      data: {
        me: me('Tolu'),
        pair: { paired_at: expect.stringMatching(ISO_TIME), partner: partner('Ada'), home, nudges, question },
        invite: null,
        level,
        goals_version,
        notes_version,
        notes_new: false,
      },
    });
    expect(await getMyStatus(db, tolu)).toEqual(result);
    expect(await getMyStatus(db, ada)).toEqual({
      ok: true,
      data: {
        me: me('Ada'),
        pair: { paired_at: dataOf(result).pair!.paired_at, partner: partner('Tolu'), home, nudges, question },
        invite: null,
        level,
        goals_version,
        notes_version,
        notes_new: false,
      },
    });
    expect(dataOf(await getMyStatus(db, zoe)).pair).toBeNull();
  });

  it('works whichever of the two has the smaller id', async () => {
    const [low, high] = [ada, tolu].sort() as [string, string];
    await pairUp(db, low, high);
    await unpair(db, low);
    await pairUp(db, high, low);
    expect(await count(db, 'public.pairs where user_a = $1 and user_b = $2', [low, high])).toBe(2);
  });

  it('works once', async () => {
    const code = await newCode(db, ada);
    expect((await redeemInvite(db, tolu, code)).ok).toBe(true);
    expect(await redeemInvite(db, zoe, code)).toEqual(failure('code_not_found'));
    await unpair(db, ada);
    expect(await redeemInvite(db, tolu, code)).toEqual(failure('code_not_found'));
  });

  it("cancels the redeemer's own code", async () => {
    const tolusCode = await newCode(db, tolu);
    await pairUp(db, ada, tolu);
    expect(await count(db, 'public.invite_codes')).toBe(0);
    expect(await redeemInvite(db, zoe, tolusCode)).toEqual(failure('code_not_found'));
  });

  it('refuses an expired code', async () => {
    const code = await newCode(db, ada);
    await expire(ada);
    expect(await redeemInvite(db, tolu, code)).toEqual(failure('code_expired'));
    expect(dataOf(await getMyStatus(db, tolu)).pair).toBeNull();
  });

  it('accepts messy input', async () => {
    const messy = [
      (c: string) => ` ${c.slice(0, 4).toLowerCase()} ${c.slice(4).toLowerCase()}`,
      (c: string) => `${c.slice(0, 4)}-${c.slice(4)}`,
      (c: string) => `\t${c.slice(0, 4)}\u2013${c.slice(4)}\u00a0\n`,
    ];
    for (const mess of messy) {
      const code = await newCode(db, ada);
      expect((await redeemInvite(db, tolu, mess(code))).ok).toBe(true);
      await unpair(db, ada);
    }
  });

  it.each([null, '', '   ', '2222222', '222222222', '2222222O', '2222222!', '22222222\n1'])(
    'refuses %j as badly formed, without counting it',
    async (code) => {
      expect(await redeemInvite(db, tolu, code)).toEqual(failure('invalid_code_format'));
      expect(await wrongCount(tolu)).toBe(0);
    },
  );

  it('refuses your own code, without counting it', async () => {
    const code = await newCode(db, ada);
    expect(await redeemInvite(db, ada, code)).toEqual(failure('own_code'));
    expect(await wrongCount(ada)).toBe(0);
    expect(dataOf(await getMyStatus(db, ada)).invite?.code).toBe(code);
  });

  it('refuses someone already paired, for a real code or a wrong one, without counting it', async () => {
    await pairUp(db, ada, tolu);
    const code = await newCode(db, zoe);
    for (const userId of [ada, tolu]) {
      expect(await redeemInvite(db, userId, code)).toEqual(failure('already_paired'));
      expect(await redeemInvite(db, userId, NOBODYS_CODE)).toEqual(failure('already_paired'));
      expect(await wrongCount(userId)).toBe(0);
    }
    expect(dataOf(await getMyStatus(db, zoe)).invite?.code).toBe(code);
  });
});

describe('the limit on wrong codes', () => {
  const guess = async (userId: string, times: number) => {
    for (let i = 0; i < times; i += 1) {
      expect(await redeemInvite(db, userId, NOBODYS_CODE)).toEqual(failure('code_not_found'));
    }
  };
  const ageWindow = (userId: string, minutes: number) =>
    db.query(
      'update public.redeem_attempts set window_started_at = now() - make_interval(mins => $2) where user_id = $1',
      [userId, minutes],
    );

  it('still allows a correct code after 4 wrong ones', async () => {
    const code = await newCode(db, ada);
    await guess(tolu, 4);
    expect((await redeemInvite(db, tolu, code)).ok).toBe(true);
  });

  it('counts the 5th wrong code, then blocks even a correct one, for that person only', async () => {
    const code = await newCode(db, ada);
    await guess(tolu, 5);
    expect(await wrongCount(tolu)).toBe(5);
    expect(await redeemInvite(db, tolu, code)).toEqual(failure('too_many_attempts'));
    expect((await redeemInvite(db, zoe, code)).ok).toBe(true);
  });

  it('lifts 15 minutes after the first wrong code, and starts again from 1', async () => {
    const code = await newCode(db, ada);
    await guess(tolu, 5);
    await ageWindow(tolu, 14);
    expect(await redeemInvite(db, tolu, code)).toEqual(failure('too_many_attempts'));
    await ageWindow(tolu, 15);
    await guess(tolu, 1);
    expect(await wrongCount(tolu)).toBe(1);
    await guess(tolu, 4);
    expect(await redeemInvite(db, tolu, code)).toEqual(failure('too_many_attempts'));
  });

  it('runs from the first wrong code, not the latest', async () => {
    await guess(tolu, 1);
    await ageWindow(tolu, 14);
    await guess(tolu, 1);
    expect(
      await count(db, "public.redeem_attempts where user_id = $1 and window_started_at < now() - interval '13 minutes'", [tolu]),
    ).toBe(1);
  });

  it('counts expired codes', async () => {
    const code = await newCode(db, ada);
    await expire(ada);
    for (let i = 0; i < 5; i += 1) {
      expect(await redeemInvite(db, tolu, code)).toEqual(failure('code_expired'));
    }
    expect(await redeemInvite(db, tolu, code)).toEqual(failure('too_many_attempts'));
  });

  it('is not reset by a successful redeem', async () => {
    await guess(tolu, 4);
    await pairUp(db, ada, tolu);
    await unpair(db, tolu);
    await guess(tolu, 1);
    expect(await redeemInvite(db, tolu, await newCode(db, ada))).toEqual(failure('too_many_attempts'));
  });
});

describe('unpair', () => {
  it('is refused when not paired', async () => {
    expect(await unpair(db, ada)).toEqual(failure('not_paired'));
  });

  it('ends the pair for both, keeps the old row and leaves other pairs alone', async () => {
    const yemi = await signUp(db, 'Yemi');
    await pairUp(db, ada, tolu);
    await pairUp(db, zoe, yemi);
    expect(await unpair(db, ada)).toEqual({
      ok: true,
      data: { me: me('Ada'), pair: null, invite: null, level, goals_version, notes_version, notes_new: false },
    });
    expect(dataOf(await getMyStatus(db, tolu)).pair).toBeNull();
    expect(await unpair(db, tolu)).toEqual(failure('not_paired'));
    expect(await count(db, 'public.pairs where ended_at is not null')).toBe(1);
    expect(dataOf(await getMyStatus(db, zoe)).pair?.partner.display_name).toBe('Yemi');
  });

  it('lets both pair again, with each other or someone new', async () => {
    await pairUp(db, ada, tolu);
    await unpair(db, tolu);
    await pairUp(db, tolu, ada);
    expect(dataOf(await getMyStatus(db, ada)).pair?.partner.display_name).toBe('Tolu');
    await unpair(db, ada);
    await pairUp(db, zoe, ada);
    expect(dataOf(await getMyStatus(db, ada)).pair?.partner.display_name).toBe('Zoe');
    expect(dataOf(await getMyStatus(db, tolu)).pair).toBeNull();
    expect(await count(db, 'public.pairs')).toBe(3);
  });
});
