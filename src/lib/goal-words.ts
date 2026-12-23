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

/** The line under a to-do. */
export function todoLine(todo: Todo, goal: Goal, { isMine, partner }: Who): string | null {
  if (todo.state === 'done') {
    if (todo.checked_by === 'me') return 'you checked it';
    return todo.checked_by === 'them' && partner ? `${partner} checked it` : 'checked off';
  }
  if (todo.state === 'waiting') {
    return isMine ? `waiting for ${partner}` : `${partner} says it's done`;
  }
  const isPrivate = isMine && !todo.shared && goal.shared;
  return [dayWords(todo.day), isPrivate && ONLY_YOU].filter(Boolean).join(', ') || null;
}

/** Beside the flag. */
export function flagLine({ done, total }: Goal, { isMine, partner }: Who): string {
  if (isMine) {
    if (total === 0) return 'Add a small to-do for this week';
    const left = total - done;
    return left === 0 ? 'The week is yours' : `${left} to go and the week is yours`;
  }
  if (total === 0) return 'Nothing here this week';
  if (done === 0) return `${partner} is getting started`;
  if (done === total) return `${partner} did it all`;
  if (done * 2 === total) return `${partner} is halfway there`;
  return done * 2 < total ? `${partner} is on the way` : `${partner} is almost there`;
}

/** Home's row. Null when neither has a to-do this week. */
export function weekWords(
  mine: GoalsSide,
  theirs: GoalsSide | null,
  partner: string | null
): string | null {
  if (!theirs) return mine.total > 0 ? countWords(mine) : null;
  const sides = [
    mine.total > 0 && `You ${countWords(mine)}`,
    theirs.total > 0 && `${partner} ${countWords(theirs)}`,
  ];
  return sides.filter(Boolean).join(', ') || null;
}

/** The one of theirs that has waited longest for this person's answer. */
export function longestWaiting(theirs: GoalsSide | null): Todo | null {
  const waiting = (theirs?.goals ?? [])
    .flatMap(({ todos }) => todos)
    .filter(({ state }) => state === 'waiting');
  const saidAt = (todo: Todo) => Date.parse(todo.said_at ?? '');
  return waiting.sort((a, b) => saidAt(a) - saidAt(b))[0] ?? null;
}
