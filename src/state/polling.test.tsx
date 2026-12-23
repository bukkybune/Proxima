import { act, renderRouter, screen } from 'expo-router/testing-library';

import {
  callsTo,
  CODE,
  emitAppState,
  emitAuth,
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
import { advance, press, pressAndConfirm, settle, type } from '@/test/helpers';
import type { PairingStatus } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const polls = () => callsTo('get_my_status');

async function openWith(status: PairingStatus, initialUrl = '/pair') {
  resetFakes({ session: fakeSession() });
  supabase.rpc.mockResolvedValue(ok(status));
  await renderRouter('./src/app', { initialUrl });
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

  it('keeps polling on /enter-code, and moves on when the partner redeems the code', async () => {
    await openWith(unpaired(true));
    await press('I have a code');
    await advance(3_000);
    expect(polls()).toBe(2);
    supabase.rpc.mockResolvedValue(ok(paired()));
    await advance(3_000);
    expect(polls()).toBe(3);
    expect(screen).toHavePathname('/home');
  });

  it('does not poll on /enter-code without a code', async () => {
    await openWith(unpaired());
    await press('I have a code');
    await advance(30_000);
    expect(polls()).toBe(1);
  });

  it('keeps going after a failed poll', async () => {
    await openWith(unpaired(true));
    supabase.rpc.mockResolvedValue(failed(0));
    await advance(6_000);
    expect(polls()).toBe(3);
    expect(screen.getByText('K7M4-2RXH')).toBeTruthy();
  });
});

describe.each(['/home', '/notes', '/mood', '/settings'])('on %s', (url) => {
  it('polls every 15 seconds with a code', async () => {
    await openWith(unpaired(true), url);
    await advance(14_999);
    expect(polls()).toBe(1);
    await advance(1);
    expect(polls()).toBe(2);
  });

  it('does not poll without a code', async () => {
    await openWith(unpaired(), url);
    await advance(60_000);
    expect(polls()).toBe(1);
  });
});

it('never asks as a guest', async () => {
  resetFakes();
  await renderRouter('./src/app');
  await settle();
  await advance(60_000);
  await act(async () => emitAppState('background'));
  await act(async () => emitAppState('active'));
  expect(supabase.rpc).not.toHaveBeenCalled();
});

it('polls every 15 seconds when paired, and moves on after an unpair', async () => {
  await openWith(paired(), '/picture/them');
  await advance(14_999);
  expect(polls()).toBe(1);
  supabase.rpc.mockResolvedValue(ok(unpaired()));
  await advance(1);
  expect(polls()).toBe(2);
  expect(screen).toHavePathname('/home');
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
    await pressAndConfirm('Make a new code');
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
    await pressAndConfirm('Make a new code');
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
    await pressAndConfirm('Make a new code');
    expect(polls()).toBe(2);
    supabase.rpc.mockResolvedValue(ok(paired()));
    await act(async () => stale.resolve(ok(unpaired(true))));
    await settle();
    expect(polls()).toBe(3);
    expect(screen).toHavePathname('/home');
  });
});

describe('changes', () => {
  it('run one at a time', async () => {
    await openWith(unpaired());
    const first = pending<RpcReply>();
    supabase.rpc.mockReturnValueOnce(first.promise);
    await press('Create a code');
    await press('I have a code');
    await type('Code', CODE);
    await press('Pair');
    expect(callsTo('redeem_invite')).toBe(0);
    supabase.rpc.mockResolvedValue(ok(paired()));
    await act(async () => first.resolve(ok(unpaired(true))));
    await settle();
    expect(callsTo('redeem_invite')).toBe(1);
    expect(screen).toHavePathname('/home');
  });

  it('do not run once the person who queued them has signed out', async () => {
    await openWith(unpaired());
    const first = pending<RpcReply>();
    supabase.rpc.mockReturnValueOnce(first.promise);
    await press('Create a code');
    await press('I have a code');
    await type('Code', CODE);
    await press('Pair');
    await act(async () => emitAuth('SIGNED_OUT', null));
    await act(async () => emitAuth('SIGNED_IN', fakeSession('user-b')));
    await act(async () => first.resolve(ok(unpaired(true))));
    await settle();
    expect(callsTo('redeem_invite')).toBe(0);
    expect(screen.queryByText('K7M4-2RXH')).toBeNull();
  });

  it('are followed by the refresh that a return to the app asked for meanwhile', async () => {
    await openWith(unpaired());
    const change = pending<RpcReply>();
    supabase.rpc.mockReturnValueOnce(change.promise);
    await press('Create a code');
    await act(async () => emitAppState('background'));
    await act(async () => emitAppState('active'));
    expect(polls()).toBe(1);
    await act(async () => change.resolve(failed(500)));
    await settle();
    expect(polls()).toBe(2);
  });

  it.each([
    ['create', unpaired(), () => press('Create a code')],
    [
      'redeem',
      unpaired(),
      async () => {
        await press('I have a code');
        await press('Pair');
      },
    ],
    ['unpair', paired(), () => pressAndConfirm('Unpair')],
  ])('refresh the status when the reply to %s is lost', async (_name, before, change) => {
    await openWith(before, before.pair ? '/settings' : '/pair');
    supabase.rpc
      .mockResolvedValueOnce(failed(0))
      .mockResolvedValue(ok(before.pair ? unpaired() : paired()));
    await change();
    await settle();
    expect(polls()).toBe(2);
    expect(screen).toHavePathname(before.pair ? '/settings' : '/home');
    expect(screen.queryByText('Unpair')).toBeNull();
  });
});

describe('with something unresolved, also solo', () => {
  it('asks again every 15 seconds after a failed first load, until it works', async () => {
    resetFakes({ session: fakeSession() });
    supabase.rpc.mockResolvedValue(failed(0));
    await renderRouter('./src/app');
    await settle();
    await advance(30_000);
    expect(polls()).toBe(3);
    supabase.rpc.mockResolvedValue(ok(unpaired()));
    await advance(15_000);
    expect(screen).toHavePathname('/home');
    await advance(60_000);
    expect(polls()).toBe(4);
  });

  it('asks again after a mood whose reply was lost, until it knows', async () => {
    await openWith(unpaired(), '/home');
    supabase.rpc.mockResolvedValue(failed(0));
    await press('On it');
    const before = polls();
    await advance(15_000);
    expect(polls()).toBe(before + 1);
    const saved = unpaired();
    saved.me.mood = { emoji: '🔥', words: null, set_at: '2026-12-23T16:00:00+00:00' };
    supabase.rpc.mockResolvedValue(ok(saved));
    await advance(15_000);
    expect(screen.getByLabelText('You, On it')).toBeTruthy();
    await advance(60_000);
    expect(polls()).toBe(before + 2);
  });

  it('does not ask in the background', async () => {
    resetFakes({ session: fakeSession() });
    supabase.rpc.mockResolvedValue(failed(0));
    await renderRouter('./src/app');
    await settle();
    await act(async () => emitAppState('background'));
    await advance(60_000);
    expect(polls()).toBe(1);
  });
});
