import { useLocalSearchParams, useRouter } from 'expo-router';
import { AccessibilityInfo, Alert, StyleSheet, View } from 'react-native';

import { RowArrow } from '@/components/drawing';
import { GoalsPage, NoGoalsYet } from '@/components/goals-page';
import { HeartRow } from '@/components/heart-row';
import { Paper } from '@/components/paper';
import { GAP, HAND_LINE, fonts, useBoard } from '@/components/theme';
import { AppText, Button } from '@/components/ui';
import { goalLine } from '@/lib/goal-words';
import { useGoalActions, useGone } from '@/state/goal-actions';
import { findList, goalsIn, sideOf, useGoals } from '@/state/goals';
import { useFreshStatus, usePairingStatus } from '@/state/pairing-status';
import type { Goal } from '@/types/goals';

export default function ListPage() {
  const { id = '', of } = useLocalSearchParams<{ id?: string; of?: string }>();
  const { goals } = useGoals();
  return goals ? <OpenList id={id} side={of === 'them' ? 'them' : 'me'} /> : <NoGoalsYet />;
}

function OpenList({ id, side }: { id: string; side: 'me' | 'them' }) {
  const router = useRouter();
  const { at } = useBoard();
  const { status } = usePairingStatus();
  const { goals, store } = useGoals();
  const { act, busy, note, error } = useGoalActions();
  useFreshStatus();

  const all = sideOf(goals, side);
  const list = findList(goals, side, id);
  useGone(list !== null);
  if (!all || !list) return null;

  const isMine = side === 'me';
  const partner = status?.pair?.partner.display_name ?? null;
  const { open, reached } = goalsIn(all, id);
  const rows = [
    ...open.map((goal) => ({ goal, isReached: false })),
    ...reached.map((goal) => ({ goal, isReached: true })),
  ];

  const reach = ({ id: goalId, title }: Goal) =>
    act(
      () => store.changeGoal(goalId, 'finish', null),
      () => AccessibilityInfo.announceForAccessibility(`You reached ${title}!`)
    );

  function askToReach(goal: Goal) {
    const left = goal.todos.filter(({ state }) => state !== 'done').length;
    if (left === 0) return reach(goal);
    // They would be gone from the to-dos too, without a word.
    const what = left === 1 ? 'unfinished to-do' : `${left} unfinished to-dos`;
    Alert.alert(`You reached ${goal.title}!`, `Its ${what} will be put away.`, [
      { text: 'Not yet', style: 'cancel' },
      { text: 'Yes', onPress: () => reach(goal) },
    ]);
  }

  return (
    <GoalsPage hasBack title={list.name} doodles="list" note={note} error={error}>
      <View style={[styles.body, { paddingHorizontal: at(18), paddingTop: at(32) }]}>
        <Paper
          width={354}
          minHeight={120}
          turn={-0.8}
          tape={{ left: 134, width: 84, turn: -3 }}
          style={{ paddingLeft: at(14), paddingRight: at(18), paddingTop: at(28), paddingBottom: at(38) }}>
          {rows.map(({ goal, isReached }) => (
            <HeartRow
              key={goal.id}
              words={goal.title}
              line={goalLine(goal, isReached, { isMine, partner })}
              isDone={isReached}
              heart={
                isMine
                  ? {
                      label: `${isReached ? 'Not reached yet' : 'I reached it'}: ${goal.title}`,
                      onPress: () =>
                        isReached
                          ? act(() => store.changeGoal(goal.id, 'reopen', null))
                          : askToReach(goal),
                    }
                  : undefined
              }
              isBusy={busy}
              onOpen={
                isMine
                  ? () => router.navigate({ pathname: '/edit-goal', params: { id: goal.id } })
                  : undefined
              }
              minHeight={at(68)}>
              {isMine ? <RowArrow /> : null}
            </HeartRow>
          ))}
          {rows.length === 0 ? (
            <AppText style={styles.empty}>What do you want to get done?</AppText>
          ) : null}
        </Paper>
        {isMine ? (
          <View style={styles.actions}>
            <Button
              kind="wide"
              title="add a goal"
              onPress={() => router.navigate({ pathname: '/edit-goal', params: { list: id } })}
            />
            <Button
              kind="link"
              title="Rename or remove this list"
              onPress={() => router.navigate({ pathname: '/edit-list', params: { id } })}
            />
          </View>
        ) : null}
      </View>
    </GoalsPage>
  );
}

const styles = StyleSheet.create({
  body: { gap: 36 },
  actions: { gap: GAP },
  empty: {
    paddingHorizontal: 6,
    fontFamily: fonts.hand,
    fontSize: 24,
    lineHeight: 24 * HAND_LINE,
  },
});
