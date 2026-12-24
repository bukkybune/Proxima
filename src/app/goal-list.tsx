import { useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { FormPage, useGoBack } from '@/components/page';
import { HAND_LINE, colors, corners, fonts } from '@/components/theme';
import { AppText, Button, usePressStyle } from '@/components/ui';
import { ONLY_YOU, countWords } from '@/lib/goal-words';
import { goalsOf, useGoals } from '@/state/goals';
import { usePairingStatus } from '@/state/pairing-status';
import type { Goal } from '@/types/goals';

export default function GoalList() {
  const router = useRouter();
  const { of } = useLocalSearchParams<{ of?: string }>();
  const { status } = usePairingStatus();
  const { goals, findShown, choose } = useGoals();
  const goBack = useGoBack('/goals');

  const partner = status?.pair?.partner.display_name ?? null;
  const side = of === 'them' && partner ? 'them' : 'me';
  const isMine = side === 'me';
  const shown = goalsOf(goals, side);

  return (
    <FormPage title={isMine ? 'Your goals' : `${partner}'s goals`} fallback="/goals">
      {isMine ? (
        <Button kind="main" title="New goal" onPress={() => router.navigate('/edit-goal')} />
      ) : null}
      {goals && !isMine && shown.length === 0 ? (
        <AppText>{`No goals from ${partner} yet.`}</AppText>
      ) : null}
      {shown.map((goal) => (
        <Row
          key={goal.id}
          goal={goal}
          isChosen={goal.id === findShown(side)?.id}
          note={isMine && partner && !goal.shared ? ONLY_YOU : null}
          onPress={() => {
            choose(side, goal.id);
            goBack();
          }}
          onEdit={
            isMine
              ? () => router.navigate({ pathname: '/edit-goal', params: { id: goal.id } })
              : undefined
          }
        />
      ))}
    </FormPage>
  );
}

type RowProps = {
  goal: Goal;
  isChosen: boolean;
  note: string | null;
  onPress: () => void;
  onEdit?: () => void;
};

function Row({ goal, isChosen, note, onPress, onEdit }: RowProps) {
  const count = goal.total > 0 ? `${countWords(goal)} this week` : 'nothing this week yet';
  const line = [count, note].filter(Boolean).join(', ');
  return (
    <View style={[styles.row, isChosen && styles.chosen]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${goal.title}, ${line}`}
        accessibilityState={{ selected: isChosen }}
        onPress={onPress}
        style={usePressStyle(styles.words)}>
        <AppText style={styles.title}>{goal.title}</AppText>
        <AppText style={styles.line}>{line}</AppText>
      </Pressable>
      {onEdit ? (
        <Button
          kind={isChosen ? 'white' : 'smallSoft'}
          title="Edit"
          label={`Edit: ${goal.title}`}
          onPress={onEdit}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingLeft: 16,
    paddingRight: 12,
    backgroundColor: colors.white,
    ...corners(20, 16, 22, 17),
  },
  chosen: { backgroundColor: colors.pink },
  words: { flex: 1, minHeight: 46, justifyContent: 'center' },
  title: { fontFamily: fonts.semiBold, fontSize: 17 },
  line: {
    fontFamily: fonts.hand,
    fontSize: 17,
    lineHeight: 17 * HAND_LINE,
    color: colors.inkSoft,
  },
});
