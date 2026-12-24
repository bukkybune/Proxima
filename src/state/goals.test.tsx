import { Paths, type Directory } from 'expo-file-system';
import { act, fireEvent, renderRouter, screen, testRouter } from 'expo-router/testing-library';
import { AccessibilityInfo, Alert, Image } from 'react-native';

import {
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
import { advance, press, pressAndConfirm, settle, skipSignIn, type } from '@/test/helpers';
import type { Goals } from '@/types/goals';
import { ERROR_MESSAGES, type PairingStatus } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const PATH = 'proof.jpg';

/** What the server has now. A test changes them between calls. */
let status: PairingStatus;
let now: Goals;
let replies: Record<string, (RpcReply | Promise<RpcReply>)[]>;

const sent = (name: string) => goalsRpc.mock.calls.filter(([called]) => called === name);
const lastSent = (name: string) => sent(name).at(-1)?.[1];
const changeGoals = (part: Partial<Goals>, version = `${now.version}+`) => {
  now = { ...now, ...part, version };
  status = { ...status, goals_version: version };
};

async function open(url = '/goals', isGuest = false) {
  await renderRouter('./src/app', { initialUrl: url });
  await settle();
  if (isGuest) await skipSignIn(url);
}

function files(folder: Directory = Paths.cache): string[] {
  return folder.list().flatMap((item) => ('list' in item ? files(item) : [item.name]));
}

const job = () =>
  goalOf('Get a job', [
    todoOf('Fix my resume', { state: 'done', checked_by: 'them' }),
    todoOf('Send it', { state: 'waiting' }),
    todoOf('Message a recruiter', { day: 5 }),
  ]);
const money = (proof: string | null = null) =>
  goalOf('Save money', [
    todoOf('Pack lunch', { state: 'done', checked_by: 'me' }),
    todoOf('Cook at home', { state: 'waiting', proof }),
    todoOf('No takeout', { day: 7 }),
  ]);

beforeEach(() => {
  resetFakes({ session: fakeSession() });
  status = { ...paired(), goals_version: 'v1' };
  now = goals({ version: 'v1', mine: sideOf(job()), theirs: sideOf(money()) });
  replies = {};
  jest.spyOn(Image, 'getSize').mockImplementation(((_uri: string, done: (width: number, height: number) => void) =>
    done(800, 1080)) as typeof Image.getSize);
  supabase.rpc.mockImplementation(async () => ok({ ...status }));
  goalsRpc.mockImplementation(async (name) => {
    const reply = replies[name]?.shift();
    if (reply) return reply;
    if (name === 'start_proof') {
      return { data: { ok: true, data: { path: PATH } }, error: null, status: 200 };
    }
    return okGoals(now);
  });
});

describe('loading', () => {
  it('asks for the goals once, and again only when the version changes', async () => {
    await open();
    expect(sent('get_goals')).toHaveLength(1);
    await advance(45_000);
    expect(callsTo('get_my_status')).toBe(4);
    expect(sent('get_goals')).toHaveLength(1);
    changeGoals({ mine: sideOf(goalOf('Read more', [])) });
    await advance(15_000);
    expect(sent('get_goals')).toHaveLength(2);
    expect(screen.getByText('Read more')).toBeTruthy();
  });

  it('throws away an answer that a change made too old', async () => {
    await open();
    const late = pending<RpcReply>();
    replies.get_goals = [late.promise];
    status = { ...status, goals_version: 'v2' };
    await advance(15_000);
    now = { ...now, version: 'v3', mine: sideOf(goalOf('Read more', [todoOf('10 pages', { shared: false })])) };
    replies.move_todo = [okGoals(now)];
    await press('Tolu');
    await press('Check off: Cook at home');
    await press('You');
    await act(async () => late.resolve(okGoals(goals({ version: 'v2', mine: sideOf(job()) }))));
    await settle();
    expect(screen.getByText('Read more')).toBeTruthy();
    expect(screen.queryByText('Get a job')).toBeNull();
  });

  it('says so when the first load fails, tries again by itself, and leaves Home as it was', async () => {
    const failure = failed(500);
    replies.get_goals = [failure, failure];
    await open();
    expect(screen.getByText(ERROR_MESSAGES.unexpected)).toBeTruthy();
    await press('Home');
    expect(screen.queryByText("This week's goals")).toBeNull();
    expect(screen.getByText('How are you?')).toBeTruthy();
    await press('Goals');
    await press('Try again');
    expect(screen.getByText(ERROR_MESSAGES.unexpected)).toBeTruthy();
    await advance(15_000);
    expect(screen.getByText('Get a job')).toBeTruthy();
  });

  it('does not accept goals in an unknown shape', async () => {
    replies.get_goals = [{ data: { ok: true, data: { version: 'v1' } }, error: null, status: 200 }];
    await open();
    expect(screen.getByText(ERROR_MESSAGES.unexpected)).toBeTruthy();
  });

  it('drops theirs as soon as the status says the pair ended', async () => {
    await open();
    await press('Tolu');
    expect(screen.getByText('Save money')).toBeTruthy();
    status = { ...unpaired(), goals_version: 'v2' };
    replies.get_goals = [pending<RpcReply>().promise];
    await advance(15_000);
    expect(screen.queryByText('Save money')).toBeNull();
    expect(screen.queryByLabelText('Tolu')).toBeNull();
    expect(screen.getByText('Get a job')).toBeTruthy();
  });

  it("does not show one pair's goals under the next person's name", async () => {
    await open();
    await press('Tolu');
    status = { ...paired(), goals_version: 'v2' };
    status.pair!.paired_at = '2026-12-24T16:00:00.123456+00:00';
    status.pair!.partner.display_name = 'Bisi';
    replies.get_goals = [pending<RpcReply>().promise];
    await advance(15_000);
    expect(screen.getByLabelText('Bisi')).toBeTruthy();
    expect(screen.queryByText('Save money')).toBeNull();
  });

  it('throws away an answer that left before the new pair', async () => {
    await open();
    await press('Tolu');
    const late = pending<RpcReply>();
    replies.get_goals = [late.promise];
    status = { ...status, goals_version: 'v2' };
    await advance(15_000);
    const pair = { ...status.pair!, paired_at: '2026-12-24T16:00:00.123456+00:00' };
    status = { ...status, pair, goals_version: 'v3' };
    await advance(15_000);
    now = goals({ version: 'v3', mine: sideOf(job()), theirs: sideOf(goalOf('Run more', [])) });
    await act(async () => late.resolve(okGoals(goals({ version: 'v2', theirs: sideOf(money()) }))));
    await settle();
    await press('Tolu');
    expect(screen.getByText('Run more')).toBeTruthy();
    expect(screen.queryByText('Save money')).toBeNull();
  });

  it('clears everything when someone else signs in', async () => {
    await open();
    replies.get_goals = [pending<RpcReply>().promise];
    await act(async () => emitAuth('SIGNED_IN', fakeSession('user-b')));
    await settle();
    await press('Goals');
    expect(screen.queryByText('Get a job')).toBeNull();
  });
});

describe('the own side', () => {
  it('shows each to-do with its line and its button', async () => {
    await open();
    expect(screen.getByText('1 of 3 this week')).toBeTruthy();
    expect(screen.getByLabelText('Fix my resume, Tolu checked it')).toBeTruthy();
    expect(screen.getByLabelText('Send it, waiting for Tolu')).toBeTruthy();
    expect(screen.getByLabelText('Message a recruiter, to do, by Friday')).toBeTruthy();
    expect(screen.getByLabelText('I did it: Message a recruiter')).toBeTruthy();
    expect(screen.queryByLabelText(/^(Undo|Check off|Done|Nudge)/)).toBeNull();
    expect(screen.getByText('2 to go and the week is yours')).toBeTruthy();
  });

  it('opens an open one to change it, and the others to look', async () => {
    await open();
    await press('Message a recruiter, to do, by Friday');
    expect(screen).toHavePathname('/edit-todo');
    await press('Back');
    await press('Send it, waiting for Tolu');
    expect(screen).toHavePathname('/todo');
    await press("It's not done yet");
    expect(lastSent('move_todo')).toMatchObject({ p_id: 'todo-Send-it', p_action: 'take_back' });
    expect(screen).toHavePathname('/goals');
  });

  it('checks off alone what nobody else sees, and can undo until they look away', async () => {
    const goal = (state: 'open' | 'done') =>
      sideOf(
        goalOf('Read more', [
          todoOf('10 pages', { shared: false, state, checked_by: state === 'done' ? 'me' : null }),
        ])
      );
    changeGoals({ mine: goal('open') });
    await open();
    expect(screen.getByText('only you see this')).toBeTruthy();
    changeGoals({ mine: goal('done') });
    await press('Done: 10 pages');
    expect(lastSent('move_todo')).toEqual({
      p_id: 'todo-10-pages',
      p_action: 'check_off',
      p_seen: null,
      p_proof_path: null,
    });
    expect(screen.getByText('The week is yours')).toBeTruthy();
    changeGoals({ mine: goal('open') });
    await press('Undo: 10 pages');
    expect(lastSent('move_todo')).toMatchObject({ p_action: 'undo' });
    changeGoals({ mine: goal('done') });
    await press('Done: 10 pages');
    await press('Notes');
    await press('Goals');
    expect(screen.getByText('you checked it, only you see this')).toBeTruthy();
    expect(screen.queryByLabelText('Undo: 10 pages')).toBeNull();
  });

  it('asks before it shows a goal, and sends the pair it asked about', async () => {
    changeGoals({ mine: sideOf(goalOf('Read more', [], { shared: false })) });
    await open();
    expect(screen.getByText('Only you see this goal')).toBeTruthy();
    const { question, buttons } = await pressAndConfirm('Show');
    expect(question).toBe(
      "Show Read more to Tolu? They'll see its to-dos too, and you can't hide it again."
    );
    expect(buttons).toEqual(['Cancel', 'Show']);
    expect(lastSent('change_goal')).toEqual({
      p_id: 'goal-Read-more',
      p_action: 'show',
      p_paired_at: status.pair!.paired_at,
    });
  });

  it('offers a suggestion first, also for a goal that is not showing', async () => {
    const suggestions = [{ id: 's1', words: 'Ask for a referral', day: null }];
    const readMore = goalOf('Read more', [], { shared: false });
    changeGoals({ mine: sideOf(readMore, { ...job(), suggestions }) });
    await open();
    expect(screen.getByText('Tolu suggested for Get a job')).toBeTruthy();
    expect(screen.queryByText('Only you see this goal')).toBeNull();
    changeGoals({ mine: sideOf(readMore, job()) });
    await press('No: Ask for a referral');
    expect(lastSent('answer_suggestion')).toEqual({ p_id: 's1', p_add: false });
    expect(screen.queryByText(/suggested/)).toBeNull();
    expect(screen.getByText('Only you see this goal')).toBeTruthy();
  });

  it('starts with a goal, then adds to-dos', async () => {
    changeGoals({ mine: sideOf() });
    await open();
    expect(screen.getByText('What do you want to get done?')).toBeTruthy();
    expect(screen.getAllByLabelText('Add a goal')).toHaveLength(2);
    changeGoals({ mine: sideOf(goalOf('Read more', [])) });
    await advance(15_000);
    expect(screen.getByText('Add a small to-do for this week')).toBeTruthy();
    await press('Add a to-do');
    expect(screen).toHavePathname('/edit-todo');
  });

  it('shows the message, and what is true now, after a change that came too late', async () => {
    const suggestions = [{ id: 's1', words: 'Ask for a referral', day: null }];
    changeGoals({ mine: sideOf({ ...job(), suggestions }) });
    await open();
    changeGoals({ mine: sideOf(job()) });
    replies.answer_suggestion = [refused('gone')];
    await press('Add: Ask for a referral');
    expect(screen.getByText(ERROR_MESSAGES.gone)).toBeTruthy();
    expect(screen.queryByText('Tolu suggested')).toBeNull();
    await advance(10_000);
    expect(screen.queryByText(ERROR_MESSAGES.gone)).toBeNull();
  });
});

describe('the other side', () => {
  it('shows what waits for this person, and leaves the open ones alone', async () => {
    await open();
    await press('Tolu');
    expect(screen.getByLabelText('Pack lunch, you checked it')).toBeTruthy();
    expect(screen.getByLabelText("Cook at home, Tolu says it's done")).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^No takeout/ })).toBeNull();
    expect(screen.queryByLabelText(/^Add a/)).toBeNull();
    expect(screen.queryByText(/Nudge/)).toBeNull();
    expect(screen.getByText('Tolu is on the way')).toBeTruthy();
    expect(screen.getByText('Got an idea for Tolu?')).toBeTruthy();

    const said = now.theirs!.goals[0].todos[1].said_at;
    changeGoals({
      theirs: sideOf(goalOf('Save money', [todoOf('Cook at home', { state: 'done', checked_by: 'me' })])),
    });
    await press('Check off: Cook at home');
    expect(lastSent('move_todo')).toEqual({
      p_id: 'todo-Cook-at-home',
      p_action: 'check_off',
      p_seen: said,
      p_proof_path: null,
    });
    expect(screen.getByText('Tolu did it all')).toBeTruthy();
    expect(screen.getByLabelText('Undo: Cook at home')).toBeTruthy();
  });

  it('says why when Undo is refused because the goal is full, and leaves it checked off', async () => {
    await open();
    await press('Tolu');
    changeGoals({
      theirs: sideOf(goalOf('Save money', [todoOf('Cook at home', { state: 'done', checked_by: 'me' })])),
    });
    await press('Check off: Cook at home');
    replies.move_todo = [refused('too_many_todos')];
    await press('Undo: Cook at home');
    expect(screen.getByText(ERROR_MESSAGES.too_many_todos)).toBeTruthy();
    expect(screen.getByLabelText('Cook at home, you checked it')).toBeTruthy();
    expect(screen.getByLabelText('Undo: Cook at home')).toBeTruthy();
  });

  it('has nothing to suggest without a goal', async () => {
    changeGoals({ theirs: sideOf() });
    await open();
    await press('Tolu');
    expect(screen.getByText('No goals from Tolu yet.')).toBeTruthy();
    expect(screen.queryByText('Got an idea for Tolu?')).toBeNull();
  });

  it('suggests a to-do, and says so once', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await open();
    await press('Tolu');
    await press('Suggest');
    expect(screen.getByText('Suggest a to-do')).toBeTruthy();
    await type('One small thing', 'Cancel the gym');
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

  it('looks at one that waits, and can say not yet', async () => {
    await open();
    await press('Tolu');
    await press("Cook at home, Tolu says it's done");
    expect(screen.getByLabelText('Check off')).toBeTruthy();
    await press('Not yet');
    expect(lastSent('move_todo')).toMatchObject({ p_action: 'not_yet' });
    expect(screen).toHavePathname('/goals');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the lists and forms', () => {
  it('chooses which goal shows, for each side', async () => {
    changeGoals({ mine: sideOf(job(), goalOf('Read more', [], { shared: false })) });
    await open();
    await press('Get a job, 1 of 3 this week');
    expect(screen).toHavePathname('/goal-list');
    await press('Read more, nothing this week yet, only you see this');
    expect(screen).toHavePathname('/goals');
    expect(screen.getByText('Add a small to-do for this week')).toBeTruthy();
    await press('Tolu');
    await press('You');
    expect(screen.getByText('Read more')).toBeTruthy();
    await press('Tolu');
    await press('Save money, 1 of 3 this week');
    expect(screen.getByText("Tolu's goals")).toBeTruthy();
    expect(screen.queryByLabelText(/^(Edit|New goal)/)).toBeNull();
  });

  it('adds a goal that the other person will see', async () => {
    await open('/edit-goal');
    expect(screen.getByText('Tolu will see this goal.')).toBeTruthy();
    await press('Save');
    expect(screen.getByText(ERROR_MESSAGES.text_missing)).toBeTruthy();
    await type('What do you want to get done?', 'a'.repeat(61));
    await press('Save');
    expect(screen.getByText(ERROR_MESSAGES.text_too_long)).toBeTruthy();
    expect(sent('add_goal')).toEqual([]);
    await type('What do you want to get done?', '  Read   more ');
    await press('Save');
    expect(lastSent('add_goal')).toEqual({
      p_id: expect.stringMatching(/^[\da-f-]{36}$/),
      p_title: 'Read more',
      p_paired_at: status.pair!.paired_at,
    });
  });

  it('does not add twice after a lost reply', async () => {
    await open();
    await press('Add a to-do');
    await type('One small thing', 'Ask for a referral');
    await press('Friday');
    replies.add_todo = [failed(0)];
    await press('Save');
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    const first = lastSent('add_todo');
    expect(first).toMatchObject({ p_words: 'Ask for a referral', p_day: 5 });
    await press('Save');
    expect(lastSent('add_todo')).toEqual(first);
    expect(screen).toHavePathname('/goals');
  });

  it('changes the one that was added after all, when the words are new', async () => {
    await open();
    await press('Add a to-do');
    await type('One small thing', 'Ask');
    const reply = pending<RpcReply>();
    replies.add_todo = [reply.promise];
    await press('Save');
    const id = lastSent('add_todo')!.p_id as string;
    const goal = job();
    changeGoals({ mine: sideOf({ ...goal, todos: [...goal.todos, todoOf('Ask', { id })] }) });
    await act(async () => reply.resolve(failed(0)));
    await settle();
    await type('One small thing', 'Ask Joel');
    await press('Save');
    // The server answers a repeat with what it has, and that has the old words.
    expect(sent('add_todo').map(([, args]) => args?.p_id)).toEqual([id, id]);
    expect(lastSent('edit_todo')).toEqual({ p_id: id, p_words: 'Ask Joel', p_day: null });
  });

  it('clears a day with a second tap', async () => {
    await open('/edit-todo?id=todo-Message-a-recruiter');
    expect(screen.getByRole('button', { name: 'Friday', selected: true })).toBeTruthy();
    await press('Friday');
    await press('Save');
    expect(lastSent('edit_todo')).toMatchObject({ p_words: 'Message a recruiter', p_day: null });
  });

  it.each([
    ['Mark as finished', 'Finish Get a job? It leaves Goals. What you did still counts this week.', 'Finish', 'finish'],
    ['Remove', "Remove Get a job? This can't be undone.", 'Remove', 'remove'],
  ])('asks before "%s"', async (button, expected, confirm, action) => {
    await open();
    await testRouter.push('/edit-goal?id=goal-Get-a-job');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await press(button);
    expect(alert).toHaveBeenCalled();
    expect(sent('change_goal')).toEqual([]);
    changeGoals({ mine: sideOf() });
    const { question, buttons } = await pressAndConfirm(button);
    expect(question).toBe(expected);
    expect(buttons).toEqual(['Cancel', confirm]);
    expect(lastSent('change_goal')).toMatchObject({ p_id: 'goal-Get-a-job', p_action: action });
    expect(screen).toHavePathname('/goals');
    // It went on purpose, so nobody is told that it is missing.
    expect(screen.queryByText(ERROR_MESSAGES.gone)).toBeNull();
  });

  it.each([
    ['/edit-goal?id=goal-Get-a-job'],
    ['/edit-todo?id=todo-Message-a-recruiter'],
    ['/edit-todo?goal=goal-Get-a-job'],
    ['/did-it?id=todo-Message-a-recruiter'],
    ['/todo?id=todo-Send-it'],
  ])('leaves %s when what it is about disappears', async (url) => {
    await open();
    await testRouter.push(url);
    changeGoals({ mine: sideOf() });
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
    expect(screen.queryByTestId('proof-picture')).toBeNull();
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
    replies.move_todo = [failed(500), refused('picture_not_uploaded')];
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
    replies.move_todo = [failed(0)];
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
    await open();
    await press('Tolu');
    expect(bucket.createSignedUrl).toHaveBeenCalledWith(PATH, 60);
    expect(screen.getByTestId('proof-picture').props.source).toEqual({
      uri: `file:///mock/cache/pictures/user-a/${PATH}`,
    });
    await press('Picture: Cook at home');
    expect(screen).toHavePathname('/todo');
    await press('Back');
    changeGoals({ theirs: sideOf(goalOf('Save money', [todoOf('Cook at home')])) });
    await advance(15_000);
    await settle();
    expect(files()).toEqual([]);
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('never draws one that is not a safe picture', async () => {
    changeGoals({ theirs: sideOf(money(PATH)) });
    download.mockResolvedValue(jpeg(5_000, 5_000));
    await open();
    await press('Tolu');
    expect(screen.queryByTestId('proof-picture')).toBeNull();
    expect(screen.queryByLabelText('Picture: Cook at home')).toBeNull();
    expect(screen.getByLabelText('Check off: Cook at home')).toBeTruthy();
  });

  it('keeps the files of the last launch until the goals have arrived', async () => {
    changeGoals({ theirs: sideOf(money(PATH)) });
    await open();
    expect(files()).toEqual([PATH]);
    const reply = pending<RpcReply>();
    replies.get_goals = [reply.promise];
    await act(async () => emitAuth('SIGNED_IN', fakeSession('user-a', 'newer')));
    await act(async () => emitAppState('background'));
    status = { ...status, goals_version: 'other' };
    await act(async () => emitAppState('active'));
    await settle();
    expect(files()).toEqual([PATH]);
    await act(async () => reply.resolve(okGoals(now)));
    await settle();
    expect(download).toHaveBeenCalledTimes(1);
  });
});

describe('Home', () => {
  it('has the one that waits and the week, and checks it off there', async () => {
    await open('/');
    expect(screen.getByLabelText("This week's goals, You 1 of 3, Tolu 1 of 3")).toBeTruthy();
    expect(screen.queryByText('How are you?')).toBeNull();
    changeGoals({ theirs: sideOf(goalOf('Save money', [])) });
    await advance(500);
    await press('Check off: Cook at home');
    expect(screen.getByText('You checked it off')).toBeTruthy();
    expect(screen.getByLabelText('Undo: Cook at home')).toBeTruthy();
    await press('Goals');
    await press('Home');
    expect(screen.queryByText('Cook at home')).toBeNull();
    expect(screen.getByText('How are you?')).toBeTruthy();
  });

  it('undoes it, and opens it', async () => {
    await open('/');
    await advance(500);
    await press('Check off: Cook at home');
    await advance(500);
    await press('Undo: Cook at home');
    expect(lastSent('move_todo')).toMatchObject({ p_action: 'undo' });
    expect(screen.getByText("Tolu says it's done")).toBeTruthy();
    await press("Cook at home, Tolu says it's done");
    expect(screen).toHavePathname('/todo');
  });

  it('says why when Undo is refused because the goal is full, and keeps the row', async () => {
    await open('/');
    changeGoals({ theirs: sideOf(goalOf('Save money', [])) });
    await advance(500);
    await press('Check off: Cook at home');
    replies.move_todo = [refused('too_many_todos')];
    await advance(500);
    await press('Undo: Cook at home');
    expect(screen.getByText(ERROR_MESSAGES.too_many_todos)).toBeTruthy();
    expect(screen.getByText('You checked it off')).toBeTruthy();
    expect(screen.getByLabelText('Undo: Cook at home')).toBeTruthy();
  });

  it('says why when checking off fails', async () => {
    await open('/');
    replies.move_todo = [refused('changed')];
    await advance(500);
    await press('Check off: Cook at home');
    expect(screen.getByText(ERROR_MESSAGES.changed)).toBeTruthy();
    expect(screen.queryByText('You checked it off')).toBeNull();
  });

  it('has a shorter week when solo, and asks for a goal without one', async () => {
    status = { ...unpaired(), goals_version: 'v1' };
    now = goals({ version: 'v1', mine: sideOf(job()) });
    await open('/');
    expect(screen.getByLabelText("This week's goals, 1 of 3")).toBeTruthy();
    changeGoals({ mine: sideOf() });
    await act(async () => emitAppState('background'));
    await act(async () => emitAppState('active'));
    await settle();
    await press("This week's goals, Add a goal");
    expect(screen).toHavePathname('/goals');
    expect(screen.queryByLabelText('You')).toBeNull();
  });
});

describe('a guest', () => {
  beforeEach(() => resetFakes());

  it('is asked to sign in, and lands on Home after it', async () => {
    await open('/', true);
    expect(screen.queryByText("This week's goals")).toBeNull();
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
  status = { ...unpaired(), goals_version: 'v1' };
  now = goals({ version: 'v1', mine: sideOf(goalOf('Read more', [todoOf('10 pages', { shared: false })])) });
  await open();
  const before = callsTo('get_my_status');
  replies.move_todo = [failed(0)];
  supabase.rpc.mockImplementation(async () => failed(0));
  await press('Done: 10 pages');
  await press('Notes');
  await advance(15_000);
  expect(callsTo('get_my_status')).toBe(before + 2);
  supabase.rpc.mockImplementation(async () => ok({ ...status }));
  await advance(15_000);
  await advance(60_000);
  expect(callsTo('get_my_status')).toBe(before + 3);
});

describe('answers that come late', () => {
  const slow = (name: string) => {
    const reply = pending<RpcReply>();
    replies[name] = [reply.promise];
    return async () => {
      await act(async () => reply.resolve(okGoals(now)));
      await settle();
    };
  };

  it.each([
    ['a to-do', 'add_todo', 'Add a to-do', 'One small thing'],
    ['a goal', 'add_goal', null, 'What do you want to get done?'],
  ])('do not close another screen after saving %s', async (_name, name, button, label) => {
    await open();
    if (button) await press(button);
    else await testRouter.push('/edit-goal');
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
    supabase.rpc.mockImplementation(async (name) => (name === 'set_mood' ? reply.promise : ok({ ...status })));
    await press('Save');
    await press('Back');
    await press('Settings');
    await act(async () => reply.resolve(ok({ ...status })));
    await settle();
    expect(screen).toHavePathname('/settings');
  });

  it('do nothing to the next person who signs in', async () => {
    await open();
    await press('Tolu');
    await press('Suggest');
    await type('One small thing', 'Something');
    const answer = slow('suggest_todo');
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

  it('leave no Undo on Goals for someone who has been elsewhere', async () => {
    await open();
    await press('Tolu');
    const answer = slow('move_todo');
    await press('Check off: Cook at home');
    await press('Notes');
    await press('Goals');
    changeGoals({
      theirs: sideOf(goalOf('Save money', [todoOf('Cook at home', { state: 'done', checked_by: 'me' })])),
    });
    await answer();
    expect(screen.getByText('you checked it')).toBeTruthy();
    expect(screen.queryByLabelText('Undo: Cook at home')).toBeNull();
  });
});

describe('after a lost reply', () => {
  it('saves the new title of a goal that was added after all', async () => {
    await open('/edit-goal');
    replies.add_goal = [failed(0), okGoals(now)];
    await type('What do you want to get done?', 'Secret A');
    await press('Save');
    const id = lastSent('add_goal')!.p_id as string;
    changeGoals({ mine: sideOf(job(), { ...goalOf('Secret A', []), id }) });
    replies.add_goal = [okGoals(now)];
    await type('What do you want to get done?', 'Public B');
    await press('Save');
    expect(lastSent('edit_goal')).toEqual({ p_id: id, p_title: 'Public B' });
  });

  it('sends the newest words of a suggestion with the same id', async () => {
    await open();
    await press('Tolu');
    await press('Suggest');
    replies.suggest_todo = [failed(0)];
    await type('One small thing', 'idea one');
    await press('Suggest');
    await type('One small thing', 'idea two');
    await press('Suggest');
    const [first, second] = sent('suggest_todo').map(([, args]) => args);
    expect(second).toEqual({ ...first, p_words: 'idea two' });
  });

  it.each([
    ['Mark as finished', 'You finished Get a job!'],
    ['Remove', null],
  ])('does not say that it is missing after "%s"', async (button, note) => {
    await open();
    await testRouter.push('/edit-goal?id=goal-Get-a-job');
    replies.change_goal = [failed(0)];
    changeGoals({ mine: sideOf() });
    await pressAndConfirm(button);
    await settle();
    expect(screen).toHavePathname('/goals');
    expect(screen.queryByText(ERROR_MESSAGES.gone)).toBeNull();
    if (note) expect(screen.getByText(note)).toBeTruthy();
    else expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('a picture that was removed after a lost reply', () => {
  const waiting = (proof: string | null) =>
    sideOf(goalOf('Get a job', [todoOf('Message a recruiter', { state: 'waiting', proof })]));
  const loseIt = async () => {
    await open();
    await press('I did it: Message a recruiter');
    await press('Choose a picture');
    replies.move_todo = [failed(0)];
    // No news either, or the screen would close because it had worked.
    replies.get_goals = [failed(0)];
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
    replies.move_todo = [failed(0)];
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
  status = { ...unpaired(), goals_version: 'alone' };
  now = goals({
    version: 'alone',
    mine: sideOf(goalOf('Get a job', [todoOf('Message a recruiter', { shared: false })])),
  });
  await advance(15_000);
  replies.move_todo = [refused('changed')];
  await act(async () => upload.resolve({ error: null }));
  await settle();
  expect(screen).toHavePathname('/goals');
  expect(screen.getByText(ERROR_MESSAGES.changed)).toBeTruthy();
});

describe('staying up to date', () => {
  const solo = () => {
    status = { ...unpaired(), goals_version: 'v1' };
    now = goals({ version: 'v1', mine: sideOf(job()) });
  };

  it('asks again after the goals could not be loaded again, also solo', async () => {
    solo();
    await open();
    changeGoals({ mine: sideOf(goalOf('Read more', [])) });
    replies.get_goals = [failed(0)];
    await press('Notes');
    await advance(3_000);
    await press('Goals');
    expect(screen.getByText('Get a job')).toBeTruthy();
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
    changeGoals({ mine: sideOf(goalOf('Get a job', [todoOf('Send it')])) }, 'next-week');
    await advance(15_000);
    expect(screen.getByText('1 to go and the week is yours')).toBeTruthy();
  });
});

it('starts over with their side and goal for another pair', async () => {
  const more = goalOf('Run more', []);
  changeGoals({ theirs: sideOf(money(), more) });
  await open();
  await press('Tolu');
  await press('Save money, 1 of 3 this week');
  await press('Run more, nothing this week yet');
  const pairedBefore = status;
  status = { ...unpaired(), goals_version: 'alone' };
  now = goals({ version: 'alone', mine: sideOf(job()) });
  await advance(15_000);
  status = { ...pairedBefore, goals_version: 'again' };
  status.pair = { ...status.pair!, paired_at: '2026-12-24T16:00:00.123456+00:00' };
  now = goals({ version: 'again', mine: sideOf(job()), theirs: sideOf(money(), more) });
  await advance(15_000);
  expect(screen.getByText('Get a job')).toBeTruthy();
  await press('Tolu');
  expect(screen.getByText('Save money')).toBeTruthy();
});

it('says the day of a suggestion', async () => {
  const suggestions = [{ id: 's1', words: 'Ask for a referral', day: 5 as const }];
  changeGoals({ mine: sideOf({ ...goalOf('Read more', []), suggestions }) });
  await open();
  expect(screen.getByText('by Friday')).toBeTruthy();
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

describe('adding and finishing', () => {
  it('opens a new goal right away', async () => {
    await open();
    await press('Get a job, 1 of 3 this week');
    await press('New goal');
    expect(screen.getByLabelText('What do you want to get done?').props.autoFocus).toBe(true);
    await type('What do you want to get done?', 'Read more');
    const reply = pending<RpcReply>();
    replies.add_goal = [reply.promise];
    await press('Save');
    const id = lastSent('add_goal')!.p_id as string;
    changeGoals({ mine: sideOf(job(), { ...goalOf('Read more', []), id }) });
    await act(async () => reply.resolve(okGoals(now)));
    await settle();
    expect(screen).toHavePathname('/goals');
    expect(screen.getByText('Read more')).toBeTruthy();
    await press('Add a small to-do for this week');
    expect(screen).toHavePathname('/edit-todo');
    expect(screen.getByText('New to-do')).toBeTruthy();
    expect(screen.getByLabelText('One small thing').props.autoFocus).toBe(true);
  });

  it('says what they finished', async () => {
    await open();
    await press('Get a job, 1 of 3 this week');
    await press('Edit: Get a job');
    changeGoals({ mine: sideOf() });
    await pressAndConfirm('Mark as finished');
    expect(screen).toHavePathname('/goals');
    expect(screen.getByText('You finished Get a job!')).toBeTruthy();
  });

  it('asks on Home for a to-do when there is a goal', async () => {
    changeGoals({ mine: sideOf(goalOf('Read more', [])), theirs: sideOf() });
    await open('/');
    expect(screen.getByLabelText("This week's goals, Add a to-do")).toBeTruthy();
  });
});
