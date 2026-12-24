import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { AccessibilityInfo, Alert, Dimensions, ScrollView, StyleSheet } from 'react-native';

import {
  failed,
  fakeSession,
  notesPage,
  notesRpc,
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
import type { Envelope, Note, NotesPage } from '@/types/notes';
import { ERROR_MESSAGES, type PairingStatus } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const NOW = new Date(2026, 11, 24, 18, 0);
const at = (days: number, hour = 9, minute = 10) =>
  new Date(2026, 11, 24 + days, hour, minute).toISOString();

const note = (words: string, part: Partial<Note> = {}): Note => ({
  kind: 'note',
  id: `note-${words}`,
  mine: false,
  shared: true,
  at: at(0),
  words,
  quote: false,
  said_by: null,
  opens_at: null,
  waiting: false,
  ...part,
});
const MINE = { mine: true };
const VALENTINE = new Date(2027, 1, 14, 7).toISOString();
const envelope = (opens_at = VALENTINE): Envelope => ({ kind: 'envelope', id: 'env', opens_at });
const READY = note('Happy new week.', { at: at(-3), opens_at: at(0, 7) });

const has = (notes: NotesPage['notes'], rest?: Partial<NotesPage>) =>
  notesRpc.mockImplementation(async () => ok(notesPage(notes, rest)));
const sent = (name: string) =>
  notesRpc.mock.calls.flatMap(([called, args]) => (called === name ? [args] : []));

async function open(url = '/notes', status: PairingStatus = paired()) {
  supabase.rpc.mockResolvedValue(ok(status));
  await renderRouter('./src/app', { initialUrl: url });
  await settle();
  const list = screen.queryByTestId('notes');
  if (!list) return;
  await fireEvent(list, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 700 } } });
  await fireEvent(list, 'contentSizeChange', 390, 60_000);
  await advance(300);
}

const label = (name: RegExp | string) => screen.getByLabelText(name);
const tap = async (name: RegExp | string) => {
  await fireEvent.press(label(name));
  await settle();
};

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  resetFakes({ session: fakeSession() });
});
afterEach(() => jest.restoreAllMocks());

describe('the page', () => {
  it('shows what both wrote, when, and how a screen reader says it', async () => {
    has([
      note('You said you would rest today.'),
      note('Resting!', { ...MINE, at: at(0, 9, 32) }),
      note('Proud of you.', { at: at(-1) }),
      note('A while ago.', { at: at(-3) }),
      note('Last year.', { ...MINE, at: new Date(2025, 11, 30, 12).toISOString() }),
    ]);
    await open();
    for (const line of [
      'Tolu, 9:10 AM',
      'You, 9:32 AM',
      'Tolu, yesterday',
      'Tolu, December 21',
      'You, December 30, 2025',
    ]) {
      expect(screen.getByText(line)).toBeTruthy();
    }
    expect(label('Tolu wrote, You said you would rest today., 9:10 AM')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'You wrote, Resting!, 9:32 AM' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Write a note' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Seal one' })).toBeTruthy();
    expect(screen.queryByText('only you see this')).toBeNull();
  });

  it('shows a quote with who said it, or without', async () => {
    has([
      note('One step.', { quote: true, said_by: 'my grandma' }),
      note('We move.', { ...MINE, quote: true }),
    ]);
    await open();
    expect(screen.getByText('my grandma')).toBeTruthy();
    expect(label('Tolu wrote, One step., a quote, said by my grandma, 9:10 AM')).toBeTruthy();
    expect(label('You wrote, We move., a quote, 9:10 AM')).toBeTruthy();
  });

  it('tells sealed ones apart: own waiting, opened, and private ones', async () => {
    has([
      note('Wait for it.', { ...MINE, opens_at: VALENTINE, waiting: true }),
      note('It opened.', { at: at(-3), opens_at: at(-1, 7) }),
      note('Before you.', { ...MINE, at: at(-3), shared: false }),
    ]);
    await open();
    expect(screen.getByText('sealed until February 14, 2027')).toBeTruthy();
    expect(screen.getByText('Tolu, sealed December 21')).toBeTruthy();
    expect(screen.getByText('only you see this')).toBeTruthy();
    expect(label('You wrote, Before you., December 21, only you see this')).toBeTruthy();
  });

  it.each([
    ['one word', 'Hi'],
    ['160 characters', 'word '.repeat(32).trim()],
    ['only emojis', '🔥🥰😴'],
  ])('shows %s, on a narrow phone with large text', async (_name, words) => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 });
    has([note(words), note(words, { ...MINE, id: 'mine' })]);
    await open();
    expect(screen.getAllByText(words)).toHaveLength(2);
  });

  it('is not loaded on Home, and not again on each poll', async () => {
    has([note('Hi')]);
    await open('/home');
    await advance(45_000);
    expect(sent('get_notes')).toHaveLength(0);
    await press('Notes');
    await advance(60_000);
    expect(sent('get_notes')).toHaveLength(1);
  });

  it('keeps the reading place when a note comes in above, except at the top', async () => {
    has([note('Hi')]);
    await open();
    expect(screen.getByTestId('notes').props.maintainVisibleContentPosition).toMatchObject({
      autoscrollToTopThreshold: 60,
    });
  });

  it('loads when something came, and can be pulled', async () => {
    has([]);
    await open();
    has([note('Hi')], { version: 'v2' });
    supabase.rpc.mockResolvedValue(ok({ ...paired(), notes_version: 'v2', notes_new: true }));
    await advance(15_000);
    expect(screen.getByText('Hi')).toBeTruthy();
    has([note('Hello')], { version: 'v2' });
    await act(async () => screen.getByTestId('notes').props.refreshControl.props.onRefresh());
    await settle();
    expect(screen.getByText('Hello')).toBeTruthy();
  });

  it('shows nothing for a second, then Loading, then why it failed', async () => {
    const reply = pending<RpcReply>();
    notesRpc.mockReturnValueOnce(reply.promise);
    await open();
    expect(screen.queryByText('Loading')).toBeNull();
    await advance(1_000);
    expect(screen.getByText('Loading')).toBeTruthy();
    await act(async () => reply.resolve(failed(0)));
    await settle();
    expect(screen.getByRole('alert').props.children).toBe(ERROR_MESSAGES.network);
    await press('Try again');
    expect(screen.getByText('Write Tolu something small.')).toBeTruthy();
  });

  it('is clear about being for two', async () => {
    has([note('Mine.', { ...MINE, shared: false })]);
    await open('/notes', unpaired());
    expect(screen.getByText('Notes are for two.')).toBeTruthy();
    expect(screen.getByText('Mine.')).toBeTruthy();
    expect(screen.queryByText('only you see this')).toBeNull();
    expect(screen.queryByLabelText('Write a note')).toBeNull();
    expect(screen.queryByLabelText('Seal one')).toBeNull();
    await press('Invite');
    expect(screen).toHavePathname('/pair');
  });

  it('asks a guest to sign in, and loads nothing', async () => {
    resetFakes();
    await renderRouter('./src/app', { initialUrl: '/notes' });
    await settle();
    expect(screen.getByText('Sign in to write notes.')).toBeTruthy();
    expect(screen.queryByLabelText('Write a note')).toBeNull();
    await press('Create an account');
    expect(screen).toHavePathname('/sign-up');
    expect(notesRpc).not.toHaveBeenCalled();
  });

  it('shows nothing of theirs once the pair has ended', async () => {
    has([note('From Tolu.'), envelope(), note('Mine.', MINE)], { ready: [READY] });
    await open();
    const late = pending<RpcReply>();
    notesRpc.mockReturnValue(late.promise);
    supabase.rpc.mockResolvedValue(ok(unpaired()));
    await advance(15_000);
    expect(screen.queryByText('From Tolu.')).toBeNull();
    expect(screen.queryByLabelText(/Sealed note|null|undefined/)).toBeNull();
  });
});

describe('an envelope', () => {
  it('only wiggles before its day, and says when it opens', async () => {
    has([envelope()]);
    await open();
    expect(screen.getByText('sealed by Tolu until February 14, 2027')).toBeTruthy();
    await tap('Sealed note from Tolu, opens February 14, 2027');
    expect(screen.getByText('Nice try. It opens February 14, 2027.')).toBeTruthy();
    await advance(4_000);
    expect(screen.getByText('sealed by Tolu until February 14, 2027')).toBeTruthy();
    expect(sent('open_note')).toEqual([]);
  });

  it('says the time on its day', async () => {
    has([envelope(at(0, 19, 0))]);
    await open();
    await tap(/^Sealed note from Tolu/);
    expect(screen.getByText('Nice try. It opens today at 7:00 PM.')).toBeTruthy();
  });

  it('stays closed on a phone that is set a year ahead', async () => {
    jest.setSystemTime(new Date(2027, 11, 24));
    has([envelope()]);
    await open();
    await tap(/^Sealed note from Tolu/);
    expect(screen.getByText(/^Nice try/)).toBeTruthy();
    expect(sent('open_note')).toEqual([]);
  });

  it.each([true, false])('opens when it can, and moves down after a visit (still: %s)', async (isStill) => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(isStill);
    has([note('Hi')], { ready: [READY] });
    await open();
    expect(screen.getByText('from Tolu, you can open it now')).toBeTruthy();
    // Not in the screen in any way before it is opened.
    expect(screen.queryByText('Happy new week.')).toBeNull();
    has([READY, note('Hi')]);
    await tap('Sealed note from Tolu, you can open it now');
    expect(screen.getAllByText('Happy new week.')).toHaveLength(1);
    expect(screen.getByTestId('open-flap')).toBeTruthy();
    expect(sent('open_note')).toEqual([{ p_id: READY.id }]);
    await press('Home');
    await press('Notes');
    expect(screen.queryByTestId('open-flap')).toBeNull();
    expect(screen.getAllByText('Happy new week.')).toHaveLength(1);
  });

  it('goes from the screen when its writer deletes it, also just after it was opened', async () => {
    has([note('Hi')], { ready: [READY] });
    await open();
    has([READY, note('Hi')]);
    await tap(/you can open it now$/);
    expect(screen.getByText('Happy new week.')).toBeTruthy();
    has([note('Hi')], { version: 'v2' });
    supabase.rpc.mockResolvedValue(ok({ ...paired(), notes_version: 'v2' }));
    await advance(15_000);
    expect(screen.queryByText('Happy new week.')).toBeNull();
    expect(screen.queryByTestId('open-flap')).toBeNull();
    expect(screen.getByText('Hi')).toBeTruthy();
  });

  it('makes room for a caption of several lines', async () => {
    has([], { ready: [READY] });
    await open();
    const heightOf = () => {
      const box = screen.getByTestId('caption').parent!;
      return StyleSheet.flatten(box.props.style).height as number;
    };
    const before = heightOf();
    await fireEvent(screen.getByTestId('caption'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 366, height: 200 } },
    });
    expect(heightOf()).toBeGreaterThan(before + 100);
  });

  it('says nothing when opening does not get through, and is there again', async () => {
    has([], { ready: [READY] });
    await open();
    notesRpc.mockResolvedValue(failed(0));
    await tap(/you can open it now$/);
    expect(screen.getByText('Happy new week.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    has([], { ready: [READY] });
    await press('Home');
    await press('Notes, something new');
    expect(label(/you can open it now$/)).toBeTruthy();
  });
});

describe('deleting', () => {
  it('asks, and takes it away from both', async () => {
    has([note('Oops', MINE), note('Theirs')]);
    await open();
    expect(screen.queryByLabelText('Delete')).toBeNull();
    await tap(/^You wrote, Oops/);
    has([note('Theirs')], { version: 'v2' });
    const { question, buttons } = await pressAndConfirm('Delete');
    expect(question).toBe('Delete this note? It goes away for both of you.');
    expect(buttons).toEqual(['Cancel', 'Delete']);
    expect(sent('delete_note')).toEqual([{ p_id: 'note-Oops' }]);
    expect(screen.queryByText('Oops')).toBeNull();
    expect(screen.queryByLabelText('Delete')).toBeNull();
  });

  it('hides when an envelope is tapped', async () => {
    has([note('Mine', MINE), envelope()], { ready: [READY] });
    await open();
    await tap(/^You wrote, Mine/);
    expect(label('Delete')).toBeTruthy();
    await tap(/^Sealed note from Tolu, opens/);
    expect(screen.queryByLabelText('Delete')).toBeNull();
    await tap(/^You wrote, Mine/);
    await tap(/you can open it now$/);
    expect(screen.queryByLabelText('Delete')).toBeNull();
  });

  it('hides again, says less about a private one, and says why it failed', async () => {
    has([note('Old', { ...MINE, shared: false }), note('Theirs')]);
    await open();
    await tap(/^You wrote, Old/);
    expect(label('Delete')).toBeTruthy();
    await fireEvent.press(label(/^Tolu wrote, Theirs/));
    expect(screen.queryByLabelText('Delete')).toBeNull();
    await tap(/^You wrote, Old/);
    notesRpc.mockResolvedValue(failed(0));
    expect((await pressAndConfirm('Delete')).question).toBe('Delete this note? undefined');
    expect(screen.getByRole('alert').props.children).toBe(ERROR_MESSAGES.network);
    expect(screen.getByText('Old')).toBeTruthy();
  });
});

describe('writing', () => {
  const PAPER = 'to Tolu';
  const WHO = 'who said it? (you can skip it)';

  /** With the round button. An empty page has another. */
  async function startWriting() {
    await fireEvent.press(screen.getAllByLabelText('Write a note')[0]);
    await settle();
  }

  it('sends a note, and shows it', async () => {
    has([]);
    await open();
    await startWriting();
    expect(label(PAPER).props.autoFocus).toBe(true);
    await type(PAPER, '  Dinner\n at seven? ');
    has([note('Dinner at seven?', MINE)]);
    await press('Send');
    expect(sent('add_note')).toEqual([
      {
        p_id: expect.any(String),
        p_words: 'Dinner at seven?',
        p_is_quote: false,
        p_said_by: null,
        p_opens_on: null,
        p_paired_at: paired().pair!.paired_at,
      },
    ]);
    expect(screen).toHavePathname('/notes');
    expect(screen.getByText('Dinner at seven?')).toBeTruthy();
  });

  it('sends a quote, and forgets who said it when it is none', async () => {
    await open('/write-note');
    await type(PAPER, 'We move.');
    await press("it's a quote");
    await type(WHO, 'my grandma');
    notesRpc.mockResolvedValue(refused('daily_limit'));
    await press('Send');
    expect(sent('add_note')[0]).toMatchObject({ p_is_quote: true, p_said_by: 'my grandma' });
    expect(screen.getByRole('alert').props.children).toBe(ERROR_MESSAGES.daily_limit);
    await press("it's a quote");
    await press('Send');
    expect(sent('add_note')[1]).toMatchObject({ p_is_quote: false, p_said_by: null });
  });

  it('counts down near the limit, and refuses what is empty or too long', async () => {
    await open('/write-note');
    await press('Send');
    expect(screen.getByRole('alert').props.children).toBe(ERROR_MESSAGES.text_missing);
    await type(PAPER, 'a'.repeat(139));
    expect(screen.queryByLabelText(/characters left/)).toBeNull();
    await type(PAPER, '🔥'.repeat(140));
    expect(label('20 characters left')).toBeTruthy();
    await type(PAPER, 'a'.repeat(161));
    expect(screen.getByText('-1')).toBeTruthy();
    await press('Send');
    expect(screen.getByRole('alert').props.children).toBe(ERROR_MESSAGES.note_too_long);
    expect(sent('add_note')).toEqual([]);
  });

  it('sends once after a lost reply, and replaces it when the words changed', async () => {
    await open('/write-note');
    await type(PAPER, 'One');
    notesRpc.mockResolvedValue(failed(0));
    await press('Send');
    expect(screen).toHavePathname('/write-note');
    expect(label(PAPER).props.value).toBe('One');
    await press('Send');
    const [first, second] = sent('add_note');
    expect(second?.p_id).toBe(first?.p_id);
    await type(PAPER, 'Two');
    has([]);
    await press('Send');
    expect(sent('delete_note')).toEqual([{ p_id: first?.p_id }]);
    expect(sent('add_note')[2]).toMatchObject({ p_words: 'Two' });
    expect(sent('add_note')[2]?.p_id).not.toBe(first?.p_id);
    expect(screen).toHavePathname('/notes');
  });

  it('asks before words are thrown away', async () => {
    await open();
    await startWriting();
    await type(PAPER, 'Almost');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await press('Back');
    expect(screen).toHavePathname('/write-note');
    const [question, , buttons] = alert.mock.calls[0];
    expect([question, ...buttons!.map(({ text }) => text)]).toEqual([
      'Throw this note away?',
      'Keep writing',
      'Throw away',
    ]);
    await press('Back');
    expect(alert).toHaveBeenCalledTimes(2);
    expect(screen).toHavePathname('/write-note');
    await act(async () => buttons![1].onPress?.());
    await settle();
    expect(screen).toHavePathname('/notes');
    alert.mockClear();
    await startWriting();
    await press('Back');
    expect(screen).toHavePathname('/notes');
    expect(alert).not.toHaveBeenCalled();
  });

  /** Answers the question that Back asks. */
  async function throwAway() {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    alert.mockClear();
    await press('Back');
    await act(async () => alert.mock.calls[0][2]![1].onPress?.());
    await settle();
  }

  it('takes back a note that is thrown away while it is being sent', async () => {
    has([]);
    await open();
    await startWriting();
    await type(PAPER, 'Never mind');
    const slow = pending<RpcReply>();
    notesRpc.mockReturnValueOnce(slow.promise);
    await press('Send');
    // Nothing can be added to it now, and it still looks the same.
    expect(label(PAPER).props).toMatchObject({ editable: false, value: 'Never mind' });
    await throwAway();
    expect(screen).toHavePathname('/notes');
    expect(sent('delete_note')).toEqual([]);
    await act(async () => slow.resolve(ok(notesPage([note('Never mind', MINE)]))));
    await settle();
    expect(sent('delete_note')).toEqual([{ p_id: sent('add_note')[0]?.p_id }]);
    expect(screen.queryByText('Never mind')).toBeNull();
    expect(screen).toHavePathname('/notes');
  });

  it('takes back one whose reply was lost, but asks for nothing when none was sent', async () => {
    has([]);
    await open();
    await startWriting();
    await type(PAPER, 'Maybe');
    notesRpc.mockResolvedValueOnce(failed(0));
    await press('Send');
    expect(label(PAPER).props.editable).toBe(true);
    await throwAway();
    expect(sent('delete_note')).toEqual([{ p_id: sent('add_note')[0]?.p_id }]);
    await startWriting();
    await type(PAPER, 'Unsent');
    await throwAway();
    expect(sent('delete_note')).toHaveLength(1);
  });

  it('sends nothing more when it is thrown away while an earlier try is taken back', async () => {
    has([]);
    await open();
    await startWriting();
    await type(PAPER, 'One');
    notesRpc.mockResolvedValueOnce(failed(0));
    await press('Send');
    await type(PAPER, 'Two');
    const slow = pending<RpcReply>();
    notesRpc.mockReturnValueOnce(slow.promise);
    await press('Send');
    await throwAway();
    await act(async () => slow.resolve(ok(notesPage([]))));
    await settle();
    expect(sent('add_note')).toHaveLength(1);
  });

  it('counts who said it as written only for a quote, and says under it when it is too long', async () => {
    has([]);
    await open();
    await startWriting();
    await press("it's a quote");
    await type(WHO, 'x'.repeat(41));
    await type(PAPER, 'We move.');
    await press('Send');
    expect(sent('add_note')).toEqual([]);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    // On the paper, right after that line and before the chip.
    const words = [ERROR_MESSAGES.words_too_long, "it's a quote"];
    const shown = screen.getAllByText(/./).map((one) => one.props.children);
    expect(shown.filter((one) => words.includes(one))).toEqual(words);
    await type(PAPER, '');
    await press("it's a quote");
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    alert.mockClear();
    await press('Back');
    expect(alert).not.toHaveBeenCalled();
    expect(screen).toHavePathname('/notes');
  });

  it('closes without a question when the pair ends', async () => {
    await open('/write-note');
    await type(PAPER, 'For Tolu only');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    notesRpc.mockResolvedValue(refused('not_paired'));
    supabase.rpc.mockResolvedValue(ok(unpaired()));
    await press('Send');
    await advance(1_000);
    expect(screen).toHavePathname('/home');
    expect(alert).not.toHaveBeenCalled();
  });

  it('starts again on an empty paper for another person', async () => {
    await open('/write-note');
    await type(PAPER, 'For Tolu only');
    const other = paired();
    other.pair = { paired_at: '2026-12-24T23:00:00+00:00', partner: { ...other.pair!.partner, display_name: 'Eve' } };
    supabase.rpc.mockResolvedValue(ok(other));
    await advance(15_000);
    expect(label('to Eve').props.value).toBe('');
  });
});

describe('sealing', () => {
  it('sends it for the chosen day', async () => {
    await open('/write-note?seal=1');
    await type('to Tolu', 'Later');
    expect(screen.getByText('December')).toBeTruthy();
    expect(screen.queryByLabelText('Seal it')).toBeNull();
    await press('Later month');
    await press('Later month');
    expect(screen.getByText('February 2027')).toBeTruthy();
    await press('February 14, 2027');
    expect(label('February 14, 2027').props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByText(/^It opens February 14, 2027 at \d+:00 [AP]M, your time\.$/)).toBeTruthy();
    await press('Seal it');
    expect(sent('add_note')[0]).toMatchObject({ p_words: 'Later', p_opens_on: '2027-02-14' });
    expect(screen).toHavePathname('/notes');
  });

  it('goes from tomorrow to a year ahead', async () => {
    await open('/write-note?seal=1');
    const isOff = (name: string) => label(name).props.accessibilityState.disabled;
    expect(isOff('December 24')).toBe(true);
    expect(isOff('December 25')).toBe(false);
    expect(isOff('Earlier month')).toBe(true);
    for (let i = 0; i < 12; i += 1) await press('Later month');
    expect(screen.getByText('December 2027')).toBeTruthy();
    expect(isOff('December 24, 2027')).toBe(false);
    expect(isOff('December 25, 2027')).toBe(true);
    expect(isOff('Later month')).toBe(true);
  });

  it.each([true, false])('brings what follows a chosen day onto the screen (still: %s)', async (isStill) => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(isStill);
    const scroll = jest.spyOn(ScrollView.prototype as { scrollToEnd: () => void }, 'scrollToEnd');
    scroll.mockClear();
    await open('/write-note?seal=1');
    await advance(500);
    expect(scroll).not.toHaveBeenCalled();
    await press('December 25');
    await advance(200);
    expect(scroll).toHaveBeenCalledWith({ animated: !isStill });
  });

  it('says so when the chosen day has begun', async () => {
    jest.setSystemTime(new Date(2026, 11, 24, 23, 59, 30));
    await open('/write-note?seal=1');
    await press('December 25');
    expect(label('Seal it')).toBeTruthy();
    await advance(40_000);
    expect(screen.queryByLabelText('Seal it')).toBeNull();
    expect(screen.getByRole('alert').props.children).toBe(ERROR_MESSAGES.day_invalid);
    await press('December 26');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(label('Seal it')).toBeTruthy();
  });

  it('keeps everything when a fourth is refused', async () => {
    await open('/write-note?seal=1');
    await type('to Tolu', 'Later');
    await press('December 25');
    notesRpc.mockResolvedValue(refused('too_many_sealed'));
    await press('Seal it');
    expect(screen.getByRole('alert').props.children).toBe(ERROR_MESSAGES.too_many_sealed);
    expect(label('to Tolu').props.value).toBe('Later');
    expect(label('December 25').props.accessibilityState.selected).toBe(true);
  });
});

describe('the heart on the tab', () => {
  const NEW = { ...paired(), notes_new: true, notes_version: 'v2' };
  const heart = () => screen.queryByTestId('something-new');

  it('shows that something came, until Notes is opened', async () => {
    has([note('Hi')], { version: 'v2' });
    await open('/home', NEW);
    expect(heart()).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Notes, something new' })).toBeTruthy();
    await press('Notes, something new');
    expect(heart()).toBeNull();
    // Even if the next status is slow.
    supabase.rpc.mockReturnValue(pending<RpcReply>().promise);
    await press('Home');
    expect(heart()).toBeNull();
  });

  it('stays for an envelope that can be opened', async () => {
    has([], { ready: [READY], version: 'v2' });
    await open('/home', NEW);
    await press('Notes, something new');
    await press('Home');
    expect(heart()).toBeTruthy();
    await press('Notes, something new');
    has([READY], { version: 'v2' });
    supabase.rpc.mockResolvedValue(ok({ ...NEW, notes_new: false }));
    await tap(/you can open it now$/);
    await press('Home');
    expect(heart()).toBeNull();
  });

  it('is not there for someone solo', async () => {
    await open('/home', { ...unpaired(), notes_new: true });
    expect(heart()).toBeNull();
  });
});
