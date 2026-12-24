import AsyncStorage from '@react-native-async-storage/async-storage';
import { cleanup } from '@testing-library/react-native';
import { File, Paths, type Directory } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { act, renderRouter, screen, testRouter } from 'expo-router/testing-library';

import {
  bucket,
  callsTo,
  download,
  emitAppState,
  emitAuth,
  failed,
  fakeSession,
  jpeg,
  lastArgs,
  ok,
  paired,
  pending,
  refused,
  resetFakes,
  supabase,
  unpaired,
  type RpcReply,
} from '@/test/fake-supabase';
import { advance, press, settle, skipSignIn, type } from '@/test/helpers';
import { ERROR_MESSAGES, type PairingStatus } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const SENT_AT = '2026-12-23T16:00:00+00:00';
const ENTRY = 'proxima.guest.v1';

function list(folder: Directory): string[] {
  return folder.list().flatMap((item) => ('list' in item ? list(item) : [item.uri]));
}
const cacheFiles = () =>
  list(Paths.cache)
    .filter((uri) => uri.endsWith('.jpg'))
    .map((uri) => uri.replace('file:///mock/cache/', ''));
const guestFiles = () => list(Paths.document);
const savedEntry = async () => JSON.parse((await AsyncStorage.getItem(ENTRY)) ?? 'null');

async function show(url = '/') {
  await renderRouter('./src/app', { initialUrl: url });
  await settle();
  await skipSignIn(url);
}

const picture = (path: string, caption: string | null = null) => ({ path, caption, sent_at: SENT_AT });

/** The heart's picture, found by what a screen reader hears. */
const uriIn = (label: RegExp) =>
  screen.getByLabelText(label).queryAll((node) => node.props.testID === 'heart-picture')[0]?.props.src?.uri;

/** A new object each time, as from a real server. */
function says(status: () => PairingStatus) {
  supabase.rpc.mockImplementation(async () => ok(status()));
}

describe('the pictures being shown', () => {
  const PATH = 'aaaa.jpg';
  const FILE = `pictures/user-a/${PATH}`;

  function withTheirs(path = PATH): PairingStatus {
    const status = paired();
    status.pair!.partner.picture = picture(path, 'second coffee');
    return status;
  }

  async function open(status = () => withTheirs()) {
    resetFakes({ session: fakeSession() });
    says(status);
    await show();
  }

  it('are downloaded once, through a 60-second address, and drawn from the phone', async () => {
    await open();
    expect(bucket.createSignedUrl).toHaveBeenCalledWith(PATH, 60);
    expect(cacheFiles()).toEqual([FILE]);
    expect(uriIn(/^Tolu's picture/)).toBe(`file:///mock/cache/${FILE}`);
    await advance(45_000);
    expect(callsTo('get_my_status')).toBe(4);
    expect(bucket.createSignedUrl).toHaveBeenCalledTimes(1);
  });

  it('are tried again at the next status after a failure', async () => {
    resetFakes({ session: fakeSession() });
    says(() => withTheirs());
    download.mockRejectedValue(new Error('offline'));
    await show();
    // On its way is not the same as none.
    expect(screen.queryByText('No picture yet')).toBeNull();
    bucket.createSignedUrl.mockResolvedValueOnce({ data: null, error: { status: 400 } });
    await advance(15_000);
    expect(cacheFiles()).toEqual([]);
    download.mockImplementation(async () => jpeg());
    await advance(15_000);
    await settle();
    expect(cacheFiles()).toEqual([FILE]);
  });

  it.each([
    ['is not a JPEG', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])],
    ['claims to be huge', jpeg(60_000, 60_000)],
    ['is a little too tall', jpeg(810, 1081)],
    ['has no size', jpeg(0, 810)],
    ['has too many bytes', new Uint8Array([...jpeg(), ...new Uint8Array(1_048_576)])],
  ])('count as none when the file %s, and are not asked for again', async (_name, bytes) => {
    resetFakes({ session: fakeSession() });
    says(() => withTheirs());
    download.mockResolvedValue(bytes);
    await show();
    expect(screen.getByText('No picture yet')).toBeTruthy();
    expect(uriIn(/^Tolu's picture/)).toBeUndefined();
    expect(cacheFiles()).toEqual([]);
    await advance(45_000);
    expect(download).toHaveBeenCalledTimes(1);

    // A new one from them is a different file.
    download.mockResolvedValue(jpeg());
    says(() => withTheirs('bbbb.jpg'));
    await advance(15_000);
    expect(cacheFiles()).toEqual(['pictures/user-a/bbbb.jpg']);
  });

  it('never follow a path that points somewhere else', async () => {
    await open(() => withTheirs('../../secret.jpg'));
    expect(bucket.createSignedUrl).not.toHaveBeenCalled();
  });

  it('are kept for Memories when a new one comes, and deleted after an unpair', async () => {
    await open();
    says(() => withTheirs('bbbb.jpg'));
    await advance(15_000);
    expect(cacheFiles().sort()).toEqual([FILE, 'pictures/user-a/bbbb.jpg']);
    says(() => unpaired());
    await advance(15_000);
    expect(cacheFiles()).toEqual([]);
  });

  it('are deleted when they arrive after an unpair', async () => {
    resetFakes({ session: fakeSession() });
    says(() => withTheirs());
    const slow = pending<Uint8Array>();
    download.mockReturnValue(slow.promise);
    await show();
    says(() => unpaired());
    await advance(15_000);
    await act(async () => slow.resolve(jpeg()));
    await settle();
    expect(cacheFiles()).toEqual([]);
  });

  it('are deleted on sign-out, and for the next person', async () => {
    await open();
    await act(async () => emitAuth('SIGNED_IN', fakeSession('user-b')));
    await settle();
    expect(cacheFiles()).toEqual([`pictures/user-b/${PATH}`]);
    await act(async () => emitAuth('SIGNED_OUT', null));
    await settle();
    expect(cacheFiles()).toEqual([]);
  });

  it('are tried again after a download that hangs', async () => {
    resetFakes({ session: fakeSession() });
    says(() => withTheirs());
    download.mockReturnValueOnce(new Promise(() => {}));
    await show();
    await advance(59_000);
    expect(download).toHaveBeenCalledTimes(1);
    const { signal } = jest.mocked(File.downloadFileAsync).mock.calls.at(-1)![2]!;
    await advance(16_000);
    await settle();
    expect(signal?.aborted).toBe(true);
    expect(cacheFiles()).toEqual([FILE]);
  });

  it('are asked for until their own is there, when solo, and then no more', async () => {
    const mine = () => {
      const status = unpaired();
      status.me.picture = picture(PATH);
      return status;
    };
    resetFakes({ session: fakeSession() });
    says(mine);
    download.mockRejectedValue(new Error('offline'));
    await show();
    download.mockImplementation(async () => jpeg());
    await advance(15_000);
    await settle();
    expect(cacheFiles()).toEqual([FILE]);
    await advance(60_000);
    expect(callsTo('get_my_status')).toBe(2);
  });

  it('do not keep a solo phone asking when their own is refused', async () => {
    resetFakes({ session: fakeSession() });
    says(() => {
      const status = unpaired();
      status.me.picture = picture(PATH);
      return status;
    });
    download.mockResolvedValue(new Uint8Array([1, 2, 3]));
    await show();
    await advance(60_000);
    expect(callsTo('get_my_status')).toBe(1);
  });

  it('are downloaded again when the app was closed while writing one', async () => {
    await open();
    await cleanup();
    new File(`file:///mock/cache/${FILE}`).create({ overwrite: true });
    await show();
    expect(new File(`file:///mock/cache/${FILE}`).size).toBeGreaterThan(0);
    expect(download).toHaveBeenCalledTimes(2);
  });

  it('are shown big, with the caption and who sent it', async () => {
    await open();
    await press("Tolu's picture");
    expect(screen).toHavePathname('/picture/them');
    expect(screen.getByText('second coffee')).toBeTruthy();
    expect(screen.getByText(/^Tolu, /)).toBeTruthy();
    await press('Send a picture back');
    expect(screen).toHavePathname('/new-picture');
  });

  it('say so when there is none', async () => {
    await open(paired);
    await press("Tolu's picture, none yet");
    expect(screen.getByText('No picture yet')).toBeTruthy();
    expect(screen.getByLabelText('Send a picture')).toBeTruthy();
    await testRouter.back('/home');
    await press('Your picture, Add a picture');
    expect(screen).toHavePathname('/new-picture');
  });
});

describe('temporary pictures', () => {
  function leave() {
    for (const name of ['left-over.jpg', 'ImagePicker/photo.jpg', 'ImageManipulator/small.jpg']) {
      new File(Paths.cache, name).create({ intermediates: true });
    }
  }

  it('are cleared at launch', async () => {
    resetFakes();
    leave();
    await show();
    expect(cacheFiles()).toEqual([]);
  });

  it('are cleared on sign-out, with the one being sent', async () => {
    resetFakes({ session: fakeSession() });
    await show();
    await press('Your picture, Add a picture');
    await press('Choose a picture');
    expect(cacheFiles()).toHaveLength(1);
    leave();
    await act(async () => emitAuth('SIGNED_OUT', null));
    await settle();
    expect(cacheFiles()).toEqual([]);
  });

  it('never leave half a file under its real name', async () => {
    resetFakes();
    await show();
    await press('Your picture, Add a picture');
    await press('Choose a picture');
    const write = jest.spyOn(File.prototype, 'write').mockRejectedValue(new Error('full'));
    await press('Save');
    write.mockRestore();
    expect(screen.getByText(ERROR_MESSAGES.unexpected)).toBeTruthy();
    expect(guestFiles()).toEqual([]);
  });
});

describe('sending a picture', () => {
  const PATH = 'cccc.jpg';

  /** Answers each function by name. `status` is what the ones that return it say. */
  function answer(status: () => PairingStatus, other: Record<string, () => RpcReply | Promise<RpcReply>> = {}) {
    supabase.rpc.mockImplementation(async (name) => {
      if (other[name]) return other[name]();
      if (name === 'start_picture') {
        return { data: { ok: true, data: { path: PATH } }, error: null, status: 200 };
      }
      return ok(status());
    });
  }

  function sent(caption: string | null = null) {
    const status = paired();
    status.me.picture = picture(PATH, caption);
    status.me.has_history = true;
    return status;
  }

  async function open(status = paired()) {
    resetFakes({ session: fakeSession() });
    answer(() => status);
    await show();
    await press('Your picture, Add a picture');
  }

  it('uploads, finishes, and goes home, without downloading its own', async () => {
    await open();
    expect(screen.queryByLabelText('Send')).toBeNull();
    await press('Choose a picture');
    await type('Add a few words', ' second  coffee ');
    const upload = pending<{ error: null }>();
    bucket.upload.mockReturnValue(upload.promise);
    await press('Send');
    expect(screen.getByText('Sending')).toBeTruthy();
    expect(callsTo('finish_picture')).toBe(0);
    // An upload does not hold up polling.
    await advance(15_000);
    expect(callsTo('get_my_status')).toBe(2);

    answer(() => sent('second coffee'));
    await act(async () => upload.resolve({ error: null }));
    await settle();
    expect(lastArgs('finish_picture')).toEqual({ p_path: PATH, p_caption: 'second coffee' });
    expect([...bucket.upload.mock.calls[0][1]].join()).not.toContain([...'Exif'].map((c) => c.charCodeAt(0)).join());
    expect(screen).toHavePathname('/home');
    expect(uriIn(/^Your picture/)).toBe(`file:///mock/cache/pictures/user-a/${PATH}`);
    expect(bucket.createSignedUrl).not.toHaveBeenCalled();
    expect(cacheFiles()).toEqual([`pictures/user-a/${PATH}`]);
  });

  it('keeps everything when it fails, and starts again from the newest path', async () => {
    await open();
    await press('Take a picture');
    await type('Add a few words', 'hello');
    bucket.upload.mockResolvedValueOnce({ error: { message: 'Network request failed' } });
    await press('Send');
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    expect(screen.getByLabelText('Add a few words')).toHaveDisplayValue('hello');
    expect(callsTo('finish_picture')).toBe(0);

    answer(() => sent(), {
      start_picture: () => ({ data: { ok: true, data: { path: 'new.jpg' } }, error: null, status: 200 }),
      finish_picture: () => refused('picture_not_uploaded'),
    });
    await press('Send');
    expect(screen.getByText(ERROR_MESSAGES.picture_not_uploaded)).toBeTruthy();
    expect(bucket.upload.mock.calls.map(([path]) => path)).toEqual([PATH, 'new.jpg']);
    expect(lastArgs('finish_picture')).toMatchObject({ p_path: 'new.jpg' });
  });

  it('is not finished once the person has left the screen', async () => {
    await open();
    await press('Choose a picture');
    const upload = pending<{ error: null }>();
    bucket.upload.mockReturnValue(upload.promise);
    await press('Send');
    await press('Back');
    await act(async () => upload.resolve({ error: null }));
    await settle();
    expect(callsTo('finish_picture')).toBe(0);
    expect(cacheFiles()).toEqual([]);
  });

  it('waits for an abandoned upload, which goes to the same place', async () => {
    await open();
    await press('Choose a picture');
    const slow = pending<{ error: null }>();
    bucket.upload.mockReturnValueOnce(slow.promise);
    await press('Send');
    await press('Back');
    await press('Your picture, Add a picture');
    await press('Choose a picture');
    await press('Send');
    expect(bucket.upload).toHaveBeenCalledTimes(1);
    await act(async () => slow.resolve({ error: null }));
    await settle();
    expect(bucket.upload).toHaveBeenCalledTimes(2);
    expect(callsTo('finish_picture')).toBe(1);
  });

  it('says why when the camera is off, and does nothing when cancelled', async () => {
    await open();
    jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValueOnce({
      granted: false,
    } as ImagePicker.CameraPermissionResponse);
    await press('Take a picture');
    expect(screen.getByText(ERROR_MESSAGES.camera_not_allowed)).toBeTruthy();
    jest
      .mocked(ImagePicker.launchImageLibraryAsync)
      .mockResolvedValueOnce({ canceled: true, assets: null });
    await press('Choose a picture');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByLabelText('Send')).toBeNull();
  });

  it.each(['daily_limit', 'storage_full'] as const)('shows %s', async (error) => {
    await open();
    await press('Choose a picture');
    answer(paired, { start_picture: () => refused(error) });
    await press('Send');
    expect(screen.getByText(ERROR_MESSAGES[error])).toBeTruthy();
    expect(bucket.upload).not.toHaveBeenCalled();
  });

  it('refuses a long caption before it sends anything', async () => {
    await open(unpaired());
    await press('Choose a picture');
    await type('Add a few words', 'a'.repeat(41));
    await press('Save');
    expect(screen.getByText(ERROR_MESSAGES.words_too_long)).toBeTruthy();
    expect(callsTo('start_picture')).toBe(0);
  });
});

describe('what a guest made', () => {
  const PATH = 'dddd.jpg';
  let account: PairingStatus;
  let broken: Record<string, RpcReply[]>;

  /** A small account: remembers a mood and a picture, and fails when told to. */
  function serve() {
    supabase.rpc.mockImplementation(async (name, args) => {
      const failure = broken[name]?.shift();
      if (failure) return failure;
      if (name === 'start_picture') {
        return { data: { ok: true, data: { path: PATH } }, error: null, status: 200 };
      }
      const { me } = account;
      if (name === 'set_mood') {
        account = {
          ...account,
          me: {
            ...me,
            mood: { emoji: args!.p_emoji!, words: args!.p_words, set_at: SENT_AT },
            has_history: true,
          },
        };
      }
      if (name === 'finish_picture') {
        account = {
          ...account,
          me: { ...me, picture: picture(args!.p_path!, args!.p_caption), has_history: true },
        };
      }
      return ok(account);
    });
  }

  /** The app was closed and opened again. What is on the phone stays. */
  async function reopen() {
    await cleanup();
    await show();
  }

  async function signIn(userId = 'user-a') {
    await act(async () => emitAuth('SIGNED_IN', fakeSession(userId)));
    await settle();
  }

  beforeEach(async () => {
    account = unpaired();
    broken = {};
    resetFakes();
    serve();
    await show();
    await press('On it');
    await press('Your picture, Add a picture, On it');
    await press('Choose a picture');
    await type('Add a few words', 'my supervisor');
    await press('Save');
    expect(screen).toHavePathname('/home');
  });

  it('stays on the phone, without its location, and survives a restart', async () => {
    expect(supabase.rpc).not.toHaveBeenCalled();
    expect(guestFiles()).toHaveLength(1);
    const bytes = await new File(guestFiles()[0]).bytes();
    expect(String.fromCharCode(...bytes)).not.toContain('Exif');
    expect(await savedEntry()).toMatchObject({
      owner: null,
      mood: { emoji: '🔥', words: null },
      picture: { file: expect.not.stringContaining('/'), caption: 'my supervisor', uploadedPath: null },
    });
    await reopen();
    expect(screen.getByLabelText('Your picture, On it')).toBeTruthy();
    await press('Your picture, On it');
    expect(screen.getByText('my supervisor')).toBeTruthy();
  });

  it('is replaced by a newer picture, leaving one file', async () => {
    await press('Your picture, On it');
    await press('New picture');
    await press('Take a picture');
    await press('Save');
    expect(guestFiles()).toHaveLength(1);
    expect((await savedEntry()).picture.caption).toBeNull();
  });

  it('moves into a new account, and is then gone from here', async () => {
    const { clientId } = (await savedEntry()).mood;
    await signIn();
    expect(lastArgs('set_mood')).toEqual({ p_client_id: clientId, p_emoji: '🔥', p_words: null });
    expect(lastArgs('finish_picture')).toEqual({ p_path: PATH, p_caption: 'my supervisor' });
    expect(await savedEntry()).toBeNull();
    expect(guestFiles()).toEqual([]);
    expect(cacheFiles()).toEqual([`pictures/user-a/${PATH}`]);
    expect(screen.getByLabelText('Your picture, On it')).toBeTruthy();
  });

  it('is dropped when the account already has something', async () => {
    account.me.has_history = true;
    await signIn();
    expect(callsTo('set_mood') + callsTo('start_picture')).toBe(0);
    expect(await savedEntry()).toBeNull();
    expect(guestFiles()).toEqual([]);
  });

  it.each([
    ['the mood', 'set_mood'],
    ['starting the picture', 'start_picture'],
    ['finishing the picture', 'finish_picture'],
  ])('goes on by itself after %s could not get through', async (_step, name) => {
    broken = { [name]: [failed(0)] };
    await signIn();
    expect((await savedEntry()).owner).toBe('user-a');
    await advance(15_000);
    await settle();
    expect(account.me).toMatchObject({ mood: { emoji: '🔥' }, picture: { path: PATH } });
    expect(await savedEntry()).toBeNull();
    // Finishing again does not upload again.
    expect(bucket.upload).toHaveBeenCalledTimes(1);
  });

  it('goes on at once when the app comes back', async () => {
    broken = { set_mood: [failed(0)] };
    await signIn();
    await act(async () => emitAppState('background'));
    await advance(60_000);
    expect(callsTo('set_mood')).toBe(1);
    await act(async () => emitAppState('active'));
    await settle();
    expect(await savedEntry()).toBeNull();
  });

  it.each([
    ['set_mood', 0],
    ['start_picture', 0],
    ['finish_picture', 1],
  ])('goes on after a restart when %s failed for another reason', async (name, uploads) => {
    broken = { [name]: [failed(500)] };
    await signIn();
    await advance(60_000);
    expect(await savedEntry()).not.toBeNull();
    expect(bucket.upload.mock.calls.length).toBeGreaterThanOrEqual(uploads);
    // By now the account has a history, but it came from here.
    account.me.has_history = true;
    await reopen();
    expect(account.me).toMatchObject({ mood: { emoji: '🔥' }, picture: { path: PATH } });
    expect(await savedEntry()).toBeNull();
    expect(bucket.upload).toHaveBeenCalledTimes(1);
  });

  it('starts the picture again when the upload is not there any more', async () => {
    broken = { finish_picture: [failed(500), refused('picture_not_uploaded')] };
    await signIn();
    expect((await savedEntry()).picture.uploadedPath).toBe(PATH);
    await reopen();
    expect(bucket.upload).toHaveBeenCalledTimes(2);
    expect(await savedEntry()).toBeNull();
  });

  it('drops what can never be sent', async () => {
    broken = { set_mood: [refused('emoji_invalid')], finish_picture: [refused('words_too_long')] };
    await signIn();
    expect(await savedEntry()).toBeNull();
    expect(guestFiles()).toEqual([]);
  });

  it('drops a picture whose file is gone', async () => {
    new File(guestFiles()[0]).delete();
    await signIn();
    expect(callsTo('start_picture')).toBe(0);
    expect(account.me.mood).toMatchObject({ emoji: '🔥' });
    expect(await savedEntry()).toBeNull();
  });

  it('never lands on top of something chosen meanwhile', async () => {
    broken = { set_mood: [failed(0)] };
    await signIn();
    // Until it is sent, the heart shows it from the phone.
    expect(screen.getByLabelText('You, On it')).toBeTruthy();
    await press('Sleepy');
    await advance(15_000);
    expect(account.me.mood).toMatchObject({ emoji: '😴' });
    expect(callsTo('set_mood')).toBe(2);
    expect(account.me.picture).toMatchObject({ path: PATH });
  });

  it('is not finished when a newer picture is sent while it uploads', async () => {
    const slow = pending<{ error: null }>();
    bucket.upload.mockReturnValueOnce(slow.promise);
    await signIn();
    await press('Your picture, On it');
    await press('New picture');
    await press('Choose a picture');
    await type('Add a few words', 'newer');
    await press('Save');
    await act(async () => slow.resolve({ error: null }));
    await settle();
    expect(callsTo('finish_picture')).toBe(1);
    expect(account.me.picture).toMatchObject({ caption: 'newer' });
    expect(await savedEntry()).toBeNull();
  });

  it('is not given to a different person', async () => {
    broken = { set_mood: [failed(500)], start_picture: [failed(500)] };
    await signIn();
    await cleanup();
    supabase.auth.getSession.mockResolvedValue({ data: { session: fakeSession('user-b') }, error: null });
    account = unpaired();
    supabase.rpc.mockClear();
    await show();
    expect(callsTo('set_mood') + callsTo('start_picture')).toBe(0);
    expect(await savedEntry()).toBeNull();
    expect(guestFiles()).toEqual([]);
  });

  it('is deleted by a sign-out, chosen or not', async () => {
    broken = { set_mood: [failed(0)] };
    await signIn();
    await act(async () => emitAuth('SIGNED_OUT', null));
    await settle();
    expect(await savedEntry()).toBeNull();
    expect(guestFiles()).toEqual([]);
    await press('Continue as guest');
    expect(screen.getByText('Add a picture')).toBeTruthy();
  });

  it('is deleted when the session was lost while the app was closed', async () => {
    broken = { set_mood: [failed(500)], start_picture: [failed(500)] };
    await signIn();
    await cleanup();
    supabase.auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
    await show();
    expect(await savedEntry()).toBeNull();
    expect(screen.getByText('Add a picture')).toBeTruthy();
  });

  describe('while a sign-up waits to be confirmed', () => {
    /** Signs up with confirmation on, which leaves them a guest. */
    async function signUp(email = ' Ada@Example.com ') {
      await testRouter.push('/sign-up');
      await type('Your name', 'Ada');
      await type('Email', email);
      await type('Password (at least 8 characters)', 'password');
      await press('Create account');
      expect(screen).toHavePathname('/check-email');
      await testRouter.dismissAll();
      await settle();
      expect(screen).toHavePathname('/home');
    }
    const signInWith = async (email: string, userId: string) => {
      await act(async () => emitAuth('SIGNED_IN', fakeSession(userId, undefined, email)));
      await settle();
    };
    const signOut = async () => {
      await act(async () => emitAuth('SIGNED_OUT', null));
      await settle();
    };
    const isEmptyHome = () => screen.queryByText('Add a picture') !== null;

    it('goes on showing, and moves into the account with that email', async () => {
      await signUp();
      expect((await savedEntry()).email).toBe('ada@example.com');
      expect(isEmptyHome()).toBe(false);
      await reopen();
      expect(isEmptyHome()).toBe(false);
      await signInWith('ADA@example.com', 'user-a');
      expect(account.me).toMatchObject({ mood: { emoji: '🔥' }, picture: { path: PATH } });
      expect(await savedEntry()).toBeNull();
    });

    it('is not moved, shown or deleted for anyone else, then moves for the right person', async () => {
      await signUp();
      await signInWith('bisi@example.com', 'user-b');
      expect(callsTo('set_mood') + callsTo('start_picture')).toBe(0);
      expect(isEmptyHome()).toBe(true);
      // What they choose themselves does not touch it.
      await press('Sleepy');
      expect((await savedEntry()).mood.emoji).toBe('🔥');
      expect(guestFiles()).toHaveLength(1);

      await signOut();
      await press('Continue as guest');
      expect(isEmptyHome()).toBe(true);
      expect(screen.queryByLabelText('You, On it')).toBeNull();
      await reopen();
      expect(isEmptyHome()).toBe(true);

      account = unpaired();
      await signInWith('ada@example.com', 'user-a');
      expect(account.me).toMatchObject({ mood: { emoji: '🔥' }, picture: { path: PATH } });
      expect(guestFiles()).toEqual([]);
    });

    it('follows a newer sign-up', async () => {
      await signUp('typo@example.com');
      await signUp('ada@example.com');
      await signInWith('ada@example.com', 'user-a');
      expect(account.me.mood).toMatchObject({ emoji: '🔥' });
    });

    it('does not follow the sign-up of someone it is hidden from', async () => {
      await signUp();
      await signInWith('bisi@example.com', 'user-b');
      await signOut();
      await signUp('chi@example.com');
      expect((await savedEntry()).email).toBe('ada@example.com');
      account = unpaired();
      await signInWith('chi@example.com', 'user-c');
      expect(account.me.mood).toBeNull();
    });

    it('makes way for what the next guest makes', async () => {
      await signUp();
      await signInWith('bisi@example.com', 'user-b');
      await signOut();
      await press('Continue as guest');
      await press('Sleepy');
      expect(await savedEntry()).toMatchObject({
        email: null,
        hidden: false,
        mood: { emoji: '😴' },
        picture: null,
      });
      expect(guestFiles()).toEqual([]);
    });

    it('is read from before emails were saved', async () => {
      const { email: _email, hidden: _hidden, ...older } = await savedEntry();
      await cleanup();
      await AsyncStorage.setItem(ENTRY, JSON.stringify(older));
      await show();
      expect(isEmptyHome()).toBe(false);
      await signIn();
      expect(await savedEntry()).toBeNull();
    });
  });

  it('counts as nothing when it cannot be read', async () => {
    await cleanup();
    await AsyncStorage.setItem(ENTRY, '{"owner":5');
    await show();
    expect(screen.getByText('Add a picture')).toBeTruthy();
    expect(guestFiles()).toEqual([]);
  });
});
