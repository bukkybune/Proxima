import { AuthRetryableFetchError } from '@supabase/supabase-js';

import {
  createInvite,
  finishPicture,
  getMyStatus,
  redeemInvite,
  setMood,
  startPicture,
  unpair,
} from '@/lib/pairing';
import {
  failed,
  fakeSession,
  ok,
  paired,
  refused,
  resetFakes,
  supabase,
  unpaired,
} from '@/test/fake-supabase';
import { NEEDED_DATABASE_LEVEL } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

beforeEach(() => resetFakes());

it('calls the matching database function', async () => {
  await getMyStatus();
  await createInvite();
  await redeemInvite('K7M42RXH');
  await unpair();
  await setMood('id', '🔥', null);
  await startPicture();
  await finishPicture('a.jpg', 'second coffee');
  expect(supabase.rpc.mock.calls).toEqual([
    ['get_my_status', undefined],
    ['create_invite', undefined],
    ['redeem_invite', { p_code: 'K7M42RXH' }],
    ['unpair', undefined],
    ['set_mood', { p_client_id: 'id', p_emoji: '🔥', p_words: null }],
    ['start_picture', undefined],
    ['finish_picture', { p_path: 'a.jpg', p_caption: 'second coffee' }],
  ]);
});

it('returns the status on success', async () => {
  supabase.rpc.mockResolvedValue(ok(paired()));
  expect(await getMyStatus()).toEqual({ ok: true, data: paired() });
});

it.each([
  'not_signed_in',
  'already_paired',
  'not_paired',
  'invalid_code_format',
  'code_not_found',
  'code_expired',
  'own_code',
  'too_many_attempts',
  'emoji_invalid',
  'words_too_long',
  'daily_limit',
  'storage_full',
  'picture_not_uploaded',
])('passes on %s', async (error) => {
  supabase.rpc.mockResolvedValue(refused(error));
  expect(await getMyStatus()).toEqual({ ok: false, error });
});

it.each([
  [0, 'network'],
  [401, 'not_signed_in'],
  [500, 'unexpected'],
])('maps a failed call with status %p to %s', async (status, error) => {
  supabase.rpc.mockResolvedValue(failed(status));
  expect(await getMyStatus()).toEqual({ ok: false, error });
});

describe('after a 401', () => {
  const offline = { data: { session: null }, error: new AuthRetryableFetchError('offline', 0) };
  beforeEach(() => {
    resetFakes({ session: fakeSession() });
    supabase.rpc.mockResolvedValueOnce(failed(401));
  });

  it('refreshes the session and tries once more', async () => {
    supabase.rpc.mockResolvedValue(ok(paired()));
    expect(await redeemInvite('K7M42RXH')).toEqual({ ok: true, data: paired() });
    expect(supabase.auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledTimes(2);
    expect(supabase.rpc).toHaveBeenLastCalledWith('redeem_invite', { p_code: 'K7M42RXH' });
  });

  it('gives up after a second 401', async () => {
    supabase.rpc.mockResolvedValue(failed(401));
    expect(await getMyStatus()).toEqual({ ok: false, error: 'not_signed_in' });
    expect(supabase.rpc).toHaveBeenCalledTimes(2);
  });

  it('is a network problem when the refresh cannot get through', async () => {
    supabase.auth.refreshSession.mockResolvedValue(offline);
    expect(await getMyStatus()).toEqual({ ok: false, error: 'network' });
  });

  it('never tries again as someone else', async () => {
    supabase.auth.refreshSession.mockResolvedValue({
      data: { session: fakeSession('user-b') },
      error: null,
    });
    expect(await unpair()).toEqual({ ok: false, error: 'not_signed_in' });
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
  });
});

it('sends nothing when the session has expired and cannot be renewed', async () => {
  supabase.auth.getSession.mockResolvedValue({
    data: { session: null },
    error: new AuthRetryableFetchError('offline', 0),
  });
  expect(await getMyStatus()).toEqual({ ok: false, error: 'network' });
  expect(supabase.rpc).not.toHaveBeenCalled();
});

it('returns the path to upload to', async () => {
  supabase.rpc.mockResolvedValue({ data: { ok: true, data: { path: 'a.jpg' } }, error: null, status: 200 });
  expect(await startPicture()).toEqual({ ok: true, data: { path: 'a.jpg' } });
  supabase.rpc.mockResolvedValue(ok(paired()));
  expect(await startPicture()).toEqual({ ok: false, error: 'update_database' });
});

describe('a database that is older than the app', () => {
  const answers = {
    'has no level': { ...unpaired(), level: undefined },
    'has a low level': { ...unpaired(), level: NEEDED_DATABASE_LEVEL - 1 },
    'answers in the wrong shape': { level: NEEDED_DATABASE_LEVEL, me: { display_name: 'Ada' } },
  };

  afterEach(() => {
    Object.assign(globalThis, { __DEV__: true });
  });

  it.each([
    [true, 'update_database'],
    [false, 'not_ready'],
  ])('is noticed, and named when __DEV__ is %s as %s', async (isDev, error) => {
    Object.assign(globalThis, { __DEV__: isDev });
    for (const data of Object.values(answers)) {
      supabase.rpc.mockResolvedValue({ data: { ok: true, data }, error: null, status: 200 });
      expect(await getMyStatus()).toEqual({ ok: false, error });
    }
    supabase.rpc.mockResolvedValue(failed(404));
    expect(await getMyStatus()).toEqual({ ok: false, error });
  });

  it('may well be newer', async () => {
    supabase.rpc.mockResolvedValue(ok({ ...unpaired(), level: NEEDED_DATABASE_LEVEL + 1 }));
    expect(await getMyStatus()).toMatchObject({ ok: true });
  });
});

it.each([
  null,
  'text',
  {},
  { ok: false, error: 'made_up' },
])('maps the unknown shape %j to unexpected', async (data) => {
  supabase.rpc.mockResolvedValue({ data, error: null, status: 200 });
  expect(await getMyStatus()).toEqual({ ok: false, error: 'unexpected' });
});

it('never throws', async () => {
  supabase.rpc.mockRejectedValue(new Error('boom'));
  expect(await unpair()).toEqual({ ok: false, error: 'unexpected' });
});

it('leaves out nudges it does not know, and else gives the very same status', async () => {
  const status = paired();
  const known = { kind: 'thinking' as const, sent_at: '2026-12-30T16:00:00+00:00' };
  status.pair!.nudges.got = [known];
  supabase.rpc.mockResolvedValue(ok(status));
  const same = await getMyStatus();
  expect(same.ok && same.data).toBe(status);
  status.pair!.nudges.got = [{ ...known, kind: 'constructor' as 'thinking' }, known];
  const fewer = await getMyStatus();
  expect(fewer.ok && fewer.data.pair!.nudges.got).toEqual([known]);
});
