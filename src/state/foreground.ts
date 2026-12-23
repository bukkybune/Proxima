import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/** Android can report no state at all just after launch, when the app is in fact open. */
export function isForeground(): boolean {
  return AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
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
