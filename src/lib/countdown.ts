import { dayNumber } from '@/lib/dates';
import type { Countdown, HomeExtras } from '@/types/home';
import { COUNTDOWN_FIRST_DAYS, type Since } from '@/types/more';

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

const daysWords = (days: number) => (days === 1 ? '1 day' : `${days.toLocaleString('en-US')} days`);

/** By this phone's own day. The other person's can be a day ahead, so never below nothing. */
export function sinceWords(since: Since | null, today: string): CountdownWords | null {
  if (!since) return null;
  const { words, day } = since;
  const passed = Math.max(0, dayNumber(today) - dayNumber(day));
  if (passed === 0) return { big: 'today!', small: words, said: `Today, ${words}`, isToday: true };
  const big = daysWords(passed);
  const small = `since ${words}`;
  return { big, small, said: `${big} ${small}`, isToday: false };
}

export type Slip = { words: CountdownWords; page: '/countdown' | '/together' };

/** There is one paper on Home. The countdown has it in its last days, or if there is nothing else. */
export function slipOf(home: Pick<HomeExtras, 'countdown' | 'since'> | null, today: string): Slip | null {
  const countdown = countdownWords(home?.countdown ?? null, today);
  const since = sinceWords(home?.since ?? null, today);
  const isNear =
    countdown && dayNumber(home!.countdown!.day) - dayNumber(today) <= COUNTDOWN_FIRST_DAYS;
  if (countdown && (isNear || !since)) return { words: countdown, page: '/countdown' };
  return since && { words: since, page: '/together' };
}
