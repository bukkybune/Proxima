import { useRouter } from 'expo-router';

import type { TrailRow } from '@/components/trail';
import { todoLine } from '@/lib/goal-words';
import type { useGoalActions } from '@/state/goal-actions';
import { useGoals } from '@/state/goals';
import { useSharing } from '@/state/sharing';
import type { Goal, Todo } from '@/types/goals';

type Who = { isMine: boolean; partner: string | null };

/** What each to-do says, and what can be done with it: see the table in goals.md, section 6. */
export type TodoRow = TrailRow & {
  /** What a tap on the heart does, where the heart is the button. */
  heart?: { label: string; onPress: () => void };
};

export function useTodoRows(who: Who, act: ReturnType<typeof useGoalActions>['act']) {
  const router = useRouter();
  const { store } = useGoals();
  const { findProof } = useSharing();
  const { isMine } = who;

  /** `goal` is null for "just this week". Nothing can be changed under a reached goal. */
  return (todo: Todo, goal: Goal | null, isReached = false): TodoRow => {
    const { id, words, state, shared, proof } = todo;
    const isOpen = state === 'open';
    const go = (pathname: '/edit-todo' | '/todo' | '/did-it') => () =>
      router.navigate({ pathname, params: { id } });
    const move = (action: 'check_off' | 'undo') => () => act(() => store.move(todo, action));

    let button: TrailRow['button'];
    let heart: TodoRow['heart'];
    if (state === 'waiting') {
      heart = { label: `Look at: ${words}`, onPress: go('/todo') };
      if (!isMine) button = { title: 'Check off', isMain: true, onPress: move('check_off') };
    } else if (isOpen && isMine) {
      button = shared
        ? { title: 'I did it', onPress: go('/did-it') }
        : { title: 'Done', onPress: move('check_off') };
      heart = { label: `${button.title}: ${words}`, onPress: button.onPress };
    }
    const onUndo =
      state === 'done' && todo.checked_by === 'me' && !isReached ? move('undo') : undefined;
    if (onUndo) heart = { label: `Undo: ${words}`, onPress: onUndo };

    // Null is a file that was refused, which counts as no picture.
    const uri = !isMine && state === 'waiting' && proof ? findProof(proof) : null;
    return {
      todo,
      line: todoLine(todo, goal, who),
      button,
      heart,
      onUndo,
      onOpen: isMine || !isOpen ? go(isMine && isOpen ? '/edit-todo' : '/todo') : undefined,
      proof: uri === null ? undefined : { uri },
    };
  };
}
