import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/** Android can report no state at all just after launch, when the app is in fact open. */
export function isForeground(): boolean {
  return AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
}

const SOON_MS = 2_000;

/** Waits a moment for the app to be back, such as after a question from the phone. */
export function isForegroundSoon(): Promise<boolean> {
  if (isForeground()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      subscription.remove();
      resolve(isForeground());
    };
    const timer = setTimeout(finish, SOON_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') finish();
    });
  });
}

export function useForeground(): boolean {
  const [foreground, setForeground] = useState(isForeground);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) =>
      setForeground(state === 'active')
    );
    return () => subscription.remove();
  }, []);
  return foreground;
}
