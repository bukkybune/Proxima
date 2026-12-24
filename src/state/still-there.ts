import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useGoals } from '@/state/goals';
import { ERROR_MESSAGES, type ErrorCode } from '@/types/pairing';

type Reason = 'gone' | 'changed';
/** What a change leads to when it works. */
type Outcome = { reason: Reason };

/** After these the change may have worked, and only its reply was lost. */
const MAY_HAVE_WORKED: ErrorCode[] = ['network', 'unexpected'];

/**
 * Closes this screen when what it is about is no longer there, and lets Goals say why. No reason means
 * it is as the person wanted it. Returns a way to change it on purpose, such as by removing it.
 */
export function useStillThere(isThere: boolean, reason: Reason | null = 'gone') {
  const router = useRouter();
  const { goals, setNote } = useGoals();
  const [isChanging, setIsChanging] = useState(false);
  const hasClosed = useRef(false);
  /** A change of this person's own that may have worked without a reply. */
  const own = useRef<Outcome | null>(null);
  const isLoaded = goals !== null;

  useEffect(() => {
    if (!isLoaded || isThere || isChanging || hasClosed.current) return;
    hasClosed.current = true;
    const isOwn = reason !== null && own.current?.reason === reason;
    if (reason && !isOwn) setNote(ERROR_MESSAGES[reason], true);
    // As they wanted it, so it closes like any other time, unless what is behind it went too.
    if ((reason === null || (isOwn && reason === 'changed')) && router.canGoBack()) router.back();
    else router.dismissTo('/goals');
  }, [isChanging, isLoaded, isThere, reason, router, setNote]);

  /** `change` gives an error, or null when it worked. Then the screen closes itself. */
  return useCallback(async (change: () => Promise<ErrorCode | null>, outcome?: Outcome) => {
    setIsChanging(true);
    const failure = await change().catch((): ErrorCode => 'unexpected');
    if (failure !== null) {
      if (outcome && MAY_HAVE_WORKED.includes(failure)) own.current = outcome;
      // What happened meanwhile counts again.
      setIsChanging(false);
    }
    return failure;
  }, []);
}
