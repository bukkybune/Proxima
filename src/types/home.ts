// Shared contract types for the small things on Home. Owned by the architect: see docs/home-extras.md.

import type { Since } from './more';

export type HomeErrorCode = 'place_invalid' | 'place_limit' | 'countdown_too_long';

export type Countdown = {
  /** As typed, read after "till". The same for both people. */
  words: string;
  /** `2027-02-14`. Each phone counts by its own day, and stops showing it when that day is over. */
  day: string;
  /** Sent back unchanged as `p_seen` to change or remove it. */
  changed_at: string;
};

/** In the status, as `pair.home`. */
export type HomeExtras = {
  /** The caller's own, as last saved. The other person's is never sent. */
  time_zone: string | null;
  /** The caller has saved a place in this pair. */
  has_place: boolean;
  /** In steps: 0 under 6 km. null unless both have a place. The same number for both people. */
  distance_km: number | null;
  both_up: boolean;
  countdown: Countdown | null;
  since: Since | null;
};

/** For a countdown's words, counted as `[...text].length`. */
export const MAX_COUNTDOWN_LENGTH = 24;

/** Places are rounded to this many steps in a degree, on the phone and again in the database. */
export const PLACE_STEPS = 20;
