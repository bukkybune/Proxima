import { joinPages, MemoriesStore } from '@/state/memories-store';
import {
  bucket,
  failed,
  memoriesPage,
  memoriesRpc,
  ok,
  pending,
  refused,
  resetFakes,
  type RpcReply,
} from '@/test/fake-supabase';
import type { Memory } from '@/types/memories';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const on = (day: string, id = day): Memory => ({
  kind: 'mood',
  id,
  at: new Date(`${day}T12:00:00`).toISOString(),
  mine: true,
  shared: true,
  emoji: '🔥',
  words: null,
});
const ids = (entries: Memory[] | null) => entries?.map(({ id }) => id);

const handlers = { onSessionEnded: jest.fn(), onGone: jest.fn(), onDeleted: jest.fn() };
const calls = (name: string) =>
  memoriesRpc.mock.calls.flatMap(([called, args]) => (called === name ? [args] : []));

/** Lets a call go out, or its answer come in. */
const tick = () => new Promise((resolve) => setImmediate(resolve));

function start() {
  const store = new MemoriesStore();
  store.start(handlers);
  store.sync('pair-1');
  return store;
}

beforeEach(() => {
  jest.clearAllMocks();
  resetFakes();
});

/** A server with one entry on each page. */
function serve(days: string[]) {
  const page = (before: string | null | undefined) => {
    const day = days.find((one) => !before || one < before);
    return ok(memoriesPage(day ? [on(day)] : [], { next: day && day !== days.at(-1) ? day : null }));
  };
  memoriesRpc.mockImplementation(async (_name, args) => page(args?.p_before));
  return page;
}

async function loadAll(store: MemoriesStore) {
  while (store.getSnapshot().next) await store.loadMore();
}

const picture = (day: string): Memory => ({
  kind: 'picture',
  id: `${day}.jpg`,
  at: on(day).at,
  mine: false,
  shared: true,
  caption: null,
});

describe('joinPages', () => {
  const held = { entries: ['2026-12-24', '2026-12-22', '2026-12-20'].map((d) => on(d)), next: '2026-12-20' };

  it('puts the next page after what is here', () => {
    const page = memoriesPage([on('2026-12-18')]);
    expect(ids(joinPages(held, '2026-12-20', page).entries)).toEqual([
      '2026-12-24',
      '2026-12-22',
      '2026-12-20',
      '2026-12-18',
    ]);
    expect(joinPages(held, '2026-12-20', page).next).toBeNull();
  });

  it('replaces the days of a new first page, and keeps the older ones', () => {
    const page = memoriesPage([on('2026-12-24', 'new'), on('2026-12-22')], { next: '2026-12-22' });
    const joined = joinPages(held, null, page);
    expect(ids(joined.entries)).toEqual(['new', '2026-12-22', '2026-12-20']);
    expect(joined.next).toBe('2026-12-20');
  });

  it('starts again when there may be days between that nobody asked for', () => {
    const page = memoriesPage([on('2027-01-10')], { next: '2027-01-10' });
    expect(joinPages(held, null, page)).toEqual({ entries: page.entries, next: '2027-01-10' });
  });

  it('empties when everything is gone', () => {
    expect(joinPages(held, null, memoriesPage([]))).toEqual({ entries: [], next: null });
  });
});

it('sends the zone of this phone, and the day that a page ended with', async () => {
  const store = start();
  memoriesRpc.mockResolvedValueOnce(ok(memoriesPage([on('2026-12-24')], { next: '2026-12-24' })));
  await store.refresh();
  memoriesRpc.mockResolvedValueOnce(ok(memoriesPage([on('2026-12-23')])));
  await Promise.all([store.loadMore(), store.loadMore()]);
  await store.loadMore();
  const p_zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  expect(calls('get_scrapbook')).toEqual([
    { p_zone, p_before: null },
    { p_zone, p_before: '2026-12-24' },
  ]);
  expect(ids(store.getSnapshot().entries)).toEqual(['2026-12-24', '2026-12-23']);
});

it('asks one thing at a time', async () => {
  const store = start();
  const first = pending<RpcReply>();
  memoriesRpc.mockReturnValueOnce(first.promise);
  const loading = store.refresh();
  void store.pull();
  await tick();
  expect(calls('get_scrapbook')).toHaveLength(1);
  first.resolve(ok(memoriesPage([])));
  await loading;
  await tick();
  expect(calls('get_scrapbook')).toHaveLength(2);
});

it('throws away an answer that was asked for before the pair ended', async () => {
  const store = start();
  const late = pending<RpcReply>();
  memoriesRpc.mockReturnValueOnce(late.promise);
  const loading = store.refresh();
  await tick();
  store.sync(null);
  late.resolve(ok(memoriesPage([on('2026-12-24', 'theirs')], { gone: ['a.jpg'], remove: ['b.jpg'] })));
  await loading;
  expect(store.getSnapshot().entries).toBeNull();
  expect(handlers.onGone).not.toHaveBeenCalled();
  expect(bucket.remove).not.toHaveBeenCalled();
});

it('throws away an answer for someone who signed out', async () => {
  const store = new MemoriesStore();
  const stop = store.start(handlers);
  const late = pending<RpcReply>();
  memoriesRpc.mockReturnValueOnce(late.promise);
  const loading = store.refresh();
  await tick();
  stop();
  late.resolve(ok(memoriesPage([on('2026-12-24')])));
  await loading;
  expect(store.getSnapshot().entries).toBeNull();
});

it('ends the session when the server says so', async () => {
  const store = start();
  memoriesRpc.mockResolvedValueOnce(refused('not_signed_in'));
  await store.refresh();
  expect(handlers.onSessionEnded).toHaveBeenCalledTimes(1);
});

it('removes the files that a first page names, silently, and again when they come back', async () => {
  const store = start();
  memoriesRpc.mockResolvedValue(ok(memoriesPage([], { remove: ['a.jpg'] })));
  bucket.remove.mockRejectedValueOnce(new Error('offline'));
  await store.refresh();
  await store.refresh();
  expect(bucket.remove.mock.calls).toEqual([[['a.jpg']], [['a.jpg']]]);
  expect(store.getSnapshot()).toMatchObject({ entries: [], loadError: null });
});

it('says so when the next page fails, and keeps what is here', async () => {
  const store = start();
  memoriesRpc.mockResolvedValueOnce(ok(memoriesPage([on('2026-12-24')], { next: '2026-12-24' })));
  await store.refresh();
  memoriesRpc.mockResolvedValue(failed(0));
  await store.loadMore();
  expect(store.getSnapshot()).toMatchObject({ moreError: 'network', loadError: null });
  expect(ids(store.getSnapshot().entries)).toEqual(['2026-12-24']);
  memoriesRpc.mockResolvedValue(ok(memoriesPage([on('2026-12-23')])));
  await store.loadMore();
  expect(store.getSnapshot()).toMatchObject({ moreError: null, next: null });
});

describe('what is on older pages', () => {
  const DAYS = ['2026-12-24', '2026-12-20', '2026-12-10'];

  it('loses what the other person took away', async () => {
    const store = start();
    const goal: Memory = {
      ...on('2026-12-09', 'goal'),
      kind: 'goal',
      title: 'Save money',
      weeks: 1,
      todos: 1,
      pictures: ['kept.jpg', 'proof.jpg'],
    };
    memoriesRpc.mockResolvedValueOnce(ok(memoriesPage([on('2026-12-24')], { next: '2026-12-24' })));
    await store.refresh();
    memoriesRpc.mockResolvedValueOnce(ok(memoriesPage([picture('2026-12-10'), goal])));
    await store.loadMore();
    const gone = ['2026-12-10.jpg', 'proof.jpg'];
    memoriesRpc.mockResolvedValueOnce(
      ok(memoriesPage([on('2026-12-24')], { next: '2026-12-24', gone }))
    );
    await store.refresh();
    expect(handlers.onGone).toHaveBeenLastCalledWith(gone);
    expect(store.getSnapshot().entries).toEqual([on('2026-12-24'), { ...goal, pictures: ['kept.jpg'] }]);
  });

  it('starts over after the goals changed, because a page can be on any day', async () => {
    const store = start();
    serve(DAYS);
    await store.refresh();
    await loadAll(store);
    serve(['2026-12-24', '2026-12-10']);
    store.markOld(true);
    await store.refresh();
    expect(ids(store.getSnapshot().entries)).toEqual(['2026-12-24']);
    await loadAll(store);
    expect(ids(store.getSnapshot().entries)).toEqual(['2026-12-24', '2026-12-10']);
  });

  it.each(['pull', 'refresh after days away'])('misses no day when asked for during a %s', async (how) => {
    const store = start();
    serve(DAYS);
    await store.refresh();
    await store.loadMore();
    const all = how === 'pull' ? DAYS : ['2026-12-30', '2026-12-27', ...DAYS];
    const page = serve(all);
    const slow = pending<RpcReply>();
    memoriesRpc.mockImplementationOnce(() => slow.promise);
    const first = how === 'pull' ? store.pull() : store.refresh();
    await tick();
    const more = store.loadMore();
    slow.resolve(page(null));
    await Promise.all([first, more]);
    await loadAll(store);
    expect(ids(store.getSnapshot().entries)).toEqual(all);
  });
});

it('starts over in another time zone', async () => {
  const store = start();
  const zone = jest.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions');
  const isIn = (timeZone: string) =>
    zone.mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions);
  isIn('America/Chicago');
  serve(['2026-12-24', '2026-12-20', '2026-12-10']);
  await store.refresh();
  await store.loadMore();
  isIn('Africa/Lagos');
  // It was loaded just now, but its days were counted elsewhere.
  store.refreshIfOld();
  await tick();
  expect(ids(store.getSnapshot().entries)).toEqual(['2026-12-24']);
  isIn('America/Chicago');
  await store.loadMore();
  expect(calls('get_scrapbook').map((args) => [args?.p_zone, args?.p_before])).toEqual([
    ['America/Chicago', null],
    ['America/Chicago', '2026-12-24'],
    ['Africa/Lagos', null],
    ['America/Chicago', null],
  ]);
  zone.mockRestore();
});

describe('a delete without a reply', () => {
  const loaded = async () => {
    const store = start();
    serve(['2026-12-24', '2026-12-20', '2026-12-10']);
    await store.refresh();
    await loadAll(store);
    return store;
  };

  it('is not taken for done when the page has started over since', async () => {
    const store = await loaded();
    memoriesRpc.mockImplementationOnce(async () => {
      // The goals changed in the meantime.
      store.markOld(true);
      return failed(0);
    });
    expect(await store.remove('mood', '2026-12-10')).toBe('network');
    expect(ids(store.getSnapshot().entries)).toContain('2026-12-10');
    expect(handlers.onDeleted).not.toHaveBeenCalled();
  });
});

it('loads at once what gets old while it is in view, and once more if that happens on the way', async () => {
  const store = start();
  const stop = store.watch();
  await tick();
  expect(calls('get_scrapbook')).toHaveLength(1);
  const slow = pending<RpcReply>();
  memoriesRpc.mockImplementationOnce(() => slow.promise);
  store.markOld();
  await tick();
  store.markOld();
  store.markOld();
  slow.resolve(ok(memoriesPage([])));
  await tick();
  await tick();
  expect(calls('get_scrapbook')).toHaveLength(3);
  stop();
  store.markOld();
  await tick();
  expect(calls('get_scrapbook')).toHaveLength(3);
});
