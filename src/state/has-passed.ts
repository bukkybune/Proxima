import { useCallback, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

/** A phone cannot wait longer than this in one go. */
const LONGEST_WAIT_MS = 86_400_000;

/** Turns true by itself when that moment comes. Timers stop while the app is away, so also then. */
export function useHasPassed(moment: number | null): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const wait = () => {
        clearTimeout(timer);
        if (moment === null) return;
        const left = moment - Date.now();
        if (left > 0) timer = setTimeout(look, Math.min(left, LONGEST_WAIT_MS));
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
    },
    [moment]
  );
  return useSyncExternalStore(subscribe, () => moment !== null && Date.now() >= moment);
}
