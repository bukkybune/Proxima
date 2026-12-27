import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

const NAME = 'sb-example-auth-token';
const SESSION = JSON.stringify({ access_token: 'secret-token', user: { name: 'Bùkky 🔥' } });

/** A newly opened app: what was in memory is gone. */
function load() {
  let loaded!: typeof import('@/lib/secure-session');
  jest.isolateModules(() => {
    jest.doMock('@react-native-async-storage/async-storage', () => AsyncStorage);
    jest.doMock('expo-secure-store', () => SecureStore);
    jest.doMock('expo-crypto', () => Crypto);
    loaded = jest.requireActual('@/lib/secure-session');
  });
  return loaded;
}

const open = () => load().secureSession;

const saved = () => AsyncStorage.getItem(NAME);

beforeEach(async () => {
  jest.restoreAllMocks();
  await AsyncStorage.clear();
  await SecureStore.deleteItemAsync('proxima.session-key');
  jest.clearAllMocks();
});

it('saves the session encrypted, and only a key in SecureStore', async () => {
  await open().setItem(NAME, SESSION);
  expect(await saved()).toMatch(/^v1\.[A-Za-z0-9+/=]+$/);
  expect(await saved()).not.toContain('secret');
  expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(1);
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
    'proxima.session-key',
    expect.stringMatching(/^[A-Za-z0-9+/]{43}=$/),
    { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }
  );
  expect(await open().getItem(NAME)).toBe(SESSION);
});

it('makes one key, even if two ask together', async () => {
  const generate = jest.spyOn(Crypto.AESEncryptionKey, 'generate');
  const session = open();
  await Promise.all([session.setItem(NAME, SESSION), session.setItem(`${NAME}-user`, '{}')]);
  expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(1);
  expect(generate).toHaveBeenCalledTimes(1);
  const later = open();
  expect(await later.getItem(NAME)).toBe(SESSION);
  expect(await later.getItem(`${NAME}-user`)).toBe('{}');
});

it('keeps an old plain session, and encrypts it', async () => {
  await AsyncStorage.setItem(NAME, SESSION);
  expect(await open().getItem(NAME)).toBe(SESSION);
  expect(await saved()).toMatch(/^v1\./);
  expect(await open().getItem(NAME)).toBe(SESSION);
});

it('keeps an old plain session even when it cannot be encrypted', async () => {
  await AsyncStorage.setItem(NAME, SESSION);
  jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error('locked'));
  expect(await open().getItem(NAME)).toBe(SESSION);
  expect(await saved()).toBe(SESSION);
});

it('passes on a SecureStore failure, keeps the session, and works the next time', async () => {
  await open().setItem(NAME, SESSION);
  const session = open();
  jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error('locked'));
  await expect(session.getItem(NAME)).rejects.toThrow('locked');
  expect(await session.getItem(NAME)).toBe(SESSION);
});

it('signs out when the key is gone', async () => {
  await open().setItem(NAME, SESSION);
  await SecureStore.deleteItemAsync('proxima.session-key');
  expect(await open().getItem(NAME)).toBeNull();
  expect(await saved()).toBeNull();
});

it.each(['v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'something else'])(
  'signs out when %s will not open',
  async (value) => {
    await open().setItem('other', SESSION);
    await AsyncStorage.setItem(NAME, value);
    expect(await open().getItem(NAME)).toBeNull();
    expect(await saved()).toBeNull();
  }
);

it('does not touch SecureStore when nothing is saved', async () => {
  expect(await open().getItem(NAME)).toBeNull();
  expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
});

it('replaces a key that cannot be used', async () => {
  await SecureStore.setItemAsync('proxima.session-key', 'broken');
  await open().setItem(NAME, SESSION);
  expect(await open().getItem(NAME)).toBe(SESSION);
});

it('removes', async () => {
  const session = open();
  await session.setItem(NAME, SESSION);
  await session.removeItem(NAME);
  expect(await session.getItem(NAME)).toBeNull();
});

describe('when SecureStore always fails', () => {
  const fail = () => {
    jest.mocked(SecureStore.getItemAsync).mockRejectedValue(new Error('keystore'));
  };
  const get = jest.mocked(SecureStore.getItemAsync).getMockImplementation()!;
  afterEach(() => {
    jest.mocked(SecureStore.getItemAsync).mockImplementation(get);
  });

  it('keeps a new session until the app closes, and writes nothing readable', async () => {
    fail();
    const session = open();
    await session.setItem(NAME, SESSION);
    expect(await session.getItem(NAME)).toBe(SESSION);
    expect(await saved()).toBeNull();
    expect(await open().getItem(NAME)).toBeNull();
    await session.removeItem(NAME);
    expect(await session.getItem(NAME)).toBeNull();
  });

  it('can still forget the session, and starts again with a new key', async () => {
    await open().setItem(NAME, SESSION);
    await AsyncStorage.setItem('proxima.guest.v1', 'stays');
    fail();
    const { forgetSession } = load();
    await forgetSession();
    expect(await AsyncStorage.getAllKeys()).toEqual(['proxima.guest.v1']);
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('proxima.session-key');
  });
});
