import { useFocusEffect } from 'expo-router';
import { useCallback, useRef } from 'react';

/**
 * For what happens after a slow answer. Call the result when the person taps; it gives a question to
 * ask afterwards: are they still looking at this screen, without having been anywhere else since?
 */
export function useVisit() {
  const count = useRef(0);
  useFocusEffect(
    useCallback(
      () => () => {
        count.current += 1;
      },
      []
    )
  );
  return useCallback(() => {
    const started = count.current;
    return () => count.current === started;
  }, []);
}
