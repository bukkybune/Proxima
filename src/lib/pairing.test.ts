import { AuthRetryableFetchError } from '@supabase/supabase-js';

import { createInvite, getMyStatus, redeemInvite, unpair } from '@/lib/pairing';
import { failed, ok, paired, refused, resetFakes, supabase } from '@/test/fake-supabase';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

beforeEach(() => resetFakes());

it('calls the matching database function', async () => {
  await getMyStatus();
  await createInvite();
  await redeemInvite('K7M42RXH');
  await unpair();
  expect(supabase.rpc.mock.calls).toEqual([
    ['get_my_status', undefined],
    ['create_invite', undefined],
    ['redeem_invite', { p_code: 'K7M42RXH' }],
    ['unpair', undefined],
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

it('treats a 401 as a network problem when the session could not be renewed', async () => {
  supabase.rpc.mockResolvedValue(failed(401));
  supabase.auth.getSession.mockResolvedValue({
    data: { session: null },
    error: new AuthRetryableFetchError('offline', 0),
  });
  expect(await getMyStatus()).toEqual({ ok: false, error: 'network' });
});

it.each([
  null,
  'text',
  {},
  { ok: true },
  { ok: true, data: { me: { display_name: 'Ada' } } },
  { ok: false, error: 'made_up' },
])('maps the unknown shape %j to unexpected', async (data) => {
  supabase.rpc.mockResolvedValue({ data, error: null, status: 200 });
  expect(await getMyStatus()).toEqual({ ok: false, error: 'unexpected' });
});

it('never throws', async () => {
  supabase.rpc.mockRejectedValue(new Error('boom'));
  expect(await unpair()).toEqual({ ok: false, error: 'unexpected' });
});
