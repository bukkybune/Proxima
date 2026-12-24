import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { TitleArrow } from '@/components/drawing';
import { GoalsPage } from '@/components/goals-page';
import { HeartRow } from '@/components/heart-row';
import { Paper } from '@/components/paper';
import { GAP, HAND_LINE, colors, fonts, useBoard } from '@/components/theme';
import { AppText, Button } from '@/components/ui';
import { goalLine } from '@/lib/goal-words';
import { useGoalActions, useGone } from '@/state/goal-actions';
import { findList, goalsIn, sideOf, useGoals } from '@/state/goals';
import { useFreshStatus, usePairingStatus } from '@/state/pairing-status';

export default function ListPage() {
  const { id = '', of } = useLocalSearchParams<{ id?: string; of?: string }>();
  const { goals } = useGoals();
  // Goals says that it is loading, or that it cannot.
  return goals ? <OpenList id={id} side={of === 'them' ? 'them' : 'me'} /> : <Redirect href="/goals" />;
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
  return (
    <GoalsPage hasBack title={list.name} doodles="list" note={note} error={error}>
      <View style={[styles.body, { paddingHorizontal: at(18), paddingTop: at(18) }]}>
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
              state={isReached ? 'done' : 'open'}
              heart={
                isMine
                  ? {
                      label: `${isReached ? 'Not reached yet' : 'I reached it'}: ${goal.title}`,
                      onPress: () =>
                        act(() => store.changeGoal(goal.id, isReached ? 'reopen' : 'finish', null)),
                    }
                  : undefined
              }
              isBusy={busy}
              onOpen={() =>
                router.push({ pathname: '/goals/goal', params: { id: goal.id, of: side } })
              }
              minHeight={at(68)}>
              <TitleArrow color={colors.onion} />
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
  body: { gap: 26 },
  actions: { gap: GAP },
  empty: {
    paddingHorizontal: 6,
    fontFamily: fonts.hand,
    fontSize: 24,
    lineHeight: 24 * HAND_LINE,
  },
});
