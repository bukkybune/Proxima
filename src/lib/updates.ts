import { isRunningInExpoGo } from 'expo';
import { Platform } from 'react-native';

import { inTime } from '@/lib/in-time';

const CHECK_MS = 15_000;
const DOWNLOAD_MS = 60_000;

/** Loaded late, because something has already gone wrong when it is needed. Null where it can do nothing. */
function load(): typeof import('expo-updates') | null {
  if (Platform.OS === 'web' || isRunningInExpoGo()) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const updates: typeof import('expo-updates') = require('expo-updates');
    return updates.isEnabled ? updates : null;
  } catch {
    return null;
  }
}

export const canRestart = (): boolean => load() !== null;

/** With the newest version, if there is one and it gets here in time. False if it did not start again. */
export async function updateAndRestart(): Promise<boolean> {
  const updates = load();
  if (!updates) return false;
  try {
    const found = await inTime(updates.checkForUpdateAsync(), CHECK_MS);
    if (found?.isAvailable) await inTime(updates.fetchUpdateAsync(), DOWNLOAD_MS);
  } catch {
    // Starting again can help without one too.
  }
  try {
    await updates.reloadAsync();
    return true;
  } catch {
    return false;
  }
}
