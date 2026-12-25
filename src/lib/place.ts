import {
  Accuracy,
  getCurrentPositionAsync,
  getForegroundPermissionsAsync,
  getLastKnownPositionAsync,
  requestForegroundPermissionsAsync,
} from 'expo-location';

import type { Reply } from '@/lib/rpc';
import { PLACE_STEPS } from '@/types/home';

/**
 * A place in whole steps of 0.05 degrees, about 5.5 km. This is the most exact that a place ever is
 * outside this file. Never log one, and never put one in a file or an error.
 */
export type Square = { north: number; east: number };

// Adding 0 turns -0 into 0.
const stepsOf = (degrees: number) => Math.round(degrees * PLACE_STEPS) + 0;

export const squareOf = (latitude: number, longitude: number): Square => ({
  north: stepsOf(latitude),
  east: stepsOf(longitude),
});

export const isSameSquare = (a: Square, b: Square): boolean =>
  a.north === b.north && a.east === b.east;

const FRESH_MS = 10 * 60_000;
const GIVE_UP_MS = 15_000;

/** `mayAsk` only right after a tap on "Use my location". Otherwise the phone shows nothing at all. */
export async function findSquare(mayAsk: boolean): Promise<Reply<Square>> {
  try {
    const { granted } = await (mayAsk
      ? requestForegroundPermissionsAsync()
      : getForegroundPermissionsAsync());
    if (!granted) return { ok: false, error: 'location_not_allowed' };
    const position = (await lastKnown()) ?? (await inTime(currentPosition(mayAsk)));
    if (!position) return { ok: false, error: 'location_unavailable' };
    return { ok: true, data: squareOf(position.coords.latitude, position.coords.longitude) };
  } catch {
    // Without the reason, which could say where.
    return { ok: false, error: 'location_unavailable' };
  }
}

const lastKnown = () => getLastKnownPositionAsync({ maxAge: FRESH_MS }).catch(() => null);

const currentPosition = (mayAsk: boolean) =>
  getCurrentPositionAsync({
    accuracy: Accuracy.Low,
    // Android has a question of its own, about better accuracy.
    mayShowUserSettingsDialog: mayAsk,
  });

/** Null when it takes too long. */
async function inTime<Result>(work: Promise<Result>): Promise<Result | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), GIVE_UP_MS);
  });
  // It may still fail when nobody waits for it any more.
  work.catch(() => {});
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}
