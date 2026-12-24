import { useFocusEffect, useIsFocused, useRouter } from 'expo-router';
import { useCallback, useEffect } from 'react';

import { useGoals } from '@/state/goals';
import { usePassingError } from '@/state/message';
import { useAction } from '@/state/use-action';
import { useVisit } from '@/state/visit';
import { ERROR_MESSAGES, type ErrorCode } from '@/types/pairing';

/** What the pages of Goals have in common: one change at a time, and a message about the last one. */
export function useGoalActions(isGoals = false) {
  const { note, setNote, clearNote } = useGoals();
  const { busy, run } = useAction();
  const [error, setError] = usePassingError();
  const visit = useVisit();
  useFocusEffect(useCallback(() => () => clearNote(isGoals), [clearNote, isGoals]));

  /** What comes after is only for someone who is still looking. */
  function act(change: () => Promise<ErrorCode | null>, onDone?: () => void) {
    setNote(null);
    setError(null);
    const isHere = visit();
    void run(async () => {
      const failure = await change();
      if (!isHere()) return null;
      setError(failure);
      if (!failure) onDone?.();
      return null;
    });
  }

  const isMine = note && (isGoals || !note.isForGoals);
  return { act, busy, error, note: isMine ? note.text : null };
}

/** Closes a list or a goal that is no longer there, and lets Goals say so. */
export function useGone(isThere: boolean) {
  const router = useRouter();
  const { goals, setNote } = useGoals();
  // A form on top of it closes itself, and knows better why.
  const isFocused = useIsFocused();
  const isGone = goals !== null && !isThere && isFocused;
  useEffect(() => {
    if (!isGone) return;
    setNote(ERROR_MESSAGES.gone, true);
    router.dismissTo('/goals');
  }, [isGone, router, setNote]);
}
