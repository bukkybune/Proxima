import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { act, renderRouter, screen } from 'expo-router/testing-library';
import { Linking } from 'react-native';

import {
  emitAppState,
  emitAuth,
  failed,
  fakeSession,
  ok,
  paired,
  refused,
  resetFakes,
  supabase,
  unpaired,
  type RpcReply,
} from '@/test/fake-supabase';
import { advance, press, settle } from '@/test/helpers';
import { ERROR_MESSAGES, type PairingStatus } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

// Jest passes for Expo Go. See notifications-expo-go.test.tsx for that.
jest.mock('expo', () => ({ ...jest.requireActual('expo'), isRunningInExpoGo: () => false }));

// The app loads it with `import()`, which goes past the stand-in in jest/.
// @ts-expect-error Its types do not know this one yet.
jest.unstable_mockModule('expo-notifications', () => jest.requireMock('expo-notifications'));
beforeAll(() => import('expo-notifications'));

const NOW = new Date(2026, 11, 30, 18, 0);
const TOKEN = 'ExponentPushToken[testtesttesttesttestte]';
const NEW_TOKEN = 'ExponentPushToken[anotheranotheranother]';
const QUESTION = 'Get a notification when Tolu nudges you?';
const CHOICE = 'proxima.notifications.v1.';
const PHONE = 'proxima.phone.v1';

const phone = jest.mocked(Notifications);
/** What the phone's own settings say. */
let phoneSays: 'undecided' | 'yes' | 'no' | 'never';
/** What someone answers when the phone asks. */
let answer: typeof phoneSays;
const permission = () =>
  ({ granted: phoneSays === 'yes', canAskAgain: phoneSays !== 'never' }) as never;

let status: PairingStatus;
const replies: Record<string, () => RpcReply | Promise<RpcReply>> = {};
const calls = () =>
  supabase.rpc.mock.calls.flatMap(([name, args]) =>
    name.endsWith('_phone') ? [`${name} ${args!.p_token}`] : []
  );
const SAVED = `save_phone ${TOKEN}`;
const REMOVED = `remove_phone ${TOKEN}`;

async function open(url = '/settings') {
  await renderRouter('./src/app', { initialUrl: url });
  await settle();
  await settle();
}
/** Closes the app and opens it again. */
async function relaunch(url = '/settings') {
  await act(async () => screen.unmount());
  await open(url);
}
async function leaveAndReturn() {
  await act(async () => emitAppState('background'));
  await act(async () => emitAppState('active'));
  await settle();
}
const flip = async () => {
  await press('Notifications');
  await settle();
};
const isOn = () => screen.getByLabelText('Notifications').props.accessibilityState.checked;
const alertText = () => screen.queryByRole('alert')?.props.children ?? null;
const saved = async (key: string) => JSON.parse((await AsyncStorage.getItem(key)) ?? 'null');
const setOn = (userId = 'user-a') =>
  AsyncStorage.multiSet([
    [CHOICE + userId, JSON.stringify({ isOn: true, hasAnswered: true })],
    [PHONE, JSON.stringify({ accounts: [userId], isLive: true })],
  ]);

type Tap = Parameters<Parameters<typeof phone.addNotificationResponseReceivedListener>[0]>[0];
let taps = 0;
const tapOn = (to: unknown, identifier = `tap-${(taps += 1)}`) =>
  ({ notification: { request: { identifier, content: { data: { to } } } } }) as unknown as Tap;
const last = <First,>(mock: { mock: { calls: [First, ...unknown[]][] } }): First =>
  mock.mock.calls.at(-1)![0];

beforeEach(async () => {
  jest.useFakeTimers({ now: NOW });
  jest.clearAllMocks();
  resetFakes({ session: fakeSession() });
  Constants.expoConfig!.extra = { eas: { projectId: 'project-1' } };
  phoneSays = 'undecided';
  answer = 'yes';
  phone.getPermissionsAsync.mockImplementation(async () => permission());
  phone.requestPermissionsAsync.mockImplementation(async () => {
    if (phoneSays === 'undecided' || phoneSays === 'no') phoneSays = answer;
    return permission();
  });
  phone.getExpoPushTokenAsync.mockResolvedValue({ type: 'expo', data: TOKEN });
  phone.unregisterForNotificationsAsync.mockResolvedValue();
  phone.getLastNotificationResponse.mockReturnValue(null);
  phone.clearLastNotificationResponse.mockImplementation(() => {
    phone.getLastNotificationResponse.mockReturnValue(null);
  });
  status = paired();
  for (const name of Object.keys(replies)) delete replies[name];
  supabase.rpc.mockImplementation(async (name) => (await replies[name]?.()) ?? ok(status));
});
afterEach(() => jest.restoreAllMocks());

describe('the phone question', () => {
  it('never comes without a tap, whatever is opened', async () => {
    status.pair!.nudges.got = [{ kind: 'thinking', sent_at: NOW.toISOString() }];
    for (const url of ['/home', '/picture/them', '/settings', '/notes']) {
      await relaunch(url).catch(() => open(url));
      await leaveAndReturn();
      await advance(60_000);
    }
    expect(phone.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(phone.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(calls()).toEqual([]);
  });

  it('comes after the switch, once Android knows both sorts', async () => {
    await open();
    expect(isOn()).toBe(false);
    await flip();
    expect(phone.setNotificationChannelAsync.mock.calls.map(([id]) => id)).toEqual([
      'nudges',
      'news',
    ]);
    expect(phone.setNotificationChannelAsync.mock.invocationCallOrder[1]).toBeLessThan(
      phone.requestPermissionsAsync.mock.invocationCallOrder[0]
    );
    expect(phone.getExpoPushTokenAsync).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'project-1' })
    );
    expect(calls()).toEqual([SAVED]);
    expect(isOn()).toBe(true);
  });

  it('says nothing after a first no, and stays off', async () => {
    answer = 'no';
    await open();
    await flip();
    expect(isOn()).toBe(false);
    expect(alertText()).toBeNull();
    expect(calls()).toEqual([]);
  });

  it('leads to the phone settings after a no for good, and finishes there', async () => {
    const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    phoneSays = 'never';
    await open();
    await flip();
    expect(alertText()).toBe(ERROR_MESSAGES.notifications_not_allowed);
    await press('Open settings');
    expect(settings).toHaveBeenCalled();
    phoneSays = 'yes';
    await leaveAndReturn();
    expect(isOn()).toBe(true);
    expect(alertText()).toBeNull();
    expect(screen.queryByLabelText('Open settings')).toBeNull();
    expect(calls()).toEqual([SAVED]);
  });

  it('does not blame the phone settings once they allow it, and goes on trying', async () => {
    phoneSays = 'never';
    await open();
    await flip();
    phoneSays = 'yes';
    replies.save_phone = () => failed(0);
    await leaveAndReturn();
    expect(isOn()).toBe(false);
    expect(alertText()).toBeNull();
    expect(screen.queryByLabelText('Open settings')).toBeNull();
    delete replies.save_phone;
    await leaveAndReturn();
    expect(isOn()).toBe(true);
  });

  it('says so in Settings too, when it was the question that the phone refused', async () => {
    phoneSays = 'never';
    status.pair!.nudges.sent.thinking = NOW.toISOString();
    await open('/home');
    await act(async () => router.navigate('/picture/them'));
    await advance(600);
    await press('Turn on');
    await act(async () => router.navigate('/settings'));
    await settle();
    expect(screen.getByText(ERROR_MESSAGES.notifications_not_allowed)).toBeTruthy();
    expect(screen.getByLabelText('Open settings')).toBeTruthy();
  });
});

describe('the switch', () => {
  it('sends the phone again at each launch, but not each time the app comes back', async () => {
    phoneSays = 'yes';
    await setOn();
    await open();
    await leaveAndReturn();
    expect(calls()).toEqual([SAVED]);
    await relaunch();
    expect(calls()).toEqual([SAVED, SAVED]);
  });

  it('goes off when the phone took the permission away, and stays off after', async () => {
    phoneSays = 'yes';
    await setOn();
    await open();
    phoneSays = 'never';
    await leaveAndReturn();
    expect(isOn()).toBe(false);
    expect(calls()).toEqual([SAVED, REMOVED]);
    phoneSays = 'yes';
    await relaunch();
    expect(isOn()).toBe(false);
    expect(calls()).toHaveLength(2);
  });

  it('turns off, and stays on when that did not work', async () => {
    phoneSays = 'yes';
    await setOn();
    await open();
    replies.remove_phone = () => failed(0);
    await flip();
    expect(alertText()).toBe(ERROR_MESSAGES.network);
    expect(isOn()).toBe(true);
    delete replies.remove_phone;
    await flip();
    expect(isOn()).toBe(false);
    await relaunch();
    expect(isOn()).toBe(false);
  });

  it.each([
    ['the phone has no token', () => void phone.getExpoPushTokenAsync.mockRejectedValue(new Error(TOKEN))],
    ['the server says no', () => void (replies.save_phone = () => refused('phone_not_saved'))],
  ])('stays off when %s, and never shows the token', async (_name, breakIt) => {
    breakIt();
    await open();
    await flip();
    expect(isOn()).toBe(false);
    expect(alertText()).toBe(ERROR_MESSAGES.phone_not_saved);
    expect(JSON.stringify(screen.toJSON())).not.toContain('ExponentPushToken');
  });

  it('sends the new token when the phone gets one, once, and only while on', async () => {
    await open();
    const renew = last(phone.addPushTokenListener);
    const change = async (data: string) => {
      phone.getExpoPushTokenAsync.mockResolvedValue({ type: 'expo', data: NEW_TOKEN });
      await act(async () => renew({ type: 'android', data }));
      await settle();
    };
    await change('device-1');
    expect(calls()).toEqual([]);
    phone.getExpoPushTokenAsync.mockResolvedValue({ type: 'expo', data: TOKEN });
    await flip();
    await change('device-2');
    await change('device-2');
    expect(calls()).toEqual([SAVED, `save_phone ${NEW_TOKEN}`]);
  });

  it('is nobody else\'s, and never keeps the token on the phone', async () => {
    await open();
    await flip();
    await act(async () => emitAuth('SIGNED_IN', fakeSession('user-b')));
    await settle();
    await relaunch();
    expect(isOn()).toBe(false);
    expect(await saved(`${CHOICE}user-a`)).toEqual({ isOn: true, hasAnswered: true });
    const all = await AsyncStorage.multiGet([...(await AsyncStorage.getAllKeys())]);
    expect(JSON.stringify(all)).not.toContain('ExponentPushToken');
  });
});

describe('the question under the nudges', () => {
  it('waits for the first nudge, and turns them on', async () => {
    await open('/picture/them');
    expect(screen.queryByText(QUESTION)).toBeNull();
    replies.send_nudge = () => {
      status.pair!.nudges = { ...status.pair!.nudges, sent: { thinking: NOW.toISOString(), did_it: null } };
      return ok(status);
    };
    await press('Thinking of you');
    expect(screen.getByText(QUESTION)).toBeTruthy();
    expect(phone.requestPermissionsAsync).not.toHaveBeenCalled();
    await advance(600);
    await press('Turn on');
    await settle();
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(calls()).toEqual([SAVED]);
  });

  it('comes once, and not again after Not now', async () => {
    status.pair!.nudges.got = [{ kind: 'did_it', sent_at: NOW.toISOString() }];
    await open('/picture/them');
    await advance(600);
    await press('Not now');
    expect(screen.queryByText(QUESTION)).toBeNull();
    await relaunch('/picture/them');
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(phone.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('says why when they were refused for good', async () => {
    phoneSays = 'never';
    status.pair!.nudges.sent.thinking = NOW.toISOString();
    await open('/picture/them');
    await advance(600);
    await press('Turn on');
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(alertText()).toBe(ERROR_MESSAGES.notifications_not_allowed);
    phoneSays = 'undecided';
    await leaveAndReturn();
    expect(alertText()).toBeNull();
  });

  it('stays when "Sent" is over', async () => {
    status.pair!.nudges.sent.thinking = NOW.toISOString();
    await open('/picture/them');
    status.pair!.nudges = { ...status.pair!.nudges, sent: { thinking: null, did_it: null } };
    await advance(62_000);
    expect(screen.getByText('💭 Thinking of you')).toBeTruthy();
    expect(screen.getByText(QUESTION)).toBeTruthy();
  });

  it('stays until it worked', async () => {
    status.pair!.nudges.sent.thinking = NOW.toISOString();
    await open('/picture/them');
    await advance(600);
    replies.save_phone = () => failed(0);
    await press('Turn on');
    expect(screen.getByText(QUESTION)).toBeTruthy();
    expect(alertText()).toBe(ERROR_MESSAGES.network);
    await relaunch('/picture/them');
    expect(screen.getByText(QUESTION)).toBeTruthy();
    await advance(600);
    delete replies.save_phone;
    await press('Turn on');
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(alertText()).toBeNull();
  });

  it('goes when the phone was told no', async () => {
    answer = 'no';
    status.pair!.nudges.sent.thinking = NOW.toISOString();
    await open('/picture/them');
    await advance(600);
    await press('Turn on');
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(alertText()).toBeNull();
  });
});

describe('signing out', () => {
  beforeEach(async () => {
    phoneSays = 'yes';
    await setOn();
  });

  it('takes the phone off the account first', async () => {
    await open();
    await press('Sign out');
    await settle();
    expect(calls()).toEqual([SAVED, REMOVED]);
    const removed = supabase.rpc.mock.calls.findIndex(([name]) => name === 'remove_phone');
    expect(supabase.rpc.mock.invocationCallOrder[removed]).toBeLessThan(
      supabase.auth.signOut.mock.invocationCallOrder[0]
    );
    expect(phone.unregisterForNotificationsAsync).not.toHaveBeenCalled();
    expect(await saved(PHONE)).toBeNull();
    expect(screen).toHavePathname('/sign-in');
  });

  it('waits three seconds at most', async () => {
    await open();
    replies.remove_phone = () => new Promise(() => {});
    await press('Sign out');
    await advance(2_900);
    expect(supabase.auth.signOut).not.toHaveBeenCalled();
    await advance(200);
    expect(supabase.auth.signOut).toHaveBeenCalled();
    expect(screen).toHavePathname('/sign-in');
  });

  it('without internet stops the phone itself, again and again until it worked', async () => {
    await open();
    replies.remove_phone = () => failed(0);
    phone.unregisterForNotificationsAsync.mockRejectedValue(new Error('offline'));
    await press('Sign out');
    await settle();
    expect(await saved(PHONE)).toEqual({ accounts: ['user-a'], isLive: true });
    // Also when the app was closed in between.
    await relaunch('/');
    await advance(31_000);
    expect(phone.unregisterForNotificationsAsync.mock.calls.length).toBeGreaterThan(2);
    phone.unregisterForNotificationsAsync.mockResolvedValue();
    await advance(31_000);
    expect(await saved(PHONE)).toEqual({ accounts: ['user-a'], isLive: false });
    const enough = phone.unregisterForNotificationsAsync.mock.calls.length;
    await advance(120_000);
    expect(phone.unregisterForNotificationsAsync).toHaveBeenCalledTimes(enough);
    expect(phone.setAutoServerRegistrationEnabledAsync).toHaveBeenLastCalledWith(false);
  });

  it('stops it too when the sign-in was ended elsewhere', async () => {
    await open();
    await act(async () => emitAuth('SIGNED_OUT', null));
    await settle();
    expect(phone.unregisterForNotificationsAsync).toHaveBeenCalled();
    expect(await saved(PHONE)).toEqual({ accounts: ['user-a'], isLive: false });
  });
});

describe('a tapped notification', () => {
  const tap = async (to: unknown, identifier?: string) => {
    await act(async () => last(phone.addNotificationResponseReceivedListener)(tapOn(to, identifier)));
    await settle();
  };
  const PAGES: [unknown, string][] = [
    ['them', '/picture/them'],
    ['notes', '/notes'],
    ['goals', '/goals'],
    ['home', '/home'],
    ['https://evil.example', '/home'],
    ['constructor', '/home'],
    [undefined, '/home'],
  ];

  it.each(PAGES)('about %s opens %s', async (to, page) => {
    await open();
    await tap(to);
    expect(screen).toHavePathname(page);
  });

  it.each(PAGES)('about %s opens %s when it started the app', async (to, page) => {
    phone.getLastNotificationResponse.mockReturnValue(tapOn(to));
    await open('/');
    await settle();
    expect(screen).toHavePathname(page);
    expect(phone.clearLastNotificationResponse).toHaveBeenCalled();
  });

  it('opens once, also when the phone tells twice', async () => {
    phone.getLastNotificationResponse.mockReturnValue(tapOn('notes', 'one'));
    await open('/');
    await press('Home');
    await tap('notes', 'one');
    await leaveAndReturn();
    expect(screen).toHavePathname('/home');
    await tap('notes', 'two');
    expect(screen).toHavePathname('/notes');
  });

  it('opens Home for someone solo', async () => {
    status = unpaired();
    await open();
    await tap('them');
    expect(screen).toHavePathname('/home');
  });

  it('opens nothing for someone signed out, and not later either', async () => {
    resetFakes();
    supabase.rpc.mockImplementation(async () => ok(status));
    phone.getLastNotificationResponse.mockReturnValue(tapOn('them'));
    await open('/');
    expect(screen).toHavePathname('/sign-in');
    await act(async () => emitAuth('SIGNED_IN', fakeSession()));
    await settle();
    expect(screen).toHavePathname('/home');
  });
});

describe('while the app is open', () => {
  it('shows none, asks for the news, and clears the tray at each opening', async () => {
    await open('/home');
    const { handleNotification } = last(phone.setNotificationHandler)!;
    expect(Object.values(await handleNotification({} as never))).toEqual([false, false, false, false]);
    const asked = () => supabase.rpc.mock.calls.filter(([name]) => name === 'get_my_status').length;
    const before = asked();
    await act(async () => last(phone.addNotificationReceivedListener)({} as never));
    await settle();
    expect(asked()).toBe(before + 1);
    const cleared = phone.dismissAllNotificationsAsync.mock.calls.length;
    expect(cleared).toBeGreaterThan(0);
    await leaveAndReturn();
    expect(phone.dismissAllNotificationsAsync.mock.calls.length).toBe(cleared + 1);
  });
});
