import { act, renderRouter, screen, within } from 'expo-router/testing-library';
import { Dimensions, Keyboard, StyleSheet, TextInput } from 'react-native';

import {
  callsTo,
  failed,
  fakeSession,
  lastArgs,
  ok,
  paired,
  pending,
  refused,
  resetFakes,
  supabase,
  unpaired,
  type RpcReply,
} from '@/test/fake-supabase';
import { advance, press, settle, skipSignIn, type } from '@/test/helpers';
import { ERROR_MESSAGES, type PairingStatus } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const SET_AT = '2026-12-23T16:00:00+00:00';

function withMood(emoji: string, words: string | null = null, status = paired()): PairingStatus {
  status.me.mood = { emoji, words, set_at: SET_AT };
  status.me.has_history = true;
  return status;
}

async function open(status: PairingStatus | null, url = '/') {
  resetFakes({ session: status ? fakeSession() : null });
  if (status) supabase.rpc.mockResolvedValue(ok(status));
  await renderRouter('./src/app', { initialUrl: url });
  await settle();
  await skipSignIn(url);
}

const isChosen = (name: string) =>
  screen.queryByRole('button', { name, selected: true }) !== null;

describe('a quick mood', () => {
  it('shows at once, keeps the words, and ignores the current one', async () => {
    await open(withMood('😊', 'job hunting'));
    const reply = pending<RpcReply>();
    supabase.rpc.mockReturnValue(reply.promise);
    await press('Happy');
    expect(callsTo('set_mood')).toBe(0);
    await press('On it');
    expect(isChosen('On it')).toBe(true);
    expect(screen.getByLabelText('You, On it, job hunting')).toBeTruthy();
    expect(lastArgs('set_mood')).toEqual({
      p_client_id: expect.stringMatching(/^[\da-f-]{36}$/),
      p_emoji: '🔥',
      p_words: 'job hunting',
    });
    await act(async () => reply.resolve(ok(withMood('🔥', 'job hunting'))));
    expect(isChosen('On it')).toBe(true);
  });

  it('goes back and says why when it fails', async () => {
    await open(withMood('😊'));
    supabase.rpc.mockResolvedValue(refused('daily_limit'));
    await press('On it');
    expect(isChosen('Happy')).toBe(true);
    expect(screen.getByRole('alert')).toHaveTextContent(ERROR_MESSAGES.daily_limit);
    supabase.rpc.mockResolvedValue(ok(withMood('😴')));
    await press('Sleepy');
    expect(isChosen('Sleepy')).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['a while', () => advance(10_000)],
    [
      'a look at another tab',
      async () => {
        await press('Goals');
        await press('Home');
      },
    ],
  ])('takes the message away after %s', async (_name, pass) => {
    await open(withMood('😊'));
    supabase.rpc.mockResolvedValue(refused('daily_limit'));
    await press('On it');
    expect(screen.getByRole('alert')).toBeTruthy();
    await pass();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('asks for the status after a lost reply, because it may have worked', async () => {
    await open(withMood('😊'));
    supabase.rpc.mockResolvedValueOnce(failed(0)).mockResolvedValue(ok(withMood('🔥')));
    await press('On it');
    expect(callsTo('get_my_status')).toBe(2);
    expect(isChosen('On it')).toBe(true);
  });

  it('sends only the last of several that are waiting', async () => {
    await open(withMood('😊'));
    const first = pending<RpcReply>();
    supabase.rpc.mockReturnValueOnce(first.promise);
    await press('Sleepy');
    await press('Sick');
    await press('Loved');
    expect(isChosen('Loved')).toBe(true);
    supabase.rpc.mockResolvedValue(ok(withMood('🥰')));
    await act(async () => first.resolve(ok(withMood('😴'))));
    // The answer to the first must not show on top of the newest.
    expect(isChosen('Loved')).toBe(true);
    await settle();
    expect(callsTo('set_mood')).toBe(2);
    expect(lastArgs('set_mood')).toMatchObject({ p_emoji: '🥰' });
  });
});

it('shows the other person their mood and words', async () => {
  const status = paired();
  status.pair!.partner.mood = { emoji: '😴', words: 'second coffee', set_at: SET_AT };
  await open(status);
  expect(screen.getByLabelText("Tolu's picture, none yet, Sleepy, second coffee")).toBeTruthy();
  expect(screen.getByText('second coffee')).toBeTruthy();
});

describe('another emoji', () => {
  const field = () => screen.getByLabelText('Any emoji');
  const other = () => screen.getByLabelText('Another emoji');

  it('opens the page with the keyboard ready, and Write does not', async () => {
    await open(withMood('😊', 'old words'));
    expect(isChosen('Another emoji')).toBe(false);
    await press('Another emoji');
    expect(screen).toHavePathname('/mood');
    expect(field().props.autoFocus).toBe(true);
    await type('Any emoji', '😊🍜');
    supabase.rpc.mockResolvedValue(ok(withMood('🍜', 'old words')));
    await press('Save');
    expect(lastArgs('set_mood')).toMatchObject({ p_emoji: '🍜', p_words: 'old words' });
    expect(screen).toHavePathname('/home');
    await press('Write');
    expect(field().props.autoFocus).toBe(false);
  });

  it('shows one that is none of the six in place of the plus, and still changes it', async () => {
    await open(withMood('🍜', 'noodles'));
    expect(isChosen('Another emoji')).toBe(true);
    expect(within(other()).getByText('🍜')).toBeTruthy();
    expect(other().props.accessibilityValue).toEqual({ text: '🍜' });
    await press('Another emoji');
    expect(field()).toHaveDisplayValue('🍜');
    expect(callsTo('set_mood')).toBe(0);
    await press('Back');
    supabase.rpc.mockResolvedValue(ok(withMood('😊', 'noodles')));
    await press('Happy');
    expect(isChosen('Another emoji')).toBe(false);
    expect(within(other()).queryByText('🍜')).toBeNull();
  });

  it('goes to the field on the page itself, also after the keyboard was put away', async () => {
    const isOpen = jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true);
    await open(withMood('😊'), '/mood');
    expect(screen.getByText(/from your keyboard/)).toBeTruthy();
    const { focus, blur } = TextInput.prototype as unknown as Record<'focus' | 'blur', jest.Mock>;
    focus.mockClear();
    blur.mockClear();
    await press('Another emoji');
    expect([blur.mock.calls.length, focus.mock.calls.length]).toEqual([0, 1]);
    isOpen.mockReturnValue(false);
    await press('Another emoji');
    expect([blur.mock.calls.length, focus.mock.calls.length]).toEqual([1, 2]);
    expect(screen).toHavePathname('/mood');
    expect(field()).toHaveDisplayValue('😊');
  });

  it.each([320, 360, 390])('leaves all seven wide enough for a finger at %i', async (width) => {
    const size = { width, height: 640, scale: 2, fontScale: 2 };
    jest.spyOn(Dimensions, 'get').mockReturnValue(size);
    await open(withMood('😊'));
    const names = ['Happy', 'Sleepy', 'Stressed', 'Loved', 'Sick', 'On it', 'Another emoji'];
    for (const name of names) {
      const style = StyleSheet.flatten(screen.getByRole('button', { name }).props.style);
      expect(style.minWidth).toBeGreaterThanOrEqual(44);
      expect(style.height).toBeGreaterThanOrEqual(44);
    }
    expect(names.length * 44).toBeLessThanOrEqual(width);
  });
});

describe('/mood', () => {
  it('takes any one emoji and a few words, then goes back', async () => {
    await open(withMood('😊', 'old words'));
    await press('Write');
    expect(screen.getByLabelText('Any emoji')).toHaveDisplayValue('😊');
    expect(screen.getByLabelText('A few words')).toHaveDisplayValue('old words');
    await type('Any emoji', '😊x👩🏽\u200d💻');
    expect(screen.getByLabelText('Any emoji')).toHaveDisplayValue('👩🏽\u200d💻');
    await type('Any emoji', 'no');
    expect(screen.getByLabelText('Any emoji')).toHaveDisplayValue('👩🏽\u200d💻');
    await type('A few words', '  at   work ');
    supabase.rpc.mockResolvedValue(ok(withMood('👩🏽\u200d💻', 'at work')));
    await press('Save');
    expect(lastArgs('set_mood')).toMatchObject({ p_emoji: '👩🏽\u200d💻', p_words: 'at work' });
    expect(screen).toHavePathname('/home');
    expect(screen.getByText('at work')).toBeTruthy();
  });

  it('checks before it sends, and stays when it fails', async () => {
    await open(unpaired(), '/mood');
    await press('Save');
    expect(screen.getByText(ERROR_MESSAGES.emoji_invalid)).toBeTruthy();
    await press('Sleepy');
    await type('A few words', 'a'.repeat(41));
    await press('Save');
    expect(screen.getByText(ERROR_MESSAGES.words_too_long)).toBeTruthy();
    expect(callsTo('set_mood')).toBe(0);
    await type('A few words', '😊'.repeat(40));
    supabase.rpc.mockResolvedValue(failed(500));
    await press('Save');
    expect(screen.getByText(ERROR_MESSAGES.unexpected)).toBeTruthy();
    expect(screen).toHavePathname('/mood');
  });

  it('works without an account, and keeps it on the phone', async () => {
    await open(null);
    await press('On it');
    await press('Write');
    await type('A few words', 'job hunting');
    await press('Save');
    expect(screen.getByLabelText('You, On it, job hunting')).toBeTruthy();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });
});
