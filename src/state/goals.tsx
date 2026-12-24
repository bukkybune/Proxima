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

import { GoalsStore } from '@/state/goals-store';
import { usePairingStatus } from '@/state/pairing-status';
import { useSession } from '@/state/session';
import type { Goal, Goals, Todo } from '@/types/goals';
import type { ErrorCode } from '@/types/pairing';

export type Side = 'me' | 'them';
export type Found = { side: Side; goal: Goal };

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
  /** The goal showing on that side: the one they chose, or else the first. */
  findShown: (side: Side) => Goal | null;
  choose: (side: Side, goalId: string) => void;
  /** What Goals says once, after another screen closed. */
  note: string | null;
  setNote: (note: string | null) => void;
};

type View = { pairedAt: string | null; side: Side; chosen: Record<Side, string | null>; note: string | null };

const FIRST_VIEW: View = { pairedAt: null, side: 'me', chosen: { me: null, them: null }, note: null };

const GoalsContext = createContext<GoalsValue | null>(null);

export function GoalsProvider({ children }: { children: ReactNode }) {
  const { session, signOut } = useSession();
  const { status, store: pairingStore } = usePairingStatus();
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
    if (status) store.sync(status.goals_version, status.pair?.paired_at ?? null);
  }, [status, store]);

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
  const setNote = useCallback((note: string | null) => setView((now) => ({ ...now, note })), []);
  const choose = useCallback(
    (side: Side, goalId: string) =>
      setView((now) => ({ ...now, side, chosen: { ...now.chosen, [side]: goalId } })),
    []
  );

  const value = useMemo((): GoalsValue => {
    const { chosen, note } = view;
    return {
      goals,
      loadError: snapshot.loadError,
      isWaiting: snapshot.isUncertain || snapshot.loadError !== null,
      store,
      side: pairedAt === null ? 'me' : view.side,
      setSide,
      findShown: (side) => {
        const shown = goalsOf(goals, side);
        return shown.find(({ id }) => id === chosen[side]) ?? shown[0] ?? null;
      },
      choose,
      note,
      setNote,
    };
  }, [
    choose,
    goals,
    pairedAt,
    setNote,
    setSide,
    snapshot.isUncertain,
    snapshot.loadError,
    store,
    view,
  ]);

  return <GoalsContext value={value}>{children}</GoalsContext>;
}

export function useGoals(): GoalsValue {
  const value = use(GoalsContext);
  if (!value) throw new Error('useGoals must be used inside GoalsProvider');
  return value;
}

export function goalsOf(goals: Goals | null, side: Side): Goal[] {
  return (side === 'me' ? goals?.mine : goals?.theirs)?.goals ?? [];
}

const SIDES: Side[] = ['me', 'them'];

export function findGoal(goals: Goals | null, id: string): Found | null {
  for (const side of SIDES) {
    const goal = goalsOf(goals, side).find((one) => one.id === id);
    if (goal) return { side, goal };
  }
  return null;
}

export function findTodo(goals: Goals | null, id: string): (Found & { todo: Todo }) | null {
  for (const side of SIDES) {
    for (const goal of goalsOf(goals, side)) {
      const todo = goal.todos.find((one) => one.id === id);
      if (todo) return { side, goal, todo };
    }
  }
  return null;
}
