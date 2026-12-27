import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { dayOf, msToMidnight } from '@/lib/dates';

/** Looks again at midnight, and when the app comes back, because timers stop while it is away. */
function subscribe(onChange: () => void) {
  let timer: ReturnType<typeof setTimeout>;
  const wait = () => {
    clearTimeout(timer);
    // Just past it, because a timer may be a little early.
    timer = setTimeout(look, msToMidnight() + 1_000);
  };
  const look = () => {
    wait();
    onChange();
  };
  wait();
  const subscription = AppState.addEventListener('change', look);
  return () => {
    clearTimeout(timer);
    subscription.remove();
  };
}

/** The phone's own day, as `2026-12-24`. */
export const useToday = () => useSyncExternalStore(subscribe, () => dayOf());
