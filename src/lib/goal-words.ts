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

const countWords = ({ done, total }: { done: number; total: number }) =>
  `${done} of ${total}`;

type Who = {
  /** Whose to-do it is. */
  isMine: boolean;
  partner: string | null;
};

/** The line under a to-do. While it is open, also which goal it is for: last, because it may be cut off. */
export function todoLine(todo: Todo, goal: Goal | null, { isMine, partner }: Who): string | null {
  const onlyYou = isMine && partner && !todo.shared && ONLY_YOU;
  if (todo.state === 'done') {
    const byThem = todo.checked_by === 'them' && partner ? `${partner} checked it` : 'checked off';
    const checked = todo.checked_by === 'me' ? 'you checked it' : byThem;
    return [checked, onlyYou].filter(Boolean).join(', ');
  }
  if (todo.state === 'waiting') {
    return isMine ? `waiting for ${partner}` : `${partner} says it's done`;
  }
  const forGoal = goal && `for ${goal.title}`;
  return [dayWords(todo.day), onlyYou, forGoal].filter(Boolean).join(', ') || null;
}

/** Beside the flag, where there is at least one to-do. */
export function flagLine(
  { done, total }: GoalsSide,
  isAnyWaiting: boolean,
  { isMine, partner }: Who
): string {
  if (isMine) {
    const left = total - done;
    return left === 0 ? 'The week is yours' : `${left} to go and the week is yours`;
  }
  if (done === 0) return `${partner} is ${isAnyWaiting ? 'on the way' : 'getting started'}`;
  if (done === total) return `${partner} did it all`;
  if (done * 2 === total) return `${partner} is halfway there`;
  return done * 2 < total ? `${partner} is on the way` : `${partner} is almost there`;
}

/** Under a goal in its list. */
export function goalLine(goal: Goal, isReached: boolean, { isMine, partner }: Who): string | null {
  const got = isMine ? 'you got there!' : `${partner} got there!`;
  const onlyYou = isMine && partner && !goal.shared && ONLY_YOU;
  return [isReached && got, onlyYou].filter(Boolean).join(', ') || null;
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
