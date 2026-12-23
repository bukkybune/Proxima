import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';

import { useGoals } from '@/state/goals';
import { ERROR_MESSAGES } from '@/types/pairing';

/**
 * Closes this screen when what it is about is no longer there, and lets Goals say why. No reason means
 * it is as the person wanted it. Returns a way to take it away on purpose, such as by removing it.
 */
export function useStillThere(isThere: boolean, reason: 'gone' | 'changed' | null = 'gone') {
  const router = useRouter();
  const { goals, setNote } = useGoals();
  const isOnPurpose = useRef(false);
  const isLoaded = goals !== null;

  useEffect(() => {
    if (!isLoaded || isThere || isOnPurpose.current) return;
    isOnPurpose.current = true;
    if (reason) setNote(ERROR_MESSAGES[reason]);
    router.dismissTo('/goals');
  }, [isLoaded, isThere, reason, router, setNote]);

  /** `change` gives an error, or null when it worked. Then the screen closes itself. */
  return useCallback(async <Result,>(change: () => Promise<Result | null>) => {
    isOnPurpose.current = true;
    const failure = await change();
    if (failure !== null) isOnPurpose.current = false;
    return failure;
  }, []);
}
