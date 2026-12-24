import { call, isObject, isPath, isText, isTextOrNull, type Reply } from '@/lib/rpc';
import type {
  Day,
  Goal,
  GoalAction,
  Goals,
  GoalsSide,
  List,
  Suggestion,
  Todo,
  TodoAction,
} from '@/types/goals';

export type GoalsReply = Reply<Goals>;

export const getGoals = (): Promise<GoalsReply> => call('get_goals', isGoals);

export const addList = (id: string, name: string): Promise<GoalsReply> =>
  call('add_list', isGoals, { p_id: id, p_name: name });

export const editList = (id: string, name: string): Promise<GoalsReply> =>
  call('edit_list', isGoals, { p_id: id, p_name: name });

export const removeList = (id: string): Promise<GoalsReply> =>
  call('remove_list', isGoals, { p_id: id });

/** Shared only if `pairedAt` is when the current pair started, exactly as the status gave it. */
export const addGoal = (
  id: string,
  listId: string,
  title: string,
  pairedAt: string | null
): Promise<GoalsReply> =>
  call('add_list_goal', isGoals, {
    p_id: id,
    p_list_id: listId,
    p_title: title,
    p_paired_at: pairedAt,
  });

export const saveGoal = (id: string, title: string, listId: string): Promise<GoalsReply> =>
  call('save_goal', isGoals, { p_id: id, p_title: title, p_list_id: listId });

export const changeGoal = (
  id: string,
  action: GoalAction,
  pairedAt: string | null
): Promise<GoalsReply> =>
  call('change_goal', isGoals, { p_id: id, p_action: action, p_paired_at: pairedAt });

export type TodoWords = { words: string; day: Day | null };

export const addTodo = (
  id: string,
  goalId: string,
  { words, day }: TodoWords
): Promise<GoalsReply> =>
  call('add_todo', isGoals, { p_id: id, p_goal_id: goalId, p_words: words, p_day: day });

/** One without a goal, for "just this week". */
export const addWeekTodo = (
  id: string,
  { words, day }: TodoWords,
  pairedAt: string | null
): Promise<GoalsReply> =>
  call('add_week_todo', isGoals, { p_id: id, p_words: words, p_day: day, p_paired_at: pairedAt });

/** `goalId` is where it goes, and null is "just this week". */
export const saveTodo = (
  id: string,
  { words, day }: TodoWords,
  goalId: string | null
): Promise<GoalsReply> =>
  call('save_todo', isGoals, { p_id: id, p_words: words, p_day: day, p_goal_id: goalId });

export const removeTodo = (id: string): Promise<GoalsReply> =>
  call('remove_todo', isGoals, { p_id: id });

export const suggestTodo = (
  id: string,
  goalId: string,
  { words, day }: TodoWords
): Promise<GoalsReply> =>
  call('suggest_todo', isGoals, { p_id: id, p_goal_id: goalId, p_words: words, p_day: day });

export const suggestWeekTodo = (
  id: string,
  { words, day }: TodoWords,
  pairedAt: string | null
): Promise<GoalsReply> =>
  call('suggest_week_todo', isGoals, {
    p_id: id,
    p_words: words,
    p_day: day,
    p_paired_at: pairedAt,
  });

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
const isArrayOf = <Item>(value: unknown, isItem: (item: unknown) => item is Item): value is Item[] =>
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

function isSuggestion(value: unknown): value is Suggestion {
  return isObject(value) && [value.id, value.words].every(isText) && isDay(value.day);
}

function isGoal(value: unknown): value is Goal {
  return (
    isObject(value) &&
    [value.id, value.list_id, value.title].every(isText) &&
    [value.done, value.total].every(isCount) &&
    isFlag(value.shared) &&
    isArrayOf(value.todos, isTodo) &&
    isArrayOf(value.suggestions, isSuggestion)
  );
}

function isList(value: unknown): value is List {
  return isObject(value) && [value.id, value.name].every(isText);
}

function isSide(value: unknown): value is GoalsSide {
  return (
    isObject(value) &&
    [value.done, value.total].every(isCount) &&
    isArrayOf(value.lists, isList) &&
    isArrayOf(value.goals, isGoal) &&
    isArrayOf(value.reached, isGoal) &&
    isObject(value.loose) &&
    isArrayOf(value.loose.todos, isTodo) &&
    isArrayOf(value.loose.suggestions, isSuggestion)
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
