import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { AccessibilityInfo, Dimensions, StyleSheet } from 'react-native';

import { mergeNudges } from '@/state/nudges';
import {
  emitAppState,
  failed,
  fakeSession,
  ok,
  paired,
  pending,
  refused,
  resetFakes,
  supabase,
  type RpcReply,
} from '@/test/fake-supabase';
import { advance, press, settle } from '@/test/helpers';
import type { NudgeKind, Nudges } from '@/types/nudges';
import { ERROR_MESSAGES } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const NOW = new Date(2026, 11, 30, 18, 0);
const PAIRED_AT = paired().pair!.paired_at;
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const from = (kind: NudgeKind, minutes = 5) => ({ kind, sent_at: ago(minutes) });

/** What the server keeps. A nudge that is seen is gone from it. */
let nudges: Nudges;
const replies: Record<string, () => RpcReply | Promise<RpcReply>> = {};
const status = () => {
  const now = paired();
  now.pair!.nudges = nudges;
  return now;
};
const sent = (name: string) =>
  supabase.rpc.mock.calls.flatMap(([called, args]) => (called === name ? [args!] : []));

async function open(url = '/picture/them') {
  await renderRouter('./src/app', { initialUrl: url });
  await settle();
}
const THINKING = 'Thinking of you';
const DID_IT = 'Did you do it?';
const has = (label: string | RegExp) => screen.queryByLabelText(label) !== null;
const alertText = () => screen.queryByRole('alert')?.props.children ?? null;
const rising = () => screen.queryAllByTestId('rise', { includeHiddenElements: true }).length;

async function leaveAndReturn() {
  await act(async () => emitAppState('background'));
  await act(async () => emitAppState('active'));
  await settle();
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  resetFakes({ session: fakeSession() });
  nudges = { sent: { thinking: null, did_it: null }, got: [] };
  for (const name of Object.keys(replies)) delete replies[name];
  supabase.rpc.mockImplementation(async (name, args) => {
    const reply = await replies[name]?.();
    if (reply) return reply;
    if (name === 'send_nudge') {
      nudges = { ...nudges, sent: { ...nudges.sent, [args!.p_kind as NudgeKind]: ago(0) } };
    }
    if (name === 'see_nudges') {
      nudges = { ...nudges, got: nudges.got.filter((one) => one.sent_at > args!.p_until!) };
    }
    return ok(status());
  });
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
});
afterEach(() => jest.restoreAllMocks());

describe('sending', () => {
  it('raises the emoji with the tap, and says Sent only when it is', async () => {
    const reply = pending<RpcReply>();
    replies.send_nudge = () => reply.promise;
    await open();
    await press(THINKING);
    expect(rising()).toBe(1);
    expect(screen.queryByText('💭 Sent')).toBeNull();
    expect(sent('send_nudge')).toEqual([
      { p_id: expect.any(String), p_kind: 'thinking', p_paired_at: PAIRED_AT },
    ]);
    nudges.sent.thinking = ago(0);
    await act(async () => reply.resolve(ok(status())));
    await settle();
    expect(screen.getByText('💭 Sent')).toBeTruthy();
    expect(screen.getByText('👀 Did you do it?')).toBeTruthy();
    await advance(1_200);
    expect(rising()).toBe(0);
  });

  it('sends one for two quick taps, and none once it was sent', async () => {
    const reply = pending<RpcReply>();
    replies.send_nudge = () => reply.promise;
    await open();
    const button = screen.getByLabelText(DID_IT);
    await fireEvent.press(button);
    await fireEvent.press(button);
    nudges.sent.did_it = ago(0);
    await act(async () => reply.resolve(ok(status())));
    await settle();
    await press('Did you do it?, sent');
    expect(sent('send_nudge')).toHaveLength(1);
  });

  it.each([
    ['right', 0],
    ['an hour ahead', 60],
    ['an hour behind', -60],
  ])('gives the button back a minute after the answer, on a clock that is %s', async (_name, off) => {
    // Nothing new is heard meanwhile.
    supabase.rpc.mockImplementation(async (name) => {
      if (name === 'send_nudge') nudges = { ...nudges, sent: { thinking: ago(off), did_it: null } };
      return ok(status());
    });
    await open();
    await press(THINKING);
    await advance(59_000);
    expect(screen.getByText('💭 Sent')).toBeTruthy();
    await advance(3_000);
    expect(screen.getByText('💭 Thinking of you')).toBeTruthy();
    // Also when the page was closed and opened again.
    await press('Back');
    await act(async () => router.navigate('/picture/them'));
    await settle();
    expect(screen.getByText('💭 Thinking of you')).toBeTruthy();
  });

  it('can be sent again and again, each time with its emoji and its own id', async () => {
    let limitUntil = 0;
    replies.send_nudge = () => {
      if (Date.now() < limitUntil) return refused('nudge_limit');
      limitUntil = Date.now() + 60_000;
      nudges = { ...nudges, sent: { thinking: new Date().toISOString(), did_it: null } };
      return ok(status());
    };
    await open();
    for (let i = 0; i < 3; i += 1) {
      await press(THINKING);
      expect(rising()).toBe(1);
      expect(screen.getByText('💭 Sent')).toBeTruthy();
      expect(alertText()).toBeNull();
      await advance(1_200);
      expect(rising()).toBe(0);
      while (!has(THINKING)) await advance(100);
    }
    expect(new Set(sent('send_nudge').map((args) => args.p_id)).size).toBe(3);
  });

  it('forgets a lost answer once it was sent, with its message and its id', async () => {
    await open();
    replies.send_nudge = () => {
      nudges = { ...nudges, sent: { thinking: ago(0), did_it: null } };
      return failed(0);
    };
    await press(THINKING);
    await settle();
    expect(screen.getByText('💭 Sent')).toBeTruthy();
    await advance(62_000);
    expect(has(THINKING)).toBe(true);
    expect(alertText()).toBeNull();
    await press(THINKING);
    const [first, second] = sent('send_nudge').map((args) => args.p_id);
    expect(second).not.toBe(first);
  });

  it('tries the same one again after a lost answer, and a new one after a real no', async () => {
    await open();
    replies.send_nudge = () => failed(0);
    await press(THINKING);
    expect(alertText()).toBe(ERROR_MESSAGES.network);
    expect(screen.queryByText('💭 Sent')).toBeNull();
    replies.send_nudge = () => refused('nudge_limit');
    await press(THINKING);
    expect(alertText()).toBe(ERROR_MESSAGES.nudge_limit);
    delete replies.send_nudge;
    await press(THINKING);
    expect(alertText()).toBeNull();
    const [first, second, third] = sent('send_nudge').map((args) => args.p_id);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it('keeps what went wrong with one apart from the other, and lets go of it once sent', async () => {
    await open();
    replies.send_nudge = () => failed(0);
    await press(THINKING);
    delete replies.send_nudge;
    await press(DID_IT);
    expect(screen.getByText('👀 Sent')).toBeTruthy();
    expect(alertText()).toBe(ERROR_MESSAGES.network);
    // It had arrived after all.
    nudges.sent.thinking = ago(0);
    nudges = { ...nudges };
    await leaveAndReturn();
    expect(screen.getByText('💭 Sent')).toBeTruthy();
    expect(alertText()).toBeNull();
  });

  it('is only the words with reduce motion', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await open();
    await press(THINKING);
    expect(rising()).toBe(0);
    expect(screen.getByText('💭 Sent')).toBeTruthy();
  });

  it('works without a picture, and is not on your own', async () => {
    await open();
    expect(screen.getByText('No picture yet')).toBeTruthy();
    expect(screen.getByText('Nudge Tolu')).toBeTruthy();
    await act(async () => screen.unmount());
    await open('/picture/me');
    expect(screen.queryByText(/^Nudge/)).toBeNull();
  });

  it('puts the buttons under each other with large text', async () => {
    const width = () => {
      let node = screen.getByLabelText(THINKING).parent;
      while (node && !StyleSheet.flatten(node.props.style)?.flexBasis) node = node.parent;
      return StyleSheet.flatten(node!.props.style).flexBasis;
    };
    const size = { width: 360, height: 640, scale: 2, fontScale: 1 };
    const phone = jest.spyOn(Dimensions, 'get').mockReturnValue(size);
    await open();
    expect(width()).toBe(140);
    await act(async () => screen.unmount());
    phone.mockReturnValue({ ...size, fontScale: 2 });
    await open();
    expect(width()).toBeGreaterThan(360 / 2);
  });
});

describe('getting one', () => {
  it('is said on their picture, marked as seen, and stays while the page is open', async () => {
    nudges.got = [from('did_it', 2), from('thinking')];
    await open();
    expect(screen.getByText('Tolu: 👀 Did you do it? 2 min ago')).toBeTruthy();
    expect(screen.getByText('Tolu: 💭 Thinking of you, 5 min ago')).toBeTruthy();
    expect(sent('see_nudges')).toEqual([{ p_until: ago(2) }]);
    expect(nudges.got).toEqual([]);
    await leaveAndReturn();
    expect(screen.getByText('Tolu: 💭 Thinking of you, 5 min ago')).toBeTruthy();
  });

  it('does not ask in a loop while seeing fails', async () => {
    nudges.got = [from('thinking')];
    replies.see_nudges = () => failed(0);
    await open();
    await advance(9_000);
    expect(sent('see_nudges').length).toBeLessThan(3);
    delete replies.see_nudges;
    await advance(60_000);
    expect(nudges.got).toEqual([]);
    expect(alertText()).toBeNull();
  });

  it('shows a sign on Home until their picture was opened', async () => {
    await open('/home');
    expect(has('Tolu is thinking of you')).toBe(false);
    nudges = { ...nudges, got: [from('thinking')] };
    await leaveAndReturn();
    expect(sent('see_nudges')).toEqual([]);
    await press('Tolu is thinking of you');
    expect(screen).toHavePathname('/picture/them');
    expect(sent('see_nudges')).toHaveLength(1);
    await press('Back');
    expect(screen).toHavePathname('/home');
    expect(has('Tolu is thinking of you')).toBe(false);
  });

  it('pops the sign again for another of the same kind', async () => {
    nudges.got = [from('thinking')];
    await open('/home');
    const first = screen.getByTestId('pop-when');
    await leaveAndReturn();
    expect(screen.getByTestId('pop-when')).toBe(first);
    nudges = { ...nudges, got: [from('thinking', 1)] };
    await leaveAndReturn();
    expect(screen.getByTestId('pop-when')).not.toBe(first);
  });

  it('shows the newest one, and pops only when things may move', async () => {
    const pops = () =>
      Boolean(StyleSheet.flatten(screen.getByTestId('pop-when').props.style)?.animationName);
    nudges.got = [from('did_it', 1), from('thinking')];
    await open('/home');
    expect(has('Tolu asks, did you do it?')).toBe(true);
    expect(has('Tolu is thinking of you')).toBe(false);
    expect(pops()).toBe(true);
    await act(async () => screen.unmount());
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await open('/home');
    expect(pops()).toBe(false);
  });

  it('is nothing when this app does not know the sort yet', async () => {
    const strange = { kind: 'constructor', sent_at: ago(1) } as unknown as Nudges['got'][number];
    nudges.got = [strange, from('thinking')];
    await open('/home');
    await press('Tolu is thinking of you');
    expect(screen.getAllByText(/^Tolu: /)).toHaveLength(1);
    nudges = { ...nudges, got: [strange] };
    await act(async () => screen.unmount());
    await open('/home');
    expect(screen.getByLabelText('Settings')).toBeTruthy();
    expect(has(/^Tolu (is thinking|asks)/)).toBe(false);
  });

  it.each([320, 360, 390])('has room for a finger at %i wide', async (width) => {
    const size = { width, height: 640, scale: 2, fontScale: 2 };
    jest.spyOn(Dimensions, 'get').mockReturnValue(size);
    nudges.got = [from('thinking')];
    await open('/home');
    const { style } = screen.getByLabelText('Tolu is thinking of you').props;
    const { padding } = StyleSheet.flatten(style);
    expect((44 * width) / 390 + 2 * padding).toBeGreaterThanOrEqual(44 - 0.01);
  });
});

it('keeps each kind once, with the newest', () => {
  const old = from('thinking', 50);
  const other = from('did_it', 30);
  const fresh = from('thinking', 1);
  expect(mergeNudges([fresh], [other, old])).toEqual([fresh, other]);
  expect(mergeNudges([], [other, old])).toEqual([other, old]);
  expect(mergeNudges([{ ...other }], [other])[0]).toBe(other);
});
