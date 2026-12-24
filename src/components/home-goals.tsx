import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Strike } from '@/components/drawing';
import { colors, fonts } from '@/components/theme';
import { AppText, Button, usePressStyle } from '@/components/ui';
import { longestWaiting, weekWords } from '@/lib/goal-words';
import { useGoals } from '@/state/goals';
import { usePairingStatus } from '@/state/pairing-status';
import { useAction } from '@/state/use-action';
import { useVisit } from '@/state/visit';
import type { Todo } from '@/types/goals';
import type { ErrorCode } from '@/types/pairing';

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
  // Stays where it was after the tap, until they look at another screen.
  const [checked, setChecked] = useState<Todo | null>(null);
  useFocusEffect(useCallback(() => () => setChecked(null), []));

  const partner = status?.pair?.partner.display_name ?? null;
  if (!goals) return children;

  const kept = partner ? checked : null;
  const todo = kept ?? longestWaiting(goals.theirs);

  function move(target: Todo, action: 'check_off' | 'undo') {
    onError(null);
    const isHere = visit();
    void run(async () => {
      const failure = await store.move(target, action);
      // On their way back they see what waits now, not this one.
      if (!isHere()) return null;
      onError(failure);
      // Refused because the goal is full, so it is still checked off and can still be undone.
      if (failure === 'too_many_todos') return null;
      // After any other failure the goals say what is true now.
      setChecked(failure || action === 'undo' ? null : target);
      return null;
    });
  }

  return (
    <>
      {todo ? (
        <PanelRow
          title={todo.words}
          line={kept ? 'You checked it off' : `${partner} says it's done`}
          isStruck={kept !== null}
          onPress={() => router.navigate({ pathname: '/todo', params: { id: todo.id } })}>
          <SettledButton
            key={`${todo.id} ${kept !== null}`}
            title={kept ? 'Undo' : 'Check off'}
            label={`${kept ? 'Undo' : 'Check off'}: ${todo.words}`}
            disabled={busy}
            onPress={() => move(todo, kept ? 'undo' : 'check_off')}
          />
        </PanelRow>
      ) : (
        children
      )}
      <WeekRow
        words={weekWords(goals.mine, goals.theirs, partner)}
        onPress={() => router.navigate('/goals')}
      />
    </>
  );
}

const SETTLED_MS = 500;

type SettledButtonProps = { title: string; label: string; disabled: boolean; onPress: () => void };

/** Another button can turn into this one under a finger. So it does nothing until it has been seen. */
function SettledButton({ onPress, ...props }: SettledButtonProps) {
  const shownAt = useRef(Infinity);
  useEffect(() => {
    shownAt.current = Date.now();
  }, []);
  return (
    <Button
      kind="small"
      {...props}
      onPress={() => {
        if (Date.now() - shownAt.current >= SETTLED_MS) onPress();
      }}
    />
  );
}

type PanelRowProps = {
  title: string;
  line: string;
  isStruck?: boolean;
  onPress?: () => void;
  children: ReactNode;
};

const TITLE_LINE = 22;

export function PanelRow({ title, line, isStruck = false, onPress, children }: PanelRowProps) {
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
      <AppText style={styles.line}>{line}</AppText>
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
      accessibilityLabel={`This week's goals, ${words}`}
      onPress={onPress}
      style={usePressStyle(styles.week)}>
      <AppText style={styles.weekTitle}>{"This week's goals"}</AppText>
      <AppText style={styles.weekLine}>{words}</AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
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
