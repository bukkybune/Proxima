import AsyncStorage from '@react-native-async-storage/async-storage';
import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

// A session is too long for SecureStore on some iPhones, so only the key that locks it goes there.

const KEY_NAME = 'proxima.session-key';
const PREFIX = 'v1.';
const KEY_BITS = 256;

let savedKey: Promise<AESEncryptionKey | null> | null = null;
let newKey: Promise<AESEncryptionKey> | null = null;

async function readKey(): Promise<AESEncryptionKey | null> {
  const saved = await SecureStore.getItemAsync(KEY_NAME);
  if (!saved) return null;
  // A key that can't be used is as good as gone.
  const key = await AESEncryptionKey.import(saved, 'base64').catch(() => null);
  return key?.size === KEY_BITS ? key : null;
}

/** Remembers the key once there is one. If SecureStore throws, the next call asks it again. */
async function getKey(): Promise<AESEncryptionKey | null> {
  savedKey ??= readKey();
  const asked = savedKey;
  try {
    const key = await asked;
    if (!key && savedKey === asked) savedKey = null;
    return key;
  } catch (error) {
    if (savedKey === asked) savedKey = null;
    throw error;
  }
}

async function makeKey(): Promise<AESEncryptionKey> {
  const found = await getKey();
  if (found) return found;
  const key = await AESEncryptionKey.generate();
  await SecureStore.setItemAsync(KEY_NAME, await key.encoded('base64'), {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
  savedKey = Promise.resolve(key);
  return key;
}

function getOrMakeKey(): Promise<AESEncryptionKey> {
  newKey ??= makeKey().finally(() => {
    newKey = null;
  });
  return newKey;
}

async function open(value: string): Promise<string | null> {
  if (!value.startsWith(PREFIX)) return null;
  const key = await getKey();
  if (!key) return null;
  try {
    const sealed = AESSealedData.fromCombined(value.slice(PREFIX.length));
    return new TextDecoder().decode(await aesDecryptAsync(sealed, key, { output: 'bytes' }));
  } catch {
    return null;
  }
}

async function save(name: string, value: string): Promise<void> {
  const key = await getOrMakeKey();
  const sealed = await aesEncryptAsync(new TextEncoder().encode(value), key);
  await AsyncStorage.setItem(name, PREFIX + (await sealed.combined('base64')));
}

/** The `storage` option of the Supabase client. */
export const secureSession = {
  async getItem(name: string): Promise<string | null> {
    const value = await AsyncStorage.getItem(name);
    if (value === null) return null;
    // Saved before this file existed. Nobody should be signed out by the update.
    if (value.startsWith('{')) {
      await save(name, value).catch(() => {});
      return value;
    }
    const opened = await open(value);
    if (opened === null) await AsyncStorage.removeItem(name);
    return opened;
  },
  setItem: save,
  removeItem: (name: string): Promise<void> => AsyncStorage.removeItem(name),
};
