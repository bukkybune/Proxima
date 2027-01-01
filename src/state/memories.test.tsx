import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
import { File, Paths } from 'expo-file-system';
import { AccessibilityInfo, Alert, Dimensions } from 'react-native';

import {
  bucket,
  callsTo,
  emitAppState,
  download,
  failed,
  fakeSession,
  goalsRpc,
  jpeg,
  memoriesPage,
  memoriesRpc,
  ok,
  paired,
  pending,
  resetFakes,
  supabase,
  unpaired,
  type RpcReply,
} from '@/test/fake-supabase';
import { advance, press, pressAndConfirm, settle } from '@/test/helpers';
import type { GoalMemory, MemoriesPage, Memory, MoodMemory, PictureMemory } from '@/types/memories';
import { ERROR_MESSAGES, type PairingStatus } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const NOW = new Date(2026, 11, 24, 18, 0);
const daysAgo = (days: number) => new Date(2026, 11, 24 - days, 12, 0).toISOString();

const picture = (id: string, rest: Partial<PictureMemory> = {}, days = 0): PictureMemory => ({
  kind: 'picture',
  id: `${id}.jpg`,
  at: daysAgo(days),
  mine: true,
  shared: true,
  caption: null,
  ...rest,
});
const mood = (emoji: string, rest: Partial<MoodMemory> = {}, days = 0): MoodMemory => ({
  kind: 'mood',
  id: `mood ${emoji} ${days}`,
  at: daysAgo(days),
  mine: true,
  shared: true,
  emoji,
  words: null,
  ...rest,
});
const goal = (rest: Partial<GoalMemory> = {}, days = 0): GoalMemory => ({
  kind: 'goal',
  id: `goal ${days}`,
  at: daysAgo(days),
  mine: true,
  shared: true,
  title: 'Save money',
  weeks: 5,
  todos: 14,
  pictures: [],
  ...rest,
});
const THEIRS = { mine: false };

const has = (entries: Memory[], rest?: Partial<MemoriesPage>) =>
  memoriesRpc.mockImplementation(async (name) =>
    ok(name === 'get_scrapbook' ? memoriesPage(entries, rest) : { remove: [] })
  );
const loads = () => memoriesRpc.mock.calls.filter(([name]) => name === 'get_scrapbook').length;
const deletes = () =>
  memoriesRpc.mock.calls.flatMap(([name, args]) =>
    name === 'delete_memory' ? [[args?.p_kind, args?.p_id]] : []
  );

async function open(url = '/memories', status: PairingStatus | null = paired()) {
  supabase.rpc.mockResolvedValue(ok(status ?? unpaired()));
  await renderRouter('./src/app', { initialUrl: url });
  await settle();
  // The list adds what is below the first rows once it knows how tall it is.
  const list = screen.queryByTestId('memories');
  if (!list) return;
  const layout = { x: 0, y: 0, width: 390, height: 700 };
  await fireEvent(list, 'layout', { nativeEvent: { layout } });
  await fireEvent(list, 'contentSizeChange', 390, 60_000);
  await advance(300);
}

const shownLabels = () => screen.getAllByRole('header').map((one) => one.props.children);
const uris = () => screen.queryAllByTestId('taped-picture').map((one) => one.props.source.uri);

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  resetFakes({ session: fakeSession() });
});
afterEach(() => jest.restoreAllMocks());

describe('the scrapbook', () => {
  it('shows days with what both made, named for a screen reader', async () => {
    has([
      picture('coffee', { ...THEIRS, caption: 'second coffee' }),
      mood('😴', { ...THEIRS, words: 'so slow' }),
      mood('🔥'),
      picture('cat', { caption: 'my supervisor' }, 1),
      goal({ ...THEIRS, pictures: ['p1.jpg', 'p2.jpg'] }, 3),
    ]);
    await open();
    expect(shownLabels()).toEqual(['Memories', 'today', 'yesterday', 'December 21']);
    expect(screen.getByRole('imagebutton', { name: "Tolu's picture, second coffee" })).toBeTruthy();
    expect(screen.getByRole('imagebutton', { name: 'Your picture, my supervisor' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Tolu, .*, so slow$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^You, / })).toBeTruthy();
    expect(screen.getByText('you')).toBeTruthy();
    expect(screen.getByText('Tolu did it!')).toBeTruthy();
    expect(screen.getByText('Save money, finished')).toBeTruthy();
    expect(screen.getByText('5 weeks, 14 to-dos, 1 very proud friend')).toBeTruthy();
    expect(screen.getAllByLabelText("Tolu's picture, Save money")).toHaveLength(2);
    expect(screen.queryByText('only you see this')).toBeNull();
  });

  it('draws each picture from the phone, made small while it is read', async () => {
    has([picture('a'), picture('b')]);
    await open();
    expect(bucket.createSignedUrls).toHaveBeenCalledWith(['a.jpg', 'b.jpg'], 60);
    expect(uris()).toEqual([
      'file:///mock/cache/pictures/user-a/a.jpg',
      'file:///mock/cache/pictures/user-a/b.jpg',
    ]);
    for (const image of screen.getAllByTestId('taped-picture')) {
      expect(image.props.resizeMethod).toBe('resize');
    }
  });

  it('shows the paper in its final size until a picture is there, and for a refused one', async () => {
    download.mockResolvedValue(new Uint8Array([1, 2, 3]));
    has([picture('a', { caption: 'nosy' })]);
    await open();
    expect(uris()).toEqual([]);
    expect(screen.getByLabelText('Your picture, nosy')).toBeTruthy();
    await advance(60_000);
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('marks what the other person does not see, while paired', async () => {
    const PRIVATE = { shared: false };
    const all = [
      picture('a', { ...PRIVATE, caption: 'before you' }),
      mood('🔥', PRIVATE),
      goal(PRIVATE, 1),
      picture('b', THEIRS, 2),
    ];
    // Tolu sees one thing of each of the first two days.
    has([...all, picture('c', THEIRS), mood('😴', THEIRS, 1)]);
    await open();
    expect(screen.getAllByText('only you see this')).toHaveLength(3);
    expect(screen.getByText('5 weeks, 14 to-dos')).toBeTruthy();
    expect(screen.getByLabelText('Your picture, before you, only you see this')).toBeTruthy();
  });

  it('says it once, under the label, when nobody else sees anything of a day', async () => {
    const PRIVATE = { shared: false };
    has([
      picture('a', { ...PRIVATE, caption: 'before you' }),
      mood('🔥', PRIVATE),
      mood('🥰', PRIVATE),
      mood('😴', THEIRS, 1),
    ]);
    await open();
    expect(screen.getAllByText('only you see this')).toHaveLength(1);
    expect(screen.getByLabelText('Your picture, before you')).toBeTruthy();
  });

  it('marks nothing for someone solo', async () => {
    has([picture('a', { shared: false }), mood('🔥', { shared: false })]);
    await open('/memories', unpaired());
    expect(screen.getByLabelText('Your picture')).toBeTruthy();
    expect(screen.queryByText('only you see this')).toBeNull();
  });

  it.each([
    ['is large', { width: 390, height: 844, scale: 2, fontScale: 2 }],
    ['is usual, on a narrow phone', { width: 320, height: 600, scale: 2, fontScale: 1 }],
  ])('shows everything when text %s', async (name, size) => {
    jest.spyOn(Dimensions, 'get').mockReturnValue(size);
    has([picture('a'), picture('b'), mood('🔥'), mood('😴', THEIRS), mood('🥰')]);
    await open();
    expect(screen.getAllByRole('imagebutton')).toHaveLength(2);
    expect(screen.getAllByText(/^(you|Tolu)$/)).toHaveLength(3);
    // Under each other when it is large: both pictures are then the large size.
    const widths = screen
      .getAllByTestId('taped-picture')
      .map((image) => (image.props.style as { width?: number }[]).flat().find((s) => s?.width)?.width);
    const large = (204 * size.width) / 390;
    expect(widths.filter((width) => Math.abs(width! - large) < 1)).toHaveLength(
      name === 'is large' ? 2 : 1
    );
  });

  it('is complete and still with reduce motion', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    has([picture('a'), mood('🔥'), goal()]);
    await open();
    expect(screen.getByText('You did it!')).toBeTruthy();
    expect(uris()).toHaveLength(1);
  });

  it('has only the pictures near the screen, however many there are', async () => {
    const days = Array.from({ length: 200 }, (_, i) => picture(`p${i}`, {}, i));
    has(days);
    await open();
    const list = screen.getByTestId('memories');
    const most = () => screen.getAllByRole('imagebutton').length;
    expect(most()).toBeLessThan(15);
    expect(download.mock.calls.length).toBeLessThan(15);

    let highest = 0;
    for (let y = 0; y <= 30_000; y += 600) {
      await fireEvent.scroll(list, {
        nativeEvent: {
          contentOffset: { x: 0, y },
          contentSize: { width: 390, height: 60_000 },
          layoutMeasurement: { width: 390, height: 700 },
        },
      });
      await advance(100);
      highest = Math.max(highest, most());
    }
    expect(highest).toBeLessThan(40);
  });
});

describe('loading', () => {
  it('waits until Memories is opened, and never follows the polls', async () => {
    has([mood('🔥')]);
    await open('/home');
    await advance(45_000);
    expect(loads()).toBe(0);
    await press('Memories');
    expect(loads()).toBe(1);
    await advance(60_000);
    expect(callsTo('get_my_status')).toBeGreaterThan(4);
    expect(loads()).toBe(1);
  });

  it('loads when the app comes back the next morning, and moves today to yesterday', async () => {
    has([picture('a')]);
    await open();
    await act(async () => emitAppState('background'));
    await advance(60_000);
    expect(loads()).toBe(1);
    jest.setSystemTime(new Date(2026, 11, 25, 8, 0));
    await act(async () => emitAppState('active'));
    await settle();
    expect(loads()).toBe(2);
    expect(shownLabels()).toEqual(['Memories', 'yesterday']);
  });

  it('moves today to yesterday at midnight', async () => {
    jest.setSystemTime(new Date(2026, 11, 24, 23, 59, 30));
    has([picture('a')]);
    await open();
    expect(shownLabels()).toEqual(['Memories', 'today']);
    await advance(40_000);
    expect(shownLabels()).toEqual(['Memories', 'yesterday']);
    expect(loads()).toBe(1);
  });

  it('loads once, while it is open, when the other person sends something', async () => {
    has([]);
    await open();
    has([picture('b', THEIRS)]);
    const status = paired();
    status.pair!.partner.picture = { path: 'b.jpg', caption: null, sent_at: NOW.toISOString() };
    supabase.rpc.mockResolvedValue(ok(status));
    await advance(60_000);
    expect(screen.getByLabelText("Tolu's picture")).toBeTruthy();
    expect(loads()).toBe(2);
  });

  it('notices what was sent and deleted again between two polls, without loading on each', async () => {
    // Loaded before any status named it, and gone by the next one.
    has([picture('b', THEIRS), picture('old', THEIRS, 1)]);
    await open();
    has([picture('old', THEIRS, 1)], { gone: ['b.jpg'] });
    supabase.rpc.mockImplementation(async () => ok(paired()));
    await advance(16_000);
    expect(screen.getAllByLabelText("Tolu's picture")).toHaveLength(1);
    // What is left is not in the heart either, which is looked at once.
    await advance(120_000);
    expect(loads()).toBeLessThanOrEqual(3);
  });

  it('says so when a pull fails, and keeps what is there', async () => {
    has([picture('a')]);
    await open();
    memoriesRpc.mockResolvedValue(failed(0));
    const pull = () => screen.getByTestId('memories').props.refreshControl.props.onRefresh();
    await act(async () => pull());
    await settle();
    expect(screen.getByRole('alert').props.children).toBe(ERROR_MESSAGES.network);
    expect(screen.getByLabelText('Your picture')).toBeTruthy();
    has([picture('a')]);
    await act(async () => pull());
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('can be pulled when it is empty', async () => {
    has([]);
    await open();
    has([mood('🔥')]);
    await act(async () => screen.getByTestId('page').props.refreshControl.props.onRefresh());
    await settle();
    expect(screen.getByText('today')).toBeTruthy();
  });

  it('loads again on coming back only when it is over 30 seconds old', async () => {
    has([mood('🔥')]);
    await open();
    await press('Home');
    await advance(5_000);
    await press('Memories');
    expect(loads()).toBe(1);
    await press('Home');
    await advance(30_000);
    await press('Memories');
    expect(loads()).toBe(2);
  });

  it('loads again on coming back when something new was made', async () => {
    has([mood('🔥')]);
    await open();
    await press('Home');
    const status = paired();
    status.me.mood = { emoji: '🥰', words: null, set_at: NOW.toISOString() };
    supabase.rpc.mockResolvedValue(ok(status));
    await advance(15_000);
    await press('Memories');
    expect(loads()).toBe(2);
  });

  it('loads on a pull, from the top', async () => {
    has([mood('🔥')]);
    await open();
    has([mood('🥰')]);
    const { refreshControl } = screen.getByTestId('memories').props;
    await act(async () => refreshControl.props.onRefresh());
    await settle();
    expect(loads()).toBe(2);
    expect(screen.queryByText('🔥')).toBeNull();
    expect(screen.getByTestId('memories').props.refreshControl.props.refreshing).toBe(false);
  });

  it('shows nothing for a second, then Loading', async () => {
    const reply = pending<RpcReply>();
    memoriesRpc.mockReturnValue(reply.promise);
    await open();
    expect(screen.queryByText('Loading')).toBeNull();
    await advance(1_000);
    expect(screen.getByText('Loading')).toBeTruthy();
    await act(async () => reply.resolve(ok(memoriesPage([mood('🔥')]))));
    expect(screen.queryByText('Loading')).toBeNull();
    expect(screen.getByText('today')).toBeTruthy();
  });

  it('can try again when the first load failed', async () => {
    memoriesRpc.mockResolvedValue(failed(0));
    await open();
    expect(screen.getByRole('alert').props.children).toBe(ERROR_MESSAGES.network);
    expect(loads()).toBe(1);
    has([mood('🔥')]);
    await press('Try again');
    expect(screen.getByText('today')).toBeTruthy();
  });

  it('keeps what is there when a later load fails', async () => {
    has([mood('🔥')]);
    await open();
    await press('Home');
    await advance(31_000);
    memoriesRpc.mockResolvedValue(failed(0));
    await press('Memories');
    expect(screen.getByText('today')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('gets the next page near the end, and offers another try when that fails', async () => {
    memoriesRpc.mockImplementation(async (_name, args) =>
      args?.p_before ? failed(0) : ok(memoriesPage([mood('🔥')], { next: '2026-12-24' }))
    );
    await open();
    await fireEvent(screen.getByTestId('memories'), 'endReached');
    await settle();
    expect(screen.getByRole('alert')).toBeTruthy();
    has([mood('🥰', {}, 1)]);
    await press('Try again');
    expect(shownLabels()).toEqual(['Memories', 'today', 'yesterday']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('starts empty for another pair, and drops the last answer about the first', async () => {
    has([picture('theirs', THEIRS)]);
    await open();
    const late = pending<RpcReply>();
    memoriesRpc.mockReturnValueOnce(late.promise);
    await act(async () => screen.getByTestId('memories').props.refreshControl.props.onRefresh());
    has([mood('🔥', { shared: false })]);
    supabase.rpc.mockResolvedValue(ok(unpaired()));
    await advance(15_000);
    await act(async () => late.resolve(ok(memoriesPage([picture('theirs', THEIRS)]))));
    await settle();
    expect(screen.queryByRole('imagebutton')).toBeNull();
    expect(screen.getByText('you')).toBeTruthy();
  });

  it('never shows anything of theirs without a name', async () => {
    has([picture('b', THEIRS), mood('😴', THEIRS), goal(THEIRS, 1), mood('🔥')]);
    await open();
    const seen: string[] = [];
    const look = () => {
      const words = screen.queryAllByText(/null|undefined/).map((one) => String(one.props.children));
      const labels = screen.queryAllByLabelText(/null|undefined/);
      seen.push(...words, ...labels.map((one) => one.props.accessibilityLabel));
    };
    // The status says so first. The page hears of it later.
    const late = pending<RpcReply>();
    memoriesRpc.mockReturnValue(late.promise);
    supabase.rpc.mockResolvedValue(ok(unpaired()));
    for (let i = 0; i < 20; i += 1) {
      await advance(1_000);
      look();
    }
    expect(seen).toEqual([]);
  });

  it('forgets everything on a sign-out', async () => {
    has([picture('a')]);
    await open();
    await press('Home');
    await press('Settings');
    await press('Sign out');
    await press('Continue as guest');
    await press('Memories');
    expect(screen.getByText('Sign in to keep your memories.')).toBeTruthy();
    expect(screen.queryByRole('imagebutton')).toBeNull();
  });

  it('deletes copies that the other person took away', async () => {
    has([picture('a', THEIRS)]);
    await open();
    expect(uris()).toHaveLength(1);
    has([], { gone: ['a.jpg'] });
    await act(async () => screen.getByTestId('memories').props.refreshControl.props.onRefresh());
    await settle();
    expect(screen.getByText('Your pictures and moods will gather here.')).toBeTruthy();
    expect(new File(Paths.cache, 'pictures', 'user-a', 'a.jpg').exists).toBe(false);
  });
});

describe('without memories', () => {
  it('leads to a new picture, which comes back here', async () => {
    await open();
    expect(screen.getByText('Your pictures and moods will gather here.')).toBeTruthy();
    await press('Add a picture');
    expect(screen).toHavePathname('/new-picture');
    await press('Back');
    expect(screen).toHavePathname('/memories');
  });

  it('asks a guest to sign in, and loads nothing', async () => {
    resetFakes();
    await open();
    expect(screen.getByText('Sign in to keep your memories.')).toBeTruthy();
    await press('Create an account');
    expect(screen).toHavePathname('/sign-up');
    expect(loads()).toBe(0);
  });
});

describe('/memory', () => {
  const CAT = picture('cat', { caption: 'my supervisor' }, 1);

  it('shows a picture whole, whose it is and when', async () => {
    has([picture('coffee', { ...THEIRS, caption: 'second coffee' })]);
    await open();
    await press("Tolu's picture, second coffee");
    expect(screen).toHavePathname('/memory');
    expect(screen.getByRole('image', { name: "Tolu's picture" })).toBeTruthy();
    expect(screen.getByText('Tolu, December 24')).toBeTruthy();
    // Nobody deletes what someone else made.
    expect(screen.queryByLabelText('Delete')).toBeNull();
    await press('Back');
    expect(screen).toHavePathname('/memories');
  });

  it('shows a mood with all its words, and a proof with its goal', async () => {
    has([mood('🔥', { words: 'job hunting' }), goal({ pictures: ['p.jpg'] }, 1)]);
    await open();
    await fireEvent.press(screen.getByRole('button', { name: /job hunting/ }));
    await settle();
    expect(screen.getByText('You, December 24')).toBeTruthy();
    expect(within(screen.getByText('job hunting')).queryByText('job hunting')).toBeNull();
    await press('Back');
    await press('Your picture, Save money');
    expect(screen.getByText('Save money')).toBeTruthy();
    expect(screen.getByText('You, December 23')).toBeTruthy();
  });

  it('deletes after a question, everywhere at once', async () => {
    has([mood('🔥'), CAT]);
    await open();
    await press('Your picture, my supervisor');
    const before = callsTo('get_my_status');
    const goalsBefore = goalsRpc.mock.calls.length;
    // The day of the picture is asked for again, and nothing is left on it.
    memoriesRpc.mockImplementation(async (name) =>
      ok(name === 'get_scrapbook' ? memoriesPage([]) : { remove: ['cat.jpg', 'old.jpg'] })
    );
    const { question, buttons } = await pressAndConfirm('Delete');
    expect(question).toBe('Delete this picture? It goes away for both of you.');
    expect(buttons).toEqual(['Cancel', 'Delete']);
    expect(deletes()).toEqual([['picture', 'cat.jpg']]);
    expect(bucket.remove).toHaveBeenCalledWith(['cat.jpg', 'old.jpg']);
    expect(screen).toHavePathname('/memories');
    expect(screen.queryByRole('imagebutton')).toBeNull();
    expect(screen.getByText('today')).toBeTruthy();
    expect(callsTo('get_my_status')).toBeGreaterThan(before);
    expect(goalsRpc.mock.calls.length).toBeGreaterThan(goalsBefore);
  });

  it.each([
    ['solo', unpaired],
    ['paired', paired],
  ])('takes it out of the heart at once, also when an older status arrives after it (%s)', async (_who, status) => {
    const before = status();
    before.me.picture = { path: 'cat.jpg', caption: 'in the heart', sent_at: NOW.toISOString() };
    has([CAT]);
    await open('/memories', before);
    await press('Your picture, my supervisor');
    const slow = pending<RpcReply>();
    supabase.rpc.mockReturnValueOnce(slow.promise);
    await act(async () => {
      emitAppState('background');
      emitAppState('active');
    });
    supabase.rpc.mockResolvedValue(ok(status()));
    has([]);
    await pressAndConfirm('Delete');
    await act(async () => slow.resolve(ok(before)));
    await settle();
    await press('Home');
    expect(screen.queryByLabelText(/in the heart/)).toBeNull();
    await advance(20_000);
    expect(screen.queryByLabelText(/in the heart/)).toBeNull();
    expect(bucket.createSignedUrl).toHaveBeenCalledTimes(1);
  });

  it('says less when nobody else sees it, and a cancel changes nothing', async () => {
    has([mood('🔥', { shared: false })]);
    await open('/memories', unpaired());
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await fireEvent.press(screen.getByRole('button', { name: /^You, / }));
    await settle();
    await press('Delete');
    expect(alert.mock.calls[0].slice(0, 2)).toEqual(['Delete this mood?', undefined]);
    expect(deletes()).toEqual([]);
    expect(screen).toHavePathname('/memory');
  });

  it('takes a deleted proof off the page of its goal', async () => {
    has([goal({ pictures: ['p1.jpg', 'p2.jpg'] })]);
    await open();
    await act(async () => fireEvent.press(screen.getAllByLabelText('Your picture, Save money')[0]));
    await settle();
    has([goal({ pictures: ['p2.jpg'] })]);
    await pressAndConfirm('Delete');
    expect(deletes()).toEqual([['proof', 'p1.jpg']]);
    expect(screen).toHavePathname('/memories');
    expect(screen.getAllByLabelText('Your picture, Save money')).toHaveLength(1);
  });

  it('stays, with the reason, when a delete does not get through', async () => {
    has([CAT]);
    await open();
    await press('Your picture, my supervisor');
    memoriesRpc.mockResolvedValue(failed(0));
    await pressAndConfirm('Delete');
    expect(screen).toHavePathname('/memory');
    expect(screen.getByRole('alert').props.children).toBe(ERROR_MESSAGES.network);
    has([]);
    await pressAndConfirm('Delete');
    expect(screen).toHavePathname('/memories');
  });

  it('looks whether it worked when a delete gets no reply', async () => {
    has([mood('🔥'), CAT]);
    await open();
    await press('Your picture, my supervisor');
    memoriesRpc.mockImplementation(async (name) =>
      name === 'delete_memory' ? failed(0) : ok(memoriesPage([]))
    );
    await pressAndConfirm('Delete');
    expect(screen).toHavePathname('/memories');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('imagebutton')).toBeNull();
  });

  it('closes when the pair ends while it is open', async () => {
    has([picture('coffee', THEIRS)]);
    await open();
    await press("Tolu's picture");
    has([]);
    supabase.rpc.mockResolvedValue(ok(unpaired()));
    await advance(15_000);
    await settle();
    expect(screen).toHavePathname('/memories');
    expect(screen.getByText('Your pictures and moods will gather here.')).toBeTruthy();
  });

  it('leads to Memories when what it names is not there', async () => {
    await open('/memory?kind=picture&id=nothing.jpg');
    expect(screen).toHavePathname('/memories');
  });

  it('shows a picture whose file was already here without asking for it again', async () => {
    download.mockResolvedValue(jpeg(810, 1080));
    has([CAT]);
    await open();
    await press('Your picture, my supervisor');
    expect(download).toHaveBeenCalledTimes(1);
    expect(uris()).toContain('file:///mock/cache/pictures/user-a/cat.jpg');
  });
});
