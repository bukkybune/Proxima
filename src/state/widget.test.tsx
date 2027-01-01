import { act, renderRouter, screen } from 'expo-router/testing-library';
import { Platform } from 'react-native';
import * as Library from 'react-native-android-widget';

import { findPicture, readWidget, savePicture, writeWidget } from '@/lib/picture-files';
import { holdTurns, registerWidget, widgetOf } from '@/lib/widget';
import {
  callsTo,
  download,
  emitAppState,
  emitAuth,
  failed,
  fakeSession,
  jpeg,
  ok,
  paired,
  pending,
  resetFakes,
  supabase,
  unpaired,
  type RpcReply,
} from '@/test/fake-supabase';
import { hasPicture, homeScreen, isEmpty, resetHomeScreen, ROW, startTask } from '@/test/fake-widget';
import { advance, press, pressAndConfirm, settle } from '@/test/helpers';
import type { PairingStatus } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));
jest.mock('expo', () => ({ ...jest.requireActual('expo'), isRunningInExpoGo: () => false }));

const AT = '2026-12-30T16:00:00+00:00';
const BY_HAND = 'Hold an empty spot on your home screen, tap Widgets, then Proxima.';

function full(theirs = 'theirs.jpg'): PairingStatus {
  const status = paired();
  status.me.mood = { emoji: '🔥', words: null, set_at: AT };
  status.me.picture = { path: 'mine.jpg', caption: null, sent_at: AT };
  status.pair!.partner.picture = { path: theirs, caption: null, sent_at: AT };
  return status;
}
let status: PairingStatus;
const replies: Record<string, () => RpcReply | Promise<RpcReply>> = {};

async function open(url = '/home') {
  await renderRouter('./src/app', { initialUrl: url });
  await settle();
  await advance(50);
}
const poll = () => advance(15_500);
const has = (path: string) => hasPicture(homeScreen.now, path);

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(AT) });
  resetFakes({ session: fakeSession() });
  resetHomeScreen();
  status = full();
  for (const name of Object.keys(replies)) delete replies[name];
  supabase.rpc.mockImplementation(async (name) => (await replies[name]?.()) ?? ok(status));
});
afterEach(() => jest.restoreAllMocks());

describe('while the app is open', () => {
  it('shows the hearts once they are here, and draws again only for a change', async () => {
    await open();
    expect([has('mine.jpg'), has('theirs.jpg')]).toEqual([true, true]);
    expect(homeScreen.now.label).toBe('You and Tolu');
    const before = homeScreen.drawn.length;
    status = { ...full(), notes_new: true };
    await poll();
    await poll();
    expect(homeScreen.drawn).toHaveLength(before);
    status = full();
    status.pair!.home.distance_km = 22;
    await poll();
    expect(homeScreen.drawn).toHaveLength(before + 1);
    expect(homeScreen.now.label).toBe('You and Tolu. You are 14 miles apart');
  });

  it('has a new mood at once', async () => {
    await open();
    replies.set_mood = () => pending<RpcReply>().promise;
    await press('Sleepy');
    expect(homeScreen.now.svg).toContain('>😴<');
  });

  it('is pink where a picture was taken away', async () => {
    await open();
    status.pair!.partner.picture = null;
    status = { ...status };
    await poll();
    expect([has('mine.jpg'), has('theirs.jpg')]).toEqual([true, false]);
  });

  it('shows nobody in their heart after an unpair, with the answer', async () => {
    await open('/settings');
    replies.unpair = () => {
      const alone = unpaired();
      alone.me = full().me;
      status = alone;
      return ok(alone);
    };
    await pressAndConfirm('Unpair');
    await advance(50);
    expect(homeScreen.now.label).toBe('Proxima');
    expect(homeScreen.now.svg).toContain('dasharray="6 6"');
    expect(has('theirs.jpg')).toBe(false);
  });

  it('keeps what it shows also after the pictures of an earlier pair were deleted', async () => {
    await open();
    status = full('bisi.jpg');
    status.pair!.paired_at = '2026-12-30T15:00:00.000000+00:00';
    status.pair!.partner.display_name = 'Bisi';
    await poll();
    await poll();
    expect([has('bisi.jpg'), has('theirs.jpg')]).toEqual([true, false]);
    expect(readWidget()?.shown.partner).toBe('Bisi');
  });
});

/** One of Android's, with time to finish. */
async function hourlyRun() {
  await act(async () => {
    const run = startTask('WIDGET_UPDATE');
    await jest.advanceTimersByTimeAsync(500);
    await run;
  });
}

describe('with an hourly run in between', () => {
  const alone = () => ({ ...unpaired(), me: full().me });
  const withoutTheirs = () => {
    const one = full();
    one.pair!.partner.picture = null;
    return one;
  };
  beforeEach(() => registerWidget());

  it('takes a picture away again that only the run had drawn', async () => {
    status = withoutTheirs();
    await open();
    await act(async () => emitAppState('background'));
    status = full('secret.jpg');
    await hourlyRun();
    expect(has('secret.jpg')).toBe(true);
    status = withoutTheirs();
    await act(async () => emitAppState('active'));
    await settle();
    await advance(50);
    expect(has('secret.jpg')).toBe(false);
    expect(readWidget()?.shown.them?.picture).toBeNull();
  });

  it('has the new mood in the end, when the run got the old one', async () => {
    await open();
    const slow = pending<RpcReply>();
    replies.set_mood = () => slow.promise;
    await press('Sleepy');
    await hourlyRun();
    status = full();
    status.me.mood!.emoji = '😴';
    await act(async () => slow.resolve(ok(status)));
    await advance(50);
    expect(homeScreen.now.svg).toContain('>😴<');
  });

  it('leaves no file when the pair ended during its download', async () => {
    status = withoutTheirs();
    await open('/settings');
    status = full('late.jpg');
    const slow = pending<void>();
    download.mockImplementation(() => slow.promise.then(() => jpeg()));
    let run = Promise.resolve();
    await act(async () => {
      run = startTask('WIDGET_UPDATE');
      await jest.advanceTimersByTimeAsync(300);
    });
    replies.unpair = () => ok((status = alone()));
    await pressAndConfirm('Unpair');
    await act(async () => {
      slow.resolve();
      await jest.advanceTimersByTimeAsync(300);
      await run;
    });
    expect(findPicture('user-a', 'late.jpg')).toBeNull();
    expect(has('late.jpg')).toBe(false);
  });

  it('does not bring anything back while a sign-out goes on, and goes on after it', async () => {
    await open('/settings');
    const slow = pending<{ error: null }>();
    supabase.auth.signOut.mockReturnValue(slow.promise);
    await press('Sign out');
    await advance(50);
    homeScreen.drawn = [];
    await hourlyRun();
    expect(homeScreen.drawn.every(isEmpty)).toBe(true);
    expect(readWidget()).toBeNull();
    await act(async () => slow.resolve({ error: null }));
    await settle();
    // Nobody is there any more, and then somebody is again.
    await act(async () => emitAuth('SIGNED_OUT', null));
    await act(async () => emitAuth('SIGNED_IN', fakeSession()));
    await settle();
    const before = callsTo('get_my_status');
    await hourlyRun();
    expect(callsTo('get_my_status')).toBeGreaterThan(before);
    expect(has('theirs.jpg')).toBe(true);
  });

  it('can draw again after a sign-out that failed', async () => {
    const letGo = holdTurns();
    await hourlyRun();
    expect(homeScreen.drawn.every(isEmpty)).toBe(true);
    letGo();
    letGo();
    await hourlyRun();
    expect(has('theirs.jpg')).toBe(true);
  });
});

describe('leaving', () => {
  it('empties it before anything is sent, also without internet, and nothing comes back', async () => {
    await open('/settings');
    const order: string[] = [];
    const update = jest.mocked(Library.requestWidgetUpdate).getMockImplementation()!;
    jest.mocked(Library.requestWidgetUpdate).mockImplementation(async (props) => {
      await update(props);
      order.push('drawn');
    });
    supabase.rpc.mockImplementation(async (name) => {
      order.push(name);
      return failed(0);
    });
    supabase.auth.signOut.mockImplementation(async () => {
      order.push('signOut');
      return { error: new Error('offline') };
    });
    homeScreen.drawn = [];
    await press('Sign out');
    await advance(20_000);
    expect(order[0]).toBe('drawn');
    expect(order).toContain('signOut');
    expect(homeScreen.drawn.length).toBeGreaterThan(0);
    expect(homeScreen.drawn.every(isEmpty)).toBe(true);
    expect(readWidget()).toBeNull();
  });

  it('stays empty when an answer comes during the sign-out', async () => {
    await open('/settings');
    const slow = pending<RpcReply>();
    replies.get_my_status = () => slow.promise;
    await advance(15_500);
    supabase.auth.signOut.mockReturnValue(new Promise(() => {}));
    await press('Sign out');
    homeScreen.drawn = [];
    const newer = full('new.jpg');
    await act(async () => slow.resolve(ok(newer)));
    await advance(5_000);
    expect(homeScreen.drawn.every(isEmpty)).toBe(true);
    expect(readWidget()).toBeNull();
  });

  it('empties it when the server ended the session', async () => {
    await open();
    await act(async () => emitAuth('SIGNED_OUT', null));
    await settle();
    expect(isEmpty(homeScreen.now)).toBe(true);
  });

  it('shows the next person nothing of the last one, before their status is there', async () => {
    await open();
    const slow = pending<RpcReply>();
    replies.get_my_status = () => slow.promise;
    await act(async () => emitAuth('SIGNED_IN', fakeSession('user-b')));
    await settle();
    expect(isEmpty(homeScreen.now)).toBe(true);
    const theirs = full('kemi.jpg');
    theirs.pair!.partner.display_name = 'Kemi';
    await act(async () => slow.resolve(ok(theirs)));
    await advance(50);
    expect(homeScreen.now.label).toBe('You and Kemi');
    replies.get_my_status = () => ok({ ...theirs });
    await poll();
    expect(readWidget()?.userId).toBe('user-b');
  });
});

describe('at launch', () => {
  it('is emptied when nobody is signed in', async () => {
    resetFakes();
    writeWidget('user-a', widgetOf(full()));
    await open('/');
    expect(homeScreen.drawn.length).toBeGreaterThan(0);
    expect(homeScreen.drawn.every(isEmpty)).toBe(true);
    expect(readWidget()).toBeNull();
  });

  it('stays as it was without internet', async () => {
    await savePicture('user-a', 'mine.jpg', jpeg());
    writeWidget('user-a', widgetOf(full()));
    supabase.rpc.mockResolvedValue(failed(0));
    await open('/');
    expect(homeScreen.drawn).toEqual([]);
    expect(readWidget()?.userId).toBe('user-a');
  });
});

describe('the button in Settings', () => {
  const button = () => screen.queryByLabelText('Add the widget');

  it('asks Android, and goes once the widget is there', async () => {
    homeScreen.widgets = [];
    await open('/settings');
    await press('Add the widget');
    expect(Library.requestPinWidget).toHaveBeenCalledWith({ widgetName: 'Hearts' });
    expect(screen.queryByText(BY_HAND)).toBeNull();
    await act(async () => emitAppState('background'));
    homeScreen.widgets = [ROW];
    await act(async () => emitAppState('active'));
    await settle();
    expect(button()).toBeNull();
  });

  it('says how to do it by hand where Android can not ask', async () => {
    homeScreen.widgets = [];
    jest.mocked(Library.requestPinWidget).mockResolvedValue(false);
    await open('/settings');
    await press('Add the widget');
    expect(screen.getByText(BY_HAND)).toBeTruthy();
  });

  it('is not there with a widget, or on an iPhone', async () => {
    await open('/settings');
    expect(button()).toBeNull();
    await act(async () => screen.unmount());
    homeScreen.widgets = [];
    jest.replaceProperty(Platform, 'OS', 'ios');
    await open('/settings');
    expect(button()).toBeNull();
  });
});
