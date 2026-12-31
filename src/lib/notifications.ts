import Constants from 'expo-constants';
import { isRunningInExpoGo } from 'expo';
import { Platform } from 'react-native';

import { colors } from '@/components/theme';
import { inTime } from '@/lib/in-time';
import { CHANNELS } from '@/types/nudges';

// The only file that knows expo-notifications. In Expo Go merely loading it warns or throws, so it is
// loaded late, and only where notifications can work.

const load = () => import('expo-notifications');

const projectId = (): string | null => {
  const id: unknown = Constants.expoConfig?.extra?.eas?.projectId;
  return typeof id === 'string' && id ? id : null;
};

/** False in Expo Go, on the web and before the app is connected to its project. Then nothing here may be called. */
export const areNotificationsAvailable = (): boolean =>
  Platform.OS !== 'web' && !isRunningInExpoGo() && projectId() !== null;

export type Permission = {
  isGranted: boolean;
  /** The phone does not show its question any more. */
  isBlocked: boolean;
};

/** `mayAsk` only right after a tap on "Turn on" or the switch. */
export async function getPermission(mayAsk: boolean): Promise<Permission> {
  const notifications = await load();
  // Android shows its question only once there is a channel.
  if (mayAsk) await makeChannels();
  const { granted, canAskAgain } = await (mayAsk
    ? notifications.requestPermissionsAsync()
    : notifications.getPermissionsAsync());
  return { isGranted: granted, isBlocked: !granted && !canAskAgain };
}

async function makeChannels() {
  const { AndroidImportance, setNotificationChannelAsync } = await load();
  const importance = { nudges: AndroidImportance.HIGH, news: AndroidImportance.DEFAULT };
  for (const id of ['nudges', 'news'] as const) {
    await setNotificationChannelAsync(id, {
      name: CHANNELS[id],
      importance: importance[id],
      lightColor: colors.onion,
    });
  }
}

/** What the phone itself is called by Google or Apple. Only handed back to `getToken`. */
export type DeviceToken = Parameters<
  Parameters<typeof import('expo-notifications').addPushTokenListener>[0]
>[0];

const GIVE_UP_MS = 15_000;

/**
 * Whoever has this can send to this phone. Never log it, show it or put it in an error. Null when
 * there is no connection, or no answer in time.
 */
export async function getToken(devicePushToken?: DeviceToken): Promise<string | null> {
  try {
    const { getExpoPushTokenAsync } = await load();
    const token = await inTime(
      getExpoPushTokenAsync({ projectId: projectId() ?? undefined, devicePushToken }),
      GIVE_UP_MS
    );
    return token?.data ?? null;
  } catch {
    return null;
  }
}

/** After this the phone gets nothing more, whatever anyone still has. False without a connection. */
export async function dropToken(): Promise<boolean> {
  try {
    const { setAutoServerRegistrationEnabledAsync, unregisterForNotificationsAsync } = await load();
    // Without this, Expo quietly makes the old token work again.
    await setAutoServerRegistrationEnabledAsync(false);
    const isDone = unregisterForNotificationsAsync().then(() => true);
    return (await inTime(isDone, GIVE_UP_MS)) ?? false;
  } catch {
    return false;
  }
}

export async function clearTray(): Promise<void> {
  try {
    await (await load()).dismissAllNotificationsAsync();
  } catch {
    // They can still be swiped away.
  }
}

type Listeners = {
  /** One came while the app was open. It is not shown. */
  onArrive: () => void;
  /** `to` is whatever was sent along. Never treat it as a link. */
  onTap: (to: unknown) => void;
  onNewDeviceToken: (token: DeviceToken) => void;
};

const NOTHING = {
  shouldShowBanner: false,
  shouldShowList: false,
  shouldPlaySound: false,
  shouldSetBadge: false,
};

/** Gives a way to stop. */
export function listen({ onArrive, onTap, onNewDeviceToken }: Listeners): () => void {
  let isStopped = false;
  let subscriptions: { remove: () => void }[] = [];
  /** The phone can tell about the same tap twice: as the one that opened the app, and as a new one. */
  let lastTap: string | null = null;

  async function start() {
    const notifications = await load();
    if (isStopped) return;
    type Response = NonNullable<ReturnType<typeof notifications.getLastNotificationResponse>>;
    const tap = ({ notification }: Response) => {
      const { identifier, content } = notification.request;
      // Or the next launch would open it again.
      notifications.clearLastNotificationResponse();
      if (identifier === lastTap) return;
      lastTap = identifier;
      onTap(content.data?.to);
    };
    notifications.setNotificationHandler({ handleNotification: async () => NOTHING });
    subscriptions = [
      notifications.addNotificationReceivedListener(onArrive),
      notifications.addNotificationResponseReceivedListener(tap),
      notifications.addPushTokenListener(onNewDeviceToken),
    ];
    const opener = notifications.getLastNotificationResponse();
    if (opener) tap(opener);
  }

  start().catch(() => {});
  return () => {
    isStopped = true;
    subscriptions.forEach((subscription) => subscription.remove());
  };
}
