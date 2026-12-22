import { act, renderRouter, screen, testRouter } from 'expo-router/testing-library';

import {
  callsTo,
  CODE,
  emitAppState,
  failed,
  fakeSession,
  ok,
  paired,
  pending,
  refused,
  resetFakes,
  supabase,
  unpaired,
  type RpcReply,
} from '@/test/fake-supabase';
import { advance, press, settle, type } from '@/test/helpers';
import type { PairingStatus } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const polls = () => callsTo('get_my_status');

async function openWith(status: PairingStatus) {
  resetFakes({ session: fakeSession() });
  supabase.rpc.mockResolvedValue(ok(status));
  await renderRouter('./src/app');
  await settle();
  expect(polls()).toBe(1);
}

describe('on /pair', () => {
  it('does not poll without a code', async () => {
    await openWith(unpaired());
    await advance(30_000);
    expect(polls()).toBe(1);
  });

  it('polls every 3 seconds with a code, and moves on when the partner redeems it', async () => {
    await openWith(unpaired(true));
    await advance(2_999);
    expect(polls()).toBe(1);
    await advance(1);
    expect(polls()).toBe(2);
    supabase.rpc.mockResolvedValue(ok(paired()));
    await advance(3_000);
    expect(screen).toHavePathname('/home');
  });

  it('starts when a code is created and stops when it expires', async () => {
    await openWith(unpaired());
    supabase.rpc.mockResolvedValue(ok(unpaired(true)));
    await press('Create a code');
    await advance(3_000);
    expect(polls()).toBe(2);
    supabase.rpc.mockResolvedValue(ok(unpaired()));
    await advance(3_000);
    expect(polls()).toBe(3);
    expect(screen.getByText('Create a code')).toBeTruthy();
    await advance(30_000);
    expect(polls()).toBe(3);
  });

  it('stops while /enter-code is on top', async () => {
    await openWith(unpaired(true));
    await testRouter.push('/enter-code');
    await advance(30_000);
    expect(polls()).toBe(1);
    await testRouter.back('/pair');
    await advance(3_000);
    expect(polls()).toBe(2);
  });

  it('keeps going after a failed poll', async () => {
    await openWith(unpaired(true));
    supabase.rpc.mockResolvedValue(failed(0));
    await advance(6_000);
    expect(polls()).toBe(3);
    expect(screen.getByText('K7M4-2RXH')).toBeTruthy();
  });
});

it('polls every 15 seconds on /home, and moves on after an unpair', async () => {
  await openWith(paired());
  await advance(14_999);
  expect(polls()).toBe(1);
  supabase.rpc.mockResolvedValue(ok(unpaired()));
  await advance(1);
  expect(polls()).toBe(2);
  expect(screen).toHavePathname('/pair');
});

it('stops in the background and refreshes once on return', async () => {
  await openWith(unpaired(true));
  await act(async () => emitAppState('background'));
  await advance(60_000);
  expect(polls()).toBe(1);
  await act(async () => emitAppState('active'));
  expect(polls()).toBe(2);
  await advance(3_000);
  expect(polls()).toBe(3);
});

it('never has two status calls running', async () => {
  await openWith(unpaired(true));
  const slow = pending<RpcReply>();
  supabase.rpc.mockReturnValueOnce(slow.promise);
  await advance(12_000);
  await act(async () => emitAppState('background'));
  await act(async () => emitAppState('active'));
  expect(polls()).toBe(2);
  await act(async () => slow.resolve(ok(unpaired(true))));
  await advance(3_000);
  expect(polls()).toBe(3);
});

describe('a poll overtaken by a change', () => {
  it('is ignored after a create', async () => {
    await openWith(unpaired(true));
    const stale = pending<RpcReply>();
    supabase.rpc.mockReturnValueOnce(stale.promise);
    await advance(3_000);
    const newer = unpaired(true);
    newer.invite!.code = '22223333';
    supabase.rpc.mockResolvedValueOnce(ok(newer));
    await press('Make a new code');
    await act(async () => stale.resolve(ok(unpaired(true))));
    expect(screen.getByText('2222-3333')).toBeTruthy();
    expect(screen.queryByText('K7M4-2RXH')).toBeNull();
  });

  it('is ignored after a redeem', async () => {
    await openWith(unpaired(true));
    const stale = pending<RpcReply>();
    supabase.rpc.mockReturnValueOnce(stale.promise);
    await advance(3_000);
    await press('I have a code');
    await type('Code', CODE);
    supabase.rpc.mockResolvedValueOnce(ok(paired()));
    await press('Pair');
    expect(screen).toHavePathname('/home');
    await act(async () => stale.resolve(ok(unpaired(true))));
    expect(screen).toHavePathname('/home');
  });

  it('is ignored while the change is still running, and no new poll is sent', async () => {
    await openWith(unpaired(true));
    const stale = pending<RpcReply>();
    const change = pending<RpcReply>();
    supabase.rpc.mockReturnValueOnce(stale.promise);
    await advance(3_000);
    supabase.rpc.mockReturnValueOnce(change.promise);
    await press('Make a new code');
    await act(async () => stale.resolve(ok(paired())));
    expect(screen).toHavePathname('/pair');
    await advance(9_000);
    expect(polls()).toBe(2);
    await act(async () => change.resolve(ok(unpaired(true))));
    await advance(3_000);
    expect(polls()).toBe(3);
  });

  it('is replaced by a fresh call when the change says the status is out of date', async () => {
    await openWith(unpaired(true));
    const stale = pending<RpcReply>();
    supabase.rpc.mockReturnValueOnce(stale.promise);
    await advance(3_000);
    supabase.rpc.mockResolvedValueOnce(refused('already_paired'));
    await press('Make a new code');
    expect(polls()).toBe(2);
    supabase.rpc.mockResolvedValue(ok(paired()));
    await act(async () => stale.resolve(ok(unpaired(true))));
    await settle();
    expect(polls()).toBe(3);
    expect(screen).toHavePathname('/home');
  });
});
