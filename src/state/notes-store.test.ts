import { joinNotes, NotesStore } from '@/state/notes-store';
import {
  failed,
  notesPage,
  notesRpc,
  ok,
  paired,
  pending,
  refused,
  resetFakes,
  type RpcReply,
} from '@/test/fake-supabase';
import type { Note, NotesPage } from '@/types/notes';
import type { PairingStatus } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const note = (id: string, part: Partial<Note> = {}): Note => ({
  kind: 'note',
  has_words: true,
  doodle: null,
  id,
  mine: false,
  shared: true,
  at: '2026-12-24T12:00:00Z',
  words: `words of ${id}`,
  quote: false,
  said_by: null,
  opens_at: null,
  waiting: false,
  ...part,
});
const notes = (ids: string) => [...ids].map((id) => note(id));
const ids = (list: { id: string }[] | null) => list?.map(({ id }) => id).join('');

const status = (part: Partial<PairingStatus> = {}): PairingStatus => ({ ...paired(), ...part });
const handlers = { onSessionEnded: jest.fn(), onOutOfDate: jest.fn() };
const tick = () => new Promise((resolve) => setImmediate(resolve));
const loads = () => notesRpc.mock.calls.filter(([name]) => name === 'get_notes').map(([, args]) => args?.p_after);

function start(first = status()) {
  const store = new NotesStore();
  store.start(handlers);
  store.sync(first);
  return store;
}

/** A server with two notes on each page. */
function serve(all: string, version = 'none', ready: Note[] = []) {
  notesRpc.mockImplementation(async (_name, args) => {
    const from = args?.p_after ? all.indexOf(String(args.p_after)) + 1 : 0;
    const page = all.slice(from, from + 2);
    const next = from + 2 < all.length ? page[1] : null;
    return ok(notesPage(notes(page), { version, next, ready: from === 0 ? ready : [] }));
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  resetFakes();
});

describe('joinNotes', () => {
  const held = { notes: notes('abcdef'), next: 'f' };
  const page = (list: string, next: string | null) => notesPage(notes(list), { next }) as NotesPage;

  it.each([
    ['the next page', 'f', page('gh', 'h'), 'abcdefgh', 'h'],
    ['a new first page', null, page('xab', 'b'), 'xabcdef', 'f'],
    ['a note that moved up', null, page('eab', 'b'), 'eabcdf', 'f'],
    ['a deleted one on the first page', null, page('acd', 'd'), 'acdef', 'f'],
    ['a deleted one further down', 'b', page('de', 'e'), 'abdef', 'f'],
    ['a page after which there is nothing', 'c', page('d', null), 'abcd', null],
    ['too many new ones to know what is between', null, page('xyz', 'z'), 'xyz', 'z'],
    ['a place that is gone', 'q', page('rs', 's'), 'abcdef', 'f'],
  ])('puts in %s', (_name, after, next, all, end) => {
    const joined = joinNotes(held, after, next);
    expect(ids(joined.notes)).toBe(all);
    expect(joined.next).toBe(end);
  });
});

describe('loading', () => {
  it('happens only in view, once it differs or something is new', async () => {
    serve('a', 'v1');
    const store = start(status({ notes_version: 'v1' }));
    await store.load();
    expect(loads()).toEqual([]);
    const stop = store.watch();
    await tick();
    expect(loads()).toHaveLength(1);
    store.sync(status({ notes_version: 'v1' }));
    // True for as long as an envelope waits.
    store.sync(status({ notes_version: 'v1', notes_new: true }));
    await tick();
    expect(loads()).toHaveLength(1);
    serve('ba', 'v2');
    store.sync(status({ notes_version: 'v2' }));
    await tick();
    expect(loads()).toHaveLength(2);
    stop();
    store.sync(status({ notes_version: 'v3' }));
    await tick();
    expect(loads()).toHaveLength(2);
    store.watch();
    await tick();
    expect(loads()).toHaveLength(3);
  });

  it('is dropped when the page left the view before its turn', async () => {
    const store = start();
    const slow = pending<RpcReply>();
    notesRpc.mockReturnValueOnce(slow.promise);
    void store.remove('x');
    const stop = store.watch();
    await tick();
    stop();
    slow.resolve(refused('changed'));
    await tick();
    expect(loads()).toEqual([]);
  });

  it('throws away an answer that was asked for before the pair ended', async () => {
    const store = start();
    const slow = pending<RpcReply>();
    notesRpc.mockReturnValueOnce(slow.promise);
    store.watch();
    await tick();
    serve('');
    store.sync(status({ pair: null }));
    slow.resolve(ok(notesPage(notes('a'))));
    await tick();
    await tick();
    expect(store.getSnapshot().notes).toEqual([]);
  });

  it('throws away an answer for someone who left', async () => {
    const store = new NotesStore();
    const leave = store.start(handlers);
    store.sync(status());
    const slow = pending<RpcReply>();
    notesRpc.mockReturnValueOnce(slow.promise);
    store.watch();
    await tick();
    leave();
    slow.resolve(ok(notesPage(notes('a'))));
    await tick();
    expect(store.getSnapshot().notes).toBeNull();
  });

  it('gets older pages once each, and says when that fails', async () => {
    serve('abcde');
    const store = start();
    store.watch();
    await tick();
    await Promise.all([store.loadMore(), store.loadMore()]);
    expect(ids(store.getSnapshot().notes)).toBe('abcd');
    notesRpc.mockResolvedValueOnce(failed(0));
    await store.loadMore();
    expect(store.getSnapshot().moreError).toBe('network');
    await store.loadMore();
    expect(ids(store.getSnapshot().notes)).toBe('abcde');
    expect(store.getSnapshot()).toMatchObject({ next: null, moreError: null });
  });

  it('finds what was deleted on an older page', async () => {
    serve('abcdef');
    const store = start();
    store.watch();
    await tick();
    await store.loadMore();
    await store.loadMore();
    serve('abcdf', 'v2');
    store.sync(status({ notes_version: 'v2' }));
    await tick();
    expect(ids(store.getSnapshot().notes)).toBe('abcdf');
  });

  it.each(['the next page', 'the page after it'])(
    'tries again at the next status when %s cannot be read, so nothing deleted stays',
    async (which) => {
      serve('abcdef');
      const store = start();
      const stop = store.watch();
      await tick();
      await store.loadMore();
      await store.loadMore();
      serve('abcde', 'v2');
      const answer = notesRpc.getMockImplementation()!;
      const broken = which === 'the next page' ? 'b' : 'd';
      notesRpc.mockImplementation(async (name, args) =>
        args?.p_after === broken ? failed(0) : answer(name, args)
      );
      store.sync(status({ notes_version: 'v2' }));
      await tick();
      expect(ids(store.getSnapshot().notes)).toContain('f');
      notesRpc.mockImplementation(answer);
      // The version is the same as that of the first page by now.
      store.sync(status({ notes_version: 'v2' }));
      await tick();
      expect(ids(store.getSnapshot().notes)).toBe('abcde');
      const count = loads().length;
      store.sync(status({ notes_version: 'v2' }));
      await tick();
      expect(loads()).toHaveLength(count);
      stop();
    }
  );

  it('tries that again also after a change of their own, and on coming back', async () => {
    serve('abcdef');
    const store = start();
    const stop = store.watch();
    await tick();
    await store.loadMore();
    await store.loadMore();
    serve('bcde', 'v2');
    const answer = notesRpc.getMockImplementation()!;
    notesRpc.mockImplementation(async (name, args) =>
      args?.p_after ? failed(0) : answer(name, args)
    );
    await store.remove('a');
    await tick();
    expect(ids(store.getSnapshot().notes)).toContain('f');
    stop();
    notesRpc.mockImplementation(answer);
    store.watch();
    await tick();
    expect(ids(store.getSnapshot().notes)).toBe('bcde');
  });

  it('starts over on a pull, and says so when that fails', async () => {
    serve('abcd');
    const store = start();
    store.watch();
    await tick();
    await store.loadMore();
    notesRpc.mockResolvedValueOnce(failed(0));
    await store.pull();
    expect(store.getSnapshot().pullError).toBe('network');
    expect(ids(store.getSnapshot().notes)).toBe('abcd');
    await store.pull();
    expect(store.getSnapshot()).toMatchObject({ pullError: null, next: 'b' });
  });

  it('asks for the status again once new things were seen', async () => {
    serve('a');
    const store = start(status({ notes_new: true }));
    store.watch();
    await tick();
    expect(handlers.onOutOfDate).toHaveBeenCalledTimes(1);
  });
});

describe('a sealed note', () => {
  const ready = note('r', { opens_at: '2026-12-24T12:00:00Z' });

  it('opens at once, stays on top, and goes to its place when they leave', async () => {
    serve('a', 'none', [ready]);
    const store = start();
    store.watch();
    await tick();
    const slow = pending<RpcReply>();
    notesRpc.mockReturnValueOnce(slow.promise);
    void store.open('r');
    void store.open('r');
    expect(ids(store.getSnapshot().opened)).toBe('r');
    slow.resolve(ok(notesPage(notes('ra'))));
    await tick();
    expect(store.getSnapshot()).toMatchObject({ ready: [], opened: [ready] });
    expect(notesRpc.mock.calls.filter(([name]) => name === 'open_note')).toHaveLength(1);
    store.leave();
    expect(store.getSnapshot().opened).toEqual([]);
    expect(ids(store.getSnapshot().notes)).toBe('ra');
  });

  describe('that its writer deletes while it is open', () => {
    const NOON = '2026-12-24T12:00:00Z';
    const sealed = (id: string) => note(id, { opens_at: NOON });

    /** Opens `r`, then gets this as the first page. */
    async function after(page: Partial<NotesPage>) {
      const { notes: list = [], ...part } = page;
      notesRpc.mockResolvedValue(ok(notesPage(notes('a'), { ready: [sealed('r')] })));
      const store = start();
      store.watch();
      await tick();
      notesRpc.mockResolvedValue(ok(notesPage([sealed('r'), ...notes('a')], { version: 'v2' })));
      await store.open('r');
      expect(ids(store.getSnapshot().opened)).toBe('r');
      notesRpc.mockImplementation(async (_name, args) =>
        ok(args?.p_after ? notesPage([old]) : notesPage(list, { ...part, version: 'v3' }))
      );
      store.sync(status({ notes_version: 'v3' }));
      await tick();
      return ids(store.getSnapshot().opened);
    }
    const old = note('b', { at: '2026-12-20T12:00:00Z' });
    const newer = note('b', { at: '2026-12-25T12:00:00Z' });

    it.each([
      ['goes when that is the whole page', { notes: [newer] }, ''],
      ['goes when nothing is left', { notes: [] }, ''],
      ['goes when the page reaches further down', { notes: [newer, { ...old, id: 'c' }], next: 'c' }, ''],
      ['goes when one of the same moment comes after its place', { notes: [sealed('q')], next: 'q' }, ''],
      ['stays while it is there', { notes: [sealed('r')], next: 'r' }, 'r'],
      ['stays while its place is further down', { notes: [newer], next: 'b' }, 'r'],
      ['stays while it was not opened for the server', { ready: [sealed('r')] }, 'r'],
    ])('%s', async (_name, page, left) => {
      expect(await after(page)).toBe(left);
    });
  });

  it('is there again the next time when opening it failed', async () => {
    serve('a', 'none', [ready]);
    const store = start();
    store.watch();
    await tick();
    notesRpc.mockResolvedValueOnce(failed(0));
    await store.open('r');
    expect(ids(store.getSnapshot().opened)).toBe('r');
    store.leave();
    expect(store.getSnapshot()).toMatchObject({ ready: [ready], opened: [] });
  });
});

it.each([
  ['network', failed(0)],
  ['changed', refused('changed')],
  ['not_paired', refused('not_paired')],
])('asks for the status after %s', async (error, reply) => {
  const store = start();
  notesRpc.mockResolvedValueOnce(reply);
  expect(await store.remove('a')).toBe(error);
  expect(handlers.onOutOfDate).toHaveBeenCalledTimes(1);
});
