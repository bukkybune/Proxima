import { call, isObject, isPath, isText, isTextOrNull, type Reply } from '@/lib/rpc';
import type { Day, Goal, GoalAction, Goals, GoalsSide, Todo, TodoAction } from '@/types/goals';

export type GoalsReply = Reply<Goals>;

export const getGoals = (): Promise<GoalsReply> => call('get_goals', isGoals);

/** Shared only if `pairedAt` is when the current pair started, exactly as the status gave it. */
export const addGoal = (id: string, title: string, pairedAt: string | null): Promise<GoalsReply> =>
  call('add_goal', isGoals, { p_id: id, p_title: title, p_paired_at: pairedAt });

export const editGoal = (id: string, title: string): Promise<GoalsReply> =>
  call('edit_goal', isGoals, { p_id: id, p_title: title });

export const changeGoal = (
  id: string,
  action: GoalAction,
  pairedAt: string | null
): Promise<GoalsReply> =>
  call('change_goal', isGoals, { p_id: id, p_action: action, p_paired_at: pairedAt });

export const addTodo = (
  id: string,
  goalId: string,
  words: string,
  day: Day | null
): Promise<GoalsReply> =>
  call('add_todo', isGoals, { p_id: id, p_goal_id: goalId, p_words: words, p_day: day });

export const editTodo = (id: string, words: string, day: Day | null): Promise<GoalsReply> =>
  call('edit_todo', isGoals, { p_id: id, p_words: words, p_day: day });

export const removeTodo = (id: string): Promise<GoalsReply> =>
  call('remove_todo', isGoals, { p_id: id });

export const suggestTodo = (
  id: string,
  goalId: string,
  words: string,
  day: Day | null
): Promise<GoalsReply> =>
  call('suggest_todo', isGoals, { p_id: id, p_goal_id: goalId, p_words: words, p_day: day });

export const answerSuggestion = (id: string, add: boolean): Promise<GoalsReply> =>
  call('answer_suggestion', isGoals, { p_id: id, p_add: add });

export const startProof = (todoId: string): Promise<Reply<{ path: string }>> =>
  call('start_proof', isPath, { p_todo_id: todoId });

/** `seen` is the `said_at` on the screen, so nobody checks off something they never saw. */
export const moveTodo = (
  id: string,
  action: TodoAction,
  seen: string | null,
  proofPath: string | null
): Promise<GoalsReply> =>
  call('move_todo', isGoals, {
    p_id: id,
    p_action: action,
    p_seen: seen,
    p_proof_path: proofPath,
  });

const isCount = (value: unknown) => typeof value === 'number';
const isFlag = (value: unknown) => typeof value === 'boolean';
const isDay = (value: unknown): value is Day | null =>
  value === null || [1, 2, 3, 4, 5, 6, 7].includes(value as number);
const isList = <Item>(value: unknown, isItem: (item: unknown) => item is Item): value is Item[] =>
  Array.isArray(value) && value.every(isItem);

function isTodo(value: unknown): value is Todo {
  return (
    isObject(value) &&
    [value.id, value.words].every(isText) &&
    [value.said_at, value.proof].every(isTextOrNull) &&
    ['open', 'waiting', 'done'].includes(value.state as string) &&
    [null, 'me', 'them'].includes(value.checked_by as string | null) &&
    isFlag(value.shared) &&
    isDay(value.day)
  );
}

function isSuggestion(value: unknown): value is Goal['suggestions'][number] {
  return isObject(value) && [value.id, value.words].every(isText) && isDay(value.day);
}

function isGoal(value: unknown): value is Goal {
  return (
    isObject(value) &&
    [value.id, value.title].every(isText) &&
    [value.done, value.total].every(isCount) &&
    isFlag(value.shared) &&
    isList(value.todos, isTodo) &&
    isList(value.suggestions, isSuggestion)
  );
}

function isSide(value: unknown): value is GoalsSide {
  return (
    isObject(value) && [value.done, value.total].every(isCount) && isList(value.goals, isGoal)
  );
}

function isGoals(value: unknown): value is Goals {
  return (
    isObject(value) &&
    isText(value.version) &&
    isSide(value.mine) &&
    (value.theirs === null || isSide(value.theirs))
  );
}
