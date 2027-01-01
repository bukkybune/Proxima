import { router } from 'expo-router';
import { act, renderRouter, screen, within } from 'expo-router/testing-library';

import { slipOf } from '@/lib/countdown';
import { keepDrafts } from '@/lib/question';
import {
  callsTo,
  emitAppState,
  failed,
  fakeSession,
  lastArgs,
  memoriesPage,
  memoriesRpc,
  ok,
  paired,
  refused,
  resetFakes,
  supabase,
  type RpcReply,
} from '@/test/fake-supabase';
import { advance, press, pressAndConfirm, settle, type } from '@/test/helpers';
import type { Question, QuestionState, QuestionsPage, Since } from '@/types/more';
import { ERROR_MESSAGES } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const TITLE = 'Question of the day';
const WORDS = 'What made you smile today?';
const [D0, D1, D2] = ['2027-01-07', '2027-01-08', '2027-01-09'];
const question = (day: string, part: Partial<Question> = {}): Question => ({
  day, words: day === D1 ? WORDS : `Question of ${day}`, mine: null, they_answered: false, theirs: null, ...part,
});
const todo = (part: Partial<NonNullable<QuestionState>> = {}) => ({ day: D1, words: WORDS, they_answered: false, todo: 'answer' as const, ...part });
const mine = (words: string | null) => ({ id: 'a1', words });

let state: QuestionState;
let page: QuestionsPage;
let since: Since | null;
let countdown: { words: string; day: string; changed_at: string } | null;
const replies: Record<string, (args: Record<string, string | null>) => RpcReply | Promise<RpcReply>> = {};
const good = (data: unknown): RpcReply => ({ data: { ok: true, data }, error: null, status: 200 });
const status = () => {
  const one = paired();
  return { ...one, pair: { ...one.pair!, question: state, home: { ...one.pair!.home, since, countdown } } };
};

async function open(url = '/home') {
  await renderRouter('./src/app', { initialUrl: url });
  await settle();
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2027, 0, 8, 15) });
  resetFakes({ session: fakeSession() });
  state = todo();
  page = { today: question(D1), yesterday: null };
  since = null;
  countdown = null;
  for (const name of Object.keys(replies)) delete replies[name];
  supabase.rpc.mockImplementation(async (name, args) => {
    if (replies[name]) return replies[name](args ?? {});
    return name === 'get_questions' ? good(page) : ok(status());
  });
});

describe('the row on Home', () => {
  it('has the question, or that it was answered, in the place of the mood', async () => {
    await open();
    expect(screen.getByLabelText(`${TITLE}, ${WORDS}`)).toBeTruthy();
    expect(screen.getByText(WORDS).props.numberOfLines).toBe(1);
    expect(screen.queryByText('How are you?')).toBeNull();
    state = todo({ they_answered: true });
    await advance(15_000);
    expect(screen.getByText('Tolu has answered')).toBeTruthy();
    expect(screen.queryByText(WORDS)).toBeNull();
    state = todo({ they_answered: true, todo: 'read' });
    await advance(15_000);
    expect(screen.getByText('See')).toBeTruthy();
    state = null;
    await advance(15_000);
    expect(screen.getByText('How are you?')).toBeTruthy();
    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it('is not there without internet', async () => {
    await open();
    supabase.rpc.mockResolvedValue(failed(0));
    await advance(15_000);
    expect(screen.queryByText(TITLE)).toBeNull();
    expect(screen.getByText('How are you?')).toBeTruthy();
  });

  it('goes with "Not today" until the next one, also after the app was closed', async () => {
    await open();
    await press('Answer');
    expect(screen).toHavePathname('/question');
    await press('Not today');
    expect(screen).toHavePathname('/home');
    expect(screen.getByText('How are you?')).toBeTruthy();
    await act(async () => screen.unmount());
    await open();
    expect(screen.getByText('How are you?')).toBeTruthy();
    state = todo({ day: D2, words: 'A new one?' });
    await advance(15_000);
    expect(screen.getByText('A new one?')).toBeTruthy();
  });
});

it('"See" comes after "Not today" and an answer all the same', async () => {
  await open('/question');
  await press('Not today');
  expect(screen.queryByText(TITLE)).toBeNull();
  state = todo({ they_answered: true, todo: 'read' });
  await advance(15_000);
  expect(screen.getByText('See')).toBeTruthy();
});

it("yesterday's can be skipped too, and today's stays", async () => {
  page = { today: question(D1, { mine: mine('x') }), yesterday: question(D0, { they_answered: true }) };
  state = todo({ day: D0, they_answered: true });
  await open();
  await press('Answer');
  await press('Skip this one');
  expect(screen).toHavePathname('/home');
  expect(screen.queryByText(TITLE)).toBeNull();
  state = todo();
  await advance(15_000);
  expect(screen.getByText(WORDS)).toBeTruthy();
});

it('Memories are asked again after an answer was taken back on the page', async () => {
  const entry = { kind: 'question' as const, id: 'a1', at: '2027-01-08T10:00:00+00:00', mine: true, shared: true, question: WORDS, my_words: 'the bus came', their_words: 'you did' };
  memoriesRpc.mockImplementation(async () => ok(memoriesPage([entry])));
  page = { today: question(D1, { mine: mine('the bus came'), they_answered: true, theirs: { words: 'you did' } }), yesterday: null };
  state = null;
  await open('/memories');
  expect(screen.getByText('the bus came')).toBeTruthy();
  await act(async () => router.navigate('/question'));
  await settle();
  replies.take_back_answer = () => {
    memoriesRpc.mockImplementation(async () => ok(memoriesPage([])));
    page = { ...page, today: question(D1, { mine: mine(null), they_answered: true, theirs: { words: 'you did' } }) };
    return good({ remove: [] });
  };
  await pressAndConfirm('Take back');
  await act(async () => router.back());
  await settle();
  expect(screen.queryByText('the bus came')).toBeNull();
});

describe('the page', () => {
  it('takes an answer, then shows both, and can take it back', async () => {
    page = { today: question(D1, { they_answered: true }), yesterday: null };
    await open('/question');
    expect(screen.getByText('Tolu has answered.')).toBeTruthy();
    expect(screen.queryByText('Send')).toBeNull();
    await type('your answer', '  the   bus came ');
    replies.answer_question = () => good((page = { today: question(D1, { mine: mine('the bus came'), they_answered: true, theirs: { words: 'you did' } }), yesterday: null }));
    state = null;
    await press('Send');
    expect(lastArgs('answer_question')).toEqual({ p_id: expect.any(String), p_day: D1, p_words: 'the bus came', p_paired_at: paired().pair!.paired_at });
    for (const words of ['the bus came', 'you did', 'You', 'Tolu']) expect(screen.getByText(words)).toBeTruthy();
    expect(screen.queryByText('Not today')).toBeNull();
    replies.take_back_answer = () => {
      page = { today: question(D1, { mine: mine(null), they_answered: true, theirs: { words: 'you did' } }), yesterday: null };
      return good({ remove: [] });
    };
    const { question: asked } = await pressAndConfirm('Take back');
    expect(asked).toContain("can't answer this one again");
    expect(screen.getByText('Taken back.')).toBeTruthy();
    expect(screen.queryByText('Take back')).toBeNull();
  });

  it('says when the other person has not answered, and hears of it when they do', async () => {
    page = { today: question(D1, { mine: mine('me first') }), yesterday: question(D0, { mine: mine('x'), they_answered: true, theirs: { words: 'late one' } }) };
    state = null;
    await open('/question');
    expect(screen.getByText("Tolu hasn't answered yet.")).toBeTruthy();
    expect(screen.getByText('Yesterday')).toBeTruthy();
    expect(screen.getByText('late one')).toBeTruthy();
    page = { ...page, today: question(D1, { mine: mine('me first'), they_answered: true, theirs: { words: 'here I am' } }) };
    state = todo({ they_answered: true, todo: 'read' });
    await advance(15_000);
    await settle();
    expect(screen.getByText('here I am')).toBeTruthy();
    // Once read there is nothing new, and it does not ask on and on.
    state = null;
    const before = callsTo('get_questions');
    await advance(60_000);
    expect(callsTo('get_questions') - before).toBeLessThanOrEqual(1);
  });

  it('keeps what was typed when it fails, and sends the same again', async () => {
    await open('/question');
    await type('your answer', 'x'.repeat(81));
    await press('Send');
    expect(screen.getByText(ERROR_MESSAGES.answer_too_long)).toBeTruthy();
    expect(callsTo('answer_question')).toBe(0);
    await type('your answer', 'hello');
    replies.answer_question = () => failed(0);
    await press('Send');
    const first = lastArgs('answer_question')!.p_id;
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    expect(screen.getByLabelText('your answer').props.value).toBe('hello');
    await press('Send');
    expect(lastArgs('answer_question')!.p_id).toBe(first);
    // Other words are another answer. The first one did arrive, so that is what the page has then.
    await type('your answer', 'hello there');
    replies.answer_question = () => refused('changed');
    page = { today: question(D1, { mine: mine('hello') }), yesterday: null };
    await press('Send');
    expect(lastArgs('answer_question')).toMatchObject({ p_words: 'hello there' });
    expect(lastArgs('answer_question')!.p_id).not.toBe(first);
    expect(screen.getByText('hello')).toBeTruthy();
    expect(screen.getByText(ERROR_MESSAGES.changed)).toBeTruthy();
    expect(screen.queryByLabelText('your answer')).toBeNull();
  });

  it('open over 4 in the morning, it keeps the question with words in it, and then the words', async () => {
    await open('/question');
    await type('your answer', 'still writing');
    page = { today: question(D2), yesterday: null };
    state = todo({ day: D2, words: `Question of ${D2}` });
    await advance(15_000);
    await settle();
    const fields = screen.getAllByLabelText('your answer');
    expect(fields.map((one) => one.props.value)).toEqual(['', 'still writing']);
    expect(screen.getByText(WORDS)).toBeTruthy();
    // A day later it is over.
    page = { today: question('2027-01-10'), yesterday: null };
    replies.answer_question = () => refused('question_over');
    await press('Send');
    expect(screen.getByText('Question of 2027-01-10')).toBeTruthy();
    expect(screen.getByLabelText('your answer').props.value).toBe('still writing');
  });

  it('without internet says so, and tries again', async () => {
    replies.get_questions = () => failed(0);
    await open('/question');
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    delete replies.get_questions;
    await press('Try again');
    expect(screen.getByText(WORDS)).toBeTruthy();
    await act(async () => emitAppState('background'));
    await act(async () => emitAppState('active'));
    expect(callsTo('get_questions')).toBe(3);
  });
});

it('drafts for an answered question are let go', () => {
  const before = { today: question(D1), yesterday: null };
  const answered = { today: question(D1, { mine: mine('x') }), yesterday: null };
  expect(keepDrafts(before, answered, { [D1]: 'x' })).toEqual({ page: answered, drafts: {} });
});

describe('the days together', () => {
  const met = { words: 'we met', day: '2025-11-22', changed_at: 'c1' };
  const trip = (day: string) => ({ words: 'the trip', day, changed_at: 'c2' });

  it.each([
    ['31 days', trip('2027-02-08'), met, '412 days', '/together'],
    ['30 days', trip('2027-02-07'), met, '30 days', '/countdown'],
    ['no days', trip('2027-01-08'), met, 'today!', '/countdown'],
    ['a day that is over', trip('2027-01-07'), met, '412 days', '/together'],
    ['only a countdown', trip('2027-12-01'), null, '327 days', '/countdown'],
    ['one day', null, { ...met, day: '2027-01-07' }, '1 day', '/together'],
    ['the day itself', null, { ...met, day: '2027-01-08' }, 'today!', '/together'],
    ['a day ahead, where the other person is', null, { ...met, day: '2027-01-09' }, 'today!', '/together'],
    ['a day years ago', null, { ...met, day: '1990-01-08' }, '13,514 days', '/together'],
  ])('the paper on Home with %s', (_, one, other, big, where) => {
    const slip = slipOf({ countdown: one, since: other }, '2027-01-08')!;
    expect([slip.words.big, slip.page]).toEqual([big, where]);
  });

  it('are on Home and in Settings, without a whisper, and open their page', async () => {
    since = met;
    await open();
    expect(screen.queryByText('count the days?')).toBeNull();
    await press('412 days since we met');
    expect(screen).toHavePathname('/together');
    expect(screen.getByLabelText('since').props.value).toBe('we met');
    await act(async () => screen.unmount());
    await open('/settings');
    expect(within(screen.getByLabelText(/^Days together/)).getByText('412 days')).toBeTruthy();
  });

  it('are picked years back, never after today', async () => {
    await open('/together');
    await type('since', 'we met');
    expect(screen.getByLabelText('January 9')).toBeDisabled();
    expect(screen.getByLabelText('Later year')).toBeDisabled();
    for (let i = 0; i < 8; i += 1) await press('Earlier year');
    await press('May 4, 2019'.replace('May', 'January'));
    await press('Save');
    expect(lastArgs('save_since')).toMatchObject({ p_words: 'we met', p_day: '2019-01-04', p_seen: null });
    expect(screen).toHavePathname('/home');
  });
});

it('Memories have both answers, and take mine back', async () => {
  const entry = { kind: 'question' as const, id: 'a1', at: '2027-01-08T10:00:00+00:00', mine: true, shared: true, question: WORDS, my_words: 'the bus came', their_words: 'you did' };
  memoriesRpc.mockImplementation(async () => ok(memoriesPage([entry])));
  await open('/memories');
  await press(`${WORDS}, You: the bus came, Tolu: you did`);
  expect(screen).toHavePathname('/memory');
  replies.take_back_answer = () => {
    memoriesRpc.mockImplementation(async () => ok(memoriesPage([])));
    return good({ remove: [] });
  };
  await pressAndConfirm('Take back');
  await settle();
  expect(lastArgs('take_back_answer')).toEqual({ p_id: 'a1' });
  expect(screen).toHavePathname('/memories');
});
