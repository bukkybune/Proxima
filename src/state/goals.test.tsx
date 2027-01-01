import { Paths, type Directory } from 'expo-file-system';
import { act, cleanup, fireEvent, screen, testRouter } from 'expo-router/testing-library';
import { AccessibilityInfo } from 'react-native';

import {
  LIST,
  NO_SIDE,
  bucket,
  callsTo,
  download,
  emitAppState,
  emitAuth,
  failed,
  fakeSession,
  goalOf,
  goals,
  goalsRpc,
  jpeg,
  ok,
  okGoals,
  paired,
  pending,
  refused,
  resetFakes,
  sideOf,
  supabase,
  todoOf,
  unpaired,
  type RpcReply,
} from '@/test/fake-supabase';
import {
  PATH,
  becomeSolo,
  changeGoals,
  job,
  lastSent,
  looseOf,
  money,
  open,
  openTheirs,
  sent,
  server,
  startGoals,
} from '@/test/goals-server';
import { advance, press, pressAndConfirm, settle, type } from '@/test/helpers';
import type { Todo } from '@/types/goals';
import { ERROR_MESSAGES } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

function files(folder: Directory = Paths.cache): string[] {
  return folder
    .list()
    .flatMap((item) => ('list' in item ? files(item) : [item.name]))
    .filter((name) => name.endsWith('.jpg'));
}

beforeEach(startGoals);

describe('loading', () => {
  it('asks for the goals once, and again only when the version changes', async () => {
    await open();
    expect(sent('get_goals')).toHaveLength(1);
    await advance(45_000);
    expect(callsTo('get_my_status')).toBe(4);
    expect(sent('get_goals')).toHaveLength(1);
    changeGoals({ mine: looseOf(todoOf('Read more')) });
    await advance(15_000);
    expect(sent('get_goals')).toHaveLength(2);
    expect(screen.getByText('Read more')).toBeTruthy();
  });

  it('throws away an answer that a change made too old', async () => {
    changeGoals({ mine: looseOf(todoOf('Old one', { shared: false })) }, 'v1');
    await open();
    const late = pending<RpcReply>();
    server.replies.get_goals = [late.promise];
    server.status = { ...server.status, goals_version: 'v2' };
    await advance(15_000);
    changeGoals({ mine: looseOf(todoOf('New one', { shared: false })) }, 'v3');
    await press('Done: Old one');
    await act(async () => late.resolve(okGoals(goals({ version: 'v2', mine: sideOf(job()) }))));
    await settle();
    expect(screen.getByText('New one')).toBeTruthy();
    expect(screen.queryByText('My goals')).toBeNull();
  });

  it('says so when the first load fails, tries again by itself, and leaves Home as it was', async () => {
    const failure = failed(500);
    server.replies.get_goals = [failure, failure];
    await open();
    expect(screen.getByText(ERROR_MESSAGES.unexpected)).toBeTruthy();
    await press('Home');
    expect(screen.queryByText('This week')).toBeNull();
    expect(screen.getByText('How are you?')).toBeTruthy();
    await press('Goals');
    await press('Try again');
    expect(screen.getByText(ERROR_MESSAGES.unexpected)).toBeTruthy();
    await advance(15_000);
    expect(screen.getByText('My goals')).toBeTruthy();
  });

  it('does not accept goals in an unknown shape', async () => {
    server.replies.get_goals = [{ data: { ok: true, data: { version: 'v1' } }, error: null, status: 200 }];
    await open();
    expect(screen.getByText(ERROR_MESSAGES.update_database)).toBeTruthy();
  });

  it('drops theirs as soon as the status says the pair ended', async () => {
    server.now.theirs = { ...sideOf(money()), lists: [{ ...LIST, name: 'Theirs' }] };
    await open();
    await press('Tolu');
    expect(screen.getByText('Theirs')).toBeTruthy();
    server.status = { ...unpaired(), goals_version: 'v2' };
    server.replies.get_goals = [pending<RpcReply>().promise];
    await advance(15_000);
    expect(screen.queryByText('Theirs')).toBeNull();
    expect(screen.queryByLabelText('Tolu')).toBeNull();
    expect(screen.getByText('My goals')).toBeTruthy();
  });

  it("does not show one pair's goals under the next person's name", async () => {
    server.now.theirs = { ...sideOf(money()), lists: [{ ...LIST, name: 'Theirs' }] };
    await open();
    await press('Tolu');
    server.status = { ...paired(), goals_version: 'v2' };
    server.status.pair!.paired_at = '2026-12-24T16:00:00.123456+00:00';
    server.status.pair!.partner.display_name = 'Bisi';
    server.replies.get_goals = [pending<RpcReply>().promise];
    await advance(15_000);
    expect(screen.getByLabelText('Bisi')).toBeTruthy();
    expect(screen.queryByText('Theirs')).toBeNull();
  });

  it('throws away an answer that left before the new pair', async () => {
    await open();
    await press('Tolu');
    const late = pending<RpcReply>();
    server.replies.get_goals = [late.promise];
    server.status = { ...server.status, goals_version: 'v2' };
    await advance(15_000);
    const pair = { ...server.status.pair!, paired_at: '2026-12-24T16:00:00.123456+00:00' };
    server.status = { ...server.status, pair, goals_version: 'v3' };
    await advance(15_000);
    server.now = goals({ version: 'v3', mine: sideOf(job()), theirs: looseOf(todoOf('Run more')) });
    await act(async () => late.resolve(okGoals(goals({ version: 'v2', theirs: looseOf(todoOf('Save money')) }))));
    await settle();
    await press('Tolu');
    expect(screen.getByText('Run more')).toBeTruthy();
    expect(screen.queryByText('Save money')).toBeNull();
  });

  it('clears everything when someone else signs in', async () => {
    await open();
    server.replies.get_goals = [pending<RpcReply>().promise];
    await act(async () => emitAuth('SIGNED_IN', fakeSession('user-b')));
    await settle();
    await press('Goals');
    expect(screen.queryByText('My goals')).toBeNull();
  });
});

describe('the to-dos', () => {
  it('shows each to-do with its line and its button', async () => {
    await open();
    expect(screen.getByLabelText('Fix my resume, Tolu checked it')).toBeTruthy();
    expect(screen.getByLabelText('Send it, waiting for Tolu')).toBeTruthy();
    expect(screen.getByLabelText('Message a recruiter, to do, by Friday, for Get a job')).toBeTruthy();
    expect(screen.getByLabelText('I did it: Message a recruiter')).toBeTruthy();
    expect(screen.queryByLabelText(/^(Undo|Check off|Done|Nudge)/)).toBeNull();
    expect(screen.getByText('2 to go and the week is yours')).toBeTruthy();
  });

  it('opens an open one to change it, and the others to look', async () => {
    await open();
    await press('Message a recruiter, to do, by Friday, for Get a job');
    expect(screen).toHavePathname('/edit-todo');
    await press('Back');
    await press('Send it, waiting for Tolu');
    expect(screen).toHavePathname('/todo');
    await press("It's not done yet");
    expect(lastSent('move_todo')).toMatchObject({ p_id: 'todo-Send-it', p_action: 'take_back' });
    expect(screen).toHavePathname('/goals');
  });

  it('checks off alone what nobody else sees, and can undo it all week', async () => {
    const goal = (state: 'open' | 'done') =>
      sideOf(
        goalOf('Get a job', [
          todoOf('10 pages', { shared: false, state, checked_by: state === 'done' ? 'me' : null }),
        ])
      );
    changeGoals({ mine: goal('open') });
    await open();
    expect(screen.getByText('only you see this, for Get a job')).toBeTruthy();
    changeGoals({ mine: goal('done') });
    await press('Done: 10 pages');
    expect(lastSent('move_todo')).toEqual({
      p_id: 'todo-10-pages',
      p_action: 'check_off',
      p_seen: null,
      p_proof_path: null,
    });
    expect(screen.getByText('The week is yours')).toBeTruthy();
    await press('10 pages, you checked it, only you see this');
    await press('Back');
    changeGoals({ mine: goal('open') });
    await press('Undo: 10 pages');
    expect(lastSent('move_todo')).toMatchObject({ p_action: 'undo' });
    expect(screen.queryByLabelText('Undo: 10 pages')).toBeNull();
  });

  it('offers a suggestion for it, and says so when that came too late', async () => {
    const suggestions = [{ id: 's1', words: 'Ask for a referral', day: 5 as const }];
    changeGoals({ mine: sideOf({ ...goalOf('Get a job', []), suggestions }) });
    await open();
    expect(screen.getByText('Tolu suggested for Get a job')).toBeTruthy();
    expect(screen.getByText('by Friday')).toBeTruthy();
    changeGoals({ mine: sideOf(goalOf('Get a job', [])) });
    server.replies.answer_suggestion = [refused('gone')];
    await advance(500);
    await press('Add: Ask for a referral');
    expect(lastSent('answer_suggestion')).toEqual({ p_id: 's1', p_add: true });
    expect(screen.getByText(ERROR_MESSAGES.gone)).toBeTruthy();
    expect(screen.queryByText(/Tolu suggested/)).toBeNull();
    await advance(10_000);
    expect(screen.queryByText(ERROR_MESSAGES.gone)).toBeNull();
  });

  it('keeps what was done once it is reached', async () => {
    const done = todoOf('Send it', { state: 'done', checked_by: 'me', shared: false });
    changeGoals({ mine: { ...sideOf(), reached: [goalOf('Get a job', [done])] } });
    await open();
    expect(screen.getByText('Send it')).toBeTruthy();
    expect(screen.queryByLabelText('Undo: Send it')).toBeNull();
  });

  it('of the other person has only what waits for this one', async () => {
    await openTheirs();
    expect(screen.getByLabelText('Pack lunch, you checked it')).toBeTruthy();
    expect(screen.getByLabelText("Cook at home, Tolu says it's done")).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^No takeout/ })).toBeNull();
    expect(screen.queryByLabelText(/^(add a|I did it|Done)/)).toBeNull();
    expect(screen.getByText('Tolu is on the way')).toBeTruthy();
    expect(screen.getByText('Got an idea for Tolu?')).toBeTruthy();
    const said = server.now.theirs!.goals[0].todos[1].said_at;
    const cooked = todoOf('Cook at home', { state: 'done', checked_by: 'me' });
    changeGoals({ theirs: sideOf(goalOf('Save money', [cooked])) });
    await press('Check off: Cook at home');
    expect(lastSent('move_todo')).toEqual({
      p_id: 'todo-Cook-at-home',
      p_action: 'check_off',
      p_seen: said,
      p_proof_path: null,
    });
    expect(screen.getByText('Tolu did it all')).toBeTruthy();
    server.replies.move_todo = [refused('too_many_todos')];
    await press('Undo: Cook at home');
    expect(screen.getByText(ERROR_MESSAGES.too_many_todos)).toBeTruthy();
    expect(screen.getByLabelText('Cook at home, you checked it')).toBeTruthy();
  });

  it('leads to one that waits, which can be not yet', async () => {
    await openTheirs();
    await press("Cook at home, Tolu says it's done");
    expect(screen.getByLabelText('Check off')).toBeTruthy();
    await press('Not yet');
    expect(lastSent('move_todo')).toMatchObject({ p_action: 'not_yet' });
    expect(screen).toHavePathname('/goals');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('takes a suggestion, and says so once', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await openTheirs();
    await press('Suggest');
    expect(screen.getByLabelText('one small thing')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'no', selected: true })).toBeTruthy();
    await press('Save money');
    await type('one small thing', 'Cancel the gym');
    await press('Suggest');
    expect(lastSent('suggest_todo')).toMatchObject({
      p_goal_id: 'goal-Save-money',
      p_words: 'Cancel the gym',
      p_day: null,
    });
    expect(screen).toHavePathname('/goals');
    expect(screen.getByText('Suggested.')).toBeTruthy();
    expect(announce).toHaveBeenCalledWith('Suggested.');
    await press('Notes');
    await press('Goals');
    expect(screen.queryByText('Suggested.')).toBeNull();
  });
});

describe('the forms', () => {
  it('does not add twice after a lost reply', async () => {
    await open();
    await press('Add something');
    await press('A to-do');
    await type('one small thing', 'Ask for a referral');
    await press('Friday');
    server.replies.add_week_todo = [failed(0)];
    await press('Save');
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    const first = lastSent('add_week_todo');
    expect(first).toMatchObject({ p_words: 'Ask for a referral', p_day: 5 });
    await press('Save');
    expect(lastSent('add_week_todo')).toEqual(first);
    expect(screen).toHavePathname('/goals');
  });

  it('changes the one that was added after all, when the words are new', async () => {
    await open();
    await press('Add something');
    await press('A to-do');
    await type('one small thing', 'Ask');
    const reply = pending<RpcReply>();
    server.replies.add_week_todo = [reply.promise];
    await press('Save');
    const id = lastSent('add_week_todo')!.p_id as string;
    const goal = job();
    changeGoals({ mine: { ...sideOf(goal), loose: looseOf(todoOf('Ask', { id })).loose } });
    await act(async () => reply.resolve(failed(0)));
    await settle();
    await type('one small thing', 'Ask Joel');
    await press('Save');
    // The server answers a repeat with what it has, and that has the old words.
    expect(sent('add_week_todo').map(([, args]) => args?.p_id)).toEqual([id, id]);
    expect(lastSent('save_todo')).toEqual({
      p_id: id,
      p_words: 'Ask Joel',
      p_day: null,
      p_goal_id: null,
    });
  });

  it('clears a day with a second tap', async () => {
    await open('/edit-todo?id=todo-Message-a-recruiter');
    expect(screen.getByRole('button', { name: 'Friday', selected: true })).toBeTruthy();
    await press('Friday');
    await press('Save');
    expect(lastSent('save_todo')).toMatchObject({ p_words: 'Message a recruiter', p_day: null });
  });

  it.each([
    ['/edit-goal?id=goal-Get-a-job'],
    ['/edit-list?id=list-my-goals'],
    ['/edit-todo?id=todo-Message-a-recruiter'],
    ['/did-it?id=todo-Message-a-recruiter'],
    ['/todo?id=todo-Send-it'],
  ])('leaves %s when what it is about disappears', async (url) => {
    await open();
    await testRouter.push(url);
    changeGoals({ mine: NO_SIDE });
    await advance(15_000);
    await settle();
    expect(screen).toHavePathname('/goals');
    expect(screen.getByText(ERROR_MESSAGES.gone)).toBeTruthy();
  });

  it('says that one changed when they took it back while this person looked', async () => {
    await open();
    await testRouter.push('/todo?id=todo-Cook-at-home');
    changeGoals({ theirs: sideOf(goalOf('Save money', [todoOf('Cook at home')])) });
    await advance(15_000);
    expect(screen).toHavePathname('/goals');
    expect(screen.getByText(ERROR_MESSAGES.changed)).toBeTruthy();
  });
});

describe('"I did it" and proofs', () => {
  const waiting = (proof: string | null) =>
    sideOf(goalOf('Get a job', [todoOf('Message a recruiter', { state: 'waiting', proof })]));

  it('works without a picture', async () => {
    await open();
    await press('I did it: Message a recruiter');
    changeGoals({ mine: waiting(null) });
    await press('Tell Tolu');
    expect(lastSent('move_todo')).toEqual({
      p_id: 'todo-Message-a-recruiter',
      p_action: 'did_it',
      p_seen: null,
      p_proof_path: null,
    });
    expect(bucket.upload).not.toHaveBeenCalled();
    expect(screen).toHavePathname('/goals');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('sends a picture first, and keeps its copy', async () => {
    await open();
    await press('I did it: Message a recruiter');
    await press('Choose a picture');
    await press('Remove the picture');
    expect(screen.queryByTestId('taped-picture')).toBeNull();
    await press('Take a picture');
    const upload = pending<{ error: null }>();
    bucket.upload.mockReturnValue(upload.promise);
    await press('Tell Tolu');
    expect(screen.getByText('Sending')).toBeTruthy();
    expect(sent('move_todo')).toEqual([]);
    changeGoals({ mine: waiting(PATH) });
    await act(async () => upload.resolve({ error: null }));
    await settle();
    expect(lastSent('start_proof')).toEqual({ p_todo_id: 'todo-Message-a-recruiter' });
    expect(lastSent('move_todo')).toMatchObject({ p_action: 'did_it', p_proof_path: PATH });
    expect(files()).toEqual([PATH]);
    expect(bucket.createSignedUrl).not.toHaveBeenCalled();
  });

  it('finishes with the same picture after a lost reply', async () => {
    await open();
    await press('I did it: Message a recruiter');
    await press('Choose a picture');
    server.replies.move_todo = [failed(500), refused('picture_not_uploaded')];
    await press('Tell Tolu');
    expect(screen.getByText(ERROR_MESSAGES.unexpected)).toBeTruthy();
    await press('Tell Tolu');
    // The first upload was gone, so it started again.
    expect(sent('move_todo').map(([, args]) => args?.p_proof_path)).toEqual([PATH, PATH, PATH]);
    expect(bucket.upload).toHaveBeenCalledTimes(2);
    expect(screen).toHavePathname('/goals');
  });

  it('just closes when the lost reply had worked', async () => {
    await open();
    await press('I did it: Message a recruiter');
    server.replies.move_todo = [failed(0)];
    changeGoals({ mine: waiting(null) });
    await press('Tell Tolu');
    await settle();
    expect(screen).toHavePathname('/goals');
    expect(screen.getByText('waiting for Tolu')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('stops when the person leaves before the last step', async () => {
    await open();
    await press('I did it: Message a recruiter');
    await press('Choose a picture');
    const upload = pending<{ error: null }>();
    bucket.upload.mockReturnValue(upload.promise);
    await press('Tell Tolu');
    await press('Back');
    await act(async () => upload.resolve({ error: null }));
    await settle();
    expect(sent('move_todo')).toEqual([]);
  });

  it('shows theirs from the phone, once downloaded and checked, until it is answered', async () => {
    changeGoals({ theirs: sideOf(money(PATH)) });
    await openTheirs();
    expect(bucket.createSignedUrl).toHaveBeenCalledWith(PATH, 60);
    expect(screen.getByTestId('taped-picture').props.source).toEqual({
      uri: `file:///mock/cache/pictures/user-a/${PATH}`,
    });
    await press('Picture: Cook at home');
    expect(screen).toHavePathname('/todo');
    await press('Back');
    changeGoals({ theirs: sideOf(goalOf('Save money', [todoOf('Cook at home')])) });
    await advance(15_000);
    await settle();
    expect(screen.queryByTestId('taped-picture')).toBeNull();
    // Memories may show it again.
    expect(files()).toEqual([PATH]);
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('never draws one that is not a safe picture', async () => {
    changeGoals({ theirs: sideOf(money(PATH)) });
    download.mockResolvedValue(jpeg(5_000, 5_000));
    await openTheirs();
    expect(screen.queryByTestId('taped-picture')).toBeNull();
    expect(screen.queryByLabelText('Picture: Cook at home')).toBeNull();
    expect(screen.getByLabelText('Check off: Cook at home')).toBeTruthy();
  });

  it('keeps the files of the last launch until the goals have arrived', async () => {
    changeGoals({ theirs: sideOf(money(PATH)) });
    await open();
    expect(files()).toEqual([PATH]);
    const reply = pending<RpcReply>();
    server.replies.get_goals = [reply.promise];
    await act(async () => emitAuth('SIGNED_IN', fakeSession('user-a', 'newer')));
    await act(async () => emitAppState('background'));
    server.status = { ...server.status, goals_version: 'other' };
    await act(async () => emitAppState('active'));
    await settle();
    expect(files()).toEqual([PATH]);
    await act(async () => reply.resolve(okGoals(server.now)));
    await settle();
    expect(download).toHaveBeenCalledTimes(1);
  });
});

describe('Home', () => {
  const COOK = 'Cook at home';
  const rent = todoOf('Pay rent', { state: 'waiting' });
  /** What the server has once it was checked off. */
  const check = (...others: Todo[]) =>
    changeGoals({
      theirs: sideOf(
        goalOf('Save money', [todoOf(COOK, { state: 'done', checked_by: 'me' }), ...others])
      ),
    });
  async function checkOff(...others: Todo[]) {
    await open('/');
    await advance(500);
    check(...others);
    await press(`Check off: ${COOK}`);
  }
  const isShown = () => screen.queryByText('You checked it off') !== null;
  // Put back by hand: these are stand-ins already, and `mockRestore` would empty them.
  const before = { ...AccessibilityInfo };
  const phoneSays = (part: object) => void Object.assign(AccessibilityInfo, part);
  afterEach(() => phoneSays(before));
  const setStill = (value: boolean) =>
    phoneSays({ isReduceMotionEnabled: async () => value });
  const slip = () => screen.getByTestId('slip-away', { includeHiddenElements: true });

  it('has the one that waits and the week, and checks it off there', async () => {
    await open('/');
    expect(screen.getByLabelText("This week, You 1 of 3, Tolu 1 of 3")).toBeTruthy();
    expect(screen.queryByText('How are you?')).toBeNull();
    await cleanup();
    await checkOff();
    expect(isShown()).toBe(true);
    expect(screen.getByLabelText(`Undo: ${COOK}`)).toBeTruthy();
    await press('Goals');
    await press('Home');
    expect(screen.queryByText(COOK)).toBeNull();
    expect(screen.getByText('How are you?')).toBeTruthy();
  });

  it('lets it slip away by itself after five seconds', async () => {
    setStill(false);
    await checkOff();
    await advance(4_800);
    expect(isShown()).toBe(true);
    expect(slip()).not.toHaveStyle({ pointerEvents: 'none' });
    await advance(250);
    expect(slip()).toHaveStyle({ pointerEvents: 'none' });
    await press(`Undo: ${COOK}`);
    expect(sent('move_todo')).toHaveLength(1);
    await advance(400);
    expect(isShown()).toBe(false);
    expect(screen.getByText('How are you?')).toBeTruthy();
  });

  it('puts the next one that waits in its place', async () => {
    await checkOff(rent);
    await advance(5_100);
    await advance(400);
    expect(isShown()).toBe(false);
    expect(screen.getByLabelText('Check off: Pay rent')).toBeTruthy();
  });

  it('only goes, without moving, when motion is reduced', async () => {
    setStill(true);
    await checkOff();
    await advance(5_050);
    expect(isShown()).toBe(false);
  });

  it.each([
    ['a screen reader', true, 5_000, 20_000],
    ['a longer time in the settings of Android', false, 30_000, 30_000],
  ])('stays longer with %s', async (_name, isListening, wished, ms) => {
    phoneSays({ isScreenReaderEnabled: async () => isListening });
    phoneSays({ getRecommendedTimeoutMillis: async () => wished });
    await checkOff();
    await advance(ms - 200);
    expect(isShown()).toBe(true);
    await advance(600);
    await advance(400);
    expect(isShown()).toBe(false);
  });

  it('goes too when the phone never says what it is set to', async () => {
    phoneSays({ isScreenReaderEnabled: () => new Promise(() => {}) });
    await checkOff();
    await advance(6_100);
    await advance(400);
    expect(isShown()).toBe(false);
  });

  it('counts from the answer, and shows the same one until then', async () => {
    await open('/');
    await advance(500);
    const answer = pending<RpcReply>();
    server.replies.move_todo = [answer.promise];
    await press(`Check off: ${COOK}`);
    await advance(9_000);
    expect(screen.getByLabelText(`Check off: ${COOK}`)).toBeDisabled();
    check(rent);
    await act(async () => answer.resolve(okGoals(server.now)));
    await settle();
    await advance(4_500);
    expect(isShown()).toBe(true);
    await advance(1_100);
    await advance(400);
    expect(isShown()).toBe(false);
  });

  it('undoes it in time, also when the answer is slow', async () => {
    await checkOff();
    await advance(4_500);
    const answer = pending<RpcReply>();
    server.replies.move_todo = [answer.promise];
    await press(`Undo: ${COOK}`);
    expect(lastSent('move_todo')).toMatchObject({ p_action: 'undo' });
    await advance(9_000);
    expect(isShown()).toBe(true);
    changeGoals({ theirs: sideOf(money()) });
    await act(async () => answer.resolve(okGoals(server.now)));
    await settle();
    expect(screen.getByText("Tolu says it's done")).toBeTruthy();
    await advance(10_000);
    await press(`${COOK}, Tolu says it's done`);
    expect(screen).toHavePathname('/todo');
  });

  it('says why when Undo is refused because the goal is full, and keeps the row a little', async () => {
    await checkOff();
    server.replies.move_todo = [refused('too_many_todos')];
    await advance(4_000);
    await press(`Undo: ${COOK}`);
    expect(screen.getByText(ERROR_MESSAGES.too_many_todos)).toBeTruthy();
    await advance(4_500);
    expect(screen.getByLabelText(`Undo: ${COOK}`)).toBeTruthy();
    await advance(1_100);
    await advance(400);
    expect(isShown()).toBe(false);
  });

  it.each([
    ['undone on another phone', todoOf(COOK, { state: 'waiting' })],
    ['done again by someone else', todoOf(COOK, { state: 'done', checked_by: 'them' })],
    ['removed', null],
  ])('does not go on about one that was %s', async (_how, now) => {
    phoneSays({ isScreenReaderEnabled: async () => true });
    await checkOff();
    changeGoals({ theirs: sideOf(goalOf('Save money', now ? [now] : [])) });
    await advance(15_000);
    expect(isShown()).toBe(false);
  });

  it('drops one that was checked off on another phone', async () => {
    await open('/');
    check();
    await advance(15_000);
    expect(screen.queryByText(COOK)).toBeNull();
    expect(isShown()).toBe(false);
  });

  it('never gets lower when the next one comes, so that nothing above moves', async () => {
    await checkOff();
    const place = () => slip().parent!;
    await fireEvent(place(), 'layout', { nativeEvent: { layout: { height: 86 } } });
    expect(place()).toHaveStyle({ minHeight: 86 });
  });

  it('says why when checking off fails', async () => {
    await open('/');
    server.replies.move_todo = [refused('changed')];
    await advance(500);
    await press('Check off: Cook at home');
    expect(screen.getByText(ERROR_MESSAGES.changed)).toBeTruthy();
    expect(screen.queryByText('You checked it off')).toBeNull();
  });

  it('has a shorter week when solo, and asks for a goal without one', async () => {
    server.status = { ...unpaired(), goals_version: 'v1' };
    server.now = goals({ version: 'v1', mine: sideOf(job()) });
    await open('/');
    expect(screen.getByLabelText("This week, 1 of 3")).toBeTruthy();
    changeGoals({ mine: sideOf() });
    await act(async () => emitAppState('background'));
    await act(async () => emitAppState('active'));
    await settle();
    await press("This week, Add a to-do");
    expect(screen).toHavePathname('/goals');
    expect(screen.queryByLabelText('You')).toBeNull();
  });
});

describe('a guest', () => {
  beforeEach(() => resetFakes());

  it('is asked to sign in, and lands on Home after it', async () => {
    await open('/', true);
    expect(screen.queryByText('This week')).toBeNull();
    await press('Goals');
    expect(screen.getByText('Sign in to set your goals.')).toBeTruthy();
    expect(screen.queryByLabelText(/^Add a/)).toBeNull();
    await press('Sign in');
    expect(screen).toHavePathname('/sign-in');
    await act(async () => emitAuth('SIGNED_IN', fakeSession()));
    await settle();
    expect(screen).toHavePathname('/home');
  });

  it('can make an account', async () => {
    await open('/goals');
    await press('Create an account');
    expect(screen).toHavePathname('/sign-up');
    expect(goalsRpc).not.toHaveBeenCalled();
  });
});

it('asks again every 15 seconds after a lost reply, also solo, until it knows', async () => {
  server.status = { ...unpaired(), goals_version: 'v1' };
  server.now = goals({ version: 'v1', mine: looseOf(todoOf('10 pages', { shared: false })) });
  await open();
  const before = callsTo('get_my_status');
  server.replies.move_todo = [failed(0)];
  supabase.rpc.mockImplementation(async () => failed(0));
  await press('Done: 10 pages');
  await press('Notes');
  await advance(15_000);
  expect(callsTo('get_my_status')).toBe(before + 2);
  supabase.rpc.mockImplementation(async () => ok({ ...server.status }));
  await advance(15_000);
  await advance(60_000);
  expect(callsTo('get_my_status')).toBe(before + 3);
});

describe('answers that come late', () => {
  const slow = (name: string) => {
    const reply = pending<RpcReply>();
    server.replies[name] = [reply.promise];
    return async () => {
      await act(async () => reply.resolve(okGoals(server.now)));
      await settle();
    };
  };

  it.each([
    ['a to-do', 'add_week_todo', '/edit-todo', 'one small thing'],
    ['a goal', 'add_list_goal', '/edit-goal', 'I want to'],
    ['a list', 'add_list', '/edit-list', 'a list called'],
  ])('do not close another screen after saving %s', async (_name, name, url, label) => {
    await open();
    await testRouter.push(url);
    await type(label, 'Something');
    const answer = slow(name);
    await press('Save');
    await press('Back');
    await press('I did it: Message a recruiter');
    await answer();
    expect(screen).toHavePathname('/did-it');
  });

  it('do not close another screen after "Not yet"', async () => {
    await open('/');
    await press("Cook at home, Tolu says it's done");
    const answer = slow('move_todo');
    await press('Not yet');
    await press('Back');
    await press('Settings');
    await answer();
    expect(screen).toHavePathname('/settings');
  });

  it('do not close another screen after saving a mood', async () => {
    await open('/mood');
    await type('Any emoji', '🔥');
    const reply = pending<RpcReply>();
    supabase.rpc.mockImplementation(async (name) => (name === 'set_mood' ? reply.promise : ok({ ...server.status })));
    await press('Save');
    await press('Back');
    await press('Settings');
    await act(async () => reply.resolve(ok({ ...server.status })));
    await settle();
    expect(screen).toHavePathname('/settings');
  });

  it('do nothing to the next person who signs in', async () => {
    await openTheirs();
    await press('Suggest');
    await type('one small thing', 'Something');
    const answer = slow('suggest_week_todo');
    await press('Suggest');
    await act(async () => emitAuth('SIGNED_IN', fakeSession('user-b')));
    await settle();
    await press('Settings');
    await answer();
    expect(screen).toHavePathname('/settings');
    await press('Back');
    await press('Goals');
    expect(screen.queryByText('Suggested.')).toBeNull();
  });

  it('do not hide the next one that waits on Home', async () => {
    await open('/');
    await advance(500);
    const answer = slow('move_todo');
    await press('Check off: Cook at home');
    await press('Goals');
    changeGoals({ theirs: sideOf(goalOf('Save money', [todoOf('Pay rent', { state: 'waiting' })])) });
    await answer();
    await press('Home');
    expect(screen.queryByText('You checked it off')).toBeNull();
    expect(screen.getByLabelText('Check off: Pay rent')).toBeTruthy();
  });

  it('say nothing to someone who has been elsewhere', async () => {
    await openTheirs();
    const reply = pending<RpcReply>();
    server.replies.move_todo = [reply.promise];
    await press('Check off: Cook at home');
    await press('Notes');
    await press('Goals');
    await act(async () => reply.resolve(refused('changed')));
    await settle();
    expect(screen.queryByText(ERROR_MESSAGES.changed)).toBeNull();
  });
});

describe('after a lost reply', () => {
  it('saves the new title of a goal that was added after all', async () => {
    await open('/edit-goal');
    server.replies.add_list_goal = [failed(0), okGoals(server.now)];
    await type('I want to', 'Secret A');
    await press('Save');
    const id = lastSent('add_list_goal')!.p_id as string;
    changeGoals({ mine: sideOf(job(), { ...goalOf('Secret A', []), id }) });
    server.replies.add_list_goal = [okGoals(server.now)];
    await type('I want to', 'Public B');
    await press('Save');
    expect(lastSent('save_goal')).toEqual({ p_id: id, p_title: 'Public B', p_list_id: LIST.id });
  });

  it('sends the newest words of a suggestion with the same id', async () => {
    await openTheirs();
    await press('Suggest');
    server.replies.suggest_week_todo = [failed(0)];
    await type('one small thing', 'idea one');
    await press('Suggest');
    await type('one small thing', 'idea two');
    await press('Suggest');
    const [first, second] = sent('suggest_week_todo').map(([, args]) => args);
    expect(second).toEqual({ ...first, p_words: 'idea two' });
  });

  it('does not say that it is missing after removing it', async () => {
    await open();
    await press('My goals, 0 of 1 goals reached');
    await press('Get a job');
    server.replies.change_goal = [failed(0)];
    changeGoals({ mine: sideOf() });
    await pressAndConfirm('Remove');
    await settle();
    expect(screen).toHavePathname('/goals');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('a picture that was removed after a lost reply', () => {
  const waiting = (proof: string | null) =>
    sideOf(goalOf('Get a job', [todoOf('Message a recruiter', { state: 'waiting', proof })]));
  const loseIt = async () => {
    await open();
    await press('I did it: Message a recruiter');
    await press('Choose a picture');
    server.replies.move_todo = [failed(0)];
    // No news either, or the screen would close because it had worked.
    server.replies.get_goals = [failed(0)];
    await press('Tell Tolu');
    await press('Remove the picture');
  };
  const steps = () => sent('move_todo').map(([, args]) => [args?.p_action, args?.p_proof_path]);

  it('is taken back first', async () => {
    await loseIt();
    await press('Tell Tolu');
    expect(steps()).toEqual([
      ['did_it', PATH],
      ['take_back', null],
      ['did_it', null],
    ]);
    expect(screen).toHavePathname('/goals');
  });

  it('does not count as done when the goals say that they see it', async () => {
    await loseIt();
    changeGoals({ mine: waiting(PATH) });
    await advance(15_000);
    expect(screen).toHavePathname('/did-it');
    changeGoals({ mine: waiting(null) });
    await press('Tell Tolu');
    expect(steps().slice(1)).toEqual([
      ['take_back', null],
      ['did_it', null],
    ]);
    expect(screen).toHavePathname('/goals');
  });

  it('is never reported as sent when taking it back fails', async () => {
    await loseIt();
    server.replies.move_todo = [failed(0)];
    await press('Tell Tolu');
    expect(screen).toHavePathname('/did-it');
    expect(steps()).toHaveLength(2);
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
  });
});

it('goes back to Goals when the pair ends while a proof is on its way', async () => {
  await open();
  await press('I did it: Message a recruiter');
  await press('Choose a picture');
  const upload = pending<{ error: null }>();
  bucket.upload.mockReturnValue(upload.promise);
  await press('Tell Tolu');
  becomeSolo(sideOf(goalOf('Get a job', [todoOf('Message a recruiter', { shared: false })])));
  await advance(15_000);
  server.replies.move_todo = [refused('changed')];
  await act(async () => upload.resolve({ error: null }));
  await settle();
  expect(screen).toHavePathname('/goals');
  expect(screen.getByText(ERROR_MESSAGES.changed)).toBeTruthy();
});

describe('staying up to date', () => {
  const solo = () => becomeSolo(looseOf(todoOf('Old one', { shared: false })), 'v1');

  it('asks again after the goals could not be loaded again, also solo', async () => {
    solo();
    await open();
    changeGoals({ mine: looseOf(todoOf('Read more')) });
    server.replies.get_goals = [failed(0)];
    await press('Notes');
    await advance(3_000);
    await press('Goals');
    expect(screen.getByText('Old one')).toBeTruthy();
    await press('Notes');
    await advance(15_000);
    await press('Goals');
    expect(screen.getByText('Read more')).toBeTruthy();
  });

  it.each(['Goals', 'Home'])('asks for the status when %s comes into view', async (tab) => {
    solo();
    await open();
    await press('Notes');
    await advance(60_000);
    const before = callsTo('get_my_status');
    await press(tab);
    expect(callsTo('get_my_status')).toBe(before + 1);
  });

  it('shows a new week within one poll, also solo', async () => {
    solo();
    await open();
    changeGoals({ mine: NO_SIDE }, 'next-week');
    await advance(15_000);
    expect(screen.queryByText('Old one')).toBeNull();
    expect(screen.getByText('Something small to start with?')).toBeTruthy();
  });
});

it('starts over with the own side for another pair', async () => {
  await open();
  await press('Tolu');
  const before = server.status;
  becomeSolo(sideOf(job()));
  await advance(15_000);
  server.status = { ...before, goals_version: 'again' };
  server.status.pair = { ...before.pair!, paired_at: '2026-12-24T16:00:00.123456+00:00' };
  server.now = goals({ version: 'again', mine: sideOf(job()), theirs: sideOf(money()) });
  await advance(15_000);
  expect(screen.getByRole('button', { name: 'You', selected: true })).toBeTruthy();
  expect(screen.getByText('my lists')).toBeTruthy();
});

it('ignores a tap on Check off that was meant for what was there before', async () => {
  await open('/');
  await press('Check off: Cook at home');
  expect(sent('move_todo')).toEqual([]);
  await advance(500);
  await press('Check off: Cook at home');
  expect(sent('move_todo')).toHaveLength(1);
});

it('moves only the pieces of the line that are on the screen', async () => {
  const many = Array.from({ length: 10 }, (_, index) => todoOf(`step ${index}`));
  changeGoals({ mine: sideOf(goalOf('Get a job', many)) });
  await open();
  await press('see all 10');
  const count = (id: string) => screen.queryAllByTestId(id, { includeHiddenElements: true }).length;
  // Laid out far apart, as with long words and large text.
  for (const [index, words] of many.map(({ words }, i) => [i, words] as const)) {
    const row = screen.getByTestId(`row-${words}`);
    await fireEvent(row, 'layout', { nativeEvent: { layout: { x: 0, y: index * 400, width: 390, height: 400 } } });
  }
  expect(count('flow') + count('still-flow')).toBe(10);
  const atTop = count('flow');
  expect(atTop).toBeGreaterThan(0);
  expect(count('still-flow')).toBeGreaterThan(4);
  await fireEvent.scroll(screen.getByTestId('goals-scroll'), {
    nativeEvent: { contentOffset: { x: 0, y: 100_000 } },
  });
  expect(count('flow')).toBe(0);
});

it('finds a loose to-do that waits, for Home', async () => {
  changeGoals({ theirs: looseOf(todoOf('Water the plants', { state: 'waiting' })) });
  await open('/');
  expect(screen.getByLabelText("Water the plants, Tolu says it's done")).toBeTruthy();
  expect(screen.getByLabelText('This week, You 1 of 3, Tolu 0 of 1')).toBeTruthy();
});
