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
  expect(calls('get_memories')).toEqual([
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
  void store.startOver();
  await tick();
  expect(calls('get_memories')).toHaveLength(1);
  first.resolve(ok(memoriesPage([])));
  await loading;
  await tick();
  expect(calls('get_memories')).toHaveLength(2);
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
