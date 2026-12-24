import type { Day, Goal, GoalsSide, Todo } from '@/types/goals';

// What Goals says. Kind, and never about being late.

export const DAYS: { day: Day; name: string; short: string }[] = [
  { day: 1, name: 'Monday', short: 'Mon' },
  { day: 2, name: 'Tuesday', short: 'Tue' },
  { day: 3, name: 'Wednesday', short: 'Wed' },
  { day: 4, name: 'Thursday', short: 'Thu' },
  { day: 5, name: 'Friday', short: 'Fri' },
  { day: 6, name: 'Saturday', short: 'Sat' },
  { day: 7, name: 'Sunday', short: 'Sun' },
];

export const ONLY_YOU = 'only you see this';
export const NO_TODOS = 'no to-dos this week';

export function dayWords(day: Day | null): string | null {
  const found = DAYS.find((one) => one.day === day);
  return found ? `by ${found.name}` : null;
}

export const countWords = ({ done, total }: { done: number; total: number }) =>
  `${done} of ${total}`;

type Who = {
  /** Whose to-do it is. */
  isMine: boolean;
  partner: string | null;
};

/** The line under a to-do. Without a goal it is for "just this week". */
export function todoLine(todo: Todo, goal: Goal | null, { isMine, partner }: Who): string | null {
  // In a goal that is not shown, the goal itself says so.
  const isNews = goal ? goal.shared : partner !== null;
  const onlyYou = isMine && !todo.shared && isNews && ONLY_YOU;
  if (todo.state === 'done') {
    const byThem = todo.checked_by === 'them' && partner ? `${partner} checked it` : 'checked off';
    const checked = todo.checked_by === 'me' ? 'you checked it' : byThem;
    return [checked, onlyYou].filter(Boolean).join(', ');
  }
  if (todo.state === 'waiting') {
    return isMine ? `waiting for ${partner}` : `${partner} says it's done`;
  }
  return [dayWords(todo.day), onlyYou].filter(Boolean).join(', ') || null;
}

/** Beside the flag. */
export function flagLine(
  { done, total, todos }: Pick<Goal, 'done' | 'total' | 'todos'>,
  { isMine, partner }: Who,
  isReached = false
): string {
  if (isReached && total === 0) return 'All put away';
  if (isMine) {
    if (total === 0) return 'Add a small to-do for this week';
    const left = total - done;
    return left === 0 ? 'The week is yours' : `${left} to go and the week is yours`;
  }
  if (total === 0) return 'Nothing here this week';
  const isWaiting = todos.some(({ state }) => state === 'waiting');
  if (done === 0) return `${partner} is ${isWaiting ? 'on the way' : 'getting started'}`;
  if (done === total) return `${partner} did it all`;
  if (done * 2 === total) return `${partner} is halfway there`;
  return done * 2 < total ? `${partner} is on the way` : `${partner} is almost there`;
}

/** Under a goal in its list. */
export function goalLine(goal: Goal, isReached: boolean, { isMine, partner }: Who): string {
  const got = isMine ? 'you got there!' : `${partner} got there!`;
  const count = goal.total > 0 ? `${countWords(goal)} this week` : NO_TODOS;
  const onlyYou = isMine && partner && !goal.shared && ONLY_YOU;
  return [isReached ? got : count, onlyYou].filter(Boolean).join(', ');
}

/** Home's row. With no to-do this week on either side, it is what this person can add. */
export function weekWords(
  mine: GoalsSide,
  theirs: GoalsSide | null,
  partner: string | null
): string {
  const next = 'Add a to-do';
  if (!theirs) return mine.total > 0 ? countWords(mine) : next;
  const sides = [
    mine.total > 0 && `You ${countWords(mine)}`,
    theirs.total > 0 && `${partner} ${countWords(theirs)}`,
  ];
  return sides.filter(Boolean).join(', ') || next;
}

/** The one of theirs that has waited longest for this person's answer. */
export function longestWaiting(theirs: GoalsSide | null): Todo | null {
  const waiting = [theirs?.loose, ...(theirs?.goals ?? [])]
    .flatMap((place) => place?.todos ?? [])
    .filter(({ state }) => state === 'waiting');
  const saidAt = (todo: Todo) => Date.parse(todo.said_at ?? '');
  return waiting.sort((a, b) => saidAt(a) - saidAt(b))[0] ?? null;
}
