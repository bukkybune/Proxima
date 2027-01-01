import { AuthRetryableFetchError } from '@supabase/supabase-js';
import Constants from 'expo-constants';
import { Directory, File, Paths } from 'expo-file-system';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { act, cleanup, renderRouter, screen } from 'expo-router/testing-library';

import { EMPTY_ENTRY, writeEntry } from '@/lib/guest-storage';
import { readSource, writeSource, type PlaceSource } from '@/lib/home-storage';
import { writeChoice } from '@/lib/notification-storage';
import { seal, secureSession } from '@/lib/secure-session';
import {
  bucket,
  callsTo,
  emitAppState,
  emitAuth,
  failed,
  fakeSession,
  goalOf,
  goals,
  goalsRpc,
  memoriesPage,
  memoriesRpc,
  notesPage,
  notesRpc,
  ok,
  okGoals,
  paired,
  pending,
  refused,
  resetFakes,
  sideOf,
  supabase,
  todoOf,
  unpaired,
  type RpcReply,
} from '@/test/fake-supabase';
import { homeScreen, resetHomeScreen } from '@/test/fake-widget';
import { advance, press, settle, type } from '@/test/helpers';
import { SEEN_KINDS } from '@/types/join';
import type { Note } from '@/types/notes';
import { ERROR_MESSAGES, type PairingStatus } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));
jest.mock('expo', () => ({ ...jest.requireActual('expo'), isRunningInExpoGo: () => false }));
// The app loads it with `import()`, which goes past the stand-in in jest/.
// @ts-expect-error Its types do not know this one yet.
jest.unstable_mockModule('expo-notifications', () => jest.requireMock('expo-notifications'));
beforeAll(() => import('expo-notifications'));

const NOW = new Date(2027, 0, 8, 15, 40).getTime();
const LINE = /^No internet\. This is from/;
const ME = 'user-a';

const note = (words: string, part: Partial<Note> = {}): Note => ({
  kind: 'note', id: words, mine: true, shared: true, at: '2027-01-07T10:00:00+00:00', words, quote: false,
  has_words: true, doodle: null, said_by: null, opens_at: null, waiting: false, ...part,
});

/** Everything worth keeping, and everything that an old status could make a phone send. */
function ours(part: Partial<NonNullable<PairingStatus['pair']>> = {}): PairingStatus {
  const status = paired();
  return {
    ...status,
    me: { ...status.me, mood: { emoji: '🔥', words: 'my words', set_at: '2027-01-08T10:00:00+00:00' } },
    pair: {
      ...status.pair!,
      partner: { display_name: 'Tolu', mood: { emoji: '😊', words: 'their words', set_at: '2027-01-08T10:00:00+00:00' }, picture: null },
      home: { ...status.pair!.home, both_up: true, distance_km: 500, countdown: { words: 'Lagos', day: '2027-01-18', changed_at: 'x' } },
      ...part,
    },
  };
}

const folder = () => new Directory(Paths.cache, 'pictures', ME);
const names = () => (folder().exists ? folder().list().map(({ name }) => name).filter((name) => name.startsWith('seen-')).sort() : []);
const ALL = SEEN_KINDS.map((kind) => `seen-${kind}`).sort();
/** A new object each time, as from a real server. */
const online = (status = ours()) => supabase.rpc.mockImplementation(async () => ok(structuredClone(status)));
const offline = () => {
  for (const rpc of [supabase.rpc, goalsRpc, memoriesRpc, notesRpc]) rpc.mockResolvedValue(failed(0));
  for (const call of [bucket.createSignedUrl, bucket.createSignedUrls]) call.mockRejectedValue(new TypeError('offline'));
};
/** The session is too old, and can't be renewed. supabase-js tries for a while before it says so. */
const expired = (after = 0) => {
  const error = new AuthRetryableFetchError('offline', 0);
  supabase.auth.getSession.mockImplementation(async () => {
    if (after) await new Promise((done) => setTimeout(done, after));
    return { data: { session: null }, error };
  });
};
const open = async (initialUrl = '/home') => {
  await renderRouter('./src/app', { initialUrl });
  await settle();
};
const close = async () => {
  await act(async () => emitAppState('background'));
  await settle();
  await cleanup();
  await act(async () => emitAppState('active'));
  for (const rpc of [supabase.rpc, goalsRpc, memoriesRpc, notesRpc]) rpc.mockClear();
  homeScreen.drawn = [];
};
const sent = () =>
  [supabase.rpc, goalsRpc, memoriesRpc, notesRpc].flatMap((rpc) => rpc.mock.calls.map(([name]) => name as string));

/** Opens every tab with internet, so that all there is to keep is kept, and closes the app. */
async function openOnce(status = ours()) {
  online(status);
  goalsRpc.mockResolvedValue(okGoals(goals({ mine: sideOf(goalOf('Move to Lagos', [todoOf('Pack')])), theirs: sideOf(goalOf('Run far', [])) })));
  memoriesRpc.mockResolvedValue(ok(memoriesPage([{ kind: 'mood', id: 'm1', at: '2027-01-07T10:00:00+00:00', mine: true, shared: true, emoji: '🌻', words: 'remember this' }])));
  notesRpc.mockResolvedValue(ok(notesPage([note('a note on paper'), { kind: 'envelope', id: 'e1', opens_at: '2027-02-01T10:00:00+00:00' }], { ready: [note('SECRET words', { mine: false, opens_at: '2027-01-08T10:00:00+00:00' })] })));
  await open();
  await press('Memories');
  await settle();
  await press('Notes');
  // Long enough for the next status, and for what is saved about the pictures.
  await advance(16_000);
  await settle();
  await close();
}

beforeEach(async () => {
  jest.useFakeTimers({ now: NOW });
  resetFakes({ session: fakeSession() });
  resetHomeScreen();
  await secureSession.setItem('sb-test-auth-token', JSON.stringify(fakeSession()));
});

afterEach(() => jest.restoreAllMocks());

describe('what is kept', () => {
  it('is one locked file for each, with nothing of an envelope that was not opened', async () => {
    await openOnce();
    expect(names()).toEqual(ALL);
    const everything = (place: Directory): string[] =>
      place.list().flatMap((item) => {
        if (item instanceof Directory) return everything(item);
        // That one is as it was before: names and emoji only.
        return item.name === 'widget.json' ? [] : [item.textSync()];
      });
    for (const text of everything(new Directory(Paths.cache))) {
      for (const words of ['SECRET', 'Tolu', 'my words', 'Lagos', 'remember', 'paper', 'token']) expect(text).not.toContain(words);
    }
    offline();
    await open('/notes');
    expect(screen.getByText('a note on paper')).toBeTruthy();
    expect(screen.queryByText(/SECRET/)).toBeNull();
    // Not even locked.
    const { open: unlock } = jest.requireActual<typeof import('@/lib/secure-session')>('@/lib/secure-session');
    for (const name of ALL) expect(await unlock(new File(folder(), name).textSync())).not.toContain('SECRET');
  });

  it('is written a second after something new, and not for more of the same', async () => {
    online();
    await open();
    await advance(900);
    expect(names()).toEqual([]);
    await advance(200);
    await settle();
    expect(names()).toContain('seen-status');
    const first = new File(folder(), 'seen-status').textSync();
    await advance(20_000);
    expect(new File(folder(), 'seen-status').textSync()).toBe(first);
    online(ours({ distance_km: 1 } as never));
    await advance(20_000);
    await settle();
    expect(new File(folder(), 'seen-status').textSync()).not.toBe(first);
  });

  it('is only the first page', async () => {
    online();
    const first = [note('one'), note('two')];
    notesRpc.mockImplementation(async (_, args) => ok(args?.p_after ? notesPage([note('OLDER')]) : notesPage(first, { next: 'two' })));
    await open('/notes');
    await act(async () => screen.getByTestId('notes').props.onEndReached?.());
    await settle();
    expect(screen.getByText('OLDER')).toBeTruthy();
    await advance(1_100);
    await settle();
    await close();
    offline();
    await open('/notes');
    expect(screen.getByText('two')).toBeTruthy();
    expect(screen.queryByText('OLDER')).toBeNull();
  });

  it('goes at once when they sign out, also what was about to be written', async () => {
    await openOnce();
    online();
    await open();
    online(ours({ paired_at: '2027-01-08T11:00:00+00:00' }));
    await advance(15_000);
    await press('Settings');
    await press('Sign out');
    await advance(5_000);
    await settle();
    expect(new Directory(Paths.cache, 'pictures').exists).toBe(false);
  });

  it('goes when they sign out without internet, and is not there for the next person', async () => {
    await openOnce();
    offline();
    await open();
    expect(screen.getAllByText('Tolu')[0]).toBeTruthy();
    await press('Settings');
    supabase.auth.signOut.mockReturnValue(pending().promise as never);
    await press('Sign out');
    await advance(9_000);
    await settle();
    expect(screen).toHavePathname('/sign-in');
    expect(new Directory(Paths.cache, 'pictures').exists).toBe(false);
    expect(await secureSession.getItem('sb-test-auth-token')).toBeNull();
    await act(async () => emitAuth('SIGNED_IN', fakeSession('user-b')));
    await advance(4_000);
    expect(screen.queryByText('Tolu')).toBeNull();
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
  });

  it.each([['unpaired', unpaired()], ['with someone else', ours({ paired_at: '2027-01-08T11:00:00+00:00', partner: { display_name: 'Zoe', mood: null, picture: null } })]])(
    'is only about now once they turn out to be %s',
    async (_, status) => {
      await openOnce();
      offline();
      await open();
      expect(screen.getAllByText('Tolu')[0]).toBeTruthy();
      online(status);
      goalsRpc.mockResolvedValue(okGoals(goals()));
      await advance(15_000);
      await settle();
      expect(screen.queryByText('Tolu')).toBeNull();
      expect(screen.queryByText(LINE)).toBeNull();
      expect(names().filter((name) => /memories|notes/.test(name))).toEqual([]);
      await advance(1_100);
      await settle();
      await close();
      offline();
      await open('/notes');
      expect(screen.queryByText('a note on paper')).toBeNull();
      expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    }
  );

  it('goes when the pair ended while the app was closed', async () => {
    await openOnce();
    online(unpaired());
    await open();
    await settle();
    expect(names()).toEqual([]);
    await advance(1_100);
    await settle();
    expect(names()).toEqual(['seen-goals', 'seen-status']);
  });
});

describe('opening without internet', () => {
  it.each([['a good session', () => {}], ['one that is over', () => expired()]])('shows the last of everything, with %s', async (_, make) => {
    await openOnce();
    offline();
    make();
    await open();
    for (const words of ['my words', 'their words']) expect(screen.getByText(words)).toBeTruthy();
    expect(screen.getByText('No internet. This is from 3:40 PM.')).toBeTruthy();
    for (const [tab, words] of [['Goals', 'Move to Lagos'], ['Memories', 'remember this'], ['Notes', 'a note on paper']]) {
      await press(tab);
      await settle();
      expect(screen.getAllByText(new RegExp(words)).length).toBeGreaterThan(0);
      expect(screen.getByText(LINE)).toBeTruthy();
    }
  });

  it('shows the pictures that are on the phone, and a heart without one for the others', async () => {
    const picture = (path: string) => ({ path, caption: null, sent_at: '2027-01-08T10:00:00+00:00' });
    const status = ours();
    status.me.picture = picture('mine.jpg');
    status.pair!.partner.picture = picture('theirs.jpg');
    await openOnce(status);
    new File(folder(), 'theirs.jpg').delete();
    offline();
    await open();
    expect(screen.getAllByTestId('heart-picture', { includeHiddenElements: true })).toHaveLength(1);
    expect(screen.queryByText('No picture yet')).toBeNull();
  });

  it('says the day when it is older', async () => {
    await openOnce();
    offline();
    jest.setSystemTime(NOW + 3 * 86_400_000);
    await open();
    expect(screen.getByText('No internet. This is from Friday.')).toBeTruthy();
    expect(screen.getByText(/7 days/)).toBeTruthy();
  });

  it('does not say that both are up', async () => {
    online();
    await open();
    expect(screen.getByText(/both up/)).toBeTruthy();
    await advance(1_100);
    await settle();
    await close();
    offline();
    await open();
    expect(screen.queryByText(/both up/)).toBeNull();
  });

  it('sends nothing but the question what is true', async () => {
    Constants.expoConfig!.extra = { eas: { projectId: 'project-1' } };
    const granted = { granted: true, canAskAgain: true, status: 'granted' } as never;
    jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(granted);
    jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue(granted);
    const got = [{ kind: 'thinking' as const, sent_at: '2027-01-08T12:00:00+00:00' }];
    // The phone is in another zone now.
    const home = { ...ours().pair!.home, time_zone: 'Pacific/Fiji', has_place: true };
    const status = ours({ nudges: { sent: { thinking: null, did_it: null }, got }, home });
    await openOnce(status);
    writeChoice(ME, { isOn: true, hasAnswered: true });
    writeSource({ userId: ME, pairedAt: status.pair!.paired_at, source: { from: 'phone' } });
    const mood = { clientId: 'c1', emoji: '🌙', words: null, setAt: '2027-01-08T12:00:00Z' };
    await writeEntry({ ...EMPTY_ENTRY, owner: ME, mood });
    offline();
    await open();
    for (const tab of ['Notes', 'Goals', 'Memories', 'Home']) await press(tab);
    await press(screen.getAllByLabelText(/^Tolu's/)[0].props.accessibilityLabel);
    expect(screen).toHavePathname('/picture/them');
    await advance(60_000);
    expect([...new Set(sent())]).toEqual(['get_my_status']);
    expect(callsTo('get_my_status')).toBeGreaterThan(3);
    expect(homeScreen.drawn).toEqual([]);
    // As soon as it is true again, all of it goes out.
    online(status);
    await advance(15_000);
    for (let i = 0; i < 5; i += 1) await advance(1_000);
    const waited = ['save_time_zone', 'see_nudges', 'save_phone', 'save_place', 'set_mood'];
    expect(waited.filter((name) => !sent().includes(name))).toEqual([]);
  });

  describe('someone who shares where they are', () => {
    const SHARING = 'Using your location while the app is open.';
    const status = ours({ home: { ...ours().pair!.home, has_place: true } });
    const shareAndClose = async (source: PlaceSource = { from: 'phone' }) => {
      jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue({ granted: true, canAskAgain: true, status: 'granted' } as never);
      await openOnce(status);
      writeSource({ userId: ME, pairedAt: status.pair!.paired_at, source });
      offline();
    };
    const savedSource = async () => (await readSource())?.source;

    it('sees it, and can stop it at once, for good', async () => {
      await shareAndClose();
      await open('/distance');
      expect(screen.getByText(SHARING)).toBeTruthy();
      await press('Stop sharing');
      expect(screen.getByText('Using your last place.')).toBeTruthy();
      expect(screen.queryByText(ERROR_MESSAGES.network)).toBeNull();
      expect(await savedSource()).toEqual({ from: 'nothing' });
      online(status);
      await advance(15_000);
      await advance(31 * 60_000);
      expect(screen.queryByText('Stop sharing')).toBeNull();
      await close();
      await open('/distance');
      await advance(5_000);
      expect(screen.getByText('Using your last place.')).toBeTruthy();
      expect(sent()).not.toContain('save_place');
    });

    it('still has it stopped when the app is closed before there is internet', async () => {
      await shareAndClose();
      await open('/distance');
      await press('Stop sharing');
      await close();
      online(status);
      await open('/distance');
      await advance(5_000);
      expect(screen.getByText('Using your last place.')).toBeTruthy();
      expect(sent()).not.toContain('save_place');
    });

    it('goes on with it once online, and not before, if they do not', async () => {
      await shareAndClose();
      await open('/distance');
      await press('Use my location').catch(() => {});
      await type('pick a city', 'Lagos');
      await settle();
      await advance(60_000);
      expect(sent()).not.toContain('save_place');
      expect(screen.getByText(SHARING)).toBeTruthy();
      online(status);
      await advance(15_000);
      await settle();
      expect(sent()).toContain('save_place');
    });

    it('sees a city too, and another choice changes nothing', async () => {
      await shareAndClose({ from: 'city', name: 'Nashville, TN' });
      await open('/distance');
      expect(screen.getByText('Using Nashville, TN.')).toBeTruthy();
      await press('Use my location');
      expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
      expect(screen.getByText('Using Nashville, TN.')).toBeTruthy();
      expect(await savedSource()).toEqual({ from: 'city', name: 'Nashville, TN' });
    });

    it.each([['the pair is over', unpaired()], ['the place was taken away', ours()]])('has it forgotten once it turns out that %s', async (_, now) => {
      await shareAndClose();
      await open();
      expect(await savedSource()).toEqual({ from: 'phone' });
      online(now);
      await advance(15_000);
      await settle();
      expect(await savedSource()).toBeUndefined();
      expect(sent()).not.toContain('save_place');
    });
  });

  it('a tap that needs internet says so, and changes nothing', async () => {
    await openOnce();
    offline();
    await open();
    await press('Sleepy');
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    expect(screen.getByText('🔥')).toBeTruthy();
    await press('Notes');
    await press('Write a note');
    await type('to Tolu', 'typed offline');
    await press('Send');
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    expect(screen.getByLabelText('to Tolu').props.value).toBe('typed offline');
  });

  it('comes back by itself, and when the app comes to the front', async () => {
    await openOnce();
    offline();
    await open('/notes');
    expect(sent()).toEqual(['get_my_status']);
    online();
    notesRpc.mockResolvedValue(ok(notesPage([note('a newer note')])));
    await act(async () => emitAppState('background'));
    await act(async () => emitAppState('active'));
    await settle();
    expect(screen.queryByText(LINE)).toBeNull();
    expect(screen.getByText('a newer note')).toBeTruthy();
    expect(screen.queryByText('a note on paper')).toBeNull();
  });

  it('goes on once the session is renewed', async () => {
    await openOnce();
    offline();
    expired();
    await open();
    expect(screen.getByText(LINE)).toBeTruthy();
    online();
    await act(async () => emitAuth('TOKEN_REFRESHED', fakeSession(ME, 'new')));
    supabase.auth.getSession.mockResolvedValue({ data: { session: fakeSession(ME, 'new') }, error: null });
    await advance(15_000);
    expect(screen.queryByText(LINE)).toBeNull();
    expect(screen.getAllByText('Tolu')[0]).toBeTruthy();
  });

  it('ends on Sign in, saying why, if they were signed out meanwhile', async () => {
    await openOnce();
    offline();
    expired();
    await open();
    expect(screen.getAllByText('Tolu')[0]).toBeTruthy();
    supabase.auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
    await act(async () => emitAuth('SIGNED_OUT', null));
    await settle();
    expect(screen).toHavePathname('/sign-in');
    expect(screen.getByText(ERROR_MESSAGES.not_signed_in)).toBeTruthy();
    expect(new Directory(Paths.cache, 'pictures').exists).toBe(false);
  });
});

describe('with slow or no answers', () => {
  it('shows nothing old for three seconds, then the last', async () => {
    await openOnce();
    const answer = pending<RpcReply>();
    supabase.rpc.mockReturnValue(answer.promise);
    await open();
    await advance(2_900);
    expect(screen.queryByText('Tolu')).toBeNull();
    await advance(200);
    await settle();
    expect(screen.getAllByText('Tolu')[0]).toBeTruthy();
    expect(screen.getByText(LINE)).toBeTruthy();
    await act(async () => answer.resolve(ok(ours({ partner: { display_name: 'Tolu B', mood: null, picture: null } }))));
    await settle();
    expect(screen.getAllByText('Tolu B')[0]).toBeTruthy();
    expect(screen.queryByText(LINE)).toBeNull();
  });

  it('three seconds in all when the session itself is slow', async () => {
    await openOnce();
    offline();
    expired(25_000);
    await open();
    expect(screen.getByText('Loading')).toBeTruthy();
    await advance(3_100);
    await settle();
    expect(screen.getAllByText('Tolu')[0]).toBeTruthy();
    await advance(30_000);
    expect(screen.getAllByText('Tolu')[0]).toBeTruthy();
  });

  it('never flashes what is old with internet', async () => {
    await openOnce();
    const answer = pending<RpcReply>();
    supabase.rpc.mockReturnValue(answer.promise);
    await open();
    await advance(1_000);
    await act(async () => answer.resolve(ok(unpaired())));
    expect(screen.queryByText('Tolu')).toBeNull();
    await advance(5_000);
    expect(screen.queryByText('Tolu')).toBeNull();
    expect(screen.queryByText(LINE)).toBeNull();
  });

  it('an error that is not about the internet shows what it did before', async () => {
    await openOnce();
    supabase.rpc.mockResolvedValue(failed(500));
    await open();
    await advance(5_000);
    expect(screen.queryByText('Tolu')).toBeNull();
    expect(screen.getByText('Try again')).toBeTruthy();
  });

  it('a refused sign-in shows nothing old', async () => {
    await openOnce();
    supabase.rpc.mockResolvedValue(refused('not_signed_in'));
    await open();
    await advance(5_000);
    expect(screen).toHavePathname('/sign-in');
    expect(names()).toEqual([]);
  });

  it('with nothing kept there is the page of before', async () => {
    offline();
    await open();
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    expect(screen.getByText('Try again')).toBeTruthy();
    online();
    await press('Try again');
    expect(screen.getAllByText('Tolu')[0]).toBeTruthy();
  });

  it('the line also comes when the internet goes while the app is open', async () => {
    online();
    await open();
    offline();
    await advance(15_000);
    expect(screen.getByText(/This is from 3:40 PM/)).toBeTruthy();
    online();
    await advance(15_000);
    expect(screen.queryByText(LINE)).toBeNull();
  });
});

describe('a file that is odd counts as nothing', () => {
  const change = async (make: (seen: Record<string, unknown>) => unknown) => {
    const { open: unlock } = jest.requireActual<typeof import('@/lib/secure-session')>('@/lib/secure-session');
    const file = new File(folder(), 'seen-status');
    const seen = JSON.parse((await unlock(file.textSync()))!);
    file.create({ overwrite: true });
    file.writeSync(await seal(JSON.stringify(make(seen))));
  };
  it.each<[string, () => Promise<unknown> | void]>([
    ['empty', () => new File(folder(), 'seen-status').create({ overwrite: true })],
    ['cut off', () => { const file = new File(folder(), 'seen-status'); const text = file.textSync(); file.create({ overwrite: true }); file.writeSync(text.slice(0, 90)); }],
    ['plain', () => { const file = new File(folder(), 'seen-status'); file.create({ overwrite: true }); file.writeSync(JSON.stringify({ version: 1, paired_at: null, at: 1, data: ours() })); }],
    ['from another version', () => change((seen) => ({ ...seen, version: 2 }))],
    ['about someone else', () => change((seen) => ({ ...seen, user_id: 'user-b' }))],
    ['another kind', () => change((seen) => ({ ...seen, kind: 'goals' }))],
    ['from an older database', () => change((seen) => ({ ...seen, data: { ...(seen.data as object), level: 1 } }))],
    ['without a time', () => change((seen) => ({ ...seen, at: null }))],
    ['locked with another key', async () => {
      const key = Buffer.alloc(32, 7).toString('base64');
      await SecureStore.setItemAsync('proxima.session-key', key);
      const { AESEncryptionKey, aesEncryptAsync } = jest.requireMock('expo-crypto');
      const sealed = await aesEncryptAsync(new TextEncoder().encode('{}'), await AESEncryptionKey.import(key, 'base64'));
      new File(folder(), 'seen-status').writeSync(`v1.${await sealed.combined('base64')}`);
    }],
  ])('%s', async (_, spoil) => {
    await openOnce();
    await spoil();
    offline();
    await open();
    expect(screen.queryByText('Tolu')).toBeNull();
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
  });
});
