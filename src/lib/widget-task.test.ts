import { AuthRetryableFetchError } from '@supabase/supabase-js';
import { Directory, Paths } from 'expo-file-system';

import { findPicture, readWidget, savePicture, writeWidget } from '@/lib/picture-files';
import { clearWidget, registerWidget, takePen, widgetOf } from '@/lib/widget';
import {
  bucket,
  callsTo,
  download,
  emitAuth,
  failed,
  fakeSession,
  jpeg,
  ok,
  paired,
  refused,
  resetFakes,
  supabase,
  unpaired,
} from '@/test/fake-supabase';
import { hasPicture, homeScreen, isEmpty, resetHomeScreen, startTask } from '@/test/fake-widget';
import type { PairingStatus } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));
jest.mock('expo', () => ({ ...jest.requireActual('expo'), isRunningInExpoGo: () => false }));

const AT = '2026-12-30T16:00:00+00:00';
const picture = (path: string) => ({ path, caption: null, sent_at: AT });
const mood = (emoji: string) => ({ emoji, words: null, set_at: AT });

function full(mine = 'mine.jpg', theirs = 'theirs.jpg', paired_at = 'p1'): PairingStatus {
  const status = paired();
  status.me = { ...status.me, mood: mood('🔥'), picture: picture(mine) };
  status.pair = {
    ...status.pair!,
    paired_at,
    partner: { display_name: 'Tolu', mood: mood('🥰'), picture: picture(theirs) },
  };
  return status;
}
const files = (userId = 'user-a') => {
  const folder = new Directory(Paths.cache, 'pictures', userId);
  return folder.exists ? folder.list().map(({ name }) => name).sort() : [];
};
/** What was there from the last time. */
async function keep(status = full(), userId = 'user-a') {
  for (const one of [status.me.picture, status.pair?.partner.picture]) {
    if (one) await savePicture(userId, one.path, jpeg());
  }
  writeWidget(userId, widgetOf(status));
}
const answer = (status: PairingStatus) => supabase.rpc.mockResolvedValue(ok(status));
const has = (path: string) => hasPicture(homeScreen.now, path);

beforeEach(() => {
  jest.useRealTimers();
  resetFakes({ session: fakeSession() });
  resetHomeScreen();
  answer(full());
  registerWidget();
});
afterEach(() => jest.restoreAllMocks());

it.each(['WIDGET_DELETED', 'WIDGET_CLICK', 'SOMETHING_NEW'])('does nothing for %s', async (action) => {
  await startTask(action);
  expect(homeScreen.drawn).toEqual([]);
  expect(supabase.rpc).not.toHaveBeenCalled();
});

it('draws what is kept in a new size, without asking anyone', async () => {
  await keep();
  await startTask('WIDGET_RESIZED');
  expect([has('mine.jpg'), has('theirs.jpg')]).toEqual([true, true]);
  expect(supabase.auth.getSession).not.toHaveBeenCalled();
  expect(supabase.rpc).not.toHaveBeenCalled();
});

it('starts with the empty hearts, then gets everything, and asks for nothing else', async () => {
  await startTask('WIDGET_ADDED');
  expect(isEmpty(homeScreen.drawn[0])).toBe(true);
  expect([has('mine.jpg'), has('theirs.jpg')]).toEqual([true, true]);
  expect(homeScreen.now.label).toBe('You and Tolu');
  // Nothing is marked as seen, and no place or time zone is sent.
  expect(supabase.rpc.mock.calls).toEqual([['get_my_status', undefined]]);
  expect(readWidget()).toEqual({ userId: 'user-a', shown: widgetOf(full()) });
});

it('downloads only what is new', async () => {
  await keep();
  answer(full('mine.jpg', 'new.jpg'));
  await startTask('WIDGET_UPDATE');
  expect(bucket.createSignedUrl.mock.calls.map(([path]) => path)).toEqual(['new.jpg']);
  expect(has('new.jpg')).toBe(true);
});

it('is pink instead of the old picture, while the new one is refused, strange or not there', async () => {
  await keep();
  answer(full('mine.jpg', 'new.jpg'));
  for (const fail of [
    () => bucket.createSignedUrl.mockResolvedValue({ data: null, error: new Error('gone') }),
    () => download.mockResolvedValue(new Uint8Array([1, 2, 3])),
    () => download.mockRejectedValue(new Error('offline')),
  ]) {
    fail();
    await startTask('WIDGET_UPDATE');
    expect([has('mine.jpg'), has('theirs.jpg'), has('new.jpg')]).toEqual([true, false, false]);
    expect(homeScreen.now.label).toBe('You and Tolu');
    bucket.createSignedUrl.mockResolvedValue({ data: { signedUrl: 'x' }, error: null });
  }
});

it('shows a picture that was taken away as pink', async () => {
  await keep();
  const status = full();
  status.pair!.partner.picture = null;
  answer(status);
  await startTask('WIDGET_UPDATE');
  expect([has('mine.jpg'), has('theirs.jpg')]).toEqual([true, false]);
});

it('has a dashed heart once the pair has ended, and keeps nothing of them', async () => {
  await keep();
  const status = unpaired();
  status.me = full().me;
  answer(status);
  await startTask('WIDGET_UPDATE');
  expect(homeScreen.now.label).toBe('Proxima');
  expect(homeScreen.now.svg).toContain('dasharray="6 6"');
  expect(files()).toEqual(['mine.jpg', 'widget.json']);
});

it('keeps nothing of the former person in a new pair', async () => {
  await keep();
  answer(full('mine.jpg', 'bisi.jpg', 'p2'));
  await startTask('WIDGET_UPDATE');
  expect(files()).toEqual(['bisi.jpg', 'mine.jpg', 'widget.json']);
  expect(has('theirs.jpg')).toBe(false);
  expect(readWidget()?.shown.paired_at).toBe('p2');
});

it.each([
  ['there is no internet', () => supabase.rpc.mockResolvedValue(failed(0))],
  ['the server is broken', () => supabase.rpc.mockResolvedValue(failed(500))],
  ['the session could not be renewed now', () =>
    supabase.auth.getSession.mockResolvedValue({
      data: { session: null },
      error: new AuthRetryableFetchError('offline', 0),
    })],
  ['the session can not be read now', () =>
    supabase.auth.getSession.mockRejectedValue(new Error('locked'))],
])('leaves it as it was while %s', async (_name, fail) => {
  await keep();
  fail();
  await startTask('WIDGET_UPDATE');
  expect([has('mine.jpg'), has('theirs.jpg')]).toEqual([true, true]);
  expect(files()).toEqual(['mine.jpg', 'theirs.jpg', 'widget.json']);
});

it.each([
  ['nobody is signed in', () => resetFakes()],
  ['the server ended the session', () => supabase.rpc.mockResolvedValue(refused('not_signed_in'))],
])('is empty, with no file left, when %s', async (_name, end) => {
  end();
  await keep();
  await startTask('WIDGET_UPDATE');
  expect(isEmpty(homeScreen.now)).toBe(true);
  expect(files()).toEqual([]);
});

it('never shows one person the other, when someone else has signed in since', async () => {
  await keep(full('ada.jpg', 'tolu.jpg'), 'user-old');
  let reply = (_: unknown) => {};
  supabase.rpc.mockReturnValue(new Promise((done) => (reply = done as never)));
  const run = startTask('WIDGET_UPDATE');
  while (callsTo('get_my_status') === 0) await new Promise((done) => setTimeout(done, 1));
  // Before the answer is there.
  expect(isEmpty(homeScreen.now)).toBe(true);
  expect(files('user-old')).toEqual([]);
  reply(ok(full()));
  await run;
  expect([has('mine.jpg'), has('theirs.jpg')]).toEqual([true, true]);
});

describe('next to the open app', () => {
  /** A run that waits for the status, or for a picture. */
  async function underWay(at: 'status' | 'picture') {
    let goOn = () => {};
    const waits = new Promise<void>((done) => (goOn = done));
    if (at === 'status') supabase.rpc.mockImplementation(async () => waits.then(() => ok(full())));
    else download.mockImplementation(async () => waits.then(() => jpeg()));
    const run = startTask('WIDGET_UPDATE');
    const isThere = () =>
      at === 'status' ? callsTo('get_my_status') > 0 : download.mock.calls.length > 0;
    while (!isThere()) await new Promise((done) => setTimeout(done, 1));
    return { goOn, run };
  }

  it.each(['status', 'picture'] as const)(
    'draws nothing and leaves no file after a sign-out that came during the %s',
    async (at) => {
      const { goOn, run } = await underWay(at);
      await clearWidget();
      emitAuth('SIGNED_OUT', null);
      const before = homeScreen.drawn.length;
      goOn();
      await run;
      expect(homeScreen.drawn.slice(before).every(isEmpty)).toBe(true);
      expect(isEmpty(homeScreen.now)).toBe(true);
      expect(files()).toEqual([]);
    }
  );

  it('does not put an older answer over what the app has drawn since', async () => {
    const { goOn, run } = await underWay('status');
    const newer = full();
    newer.me.mood = mood('😊');
    await takePen().draw('user-a', widgetOf(newer));
    goOn();
    await run;
    expect(homeScreen.now.svg).toContain('>😊<');
    expect(readWidget()?.shown.me.mood).toBe('😊');
  });

  it('is not stopped by a new size', async () => {
    const { goOn, run } = await underWay('status');
    await startTask('WIDGET_RESIZED');
    goOn();
    await run;
    expect(has('theirs.jpg')).toBe(true);
  });
});

it('gives up at 20 seconds with what is there, and a late picture changes nothing', async () => {
  jest.useFakeTimers();
  await keep();
  answer(full('mine.jpg', 'late.jpg'));
  let arrive = () => {};
  download.mockReturnValue(new Promise((done) => (arrive = () => done(jpeg()))));
  let isDone = false;
  const run = startTask('WIDGET_UPDATE').then(() => (isDone = true));
  await jest.advanceTimersByTimeAsync(19_900);
  expect(isDone).toBe(false);
  await jest.advanceTimersByTimeAsync(200);
  await run;
  expect([has('mine.jpg'), has('theirs.jpg')]).toEqual([true, false]);
  const before = homeScreen.drawn.length;
  arrive();
  await jest.advanceTimersByTimeAsync(1_000);
  expect(homeScreen.drawn).toHaveLength(before);
  expect(findPicture('user-a', 'late.jpg')).not.toBeNull();
});

it('never fails, whatever breaks', async () => {
  await keep();
  supabase.rpc.mockRejectedValue(new Error('broken'));
  await expect(startTask('WIDGET_UPDATE')).resolves.toBeUndefined();
  jest.requireMock('react-native-android-widget').getWidgetInfo.mockRejectedValue(new Error('no'));
  await expect(startTask('WIDGET_RESIZED')).resolves.toBeUndefined();
  await expect(startTask('WIDGET_ADDED')).resolves.toBeUndefined();
});
