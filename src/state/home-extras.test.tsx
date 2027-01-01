import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import * as Location from 'expo-location';
import { AccessibilityInfo, Dimensions, Linking, ScrollView, StyleSheet } from 'react-native';

import {
  emitAppState,
  emitAuth,
  failed,
  fakeSession,
  ok,
  paired,
  pending,
  refused,
  resetFakes,
  supabase,
  unpaired,
  type RpcReply,
} from '@/test/fake-supabase';
import { advance, press, pressAndConfirm, settle, type } from '@/test/helpers';
import type { HomeExtras } from '@/types/home';
import { ERROR_MESSAGES, type PairingStatus } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const NOW = new Date(2026, 11, 24, 18, 0);
const PAIRED_AT = paired().pair!.paired_at;
const NASHVILLE = { p_latitude: 36.15, p_longitude: -86.8, p_paired_at: PAIRED_AT };

const withHome = (home: Partial<HomeExtras> = {}, words: string | null = null): PairingStatus => {
  const status = paired();
  status.pair!.home = { ...status.pair!.home, ...home };
  if (words) status.me.mood = { emoji: '🔥', words, set_at: NOW.toISOString() };
  return status;
};
const till = (words: string, day: string, changed_at = 'v1') => ({ words, day, changed_at });

/** What the server says from now on, whatever is asked. A saved place shows in it. */
let home: Partial<HomeExtras>;
let status: () => PairingStatus;
const replies: Record<string, () => RpcReply | Promise<RpcReply>> = {};
function serve(first: Partial<HomeExtras> = {}) {
  home = first;
  status = () => withHome(home);
  for (const name of Object.keys(replies)) delete replies[name];
  supabase.rpc.mockImplementation(async (name) => {
    const reply = await replies[name]?.();
    if (reply) return reply;
    if (name === 'save_place') home = { ...home, has_place: true };
    if (name === 'remove_place') home = { ...home, has_place: false, distance_km: null };
    return ok(status());
  });
}
const sent = (name: string) =>
  supabase.rpc.mock.calls.flatMap(([called, args]) => (called === name ? [args] : []));

async function open(url = '/home') {
  await renderRouter('./src/app', { initialUrl: url });
  await settle();
}
const has = (label: string | RegExp) => screen.queryByLabelText(label) !== null;
const alertText = () => screen.queryByRole('alert')?.props.children ?? null;

const position = (latitude: number, longitude: number, age = 0) =>
  ({ coords: { latitude, longitude }, timestamp: Date.now() - age }) as Location.LocationObject;
const permission = (granted: boolean) =>
  ({ granted, canAskAgain: true, status: granted ? 'granted' : 'denied' }) as never;
const ask = jest.mocked(Location.requestForegroundPermissionsAsync);
const look = jest.mocked(Location.getForegroundPermissionsAsync);
const lastKnown = jest.mocked(Location.getLastKnownPositionAsync);
const find = jest.mocked(Location.getCurrentPositionAsync);

const SOURCE = 'proxima.place.v1';
const SEEN = 'proxima.home.v1.user-a';
const saveSource = (source: object, part: object = {}) =>
  AsyncStorage.setItem(
    SOURCE,
    JSON.stringify({ userId: 'user-a', pairedAt: PAIRED_AT, source, ...part })
  );
const saveSeen = (distance: boolean, countdown: boolean, celebratedOn: string | null = null) =>
  AsyncStorage.setItem(SEEN, JSON.stringify({ opened: { distance, countdown }, celebratedOn }));
const savedSource = async () => JSON.parse((await AsyncStorage.getItem(SOURCE)) ?? 'null');

async function leaveAndReturn() {
  await act(async () => emitAppState('background'));
  await act(async () => emitAppState('active'));
  await settle();
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  resetFakes({ session: fakeSession() });
  serve();
  ask.mockReset().mockResolvedValue(permission(true));
  look.mockReset().mockResolvedValue(permission(true));
  lastKnown.mockReset().mockResolvedValue(null);
  find.mockReset().mockImplementation(async () => position(36.1627, -86.7816));
});
afterEach(() => jest.restoreAllMocks());

describe('on Home', () => {
  const ALL = {
    has_place: true,
    distance_km: 22,
    both_up: true,
    countdown: till("Tolu's birthday", '2027-01-05'),
  };

  it('shows all three, named for a screen reader, and leads to their pages', async () => {
    serve(ALL);
    await open();
    expect(screen.getByRole('button', { name: 'You are 14 miles apart' })).toBeTruthy();
    expect(screen.getByText('14 mi')).toBeTruthy();
    expect(has("You're both up")).toBe(true);
    expect(screen.queryByRole('button', { name: "You're both up" })).toBeNull();
    expect(screen.getByText('12 days')).toBeTruthy();
    expect(screen.getByText("till Tolu's birthday")).toBeTruthy();
    await press("12 days till Tolu's birthday");
    expect(screen).toHavePathname('/countdown');
    await press('Back');
    await press('You are 14 miles apart');
    expect(screen).toHavePathname('/distance');
  });

  it.each([
    ['usual', { width: 390, height: 844, scale: 2, fontScale: 1 }],
    ['narrow, with large text', { width: 320, height: 640, scale: 2, fontScale: 2 }],
  ])('moves nothing for them, on a phone that is %s', async (_name, size) => {
    jest.spyOn(Dimensions, 'get').mockReturnValue(size);
    /** Where everything sits, except what is only there for the three. */
    const places = (label: RegExp) => {
      let node = screen.getByLabelText(label) as ReturnType<typeof screen.getByLabelText> | null;
      const found: unknown[] = [];
      for (; node; node = node.parent) {
        const { left, top, width } = StyleSheet.flatten(node.props.style) ?? {};
        found.push([left, top, width]);
      }
      return found;
    };
    const parts = [/^Your picture/, /^Tolu's picture/, /^You, On it/, /^Settings$/, /^Sleepy$/];
    const words = 'waiting for the longest bus in all of it';
    await saveSeen(true, true);
    status = () => withHome({}, words);
    await open();
    const before = parts.map(places);
    status = () => withHome({ ...ALL, countdown: till('the big trip to Zanzibar', '2027-12-24') }, words);
    await advance(15_000);
    expect(has(/^365 days till the big trip/)).toBe(true);
    expect(parts.map(places)).toEqual(before);
    // Their own words make room for the distance.
    expect(screen.getByText(words).props.numberOfLines).toBe(2);
  });

  it('shows nothing of them to a guest or someone solo', async () => {
    status = () => unpaired();
    await open();
    expect(has(/how far|count the days|both up/)).toBe(false);
    expect(supabase.rpc.mock.calls.map(([name]) => name)).not.toContain('save_time_zone');
  });

  it('whispers one thing at a time, each only until it was opened', async () => {
    await open();
    expect(has('how far?')).toBe(true);
    expect(has('count the days?')).toBe(false);
    await press('how far?');
    expect(screen).toHavePathname('/distance');
    await press('Back');
    expect(has('how far?')).toBe(false);
    await press('count the days?');
    expect(screen).toHavePathname('/countdown');
    await press('Back');
    expect(has(/how far|count the days/)).toBe(false);
  });

  it('keeps whispers gone after a restart, but only for that person', async () => {
    await saveSeen(true, true);
    await open();
    expect(has(/how far|count the days/)).toBe(false);
    await act(async () => screen.unmount());
    resetFakes({ session: fakeSession('user-b') });
    serve();
    await open();
    expect(has('how far?')).toBe(true);
  });

  it.each([
    [1, 3],
    [1.3, 2],
  ])('leaves their own words alone while it whispers, text %d', async (fontScale, lines) => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 2, fontScale });
    const words = 'waiting for the longest bus in all of it';
    status = () => withHome({}, words);
    await open();
    expect(has('how far?')).toBe(true);
    expect(screen.getByText(words).props.numberOfLines).toBe(lines);
  });

  it('gives long words a second line on a paper that grows upwards', async () => {
    await saveSeen(true, true);
    const slip = () => {
      const { height } = StyleSheet.flatten(screen.getByTestId('slip').props.style);
      let node = screen.getByTestId('slip').parent;
      let top: number | undefined;
      for (; node && top === undefined; node = node.parent) {
        top = StyleSheet.flatten(node.props.style)?.top as number | undefined;
      }
      return { height: height as number, bottom: (top ?? 0) + (height as number) };
    };
    const measure = (width: number) =>
      fireEvent(screen.getByTestId('slip-measure', { includeHiddenElements: true }), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width, height: 20 } },
      });
    serve({ countdown: till("Tolu's birthday", '2027-01-05') });
    await open();
    const short = slip();
    expect(screen.getByText("till Tolu's birthday").props.numberOfLines).toBe(1);
    home = { countdown: till('the big trip to Zanzibar', '2027-01-05', 'v2') };
    await advance(15_000);
    const words = screen.getByText('till the big trip to Zanzibar');
    expect(words.props.numberOfLines).toBe(2);
    // Never smaller than 14 on the board, where it starts at 16.
    expect(words.props.minimumFontScale).toBe(14 / 16);
    expect(slip().height).toBeGreaterThan(short.height);
    expect(slip().bottom).toBeCloseTo(short.bottom);
    // The phone knows better how wide they are.
    await measure(20);
    expect(slip()).toEqual(short);
    await measure(2_000);
    expect(slip().height).toBeGreaterThan(short.height);
  });

  it('counts down over midnight, and drops it once the day is over', async () => {
    jest.setSystemTime(new Date(2026, 11, 24, 23, 59, 30));
    serve({ countdown: till("Tolu's birthday", '2026-12-25') });
    await saveSeen(true, true);
    await open();
    expect(screen.getByText('1 day')).toBeTruthy();
    await advance(40_000);
    expect(has("Today, Tolu's birthday")).toBe(true);
    jest.setSystemTime(new Date(2026, 11, 25, 23, 59, 50));
    await leaveAndReturn();
    await advance(20_000);
    expect(has(/birthday/)).toBe(false);
  });

  it.each([
    ['nothing yet', {}, 'off', 'none'],
    ['only this place', { has_place: true }, 'on', 'none'],
    ['both', { has_place: true, distance_km: 22, countdown: till('the trip', '2027-01-05') }, '14 mi', '12 days'],
    ['so close, today', { has_place: true, distance_km: 0, countdown: till('the trip', '2026-12-24') }, 'so close', 'today!'],
    ['a day that is over', { countdown: till('the trip', '2026-12-20') }, 'off', 'none'],
  ])('says in Settings how it is: %s', async (_name, now, distance, countdown) => {
    serve(now);
    await open('/settings');
    const value = (label: string) => screen.getByLabelText(label).props.accessibilityValue.text;
    expect([value('Distance'), value('Countdown')]).toEqual([distance, countdown]);
    expect(screen.getByText(distance)).toBeTruthy();
    expect(screen.queryByLabelText('Widget')).toBeNull();
  });

  it('is in Settings while paired', async () => {
    await open('/settings');
    await press('Countdown');
    expect(screen).toHavePathname('/countdown');
    await press('Back');
    await press('Distance');
    expect(screen).toHavePathname('/distance');
  });
});

describe('the happy moment', () => {
  const hearts = () =>
    screen.queryAllByTestId('rising-heart', { includeHiddenElements: true }).length;
  beforeEach(() => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    serve({ countdown: till("Tolu's birthday", '2026-12-24') });
  });

  it('comes once that day, for under two seconds', async () => {
    await open();
    await advance(700);
    expect(hearts()).toBeGreaterThan(2);
    await advance(2_000);
    expect(hearts()).toBe(0);
    await press('Goals');
    await press('Home');
    await leaveAndReturn();
    await advance(1_000);
    expect(hearts()).toBe(0);
    await act(async () => screen.unmount());
    await open();
    await advance(1_000);
    expect(hearts()).toBe(0);
  });

  it('waits until Home is seen', async () => {
    await open('/settings');
    await advance(3_000);
    expect(hearts()).toBe(0);
    await press('Back');
    await advance(700);
    expect(hearts()).toBeGreaterThan(2);
  });

  it('is only the words with reduce motion', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await open();
    await advance(3_000);
    expect(has("Today, Tolu's birthday")).toBe(true);
    expect(hearts()).toBe(0);
  });
});

describe('the location', () => {
  it('is never asked for or looked at before the tap', async () => {
    serve({ distance_km: null });
    await open();
    await press('how far?');
    await leaveAndReturn();
    await advance(31 * 60_000);
    for (const use of [ask, look, lastKnown, find]) expect(use).not.toHaveBeenCalled();
    await press('Use my location');
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('is sent rounded after the tap, and kept nowhere on the phone', async () => {
    const logs = ['log', 'warn', 'error', 'info'].map((how) =>
      jest.spyOn(console, how as 'log').mockImplementation(() => {})
    );
    await open('/distance');
    expect(screen.getByText('Tolu only sees the distance, never where you are.')).toBeTruthy();
    expect(has('Remove my place')).toBe(false);
    await press('Use my location');
    expect(sent('save_place')).toEqual([NASHVILLE]);
    expect(screen.getByText('Using your location while the app is open.')).toBeTruthy();
    expect(screen.getByText("Your last place stays. Tolu isn't told.")).toBeTruthy();
    expect(screen.getByText('It shows on Home once Tolu adds a place too.')).toBeTruthy();
    expect(await savedSource()).toEqual({
      userId: 'user-a',
      pairedAt: PAIRED_AT,
      source: { from: 'phone' },
    });
    const everything = JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));
    expect(everything).not.toMatch(/36\.1|86\.7|723|1736/);
    for (const log of logs) expect(JSON.stringify(log.mock.calls)).not.toMatch(/36\.1|86\.7/);
  });

  it('uses a position from the last ten minutes first', async () => {
    lastKnown.mockResolvedValue(position(6.4541, 3.3947));
    await open('/distance');
    await press('Use my location');
    expect(lastKnown).toHaveBeenCalledWith({ maxAge: 10 * 60_000 });
    expect(find).not.toHaveBeenCalled();
    expect(sent('save_place')[0]).toMatchObject({ p_latitude: 6.45, p_longitude: 3.4 });
  });

  it('is asked for again by itself without any question, and sent only from another square', async () => {
    await open('/distance');
    await press('Use my location');
    ask.mockClear();
    await leaveAndReturn();
    find.mockImplementation(async () => position(36.17, -86.79));
    await leaveAndReturn();
    expect(sent('save_place')).toHaveLength(1);
    find.mockImplementation(async () => position(36.4, -86.79));
    await advance(30 * 60_000);
    expect(sent('save_place')).toHaveLength(2);
    expect(sent('save_place')[1]).toMatchObject({ p_latitude: 36.4 });
    expect(ask).not.toHaveBeenCalled();
    // Android would ask about better accuracy, too.
    expect(find).toHaveBeenLastCalledWith({
      accuracy: Location.Accuracy.Low,
      mayShowUserSettingsDialog: false,
    });
  });

  it('is left alone while the app is away', async () => {
    await open('/distance');
    await press('Use my location');
    const before = find.mock.calls.length;
    await act(async () => emitAppState('background'));
    find.mockImplementation(async () => position(10, 10));
    await advance(2 * 60 * 60_000);
    expect(find).toHaveBeenCalledTimes(before);
    expect(sent('save_place')).toHaveLength(1);
  });

  it('goes on after a restart', async () => {
    serve({ has_place: true });
    await saveSource({ from: 'phone' });
    await open();
    expect(ask).not.toHaveBeenCalled();
    expect(sent('save_place')).toEqual([NASHVILLE]);
  });

  it('says so when it is refused, and a city still works', async () => {
    ask.mockResolvedValue(permission(false));
    await open('/distance');
    await press('Use my location');
    expect(alertText()).toBe(ERROR_MESSAGES.location_not_allowed);
    expect(find).not.toHaveBeenCalled();
    expect(sent('save_place')).toEqual([]);
    expect(has('pick a city')).toBe(true);
  });

  it('gives up after 15 seconds', async () => {
    find.mockReturnValue(pending<Location.LocationObject>().promise);
    await open('/distance');
    await press('Use my location');
    await advance(14_000);
    expect(alertText()).toBeNull();
    await advance(2_000);
    expect(alertText()).toBe(ERROR_MESSAGES.location_unavailable);
  });

  it('is stopped for good when it is turned off in the phone, until another tap', async () => {
    serve({ has_place: true, distance_km: 22 });
    await saveSource({ from: 'phone' });
    look.mockResolvedValue(permission(false));
    await open('/distance');
    expect(screen.getByText('Using your last place.')).toBeTruthy();
    expect(alertText()).toBeNull();
    expect((await savedSource()).source).toEqual({ from: 'nothing' });
    look.mockResolvedValue(permission(true));
    await leaveAndReturn();
    await advance(31 * 60_000);
    expect(sent('save_place')).toEqual([]);
    await press('Use my location');
    expect(sent('save_place')).toHaveLength(1);
  });

  it('is not sent when it is found once the app is away', async () => {
    await open('/distance');
    await press('Use my location');
    const slow = pending<Location.LocationObject>();
    find.mockReturnValueOnce(slow.promise);
    await leaveAndReturn();
    find.mockImplementation(async () => position(10, 10));
    await act(async () => emitAppState('background'));
    await act(async () => slow.resolve(position(10, 10)));
    await advance(60_000);
    expect(sent('save_place')).toHaveLength(1);
    await act(async () => emitAppState('active'));
    await settle();
    expect(sent('save_place')).toHaveLength(2);
  });

  it('is not sent when the app went away while it waited its turn', async () => {
    await open('/distance');
    await press('Use my location');
    const slow = pending<RpcReply>();
    replies.save_time_zone = () => slow.promise;
    home = { ...home, time_zone: 'Mars/Base' };
    await advance(15_000);
    find.mockImplementation(async () => position(10, 10));
    await leaveAndReturn();
    await act(async () => emitAppState('background'));
    await act(async () => slow.resolve(ok(status())));
    await advance(5_000);
    expect(sent('save_place')).toHaveLength(1);
  });

  it("may take a moment to come back from the phone's own question, but not longer", async () => {
    await open('/distance');
    ask.mockImplementation(async () => {
      emitAppState('background');
      return permission(true);
    });
    await press('Use my location');
    expect(sent('save_place')).toEqual([]);
    await act(async () => emitAppState('active'));
    await settle();
    expect(sent('save_place')).toEqual([NASHVILLE]);
    await press('Stop sharing');
    await press('Use my location');
    await advance(3_000);
    expect(sent('save_place')).toHaveLength(1);
    expect(alertText()).toBe(ERROR_MESSAGES.location_unavailable);
  });

  it('is silent when it does not work by itself', async () => {
    serve({ has_place: true });
    await saveSource({ from: 'phone' });
    replies.save_place = () => refused('place_limit');
    await open('/distance');
    expect(sent('save_place')).toHaveLength(1);
    expect(alertText()).toBeNull();
  });

  it('says why when a tap does not work', async () => {
    replies.save_place = () => refused('place_limit');
    await open('/distance');
    await press('Use my location');
    expect(alertText()).toBe(ERROR_MESSAGES.place_limit);
    expect(await savedSource()).toBeNull();
  });
});

describe('stopping', () => {
  async function share() {
    await open('/distance');
    await press('Use my location');
  }

  it('sends nothing more, tells nobody, and lasts', async () => {
    await share();
    supabase.rpc.mockClear();
    find.mockImplementation(async () => position(10, 10));
    await press('Stop sharing');
    expect(screen.getByText('Using your last place.')).toBeTruthy();
    await leaveAndReturn();
    await advance(31 * 60_000);
    const names = new Set(supabase.rpc.mock.calls.map(([name]) => name));
    expect([...names]).toEqual(['get_my_status']);
    await act(async () => screen.unmount());
    find.mockClear();
    await open('/distance');
    expect(screen.getByText('Using your last place.')).toBeTruthy();
    expect(find).not.toHaveBeenCalled();
  });

  it('drops a position that was still being looked for', async () => {
    await share();
    const slow = pending<Location.LocationObject>();
    find.mockReturnValue(slow.promise);
    await leaveAndReturn();
    await press('Stop sharing');
    await act(async () => slow.resolve(position(10, 10)));
    await settle();
    expect(sent('save_place')).toHaveLength(1);
  });

  it('drops one that was still waiting its turn', async () => {
    await share();
    const slow = pending<RpcReply>();
    replies.save_time_zone = () => slow.promise;
    home = { ...home, time_zone: 'Mars/Base' };
    await advance(15_000);
    expect(sent('save_time_zone')).toHaveLength(1);
    find.mockImplementation(async () => position(10, 10));
    await leaveAndReturn();
    await press('Stop sharing');
    await act(async () => slow.resolve(ok(status())));
    await settle();
    expect(sent('save_place')).toHaveLength(1);
  });

  it('comes with removing the place, after a question', async () => {
    await share();
    const { question, buttons } = await pressAndConfirm('Remove my place');
    expect(question).toBe('Remove your place? The distance goes away for both of you.');
    expect(buttons).toEqual(['Cancel', 'Remove']);
    expect(sent('remove_place')).toHaveLength(1);
    expect(has('Remove my place')).toBe(false);
    expect(await savedSource()).toBeNull();
    await leaveAndReturn();
    expect(sent('save_place')).toHaveLength(1);
  });

  it('holds even when removing does not get through', async () => {
    await share();
    replies.remove_place = () => failed(0);
    await pressAndConfirm('Remove my place');
    expect(alertText()).toBe(ERROR_MESSAGES.network);
    expect(screen.getByText('Using your last place.')).toBeTruthy();
    find.mockImplementation(async () => position(10, 10));
    await leaveAndReturn();
    expect(sent('save_place')).toHaveLength(1);
  });

  it('comes when the place was removed on another phone', async () => {
    await share();
    home = { ...home, has_place: false };
    find.mockImplementation(async () => position(10, 10));
    await advance(15_000);
    await leaveAndReturn();
    expect(sent('save_place')).toHaveLength(1);
    expect(await savedSource()).toBeNull();
  });

  it.each([
    ['an unpair', () => unpaired()],
    [
      'another pair',
      () => {
        const other = withHome({ has_place: true });
        other.pair!.paired_at = '2027-01-01T00:00:00+00:00';
        return other;
      },
    ],
  ])('comes with %s, also for a position on its way', async (_name, next) => {
    await share();
    const slow = pending<Location.LocationObject>();
    find.mockReturnValue(slow.promise);
    await leaveAndReturn();
    status = next;
    await advance(15_000);
    await act(async () => slow.resolve(position(10, 10)));
    await leaveAndReturn();
    expect(sent('save_place')).toHaveLength(1);
    expect(await savedSource()).toBeNull();
  });

  it('comes with an unpair that was asked for just before', async () => {
    await open('/distance');
    await press('Back');
    await press('Settings');
    const slow = pending<void>();
    replies.unpair = () =>
      slow.promise.then(() => {
        status = () => unpaired();
        return ok(unpaired());
      });
    await pressAndConfirm('Unpair');
    await press('Distance');
    await press('Use my location');
    await act(async () => slow.resolve());
    await settle();
    expect(sent('unpair')).toHaveLength(1);
    expect(sent('save_place')).toEqual([]);
  });

  it('comes with signing out', async () => {
    await share();
    await press('Back');
    await press('Settings');
    await press('Sign out');
    await leaveAndReturn();
    expect(sent('save_place')).toHaveLength(1);
    expect(await savedSource()).toBeNull();
  });

  it.each([
    ['another person', { userId: 'user-z' }],
    ['another pair', { pairedAt: '2020-01-01T00:00:00+00:00' }],
  ])('is how it starts when what is saved is about %s', async (_name, part) => {
    serve({ has_place: true });
    await saveSource({ from: 'phone' }, part);
    await open('/distance');
    expect(screen.getByText('Using your last place.')).toBeTruthy();
    expect(look).not.toHaveBeenCalled();
    expect(await savedSource()).toBeNull();
  });
});

describe('a city', () => {
  it('can be searched and picked without the location', async () => {
    await open('/distance');
    await type('pick a city', 'nashville');
    await settle();
    await press('Nashville, TN');
    expect(sent('save_place')).toEqual([NASHVILLE]);
    expect(screen.getByText('Using Nashville, TN.')).toBeTruthy();
    expect(screen.getByLabelText('pick a city').props.value).toBe('');
    expect(ask).not.toHaveBeenCalled();
    await leaveAndReturn();
    expect(look).not.toHaveBeenCalled();
    await act(async () => screen.unmount());
    await open('/distance');
    expect(screen.getByText('Using Nashville, TN.')).toBeTruthy();
  });

  it('takes the place of sharing', async () => {
    await open('/distance');
    await press('Use my location');
    await type('pick a city', 'lagos');
    await settle();
    await press('Lagos, Nigeria');
    expect(screen.getByText('Using Lagos, Nigeria.')).toBeTruthy();
    find.mockClear();
    await leaveAndReturn();
    expect(find).not.toHaveBeenCalled();
  });

  it('is never replaced by the real place, however slow saving it is', async () => {
    await open('/distance');
    await press('Use my location');
    const looking = pending<Location.LocationObject>();
    find.mockReturnValueOnce(looking.promise);
    await leaveAndReturn();
    const slow = pending<void>();
    replies.save_place = () =>
      slow.promise.then(() => {
        home = { ...home, has_place: true };
        return ok(status());
      });
    find.mockImplementation(async () => position(10, 10));
    await type('pick a city', 'lagos');
    await settle();
    await press('Lagos, Nigeria');
    // One that was looked for before, and the app coming back.
    await act(async () => looking.resolve(position(10, 10)));
    await leaveAndReturn();
    await advance(31 * 60_000);
    // Even if the app is closed now, it does not start sharing again.
    expect((await savedSource()).source).toEqual({ from: 'nothing' });
    await act(async () => slow.resolve());
    await settle();
    await leaveAndReturn();
    expect(sent('save_place').map((args) => args?.p_latitude)).toEqual([36.15, 6.45]);
    expect(screen.getByText('Using Lagos, Nigeria.')).toBeTruthy();
  });

  it('is not named when nobody knows whether it still counts', async () => {
    serve({ has_place: true });
    await saveSource({ from: 'city', name: 'Lagos, Nigeria' });
    await open('/distance');
    expect(screen.getByText('Using Lagos, Nigeria.')).toBeTruthy();
    replies.save_place = () => failed(0);
    await press('Use my location');
    expect(alertText()).toBe(ERROR_MESSAGES.network);
    expect(screen.getByText('Using your last place.')).toBeTruthy();
    expect((await savedSource()).source).toEqual({ from: 'nothing' });
    delete replies.save_place;
    await press('Use my location');
    expect(sent('save_place')[1]).toEqual(sent('save_place')[0]);
    expect(screen.getByText('Using your location while the app is open.')).toBeTruthy();
  });

  it('ends sharing even when its reply is lost', async () => {
    await open('/distance');
    await press('Use my location');
    replies.save_place = () => failed(0);
    await type('pick a city', 'lagos');
    await settle();
    await press('Lagos, Nigeria');
    find.mockImplementation(async () => position(10, 10));
    await leaveAndReturn();
    expect(sent('save_place')).toHaveLength(2);
  });

  it('stays when the next one is refused', async () => {
    serve({ has_place: true });
    await saveSource({ from: 'city', name: 'Lagos, Nigeria' });
    replies.save_place = () => refused('place_limit');
    await open('/distance');
    await press('Use my location');
    expect(alertText()).toBe(ERROR_MESSAGES.place_limit);
    expect(screen.getByText('Using Lagos, Nigeria.')).toBeTruthy();
    expect((await savedSource()).source).toEqual({ from: 'city', name: 'Lagos, Nigeria' });
  });

  it('says so when no name fits, but not before anything was searched', async () => {
    await open('/distance');
    await type('pick a city', 'q');
    await settle();
    expect(screen.queryByText('No city found.')).toBeNull();
    await type('pick a city', 'qqqq');
    await settle();
    expect(screen.getByText('No city found.')).toBeTruthy();
    expect(screen.queryByLabelText(/, (?!CC)[A-Z]/)).toBeNull();
  });

  it('moves the field to the top, so that the cities fit over the keyboard', async () => {
    const scroll = jest.spyOn(ScrollView.prototype as { scrollTo: (to: object) => void }, 'scrollTo');
    await open('/distance');
    const layout = (y: number) => ({ nativeEvent: { layout: { x: 0, y, width: 350, height: 90 } } });
    let node = screen.getByLabelText('pick a city').parent;
    while (node && !node.props.onLayout) node = node.parent;
    await fireEvent(node!, 'layout', layout(300));
    scroll.mockClear();
    await type('pick a city', 'lag');
    await settle();
    await advance(200);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.calls[0][0]).toMatchObject({ y: 300 });
    await type('pick a city', 'lago');
    await settle();
    await advance(200);
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it('comes from a list that is named, with a way to its page', async () => {
    const go = jest.spyOn(Linking, 'openURL').mockResolvedValue();
    await open('/distance');
    await press('City list: GeoNames, CC BY 4.0');
    expect(go).toHaveBeenCalledWith('https://www.geonames.org/');
  });
});

describe('the time zone', () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  it('is sent once when the status has another one, silently', async () => {
    serve({ time_zone: null });
    replies.save_time_zone = () => failed(500);
    await open();
    await advance(60_000);
    expect(sent('save_time_zone')).toEqual([{ p_zone: zone }]);
    expect(alertText()).toBeNull();
  });

  it('is sent for each of two people who use the same phone', async () => {
    serve({ time_zone: null });
    await open('/settings');
    expect(sent('save_time_zone')).toHaveLength(1);
    await press('Sign out');
    // The other one of the same pair.
    await act(async () => emitAuth('SIGNED_IN', fakeSession('user-b')));
    await settle();
    await advance(1_000);
    expect(sent('save_time_zone')).toEqual([{ p_zone: zone }, { p_zone: zone }]);
  });

  it('is not sent when it is already there', async () => {
    serve({ time_zone: zone });
    await open();
    await advance(30_000);
    expect(sent('save_time_zone')).toEqual([]);
  });
});

describe('/countdown', () => {
  it('is saved once there are words and a day', async () => {
    await open();
    await press('Settings');
    await press('Countdown');
    expect(has('Save')).toBe(false);
    await type('till', "  Tolu's  birthday ");
    expect(has('Save')).toBe(false);
    await press('Later month');
    await press('January 5, 2027');
    expect(has('Remove')).toBe(false);
    await press('Save');
    expect(sent('save_countdown')).toEqual([
      { p_words: "Tolu's birthday", p_day: '2027-01-05', p_seen: null, p_paired_at: PAIRED_AT },
    ]);
    expect(screen).toHavePathname('/settings');
  });

  it('goes to the end only when a day is tapped, and to the top for a newer one', async () => {
    type Scroll = { scrollTo: (to: object) => void; scrollToEnd: () => void };
    const toEnd = jest.spyOn(ScrollView.prototype as Scroll, 'scrollToEnd');
    const to = jest.spyOn(ScrollView.prototype as Scroll, 'scrollTo');
    toEnd.mockClear();
    to.mockClear();
    serve({ countdown: till('the trip', '2027-01-05') });
    await open('/countdown');
    await press('January 6, 2027');
    await advance(200);
    expect(toEnd).toHaveBeenCalledTimes(1);
    await type('till', '');
    await type('till', 'my trip');
    await advance(200);
    expect(toEnd).toHaveBeenCalledTimes(1);
    home = { countdown: till('Tolu comes home', '2027-02-02', 'v2') };
    replies.save_countdown = () => refused('changed');
    await press('Save');
    await advance(200);
    expect(to).toHaveBeenLastCalledWith(expect.objectContaining({ y: 0 }));
    // Beside the new words, so that both are seen.
    expect(alertText()).toBe(ERROR_MESSAGES.changed);
  });

  it('says when the words are too long, and keeps everything after a lost reply', async () => {
    await open('/countdown');
    await type('till', 'a'.repeat(25));
    await press('December 24');
    await press('Save');
    expect(alertText()).toBe(ERROR_MESSAGES.countdown_too_long);
    expect(sent('save_countdown')).toEqual([]);
    await type('till', 'the trip');
    replies.save_countdown = () => failed(0);
    await press('Save');
    expect(alertText()).toBe(ERROR_MESSAGES.network);
    expect(screen.getByLabelText('till').props.value).toBe('the trip');
    delete replies.save_countdown;
    await press('Save');
    expect(sent('save_countdown')[1]).toEqual(sent('save_countdown')[0]);
    expect(screen).toHavePathname('/home');
  });

  it('shows the newest one when the other person changed it meanwhile', async () => {
    serve({ countdown: till('the trip', '2027-01-05') });
    await open('/countdown');
    expect(screen.getByLabelText('till').props.value).toBe('the trip');
    // A poll alone changes nothing under their fingers.
    home = { countdown: till('Tolu comes home', '2027-02-02', 'v2') };
    await advance(15_000);
    expect(screen.getByLabelText('till').props.value).toBe('the trip');
    await type('till', 'my trip');
    replies.save_countdown = () => refused('changed');
    await press('Save');
    expect(sent('save_countdown')[0]).toMatchObject({ p_words: 'my trip', p_seen: 'v1' });
    expect(alertText()).toBe(ERROR_MESSAGES.changed);
    expect(screen.getByLabelText('till').props.value).toBe('Tolu comes home');
    expect(screen.getByText('February 2027')).toBeTruthy();
    expect(screen.getByLabelText('February 2, 2027').props.accessibilityState.selected).toBe(true);
    delete replies.save_countdown;
    await press('Save');
    expect(sent('save_countdown')[1]).toMatchObject({ p_words: 'Tolu comes home', p_seen: 'v2' });
  });

  it('keeps the words when the other person removed it meanwhile', async () => {
    serve({ countdown: till('the trip', '2027-01-05') });
    await open('/countdown');
    home = { countdown: null };
    replies.save_countdown = () => refused('changed');
    await press('Save');
    expect(screen.getByLabelText('till').props.value).toBe('the trip');
    expect(has('Remove')).toBe(false);
    delete replies.save_countdown;
    await press('Save');
    expect(sent('save_countdown')[1]).toMatchObject({ p_seen: null });
  });

  it('starts empty the morning after, and still names the old one', async () => {
    await saveSeen(true, false);
    serve({ countdown: till('the trip', '2026-12-23') });
    await open();
    expect(has(/the trip/)).toBe(false);
    await press('count the days?');
    expect(screen.getByLabelText('till').props.value).toBe('');
    expect(has('Remove')).toBe(false);
    await type('till', 'the next one');
    await press('December 31');
    await press('Save');
    expect(sent('save_countdown')).toEqual([
      { p_words: 'the next one', p_day: '2026-12-31', p_seen: 'v1', p_paired_at: PAIRED_AT },
    ]);
  });

  it('can be removed, after a question', async () => {
    serve({ countdown: till('the trip', '2027-01-05') });
    await open('/countdown');
    const { question, buttons } = await pressAndConfirm('Remove');
    expect(question).toBe('Remove this countdown? It goes away for both of you.');
    expect(buttons).toEqual(['Cancel', 'Remove']);
    expect(sent('remove_countdown')).toEqual([{ p_seen: 'v1' }]);
    expect(screen).toHavePathname('/home');
  });

  it('starts again for another person', async () => {
    serve({ countdown: till('the trip', '2027-01-05') });
    await open('/countdown');
    status = () => {
      const other = withHome();
      other.pair!.paired_at = '2027-01-01T00:00:00+00:00';
      return other;
    };
    await advance(15_000);
    expect(screen.getByLabelText('till').props.value).toBe('');
  });
});

it('goes on without a tap on anything when the phone cannot read what was saved', async () => {
  await AsyncStorage.setItem(SOURCE, '{broken');
  await AsyncStorage.setItem(SEEN, '[]');
  await open();
  expect(has('how far?')).toBe(true);
  await fireEvent.press(screen.getByLabelText('how far?'));
  await settle();
  expect(screen).toHavePathname('/distance');
});
