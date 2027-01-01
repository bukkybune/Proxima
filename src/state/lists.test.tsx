import { act, fireEvent, screen, testRouter } from 'expo-router/testing-library';
import { AccessibilityInfo, Alert, BackHandler } from 'react-native';

import {
  LIST,
  NO_SIDE,
  failed,
  goalOf,
  goalsRpc,
  okGoals,
  pending,
  refused,
  sideOf,
  todoOf,
  type RpcReply,
} from '@/test/fake-supabase';
import {
  LIST_PAGE,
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

beforeEach(startGoals);

/** The words of the to-dos on the trail, from the top. */
const rowsShown = () =>
  screen.queryAllByTestId(/^row-/).map(({ props }) => String(props.testID).slice('row-'.length));

const many = (count: number, name: string, part: Partial<Todo> = {}) =>
  Array.from({ length: count }, (_, i) => todoOf(`${name} ${i + 1}`, part));

/** Holds an answer back, so that what the app made up can be put in it. */
function hold(name: string) {
  const reply = pending<RpcReply>();
  server.replies[name] = [reply.promise];
  return async () => {
    await act(async () => reply.resolve(okGoals(server.now)));
    await settle();
  };
}

describe('the to-dos', () => {
  type Row = [string, Partial<Todo>, string, string | null, string | null, string];
  const byThem = { state: 'done', checked_by: 'them' } as const;
  const alone = { state: 'done', checked_by: 'me', shared: false } as const;
  const rows: Row[] = [
    ['open and shared', { day: 5 }, 'by Friday', 'I did it: Call', '/did-it', '/edit-todo'],
    ['open and private', { shared: false }, 'only you see this', 'Done: Call', 'check_off', '/edit-todo'],
    ['waiting', { state: 'waiting' }, 'waiting for Tolu', 'Look at: Call', '/todo', '/todo'],
    ['checked by them', byThem, 'Tolu checked it', null, null, '/todo'],
    ['checked alone', alone, 'you checked it, only you see this', 'Undo: Call', 'undo', '/todo'],
    ['checked by someone else', { state: 'done' }, 'checked off', null, null, '/todo'],
  ];

  it.each(rows)('has one that is %s', async (_name, part, line, heart, leadsTo, onWords) => {
    changeGoals({ mine: looseOf(todoOf('Call', part)) });
    await open();
    expect(screen.getByText(line)).toBeTruthy();
    const isOpen = part.state === undefined;
    await press(isOpen ? `Call, to do, ${line}` : `Call, ${line}`);
    expect(screen).toHavePathname(onWords);
    await press('Back');
    if (!heart || !leadsTo) {
      expect(screen.queryByLabelText(/: Call$/)).toBeNull();
      return;
    }
    // On an open one the button says it, and the heart does the same.
    if (isOpen) {
      expect(screen.getByLabelText(heart)).toBeTruthy();
      await fireEvent.press(screen.getByTestId('heart-Call'));
      await settle();
    } else {
      await press(heart);
    }
    if (leadsTo.startsWith('/')) expect(screen).toHavePathname(leadsTo);
    else expect(lastSent('move_todo')).toMatchObject({ p_id: 'todo-Call', p_action: leadsTo });
  });

  it('shows theirs, with a proof, and only what this person can do', async () => {
    changeGoals({
      theirs: looseOf(
        todoOf('Call mum', { state: 'done', checked_by: 'me' }),
        todoOf('Water', { state: 'waiting', proof: PATH }),
        todoOf('Bike', { day: 6 })
      ),
    });
    await open();
    await press('Tolu');
    expect(screen.getByText("Tolu says it's done")).toBeTruthy();
    expect(screen.getByTestId('taped-picture')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Bike/ })).toBeNull();
    expect(screen.getByLabelText('Undo: Call mum')).toBeTruthy();
    expect(screen.queryByTestId('heart-Bike')).toBeNull();
    // The trail's end: one done, one waiting, one open.
    expect(screen.getByText('Tolu is on the way')).toBeTruthy();
    await press('Check off: Water');
    expect(lastSent('move_todo')).toMatchObject({ p_id: 'todo-Water', p_action: 'check_off' });
    await press('Look at: Water');
    expect(screen).toHavePathname('/todo');
  });

  it('are all on one trail: done, waiting, open, whatever they are for', async () => {
    const reached = goalOf('Move out', [todoOf('Pack', { state: 'done', checked_by: 'me' })]);
    const loose = looseOf(todoOf('Call'), todoOf('Sing', { state: 'done' })).loose;
    changeGoals({ mine: { ...sideOf(job()), loose, reached: [reached], done: 3, total: 6 } });
    await open();
    expect(screen.getByText('my to-dos')).toBeTruthy();
    await press('see all 6');
    const words = ['Sing', 'Fix my resume', 'Pack', 'Send it', 'Call', 'Message a recruiter'];
    expect(rowsShown()).toEqual(words);
    expect(screen.getByText('3 to go and the week is yours')).toBeTruthy();
    // Nothing can be changed under a reached goal.
    expect(screen.queryByLabelText('Undo: Pack')).toBeNull();
    const line = screen.getByText('by Friday, for Get a job');
    expect(line.props.numberOfLines).toBe(2);
    await press('Tolu');
    expect(screen.getByText("Tolu's to-dos")).toBeTruthy();
    expect(screen.getByText('by Sunday, for Save money')).toBeTruthy();
  });

  it('do not bury the lists, and hide what is done first', async () => {
    const done = many(3, 'Done', { state: 'done', checked_by: 'me', shared: false });
    changeGoals({ mine: looseOf(...done, ...many(6, 'Open', { shared: false })) });
    await open();
    expect(rowsShown()).toEqual(['Open 1', 'Open 2', 'Open 3', 'Open 4']);
    // One that is checked off now stays, with its undo.
    const [first, ...rest] = many(6, 'Open', { shared: false });
    const checked = { ...first, state: 'done', checked_by: 'me' } as const;
    changeGoals({ mine: looseOf(...done, checked, ...rest) });
    await press('Done: Open 1');
    expect(screen.getByLabelText('Undo: Open 1')).toBeTruthy();
    await press('see all 9');
    expect(rowsShown()).toHaveLength(9);
    expect(screen.queryByLabelText(/^see all/)).toBeNull();
    // The Goals tab starts over.
    await press('Goals');
    expect(rowsShown()).toHaveLength(4);
  });

  it('are all there up to five', async () => {
    changeGoals({ mine: looseOf(...many(5, 'Open')) });
    await open();
    expect(rowsShown()).toHaveLength(5);
    expect(screen.queryByLabelText(/^see all/)).toBeNull();
  });

  it('never hide one that waits for this person', async () => {
    const waiting = many(7, 'Waiting', { state: 'waiting' });
    changeGoals({ theirs: looseOf(...waiting, ...many(4, 'Open')) });
    await openTheirs();
    expect(rowsShown()).toEqual(waiting.map(({ words }) => words));
    // One of the hidden ones is said to be done.
    const [first, ...rest] = many(4, 'Open');
    changeGoals({ theirs: looseOf(...waiting, { ...first, state: 'waiting' }, ...rest) });
    await advance(15_000);
    expect(screen.getByLabelText('Check off: Open 1')).toBeTruthy();
    expect(screen.getByLabelText('see all 11')).toBeTruthy();
  });

  it('asks for something small when there is nothing', async () => {
    changeGoals({ mine: sideOf(), theirs: sideOf() });
    await open();
    expect(screen.getByText('Something small to start with?')).toBeTruthy();
    await press('add a to-do');
    expect(screen).toHavePathname('/edit-todo');
    await press('Back');
    await press('Tolu');
    expect(screen.getByText('Nothing here yet.')).toBeTruthy();
    expect(screen.queryByLabelText('add a to-do')).toBeNull();
  });
});

describe('the lists', () => {
  const books = goalOf('Read 12 books', []);

  it('are notes that say how many goals are reached', async () => {
    const lists = [LIST, { id: 'later', name: 'Later' }];
    changeGoals({ mine: { ...sideOf(job()), lists, reached: [books] } });
    await open();
    expect(screen.getByText('my lists')).toBeTruthy();
    expect(screen.getByLabelText('Later, no goals yet')).toBeTruthy();
    expect(screen.getByText('no goals yet')).toBeTruthy();
    await press('My goals, 1 of 2 goals reached');
    expect(screen).toHavePathname('/goals/list');
    expect(screen.getByLabelText('Get a job')).toBeTruthy();
    expect(screen.getByLabelText('Read 12 books, you got there!')).toBeTruthy();
  });

  it('have no place for an 11th', async () => {
    const lists = Array.from({ length: 10 }, (_, i) => ({ id: `l${i}`, name: `List ${i}` }));
    changeGoals({ mine: { ...NO_SIDE, lists } });
    await open();
    expect(screen.getByText('List 9')).toBeTruthy();
    expect(screen.queryByLabelText('New list')).toBeNull();
  });

  it('start with three names, and nothing is saved until asked', async () => {
    changeGoals({ mine: NO_SIDE });
    await open();
    for (const name of ['New list: This year', 'New list: Short term', 'New list']) {
      expect(screen.getByLabelText(name)).toBeTruthy();
    }
    await press('New list: Long term');
    expect(screen).toHavePathname('/edit-list');
    expect(screen.getByLabelText('a list called').props.value).toBe('Long term');
    expect(sent('add_list')).toEqual([]);
    const answer = hold('add_list');
    await press('Save');
    const { p_id, p_name } = lastSent('add_list')!;
    expect(p_name).toBe('Long term');
    changeGoals({ mine: { ...NO_SIDE, lists: [{ id: p_id as string, name: 'Long term' }] } });
    await answer();
    expect(screen).toHavePathname('/goals/list');
    expect(screen.getByText('What do you want to get done?')).toBeTruthy();
    await press('Back');
    expect(screen).toHavePathname('/goals');
  });

  it('check a goal off from its heart, announce it, and take it back', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const goal = goalOf('Get a job', [todoOf('Send it', { state: 'done' })]);
    changeGoals({ mine: sideOf(goal) });
    await open(LIST_PAGE);
    changeGoals({ mine: { ...sideOf(), reached: [goal] } });
    // Nothing would be put away, so there is no question.
    await press('I reached it: Get a job');
    expect(lastSent('change_goal')).toMatchObject({ p_id: 'goal-Get-a-job', p_action: 'finish' });
    expect(announce).toHaveBeenCalledWith('You reached Get a job!');
    expect(screen.getByText('you got there!')).toBeTruthy();
    server.replies.change_goal = [refused('too_many_todos')];
    await press('Not reached yet: Get a job');
    expect(screen.getByText(ERROR_MESSAGES.too_many_todos)).toBeTruthy();
    changeGoals({ mine: sideOf(goal) });
    await press('Not reached yet: Get a job');
    expect(lastSent('change_goal')).toMatchObject({ p_action: 'reopen' });
    expect(screen.queryByText('you got there!')).toBeNull();
  });

  it.each([
    [job(), 'Its 2 unfinished to-dos will be put away.'],
    [goalOf('Get a job', [todoOf('Send it')]), 'Its unfinished to-do will be put away.'],
  ])('ask before to-dos are put away', async (goal, message) => {
    changeGoals({ mine: sideOf(goal) });
    await open(LIST_PAGE);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await press('I reached it: Get a job');
    expect(alert).toHaveBeenCalled();
    expect(sent('change_goal')).toEqual([]);
    const { question, buttons } = await pressAndConfirm('I reached it: Get a job');
    expect(question).toBe(`You reached Get a job! ${message}`);
    expect(buttons).toEqual(['Not yet', 'Yes']);
    expect(lastSent('change_goal')).toMatchObject({ p_action: 'finish' });
  });

  it('say which goal only its owner sees', async () => {
    changeGoals({ mine: sideOf(goalOf('Read more', [], { shared: false })) });
    await open(LIST_PAGE);
    expect(screen.getByText('only you see this')).toBeTruthy();
  });

  it('of the other person are only to read', async () => {
    changeGoals({ theirs: { ...sideOf(money()), reached: [books] } });
    await open();
    await press('Tolu');
    expect(screen.getByText("Tolu's lists")).toBeTruthy();
    expect(screen.queryByLabelText('New list')).toBeNull();
    await press('My goals, 1 of 2 goals reached');
    expect(screen.getByText('Tolu got there!')).toBeTruthy();
    expect(screen.queryByLabelText(/^(I reached it|Not reached|add a goal|Rename)/)).toBeNull();
    // Someone else's goal is only to look at.
    expect(screen.getByLabelText('Save money')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save money' })).toBeNull();
  });

  it('say so when the other person has none, who can still be sent an idea', async () => {
    changeGoals({ theirs: NO_SIDE });
    await open();
    await press('Tolu');
    expect(screen.getByText('No goals from Tolu yet.')).toBeTruthy();
    await press('Suggest');
    await type('one small thing', 'Go for a walk');
    await press('Suggest');
    expect(lastSent('suggest_week_todo')).toMatchObject({
      p_words: 'Go for a walk',
      p_paired_at: server.status.pair!.paired_at,
    });
    expect(screen.getByText('Suggested.')).toBeTruthy();
  });

  it('lead back to Goals, and so does the Goals tab', async () => {
    await open();
    const goIn = async () => {
      await press('My goals, 0 of 1 goals reached');
      expect(screen).toHavePathname('/goals/list');
    };
    await goIn();
    await press('Get a job');
    expect(screen).toHavePathname('/edit-goal');
    await press('Back');
    expect(screen).toHavePathname('/goals/list');
    await press('Back');
    expect(screen).toHavePathname('/goals');
    await goIn();
    await press('Goals');
    await advance(100);
    expect(screen).toHavePathname('/goals');
    await goIn();
    await press('Home');
    await advance(500);
    await press('Goals');
    expect(screen).toHavePathname('/goals');
  });

  it('are left when the open one disappears', async () => {
    await open(LIST_PAGE);
    changeGoals({ mine: NO_SIDE });
    await advance(15_000);
    await settle();
    expect(screen).toHavePathname('/goals');
    expect(screen.getByText(ERROR_MESSAGES.gone)).toBeTruthy();
  });

  it('took the place of the page a goal had, whose links lead to Goals', async () => {
    await open('/goals/goal?id=goal-Get-a-job&of=me');
    expect(screen).toHavePathname('/goals');
    expect(screen.getByText('my to-dos')).toBeTruthy();
  });
});

describe('the menu under the plus', () => {
  it.each([
    ['A to-do', '/edit-todo'],
    ['A goal', '/edit-goal'],
    ['A list', '/edit-list'],
  ])('opens "%s"', async (name, path) => {
    await open();
    expect(screen.queryByLabelText(name)).toBeNull();
    await press('Add something');
    await press(name);
    expect(screen).toHavePathname(path);
    await press('Back');
    expect(screen.queryByLabelText(name)).toBeNull();
  });

  it("closes with a tap elsewhere, and with Android's Back", async () => {
    await open();
    let back = () => false as boolean | null | undefined;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, handler) => {
      back = () => handler({} as never);
      return { remove: jest.fn() };
    });
    await press('Add something');
    await press('Close');
    expect(screen.queryByLabelText('A list')).toBeNull();
    await press('Add something');
    await press('Goals');
    expect(screen.queryByLabelText('A list')).toBeNull();
    await press('Add something');
    await act(async () => {
      expect(back()).toBe(true);
    });
    expect(screen.queryByLabelText('A list')).toBeNull();
    expect(screen).toHavePathname('/goals');
  });

  it('is only there for the own side', async () => {
    await open();
    await press('Tolu');
    expect(screen.queryByLabelText('Add something')).toBeNull();
  });
});

it('answers suggestions one at a time, whatever they are for', async () => {
  const idea = (id: string, words: string) => ({ id, words, day: null });
  const later = { ...sideOf({ ...job(), suggestions: [idea('s2', 'Ask for a referral')] }) };
  changeGoals({ mine: { ...later, loose: { todos: [], suggestions: [idea('s1', 'Go for a walk')] } } });
  await open();
  expect(screen.getByText('Tolu suggested')).toBeTruthy();
  expect(screen.queryByText('Ask for a referral')).toBeNull();
  changeGoals({ mine: later });
  await advance(500);
  await press('No: Go for a walk');
  expect(lastSent('answer_suggestion')).toEqual({ p_id: 's1', p_add: false });
  expect(screen.getByText('Tolu suggested for Get a job')).toBeTruthy();
  // The second tap of a double tap says nothing about this one.
  await press('No: Ask for a referral');
  await press('Add: Ask for a referral');
  expect(sent('answer_suggestion')).toHaveLength(1);
  await advance(500);
  await press('Add: Ask for a referral');
  expect(lastSent('answer_suggestion')).toEqual({ p_id: 's2', p_add: true });
});

describe('the form of a list', () => {
  it('opens a new list, and saves the newest name after a lost reply', async () => {
    await open('/edit-list');
    await type('a list called', 'a'.repeat(41));
    await press('Save');
    expect(screen.getByText(ERROR_MESSAGES.words_too_long)).toBeTruthy();
    expect(sent('add_list')).toEqual([]);
    await type('a list called', ' New   name ');
    const answer = hold('add_list');
    await press('Save');
    const id = lastSent('add_list')!.p_id as string;
    expect(lastSent('add_list')!.p_name).toBe('New name');
    // What an earlier try saved.
    changeGoals({ mine: { ...sideOf(job()), lists: [LIST, { id, name: 'Old name' }] } });
    await answer();
    expect(lastSent('edit_list')).toEqual({ p_id: id, p_name: 'New name' });
    expect(screen).toHavePathname('/goals/list');
  });

  it('renames, and cannot remove a list with a goal in it, reached or not', async () => {
    changeGoals({ mine: { ...sideOf(), reached: [job()] } });
    await open(LIST_PAGE);
    await press('Rename or remove this list');
    expect(screen.queryByLabelText('Remove')).toBeNull();
    expect(
      screen.getByText('To remove this list, move or remove its goals first.')
    ).toBeTruthy();
    await type('a list called', 'This year');
    await press('Save');
    expect(lastSent('edit_list')).toEqual({ p_id: LIST.id, p_name: 'This year' });
    expect(screen).toHavePathname('/goals/list');
  });

  it('removes an empty one after asking', async () => {
    changeGoals({ mine: sideOf() });
    await open(LIST_PAGE);
    await press('Rename or remove this list');
    changeGoals({ mine: NO_SIDE });
    const { question } = await pressAndConfirm('Remove');
    expect(question).toBe("Remove My goals? This can't be undone.");
    expect(lastSent('remove_list')).toEqual({ p_id: LIST.id });
    expect(screen).toHavePathname('/goals');
    expect(screen.queryByText(ERROR_MESSAGES.gone)).toBeNull();
  });

  it('says why when somebody else put a goal in it', async () => {
    changeGoals({ mine: sideOf() });
    await open(`/edit-list?id=${LIST.id}`);
    server.replies.remove_list = [refused('list_not_empty')];
    await pressAndConfirm('Remove');
    expect(screen.getByText(ERROR_MESSAGES.list_not_empty)).toBeTruthy();
  });
});

describe('the form of a goal', () => {
  const later = { id: 'later', name: 'Later' };

  it('says who will see it, saves it in the chosen list, and opens that', async () => {
    changeGoals({ mine: { ...sideOf(job()), lists: [LIST, later] } });
    await open();
    await press('Add something');
    await press('A goal');
    expect(screen.getByText('Tolu will see this')).toBeTruthy();
    expect(screen.getByText('and the name of its list')).toBeTruthy();
    expect(screen.getByLabelText('I want to').props.autoFocus).toBe(true);
    expect(screen.getByRole('button', { name: 'My goals', selected: true })).toBeTruthy();
    await press('Later');
    expect(screen.getByRole('button', { name: 'Later', selected: true })).toBeTruthy();
    await press('Save');
    expect(screen.getByText(ERROR_MESSAGES.text_missing)).toBeTruthy();
    await type('I want to', 'a'.repeat(61));
    await press('Save');
    expect(screen.getByText(ERROR_MESSAGES.text_too_long)).toBeTruthy();
    expect(sent('add_list_goal')).toEqual([]);
    await type('I want to', '  Read   more ');
    const answer = hold('add_list_goal');
    await press('Save');
    const args = lastSent('add_list_goal')!;
    expect(args).toEqual({
      p_id: expect.stringMatching(/^[\da-f-]{36}$/),
      p_list_id: 'later',
      p_title: 'Read more',
      p_paired_at: server.status.pair!.paired_at,
    });
    const goal = { ...goalOf('Read more', []), id: args.p_id as string, list_id: 'later' };
    changeGoals({ mine: { ...sideOf(job(), goal), lists: [LIST, later] } });
    await answer();
    expect(screen).toHavePathname('/goals/list');
    expect(screen.getByText('Later')).toBeTruthy();
    expect(screen.getByText('Read more')).toBeTruthy();
    await press('Back');
    expect(screen).toHavePathname('/goals');
  });

  it('starts with a new list for someone without any, and offers three names', async () => {
    changeGoals({ mine: NO_SIDE });
    await open('/edit-goal');
    expect(screen.queryByText('which list?')).toBeNull();
    await type('I want to', 'Swim');
    await press('Save');
    expect(screen.getByText(ERROR_MESSAGES.text_missing)).toBeTruthy();
    await press('This year');
    expect(screen.getByLabelText('a list called').props.value).toBe('This year');
    expect(sent('add_list')).toEqual([]);
  });

  it('repeats both safely when the second of two calls fails', async () => {
    await open(LIST_PAGE);
    await press('add a goal');
    await press('start a new list');
    await type('I want to', 'Swim');
    await type('a list called', 'Summer');
    const answerList = hold('add_list');
    server.replies.add_list_goal = [refused('daily_limit')];
    await press('Save');
    const list = { id: lastSent('add_list')!.p_id as string, name: 'Summer' };
    changeGoals({ mine: { ...sideOf(job()), lists: [LIST, list] } });
    await answerList();
    expect(screen.getByText(ERROR_MESSAGES.daily_limit)).toBeTruthy();
    // The form still shows what they wrote, and not the list a second time.
    expect(screen.queryByLabelText('Summer')).toBeNull();
    const first = lastSent('add_list_goal')!;
    const goal = { ...goalOf('Swim', []), id: first.p_id as string, list_id: list.id };
    const answerGoal = hold('add_list_goal');
    await press('Save');
    expect(lastSent('add_list')).toEqual(sent('add_list')[0][1]);
    expect(lastSent('add_list_goal')).toEqual(first);
    changeGoals({ mine: { ...sideOf(job(), goal), lists: [LIST, list] } });
    await answerGoal();
    expect(screen).toHavePathname('/goals/list');
    expect(screen.getByText('Summer')).toBeTruthy();
    expect(screen.getByText('Swim')).toBeTruthy();
  });

  it('moves a shown goal, and says that they will see the name of the list', async () => {
    changeGoals({ mine: { ...sideOf(job()), lists: [LIST, later] } });
    await open(LIST_PAGE);
    await press('Get a job');
    expect(screen).toHavePathname('/edit-goal');
    expect(screen.queryByText("Tolu will see this list's name.")).toBeNull();
    await press('Later');
    expect(screen.getByText("Tolu will see this list's name.")).toBeTruthy();
    changeGoals({ mine: { ...sideOf({ ...job(), list_id: 'later' }), lists: [LIST, later] } });
    await press('Save');
    expect(lastSent('save_goal')).toEqual({
      p_id: 'goal-Get-a-job',
      p_title: 'Get a job',
      p_list_id: 'later',
    });
    expect(screen).toHavePathname('/goals/list');
    expect(screen.getByText('Later')).toBeTruthy();
  });

  it('says nothing about a list for a goal that is not shown', async () => {
    const goal = goalOf('Read more', [], { shared: false });
    changeGoals({ mine: { ...sideOf(goal), lists: [LIST, later] } });
    await open('/edit-goal?id=goal-Read-more');
    await press('Later');
    expect(screen.queryByText(/^Tolu/)).toBeNull();
  });

  it('shows a private goal after asking, with the pair it asked about', async () => {
    changeGoals({ mine: sideOf(goalOf('Get a job', [], { shared: false })) });
    await open('/edit-goal?id=goal-Get-a-job');
    expect(screen.getByText('Only you see this goal.')).toBeTruthy();
    server.replies.change_goal = [refused('gone')];
    const { question, buttons } = await pressAndConfirm('Show it to Tolu?');
    expect(question).toBe(
      "Show Get a job to Tolu? They'll also see its to-dos and the name of its list. You can't hide it again."
    );
    expect(buttons).toEqual(['Cancel', 'Show']);
    expect(screen.getByText(ERROR_MESSAGES.gone)).toBeTruthy();
    changeGoals({ mine: sideOf(goalOf('Get a job', [])) });
    await pressAndConfirm('Show it to Tolu?');
    expect(lastSent('change_goal')).toEqual({
      p_id: 'goal-Get-a-job',
      p_action: 'show',
      p_paired_at: server.status.pair!.paired_at,
    });
    expect(screen).toHavePathname('/edit-goal');
    expect(screen.queryByText('Only you see this goal.')).toBeNull();
    expect(screen.queryByLabelText('Show it to Tolu?')).toBeNull();
  });

  it('removes after asking, but not a reached one', async () => {
    await open(LIST_PAGE);
    await press('Get a job');
    changeGoals({ mine: sideOf() });
    const { question } = await pressAndConfirm('Remove');
    expect(question).toBe("Remove Get a job? Its 3 to-dos go with it. This can't be undone.");
    expect(lastSent('change_goal')).toMatchObject({ p_action: 'remove' });
    expect(screen).toHavePathname('/goals/list');
    expect(screen.queryByText(ERROR_MESSAGES.gone)).toBeNull();
  });

  it('keeps a reached goal', async () => {
    changeGoals({ mine: { ...sideOf(), reached: [job()] } });
    await open('/edit-goal?id=goal-Get-a-job');
    expect(screen.queryByLabelText('Remove')).toBeNull();
    expect(screen.getByLabelText('Save')).toBeTruthy();
  });
});

describe('the form of a to-do', () => {
  const secret = goalOf('Read more', [], { shared: false });

  it.each([
    ['a new to-do', '/edit-todo', 'Get a job', 'Save', 'add_week_todo'],
    ['a suggestion', '/edit-todo?of=them', 'Save money', 'Suggest', 'suggest_week_todo'],
  ])('keeps the words of %s when its goal goes', async (_name, url, goal, button, name) => {
    const other = goalOf('Other', []);
    changeGoals({ mine: sideOf(job(), other), theirs: sideOf(money(), other) });
    await open();
    await testRouter.push(url);
    await type('one small thing', 'A long careful idea');
    await press(goal);
    changeGoals({ mine: sideOf(other), theirs: sideOf(other) });
    await advance(15_000);
    expect(screen).toHavePathname('/edit-todo');
    expect(screen.getByText(ERROR_MESSAGES.gone)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'no', selected: true })).toBeTruthy();
    await press(button);
    expect(lastSent(name)).toMatchObject({ p_words: 'A long careful idea' });
    expect(screen).toHavePathname('/goals');
  });

  it('does not ask about goals when there are none', async () => {
    changeGoals({ mine: NO_SIDE });
    await open('/edit-todo');
    expect(screen.queryByText(/is it for a goal/)).toBeNull();
  });

  it('closes a suggestion when the pair ends', async () => {
    await open();
    await testRouter.push('/edit-todo?of=them');
    becomeSolo(sideOf(job()));
    await advance(15_000);
    await settle();
    expect(screen).toHavePathname('/goals');
    expect(screen.getByText(ERROR_MESSAGES.gone)).toBeTruthy();
  });

  it('is for no goal unless they choose one, and says who will see it', async () => {
    changeGoals({ mine: sideOf(job(), secret) });
    await open('/edit-todo');
    expect(screen.getByRole('button', { name: 'no', selected: true })).toBeTruthy();
    const toggle = () => screen.queryByRole('switch', { name: 'Tolu will see this' });
    expect(toggle()!.props.accessibilityState.checked).toBe(true);
    // Under a goal, the goal decides.
    await press('Read more');
    expect(screen.getByText('Only you see this.')).toBeTruthy();
    expect(toggle()).toBeNull();
    await press('Get a job');
    expect(screen.getByText('Tolu will see this.')).toBeTruthy();
    expect(toggle()).toBeNull();
    await press('no');
    expect(toggle()).not.toBeNull();
    await type('one small thing', 'Call');
    await press('Saturday');
    await press('Save');
    expect(lastSent('add_week_todo')).toMatchObject({
      p_words: 'Call',
      p_day: 6,
      p_paired_at: server.status.pair!.paired_at,
    });
  });

  it('moves one, and says what that changes', async () => {
    changeGoals({ mine: sideOf(job(), secret) });
    await open('/edit-todo?id=todo-Message-a-recruiter');
    expect(screen.getByRole('button', { name: 'Get a job', selected: true })).toBeTruthy();
    await press('Read more');
    expect(screen.getByText("Tolu won't see this any more.")).toBeTruthy();
    await press('no');
    expect(screen.getByText('Tolu will see this.')).toBeTruthy();
    await press('Save');
    expect(lastSent('save_todo')).toEqual({
      p_id: 'todo-Message-a-recruiter',
      p_words: 'Message a recruiter',
      p_day: 5,
      p_goal_id: null,
    });
  });

  it('never promises that a private one will be seen', async () => {
    const mine = { ...sideOf(job()), loose: looseOf(todoOf('Call', { shared: false })).loose };
    changeGoals({ mine });
    await open('/edit-todo?id=todo-Call');
    await press('Get a job');
    expect(screen.getByText('Only you see this.')).toBeTruthy();
  });

  it('suggests with a new id for each goal, and the same one again', async () => {
    await open('/edit-todo?of=them');
    await press('Save money');
    expect(screen.queryByText(/see this/)).toBeNull();
    await type('one small thing', 'Go for a walk');
    server.replies.suggest_todo = [refused('too_many_suggestions'), refused('daily_limit')];
    await press('Suggest');
    await press('no');
    await press('Save money');
    await press('Suggest');
    await press('no');
    await press('Suggest');
    const [first, second] = sent('suggest_todo').map(([, args]) => args?.p_id);
    expect(second).toBe(first);
    expect(lastSent('suggest_week_todo')!.p_id).not.toBe(first);
  });
});

describe('something only its owner sees', () => {
  const TOGGLE = 'Tolu will see this';
  const pairedAt = () => server.status.pair!.paired_at;
  /** What the server really has, by the rules of the real functions. */
  let rows: Record<string, { words: string; goal: string | null; shared: boolean }>;
  /** Names whose next reply is lost, after or before the server did it. */
  let lost: Record<string, 'after' | 'before'>;
  const secret = goalOf('Read more', [], { shared: false });
  const shown = goalOf('Get a job', []);

  function build() {
    const todos = Object.entries(rows).filter(([, { goal }]) => goal !== 'is a goal');
    const inGoal = (goal: string | null) =>
      todos
        .filter(([, row]) => row.goal === goal)
        .map(([id, { words, shared }]) => ({ ...todoOf(words, { shared }), id }));
    const added = Object.entries(rows)
      .filter(([, { goal }]) => goal === 'is a goal')
      .map(([id, { words, shared }]) => ({ ...goalOf(words, [], { shared }), id }));
    const known = [shown, secret].map((goal) => ({ ...goal, todos: inGoal(goal.id) }));
    changeGoals({
      mine: { ...sideOf(...known, ...added), loose: { todos: inGoal(null), suggestions: [] } },
    });
  }
  function answer(name: string, args: Record<string, unknown> = {}) {
    const id = args.p_id as string;
    const shared = args.p_paired_at === pairedAt();
    if (name === 'add_list_goal') {
      rows[id] ??= { words: args.p_title as string, goal: 'is a goal', shared };
    }
    if (name === 'add_week_todo') rows[id] ??= { words: args.p_words as string, goal: null, shared };
    if (name === 'add_todo') {
      const goal = args.p_goal_id as string;
      rows[id] ??= { words: args.p_words as string, goal, shared: goal === shown.id };
    }
    if (name === 'save_todo') {
      const goal = args.p_goal_id as string | null;
      const stays = rows[id].shared && (goal === null || goal === shown.id);
      rows[id] = { words: args.p_words as string, goal, shared: stays };
    }
    if (name === 'save_goal') rows[id].words = args.p_title as string;
    if (name === 'change_goal' && args.p_action === 'show') rows[id].shared = shared;
    if (name === 'remove_todo' || (name === 'change_goal' && args.p_action === 'remove')) {
      delete rows[id];
    }
    build();
    return okGoals(server.now);
  }

  beforeEach(() => {
    rows = {};
    lost = {};
    build();
    goalsRpc.mockImplementation(async (name, args) => {
      const how = lost[name];
      delete lost[name];
      if (how !== 'before') {
        const reply = answer(name, args as Record<string, unknown>);
        if (!how) return reply;
      }
      return failed(0);
    });
  });

  const now = () => Object.values(rows);

  it('is a goal without the pair, and the choice starts over each time', async () => {
    await open(LIST_PAGE);
    await press('add a goal');
    await type('I want to', 'Plan a surprise');
    await press(TOGGLE);
    expect(screen.getByText('Only you see this')).toBeTruthy();
    expect(screen.queryByText('and the name of its list')).toBeNull();
    await press('Save');
    expect(lastSent('add_list_goal')).toMatchObject({ p_paired_at: null });
    expect(now()).toEqual([{ words: 'Plan a surprise', goal: 'is a goal', shared: false }]);
    expect(screen.getByLabelText('Plan a surprise, only you see this')).toBeTruthy();
    await press('add a goal');
    expect(screen.getByLabelText(TOGGLE).props.accessibilityState.checked).toBe(true);
  });

  it('is a to-do without the pair, which its owner checks off', async () => {
    await open();
    await testRouter.push('/edit-todo');
    await type('one small thing', 'Buy a present');
    await press(TOGGLE);
    await press('Save');
    expect(lastSent('add_week_todo')).toMatchObject({ p_paired_at: null });
    expect(screen.getByLabelText('Done: Buy a present')).toBeTruthy();
    expect(screen.queryByLabelText('I did it: Buy a present')).toBeNull();
  });

  it('can not be chosen solo, for what is there already, or for a suggestion', async () => {
    rows = { old: { words: 'Call', goal: null, shared: true } };
    build();
    for (const url of ['/edit-todo?id=old', `/edit-goal?id=${shown.id}`, '/edit-todo?of=them']) {
      await open(url);
      expect(screen.queryByRole('switch')).toBeNull();
      await act(async () => screen.unmount());
    }
    becomeSolo(sideOf(job()));
    goalsRpc.mockImplementation(async () => okGoals(server.now));
    for (const url of ['/edit-todo', '/edit-goal']) {
      await open(url);
      expect(screen.queryByRole('switch')).toBeNull();
      await act(async () => screen.unmount());
    }
  });

  type Kind = [name: string, url: string, field: string, add: string, goal: string | null];
  const KINDS: Kind[] = [
    ['a goal', '/edit-goal', 'I want to', 'add_list_goal', 'is a goal'],
    ['a to-do', '/edit-todo', 'one small thing', 'add_week_todo', null],
  ];

  describe.each(KINDS)('%s whose first reply was lost', (_name, url, field, add, goal) => {
    it.each(['after', 'before'] as const)(
      'ends hidden when that is the last choice (lost %s the server did it)',
      async (when) => {
        await open();
        await testRouter.push(url as '/edit-goal');
        await type(field, 'Secret');
        lost[add] = when;
        await press('Save');
        expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
        await press(TOGGLE);
        await press('Save');
        expect(now()).toEqual([{ words: 'Secret', goal, shared: false }]);
        expect(screen).not.toHavePathname(url);
      }
    );

    it.each(['after', 'before'] as const)(
      'ends shown when that is the last choice (lost %s the server did it)',
      async (when) => {
        await open();
        await testRouter.push(url as '/edit-goal');
        await type(field, 'Secret');
        await press(TOGGLE);
        lost[add] = when;
        await press('Save');
        await press(TOGGLE);
        await type(field, 'No secret');
        await press('Save');
        expect(now()).toEqual([{ words: 'No secret', goal, shared: true }]);
      }
    );

    it('is never left shown when the way back breaks too, and says so', async () => {
      await open();
      await testRouter.push(url as '/edit-goal');
      await type(field, 'Secret');
      lost[add] = 'after';
      await press('Save');
      await press(TOGGLE);
      const remove = add === 'add_list_goal' ? 'change_goal' : 'remove_todo';
      lost[remove] = 'after';
      await press('Save');
      expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
      expect(now().some(({ shared }) => shared)).toBe(false);
      await press('Save');
      expect(now()).toEqual([{ words: 'Secret', goal, shared: false }]);
      // The same one all the time, so that nothing can come in late beside it.
      expect(new Set(sent(add).map(([, args]) => args!.p_id)).size).toBe(1);
    });
  });

  it('follows the goal when a hidden one was lost and then goes to a shown goal', async () => {
    await open();
    await testRouter.push('/edit-todo');
    await type('one small thing', 'Call them');
    await press(TOGGLE);
    lost.add_week_todo = 'after';
    await press('Save');
    await press('Get a job');
    expect(screen.getByText('Tolu will see this.')).toBeTruthy();
    await press('Save');
    expect(now()).toEqual([{ words: 'Call them', goal: shown.id, shared: true }]);
  });
});
