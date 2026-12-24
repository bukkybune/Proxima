import { Directory, File, Paths } from 'expo-file-system';

import { MOST_BYTES, PictureStore } from '@/state/picture-store';
import { bucket, download, jpeg, resetFakes } from '@/test/fake-supabase';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const PAIR = '2026-12-22T16:00:00+00:00';
const folder = () => new Directory(Paths.cache, 'pictures', 'user-a');
const names = () =>
  folder()
    .list()
    .map((item) => item.name)
    .filter((name) => name.endsWith('.jpg'))
    .sort();

/** Lets everything that is on its way arrive. */
const settle = () => jest.advanceTimersByTimeAsync(1);

function start(pairedAt: string | null = PAIR, named: string[] = []) {
  const store = new PictureStore();
  store.setUser('user-a');
  store.sync(named, true, pairedAt);
  return store;
}

beforeEach(() => {
  jest.useFakeTimers();
  resetFakes();
});
afterEach(() => jest.useRealTimers());

const many = (count: number) => Array.from({ length: count }, (_, i) => `p${i}.jpg`);

it('asks for links in small groups, each just before it is used', async () => {
  const store = start();
  const waiting: (() => void)[] = [];
  download.mockImplementation(async () => {
    await new Promise<void>((resolve) => waiting.push(resolve));
    return jpeg();
  });
  many(10).forEach(store.need);
  await settle();
  expect(bucket.createSignedUrls.mock.calls).toEqual([[many(4), 60]]);
  // The next ones are asked for only when there is room for two.
  waiting.splice(0, 1).forEach((done) => done());
  await settle();
  expect(bucket.createSignedUrls).toHaveBeenCalledTimes(1);
  // One that stays slow does not hold up the rest.
  const [slow] = waiting.splice(0, 1);
  for (let i = 0; i < 8; i += 1) {
    waiting.splice(0).forEach((done) => done());
    await settle();
  }
  expect(names()).toHaveLength(9);
  slow();
  await settle();
  for (const [paths] of bucket.createSignedUrls.mock.calls) expect(paths.length).toBeLessThan(5);
  expect(names()).toEqual(many(10));
  expect(store.find('p9.jpg')).toContain('p9.jpg');
  expect(bucket.createSignedUrl).not.toHaveBeenCalled();
});

it('skips what has left the screen before its turn', async () => {
  const store = start();
  const releases = many(12).map(store.need);
  releases.slice(4).forEach((release) => release());
  await settle();
  expect(names()).toEqual(many(4));
});

it('does not download again what is already here', async () => {
  const first = start();
  first.need('a.jpg');
  await settle();
  const restarted = start();
  restarted.need('a.jpg');
  await settle();
  expect(restarted.find('a.jpg')).toContain('a.jpg');
  expect(download).toHaveBeenCalledTimes(1);
});

it('tries again after a failed connection, but not after a refused file', async () => {
  const store = start();
  download.mockRejectedValueOnce(new Error('offline'));
  store.need('a.jpg');
  await settle();
  expect(store.find('a.jpg')).toBeUndefined();
  await jest.advanceTimersByTimeAsync(15_000);
  expect(store.find('a.jpg')).toContain('a.jpg');

  download.mockResolvedValue(new Uint8Array([1, 2, 3]));
  store.need('b.jpg')();
  store.need('b.jpg');
  await settle();
  expect(store.find('b.jpg')).toBeNull();
  await jest.advanceTimersByTimeAsync(60_000);
  store.retry();
  store.need('b.jpg');
  await settle();
  expect(download).toHaveBeenCalledTimes(3);
  expect(names()).toEqual(['a.jpg']);
});

it('does not let one that fails hold up the others', async () => {
  const store = start();
  download.mockImplementation(async (url) => {
    if (url.includes('p0.')) throw new Error('failed');
    return jpeg();
  });
  many(12).forEach(store.need);
  await settle();
  expect(names()).toHaveLength(11);
  expect(store.find('p0.jpg')).toBeUndefined();
});

it('gets a picture again that the phone cleared away', async () => {
  const store = start();
  store.need('a.jpg')();
  store.need('b.jpg');
  store.need('a.jpg')();
  await settle();
  store.need('a.jpg')();
  await settle();
  folder().delete();
  store.need('a.jpg');
  expect(store.find('a.jpg')).toBeUndefined();
  store.retry();
  await settle();
  expect(names()).toEqual(['a.jpg', 'b.jpg']);
});

it('leaves a picture alone that this person may not see', async () => {
  bucket.createSignedUrls.mockImplementation(async (paths) => ({
    data: paths.map((path) => ({ path, signedUrl: null, error: 'Object not found' })),
    error: null,
  }));
  const store = start();
  store.need('a.jpg');
  await settle();
  await jest.advanceTimersByTimeAsync(60_000);
  expect(bucket.createSignedUrls).toHaveBeenCalledTimes(1);
  expect(download).not.toHaveBeenCalled();
});

it('never follows a name that points somewhere else', async () => {
  const store = start();
  store.need('../../secret.jpg');
  await settle();
  expect(store.find('../../secret.jpg')).toBeNull();
  expect(bucket.createSignedUrls).not.toHaveBeenCalled();
});

describe('over 100 MB', () => {
  const MB = 1024 * 1024;

  /** Writes a file, that was last on the screen at `shown`. */
  function put(name: string, bytes: number) {
    folder().create({ intermediates: true, idempotent: true });
    const file = new File(folder(), name);
    file.create({ overwrite: true });
    file.writeSync(new Uint8Array(bytes));
  }

  it('deletes those not shown for the longest time, never one that is named or on the screen', async () => {
    const start0 = start(PAIR);
    // The oldest three are p0, p1 and p2.
    for (const path of many(21)) {
      put(path, 5 * MB);
      start0.need(path)();
      jest.advanceTimersByTime(1_000);
    }
    expect(21 * 5 * MB).toBeGreaterThan(MOST_BYTES);
    await jest.advanceTimersByTimeAsync(3_000);

    // The order is still known after a restart.
    const store = start(PAIR, ['p0.jpg']);
    store.need('p1.jpg');
    store.need('new.jpg');
    await settle();
    const left = names();
    expect(left).toEqual(expect.arrayContaining(['p0.jpg', 'p1.jpg', 'new.jpg', 'p20.jpg']));
    for (const gone of ['p2.jpg', 'p3.jpg', 'p4.jpg']) expect(left).not.toContain(gone);
    const total = folder()
      .list()
      .reduce((sum, item) => sum + (item instanceof File ? item.size : 0), 0);
    expect(total).toBeLessThanOrEqual(MOST_BYTES);
  });
});

it('deletes at once what was taken away', async () => {
  const store = start();
  many(3).forEach(store.need);
  await settle();
  store.forget(['p1.jpg', '../../p2.jpg']);
  expect(names()).toEqual(['p0.jpg', 'p2.jpg']);
  expect(store.find('p1.jpg')).toBeNull();
});

it('never gets back what was taken away, also when an older status still names it', async () => {
  const store = start(PAIR, ['a.jpg']);
  await settle();
  store.forget(['a.jpg']);
  store.sync(['a.jpg'], true, PAIR);
  store.need('a.jpg');
  await settle();
  expect(names()).toEqual([]);
  expect(bucket.createSignedUrl).toHaveBeenCalledTimes(1);
  expect(bucket.createSignedUrls).not.toHaveBeenCalled();
});

it('deletes what was taken away while it was on its way', async () => {
  let arrive!: () => void;
  download.mockImplementation(async () => {
    await new Promise<void>((resolve) => (arrive = resolve));
    return jpeg();
  });
  const store = start();
  store.need('a.jpg');
  await settle();
  store.forget(['a.jpg']);
  arrive();
  await settle();
  expect(names()).toEqual([]);
});

it('keeps a picture that leaves the heart', async () => {
  const store = start(PAIR, ['a.jpg']);
  await settle();
  store.sync(['b.jpg'], true, PAIR);
  await settle();
  expect(names()).toEqual(['a.jpg', 'b.jpg']);
});

describe('when the pair ends', () => {
  it('deletes all that the new status and goals do not name, once both are there', async () => {
    const store = start(PAIR, ['mine.jpg', 'theirs.jpg']);
    store.need('old.jpg')();
    store.need('older.jpg');
    await settle();
    store.sync(['mine.jpg'], false, null);
    expect(names()).toContain('theirs.jpg');
    // It is still on the screen, but nobody may give a link to it any more.
    bucket.createSignedUrls.mockResolvedValue({ data: [], error: null });
    store.sync(['mine.jpg'], true, null);
    await settle();
    expect(names()).toEqual(['mine.jpg']);
    expect(store.find('older.jpg')).toBeUndefined();
  });

  it('does so too when it ended while the app was closed', async () => {
    const before = start(PAIR, ['mine.jpg']);
    before.need('theirs.jpg');
    await jest.advanceTimersByTimeAsync(3_000);
    start(null, ['mine.jpg']);
    expect(names()).toEqual(['mine.jpg']);
  });

  it('drops a picture that was on its way', async () => {
    let arrive!: () => void;
    download.mockImplementation(async () => {
      await new Promise<void>((resolve) => (arrive = resolve));
      return jpeg();
    });
    const store = start();
    store.need('theirs.jpg');
    await settle();
    bucket.createSignedUrls.mockResolvedValue({ data: [], error: null });
    store.sync([], true, null);
    arrive();
    await settle();
    expect(folder().exists ? names() : []).toEqual([]);
    expect(store.find('theirs.jpg')).toBeUndefined();
  });
});

it('deletes the whole folder on sign-out, also what arrives after it', async () => {
  const store = start();
  store.need('a.jpg');
  await settle();
  let arrive!: () => void;
  download.mockImplementation(async () => {
    await new Promise<void>((resolve) => (arrive = resolve));
    return jpeg();
  });
  store.need('b.jpg');
  await settle();
  store.setUser(null);
  expect(new Directory(Paths.cache, 'pictures').exists).toBe(false);
  arrive();
  await jest.advanceTimersByTimeAsync(5_000);
  expect(new Directory(Paths.cache, 'pictures').exists).toBe(false);
});
