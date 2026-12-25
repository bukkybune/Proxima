import { dayNumber } from '@/lib/dates';
import type { Countdown } from '@/types/home';

export type CountdownWords = {
  /** "12 days", or "today!". */
  big: string;
  small: string;
  said: string;
  isToday: boolean;
};

/** By this phone's own day. Null once that day is over. */
export function countdownWords(countdown: Countdown | null, today: string): CountdownWords | null {
  if (!countdown) return null;
  const { words, day } = countdown;
  const left = dayNumber(day) - dayNumber(today);
  if (left < 0) return null;
  if (left === 0) return { big: 'today!', small: words, said: `Today, ${words}`, isToday: true };
  const big = left === 1 ? '1 day' : `${left} days`;
  const small = `till ${words}`;
  return { big, small, said: `${big} ${small}`, isToday: false };
}
