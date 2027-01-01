import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, View } from 'react-native';

import { Strike } from '@/components/drawing';
import { SLIP_MS, SlipAway } from '@/components/motion';
import { SettledButton } from '@/components/settled-button';
import { colors, fonts } from '@/components/theme';
import { AppText, usePressStyle } from '@/components/ui';
import { longestWaiting, weekWords } from '@/lib/goal-words';
import { inTime } from '@/lib/in-time';
import { findTodo, useGoals } from '@/state/goals';
import { usePairingStatus } from '@/state/pairing-status';
import { useIsStill } from '@/state/reduce-motion';
import { useAction } from '@/state/use-action';
import { useVisit } from '@/state/visit';
import type { Goals, Todo } from '@/types/goals';
import type { ErrorCode } from '@/types/pairing';

/** How long Undo stays: for a tap, and for someone who has to listen and find it first. */
const KEEP_MS = 5_000;
const KEEP_FOR_LISTENING_MS = 20_000;
const ASKING_MS = 500;

/** Longer too if Android's "Time to take action" says so. */
async function timeToUndo(): Promise<number> {
  const asked = Promise.all([
    AccessibilityInfo.isScreenReaderEnabled(),
    AccessibilityInfo.getRecommendedTimeoutMillis?.(KEEP_MS),
  ]);
  const [isListening, wished] = (await inTime(asked, ASKING_MS).catch(() => null)) ?? [];
  return Math.max(isListening ? KEEP_FOR_LISTENING_MS : KEEP_MS, wished ?? 0);
}

/** `sending` until the server has answered, then `done`, and `leaving` while it slips away. */
type Checked = { todo: Todo; phase: 'sending' | 'done' | 'leaving' };

/** Not once it was taken back or removed on another phone. */
function isStillChecked(goals: Goals, { id }: Todo): boolean {
  const todo = findTodo(goals, id)?.todo;
  return todo?.state === 'done' && todo.checked_by === 'me';
}

type HomeGoalsProps = {
  onError: (error: ErrorCode | null) => void;
  /** The row to show when nobody waits for an answer. */
  children: ReactNode;
};

/** The two rows in Home's light panel: what waits for this person, and the week. */
export function HomeGoals({ onError, children }: HomeGoalsProps) {
  const router = useRouter();
  const { status } = usePairingStatus();
  const { goals, store } = useGoals();
  const { busy, run } = useAction();
  const visit = useVisit();
  const isStill = useIsStill();
  // Stays where it was after the tap, for a moment, or until they look at another screen.
  const [checked, setChecked] = useState<Checked | null>(null);
  // What comes after it is never lower, so that nothing above moves on a page that is scrolled down.
  const [keptHeight, setKeptHeight] = useState(0);
  useFocusEffect(
    useCallback(
      () => () => {
        setChecked(null);
        setKeptHeight(0);
      },
      []
    )
  );

  const phase = checked?.phase;
  // While Undo is on its way, nothing is taken from under it.
  const isCounting = phase === 'done' && !busy;
  useEffect(() => {
    if (!isCounting) return;
    let isOver = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const leave = () =>
      setChecked((now) => (now && !isStill ? { ...now, phase: 'leaving' } : null));
    void timeToUndo().then((ms) => {
      if (!isOver) timer = setTimeout(leave, ms);
    });
    return () => {
      isOver = true;
      clearTimeout(timer);
    };
  }, [isCounting, isStill]);
  const isLeaving = phase === 'leaving';
  useEffect(() => {
    if (!isLeaving) return;
    const timer = setTimeout(() => setChecked(null), SLIP_MS);
    return () => clearTimeout(timer);
  }, [isLeaving]);

  const partner = status?.pair?.partner.display_name ?? null;
  if (!goals) return children;

  const isGone = phase !== 'sending' && !busy && checked && !isStillChecked(goals, checked.todo);
  if (isGone || (checked && !partner)) setChecked(null);
  const kept = partner && !isGone ? checked : null;
  const isDone = kept !== null && kept.phase !== 'sending';
  const todo = kept?.todo ?? longestWaiting(goals.theirs);

  function move(target: Todo, action: 'check_off' | 'undo') {
    if (isLeaving) return;
    onError(null);
    // The goals change a moment before this row does, and the next one must not flash by.
    if (action === 'check_off') setChecked({ todo: target, phase: 'sending' });
    const isHere = visit();
    void run(async () => {
      const failure = await store.move(target, action);
      // On their way back they see what waits now, not this one.
      if (!isHere()) return null;
      onError(failure);
      // Refused because the goal is full, so it is still checked off and can still be undone.
      if (failure === 'too_many_todos') return null;
      // After any other failure the goals say what is true now.
      setChecked(failure || action === 'undo' ? null : { todo: target, phase: 'done' });
      return null;
    });
  }

  return (
    <>
      <View
        onLayout={({ nativeEvent }) => {
          if (kept) setKeptHeight(nativeEvent.layout.height);
        }}
        style={[styles.place, { minHeight: keptHeight }]}>
        {todo ? (
          // A new key, so that the next one is there at once.
          <SlipAway key={todo.id} isLeaving={kept !== null && isLeaving}>
            <PanelRow
              title={todo.words}
              line={isDone ? 'You checked it off' : `${partner} says it's done`}
              isStruck={isDone}
              onPress={() => router.navigate({ pathname: '/todo', params: { id: todo.id } })}>
              <SettledButton
                kind="small"
                key={`${todo.id} ${isDone}`}
                title={isDone ? 'Undo' : 'Check off'}
                label={`${isDone ? 'Undo' : 'Check off'}: ${todo.words}`}
                disabled={busy}
                onPress={() => move(todo, isDone ? 'undo' : 'check_off')}
              />
            </PanelRow>
          </SlipAway>
        ) : (
          children
        )}
      </View>
      <WeekRow
        words={weekWords(goals.mine, goals.theirs, partner)}
        onPress={() => router.navigate('/goals')}
      />
    </>
  );
}

type PanelRowProps = {
  title: string;
  line: string;
  /** Cut off where the button starts. */
  isLineCut?: boolean;
  isStruck?: boolean;
  onPress?: () => void;
  children: ReactNode;
};

const TITLE_LINE = 22;

export function PanelRow({ title, line, isLineCut = false, isStruck = false, onPress, children }: PanelRowProps) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  // The pen stroke fits one line. More lines are struck through the plain way.
  const isOneLine = size.width > 0 && size.height < TITLE_LINE * 1.8;
  const pressStyle = usePressStyle(styles.words);
  const words = (
    <>
      <View style={styles.titleBox}>
        <AppText
          onLayout={({ nativeEvent }) => setSize(nativeEvent.layout)}
          style={[styles.title, isStruck && !isOneLine && styles.struck]}>
          {title}
        </AppText>
        {isStruck && isOneLine ? (
          <View aria-hidden style={StyleSheet.absoluteFill}>
            <Strike width={size.width} />
          </View>
        ) : null}
      </View>
      <AppText numberOfLines={isLineCut ? 1 : undefined} style={styles.line}>
        {line}
      </AppText>
    </>
  );
  return (
    <View style={styles.row}>
      {onPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${title}, ${line}`}
          onPress={onPress}
          style={pressStyle}>
          {words}
        </Pressable>
      ) : (
        <View style={styles.words}>{words}</View>
      )}
      {children}
    </View>
  );
}

function WeekRow({ words, onPress }: { words: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`This week, ${words}`}
      onPress={onPress}
      style={usePressStyle(styles.week)}>
      <AppText style={styles.weekTitle}>This week</AppText>
      <AppText style={styles.weekLine}>{words}</AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  place: { justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  words: { flex: 1, minHeight: 44, justifyContent: 'center' },
  titleBox: { alignSelf: 'flex-start' },
  title: { fontFamily: fonts.bold, fontSize: 17, lineHeight: TITLE_LINE },
  struck: { textDecorationLine: 'line-through', textDecorationColor: colors.onion },
  line: { fontSize: 15, lineHeight: 20, color: colors.inkSoft },
  week: {
    minHeight: 46,
    paddingVertical: 6,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    alignContent: 'center',
    justifyContent: 'space-between',
    columnGap: 12,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  weekTitle: { fontFamily: fonts.semiBold },
  weekLine: { fontFamily: fonts.medium, color: colors.inkSoft, flexShrink: 1 },
});
