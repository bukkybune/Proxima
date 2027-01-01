import AsyncStorage from '@react-native-async-storage/async-storage';
import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

// A session is too long for SecureStore on some iPhones, so only the key that locks it goes there.

const KEY_NAME = 'proxima.session-key';
const PREFIX = 'v1.';
const KEY_BITS = 256;
/** Supabase's names for a project's session and what belongs to it. */
const SESSION_NAME = /^sb-.+-auth-token/;
/** Only the session itself. */
const WHOLE_NAME = /^sb-.+-auth-token$/;

let savedKey: Promise<AESEncryptionKey | null> | null = null;
let newKey: Promise<AESEncryptionKey> | null = null;

/**
 * Sessions that could not be saved because SecureStore failed. The person can go on until the app
 * closes, and nothing readable is written to the phone.
 */
const unsaved = new Map<string, string>();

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

/** Null for anything that was not locked with this phone's key. */
export async function open(value: string): Promise<string | null> {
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

export async function seal(value: string): Promise<string> {
  const key = await getOrMakeKey();
  const sealed = await aesEncryptAsync(new TextEncoder().encode(value), key);
  return PREFIX + (await sealed.combined('base64'));
}

async function saveEncrypted(name: string, value: string): Promise<void> {
  await AsyncStorage.setItem(name, await seal(value));
}

export type SavedPerson = { userId: string; email: string | null; accessToken: string };

/** Whose session is on this phone, whether or not it can be renewed right now. Never throws. */
export async function readSavedPerson(): Promise<SavedPerson | null> {
  try {
    const name = (await AsyncStorage.getAllKeys()).find((one) => WHOLE_NAME.test(one));
    const value = name ? await AsyncStorage.getItem(name) : null;
    const text = value?.startsWith('{') ? value : value && (await open(value));
    const { user, access_token: accessToken } = JSON.parse(text || '{}');
    if (typeof user?.id !== 'string' || typeof accessToken !== 'string') return null;
    return { userId: user.id, email: user.email || null, accessToken };
  } catch {
    return null;
  }
}

/** The `storage` option of the Supabase client. */
export const secureSession = {
  async getItem(name: string): Promise<string | null> {
    const kept = unsaved.get(name);
    if (kept !== undefined) return kept;
    const value = await AsyncStorage.getItem(name);
    if (value === null) return null;
    // Saved before this file existed. Nobody should be signed out by the update.
    if (value.startsWith('{')) {
      await saveEncrypted(name, value).catch(() => {});
      return value;
    }
    const opened = await open(value);
    if (opened === null) await AsyncStorage.removeItem(name);
    return opened;
  },
  async setItem(name: string, value: string): Promise<void> {
    try {
      await saveEncrypted(name, value);
      unsaved.delete(name);
    } catch {
      unsaved.set(name, value);
    }
  },
  async removeItem(name: string): Promise<void> {
    unsaved.delete(name);
    await AsyncStorage.removeItem(name);
  },
};

/**
 * Signs this phone out without opening the session, for when SecureStore will not give the key. The
 * key goes too: if it is broken, the next sign-in makes a new one.
 */
export async function forgetSession(): Promise<void> {
  unsaved.clear();
  savedKey = null;
  const names = (await AsyncStorage.getAllKeys()).filter((name) => SESSION_NAME.test(name));
  await Promise.all(names.map((name) => AsyncStorage.removeItem(name)));
  await SecureStore.deleteItemAsync(KEY_NAME).catch(() => {});
}
