// Shared contract types for goals and to-dos. Owned by the architect: see docs/goals.md.

export type GoalErrorCode =
  | 'gone'
  | 'changed'
  | 'text_missing'
  | 'text_too_long'
  | 'too_many_goals'
  | 'too_many_todos'
  | 'too_many_suggestions';

/** Monday is 1 and Sunday is 7. It means that day of whichever week the to-do is in. */
export type Day = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** Field names match the JSON the database returns, so nothing has to be renamed. */
export type Todo = {
  id: string;
  words: string;
  day: Day | null;
  /** `waiting`: its owner said "I did it", and the other person has not answered. */
  state: 'open' | 'waiting' | 'done';
  /** The other person sees it and checks it off. If false, its owner checks it off alone. */
  shared: boolean;
  /** Only while waiting. Sent back unchanged with `check_off` and `not_yet`. */
  said_at: string | null;
  /** Seen from the person asking. null when not done, or checked by someone no longer paired. */
  checked_by: 'me' | 'them' | null;
  /** The file's name in the pictures bucket. */
  proof: string | null;
};

export type Suggestion = { id: string; words: string; day: Day | null };

export type Goal = {
  id: string;
  title: string;
  /** The other person sees it. Always false while solo. */
  shared: boolean;
  done: number;
  total: number;
  /** In the order to draw them: done, waiting, open. */
  todos: Todo[];
  /** Waiting for the goal's owner to answer. Always empty on the other person's goals. */
  suggestions: Suggestion[];
};

/** `done` and `total` are for this week, over all goals, also one finished this week. */
export type GoalsSide = { done: number; total: number; goals: Goal[] };

export type Goals = {
  /** Compare with `goals_version` in the status: different means these are out of date. */
  version: string;
  mine: GoalsSide;
  /** null while solo. */
  theirs: GoalsSide | null;
};

/** What every goal function returns except start_proof, which returns StartProofResult. */
export type GoalsResult =
  | { ok: true; data: Goals }
  | {
      ok: false;
      error: GoalErrorCode | 'not_signed_in' | 'daily_limit' | 'picture_not_uploaded';
    };

export type StartProofResult =
  | { ok: true; data: { path: string } }
  | { ok: false; error: 'not_signed_in' | 'gone' | 'changed' | 'daily_limit' | 'storage_full' };

export type GoalAction = 'show' | 'finish' | 'remove';
export type TodoAction = 'did_it' | 'take_back' | 'check_off' | 'not_yet' | 'undo';

/** For a goal's title and a to-do's words, counted as `[...text].length`. */
export const MAX_GOAL_TEXT_LENGTH = 60;
