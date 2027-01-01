import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

import { isGoals } from '@/lib/goals';
import { GoalsStore } from '@/state/goals-store';
import { usePairingStatus } from '@/state/pairing-status';
import { useSession } from '@/state/session';
import type { Goal, Goals, GoalsSide, List, Todo } from '@/types/goals';
import type { ErrorCode } from '@/types/pairing';

export type Side = 'me' | 'them';
/** What a screen says once, after another one closed. */
type Note = {
  text: string;
  /** For Goals itself: a screen inside it that is about to close must not take it away. */
  isForGoals: boolean;
};

type GoalsValue = {
  /** `theirs` is only ever about the person they are paired with now. */
  goals: Goals | null;
  loadError: ErrorCode | null;
  /** Something is not known yet, and is worth asking for again. */
  isWaiting: boolean;
  store: GoalsStore;
  /** What Goals shows. Kept while the app is open. */
  side: Side;
  setSide: (side: Side) => void;
  note: Note | null;
  setNote: (text: string | null, isForGoals?: boolean) => void;
  /** When a screen that shows it goes out of view. */
  clearNote: (isGoals: boolean) => void;
};

type View = { pairedAt: string | null; side: Side; note: Note | null };

const FIRST_VIEW: View = { pairedAt: null, side: 'me', note: null };

const GoalsContext = createContext<GoalsValue | null>(null);

export function GoalsProvider({ children }: { children: ReactNode }) {
  const { session, signOut } = useSession();
  const { status, isKept, seen, store: pairingStore } = usePairingStatus();
  const userId = session.phase === 'signedIn' ? session.userId : null;

  // Rebuilt when the person changes, which is what clears the last person's goals.
  const [current, setCurrent] = useState(() => ({ userId, store: new GoalsStore() }));
  const [view, setView] = useState(FIRST_VIEW);
  if (current.userId !== userId) {
    setCurrent({ userId, store: new GoalsStore() });
    setView(FIRST_VIEW);
  }
  const { store } = current;
  const pairedAt = status?.pair?.paired_at ?? null;
  // Another pair, or none: nothing they chose while looking at the last person's goals stays.
  if (view.pairedAt !== pairedAt) setView((now) => ({ ...FIRST_VIEW, pairedAt, note: now.note }));

  const latest = useRef({ signOut, pairingStore });
  useEffect(() => {
    latest.current = { signOut, pairingStore };
  }, [pairingStore, signOut]);

  useEffect(() => {
    if (!userId) return;
    return store.start({
      onSessionEnded: () => void latest.current.signOut('not_signed_in'),
      onUncertain: () => void latest.current.pairingStore.load(),
    });
  }, [store, userId]);

  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);

  useEffect(() => {
    if (!status) return;
    const pair = status.pair?.paired_at ?? null;
    if (!isKept) return store.sync(status.goals_version, pair);
    let isOver = false;
    void seen.read('goals', isGoals).then((kept) => {
      if (!isOver) store.showKept(kept?.paired_at === pair ? kept.data : null, pair);
    });
    return () => {
      isOver = true;
    };
  }, [isKept, seen, status, store]);

  useEffect(() => {
    if (snapshot.goals && !snapshot.isKept) seen.note('goals', snapshot.goals, snapshot.pairedAt);
  }, [seen, snapshot]);

  // The goals can hear of a new or ended pair before the status does.
  const hasTheirs = snapshot.goals ? snapshot.goals.theirs !== null : null;
  const isPaired = pairedAt !== null;
  useEffect(() => {
    if (hasTheirs !== null && hasTheirs !== isPaired) void latest.current.pairingStore.load();
    // Only when an answer about the goals arrives. A new status is followed by its own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.goals]);

  const goals = useMemo((): Goals | null => {
    const isTheirs = pairedAt !== null && snapshot.pairedAt === pairedAt;
    if (!snapshot.goals || isTheirs) return snapshot.goals;
    return { ...snapshot.goals, theirs: null };
  }, [pairedAt, snapshot.goals, snapshot.pairedAt]);

  const setSide = useCallback((side: Side) => setView((now) => ({ ...now, side })), []);
  const setNote = useCallback(
    (text: string | null, isForGoals = false) =>
      setView((now) => ({ ...now, note: text === null ? null : { text, isForGoals } })),
    []
  );

  const clearNote = useCallback(
    (isGoals: boolean) =>
      setView((now) =>
        now.note && (isGoals || !now.note.isForGoals) ? { ...now, note: null } : now
      ),
    []
  );

  const value = useMemo(
    (): GoalsValue => ({
      goals,
      loadError: snapshot.loadError,
      isWaiting: snapshot.isUncertain || snapshot.loadError !== null,
      store,
      side: pairedAt === null ? 'me' : view.side,
      setSide,
      note: view.note,
      setNote,
      clearNote,
    }),
    [clearNote, goals, pairedAt, setNote, setSide, snapshot.isUncertain, snapshot.loadError, store, view]
  );

  return <GoalsContext value={value}>{children}</GoalsContext>;
}

export function useGoals(): GoalsValue {
  const value = use(GoalsContext);
  if (!value) throw new Error('useGoals must be used inside GoalsProvider');
  return value;
}

export function sideOf(goals: Goals | null, side: Side): GoalsSide | null {
  return (side === 'me' ? goals?.mine : goals?.theirs) ?? null;
}

const SIDES: Side[] = ['me', 'them'];

export type FoundGoal = { side: Side; goal: Goal; isReached: boolean };

export function findGoal(goals: Goals | null, id: string): FoundGoal | null {
  for (const side of SIDES) {
    const { goals: open = [], reached = [] } = sideOf(goals, side) ?? {};
    const goal = [...open, ...reached].find((one) => one.id === id);
    if (goal) return { side, goal, isReached: reached.includes(goal) };
  }
  return null;
}

/** `goal` is null for a to-do that is for none. */
export type FoundTodo = { side: Side; goal: Goal | null; todo: Todo };

export function findTodo(goals: Goals | null, id: string): FoundTodo | null {
  for (const side of SIDES) {
    const all = sideOf(goals, side);
    if (!all) continue;
    const loose = all.loose.todos.find((one) => one.id === id);
    if (loose) return { side, goal: null, todo: loose };
    for (const goal of [...all.goals, ...all.reached]) {
      const todo = goal.todos.find((one) => one.id === id);
      if (todo) return { side, goal, todo };
    }
  }
  return null;
}

const ORDER = { done: 0, waiting: 1, open: 2 };

/** Every to-do of a side in one list. Under a reached goal only what was done this week is left. */
export function todosOf(side: GoalsSide) {
  const inGoals = (goals: Goal[], isReached: boolean) =>
    goals.flatMap((goal) => goal.todos.map((todo) => ({ todo, goal, isReached })));
  return [
    ...side.loose.todos.map((todo) => ({ todo, goal: null, isReached: false })),
    ...inGoals(side.goals, false),
    ...inGoals(side.reached, true),
  ].sort((a, b) => ORDER[a.todo.state] - ORDER[b.todo.state]);
}

export function findList(goals: Goals | null, side: Side, id: string): List | null {
  return sideOf(goals, side)?.lists.find((one) => one.id === id) ?? null;
}

/** In a list: those still to reach, then the reached ones. */
export function goalsIn(side: GoalsSide, listId: string) {
  const isHere = (goal: Goal) => goal.list_id === listId;
  return { open: side.goals.filter(isHere), reached: side.reached.filter(isHere) };
}
