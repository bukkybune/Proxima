/* global jest, Buffer */
// Stand-ins for the native parts of the app's packages. Every app test gets these.

// The real module throws without its native half. expo-router/testing-library does the same, but
// only for tests that import it.
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

jest.mock('expo-secure-store', () => {
  const items = new Map();
  return {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
    getItemAsync: jest.fn(async (key) => items.get(key) ?? null),
    setItemAsync: jest.fn(async (key, value) => void items.set(key, value)),
    deleteItemAsync: jest.fn(async (key) => void items.delete(key)),
  };
});

// Real AES-GCM, so a test can tell encrypted from plain, and a wrong key really fails.
jest.mock('expo-crypto', () => {
  const crypto = require('node:crypto');
  const IV = 12;
  const TAG = 16;
  const toBuffer = (input) =>
    typeof input === 'string' ? Buffer.from(input, 'base64') : Buffer.from(input);
  const out = (buffer, encoding) =>
    encoding === 'base64' ? buffer.toString('base64') : new Uint8Array(buffer);

  class AESEncryptionKey {
    constructor(raw) {
      this.raw = raw;
      this.size = raw.length * 8;
    }
    static generate = async (size = 256) => new AESEncryptionKey(crypto.randomBytes(size / 8));
    static import = async (input, encoding) =>
      new AESEncryptionKey(encoding ? Buffer.from(input, encoding) : Buffer.from(input));
    bytes = async () => new Uint8Array(this.raw);
    encoded = async (encoding) => this.raw.toString(encoding);
  }
  class AESSealedData {
    constructor(all) {
      this.all = all;
    }
    static fromCombined = (combined) => new AESSealedData(toBuffer(combined));
    combined = async (encoding) => out(this.all, encoding);
  }
  return {
    randomUUID: jest.fn(() => crypto.randomUUID()),
    AESEncryptionKey,
    AESSealedData,
    aesEncryptAsync: jest.fn(async (plain, key) => {
      const iv = crypto.randomBytes(IV);
      const cipher = crypto.createCipheriv(`aes-${key.size}-gcm`, key.raw, iv);
      const body = Buffer.concat([cipher.update(toBuffer(plain)), cipher.final()]);
      return new AESSealedData(Buffer.concat([iv, body, cipher.getAuthTag()]));
    }),
    aesDecryptAsync: jest.fn(async ({ all }, key, options) => {
      const open = crypto.createDecipheriv(`aes-${key.size}-gcm`, key.raw, all.subarray(0, IV));
      open.setAuthTag(all.subarray(all.length - TAG));
      const body = open.update(all.subarray(IV, all.length - TAG));
      return out(Buffer.concat([body, open.final()]), options?.output);
    }),
  };
});

// Nashville, on a phone where nobody was asked for the location yet.
jest.mock('expo-location', () => {
  const position = { coords: { latitude: 36.1627, longitude: -86.7816, accuracy: 2000 }, timestamp: 0 };
  const undecided = { granted: false, canAskAgain: true, status: 'undetermined' };
  const granted = { granted: true, canAskAgain: true, status: 'granted' };
  return {
    Accuracy: { Lowest: 1, Low: 2, Balanced: 3 },
    getForegroundPermissionsAsync: jest.fn(async () => undecided),
    requestForegroundPermissionsAsync: jest.fn(async () => granted),
    getLastKnownPositionAsync: jest.fn(async () => null),
    getCurrentPositionAsync: jest.fn(async () => position),
  };
});

jest.mock('expo-localization', () => ({
  getLocales: jest.fn(() => [{ languageTag: 'en-US', regionCode: 'US', measurementSystem: 'us' }]),
}));

// An installed app on a phone where nobody was asked about notifications yet. Tests for Expo Go make
// `getExpoPushTokenAsync` throw, as it does there on Android.
jest.mock('expo-notifications', () => {
  const undecided = { granted: false, canAskAgain: true, status: 'undetermined' };
  const granted = { granted: true, canAskAgain: true, status: 'granted' };
  const subscribe = () => jest.fn(() => ({ remove: jest.fn() }));
  return {
    AndroidImportance: { DEFAULT: 5, HIGH: 6 },
    AndroidNotificationVisibility: { PUBLIC: 1, PRIVATE: 2, SECRET: 3 },
    getPermissionsAsync: jest.fn(async () => undecided),
    requestPermissionsAsync: jest.fn(async () => granted),
    setNotificationChannelAsync: jest.fn(async () => null),
    setNotificationHandler: jest.fn(),
    getExpoPushTokenAsync: jest.fn(async () => ({
      type: 'expo',
      data: 'ExponentPushToken[testtesttesttesttestte]',
    })),
    setAutoServerRegistrationEnabledAsync: jest.fn(async () => {}),
    unregisterForNotificationsAsync: jest.fn(async () => {}),
    dismissAllNotificationsAsync: jest.fn(async () => {}),
    getLastNotificationResponse: jest.fn(() => null),
    clearLastNotificationResponse: jest.fn(),
    addNotificationReceivedListener: subscribe(),
    addNotificationResponseReceivedListener: subscribe(),
    addPushTokenListener: subscribe(),
  };
});

// An Android phone with no widget on its home screen. What is drawn is the JSX given to `renderWidget`.
jest.mock('react-native-android-widget', () => ({
  FlexWidget: 'FlexWidget',
  SvgWidget: 'SvgWidget',
  getWidgetInfo: jest.fn(async () => []),
  requestWidgetUpdate: jest.fn(async () => {}),
  requestPinWidget: jest.fn(async () => true),
  registerWidgetTaskHandler: jest.fn(),
}));

jest.mock('expo-image-picker', () => {
  const picked = {
    canceled: false,
    assets: [{ uri: 'file:///mock/cache/picked.jpg', width: 4000, height: 3000 }],
  };
  return {
    launchCameraAsync: jest.fn(async () => picked),
    launchImageLibraryAsync: jest.fn(async () => picked),
    requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  };
});

// Saves a tiny JPEG that still carries EXIF, so a test can prove the app removes it. Its header says
// 1080 by 810, like a real shrunk picture.
jest.mock('expo-image-manipulator', () => {
  const EXIF = [0xff, 0xe1, 0x00, 0x0b, ...Buffer.from('Exif\0\0GPS')];
  const JFIF = [0xff, 0xe0, 0x00, 0x04, 0x01, 0x02];
  const SIZE = [0xff, 0xc0, 0x00, 0x0b, 0x08, 0x03, 0x2a, 0x04, 0x38, 0x01, 0x01, 0x11, 0x00];
  const SCAN = [0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0x00, 0x33, 0xff, 0xd9];
  let saved = 0;
  const saveAsync = jest.fn(async () => {
    const { File, Paths } = require('expo-file-system');
    const file = new File(Paths.cache, `manipulated-${(saved += 1)}.jpg`);
    file.create({ overwrite: true });
    file.write(new Uint8Array([0xff, 0xd8, ...JFIF, ...EXIF, ...SIZE, ...SCAN]));
    return { uri: file.uri, width: 1080, height: 810 };
  });
  const manipulate = jest.fn(() => {
    const context = {
      resize: jest.fn(() => context),
      renderAsync: jest.fn(async () => ({ width: 1080, height: 810, saveAsync })),
    };
    return context;
  });
  return { ImageManipulator: { manipulate }, SaveFormat: { JPEG: 'jpeg' } };
});
