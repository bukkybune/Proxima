import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { TitleArrow } from '@/components/drawing';
import { GoalsPage } from '@/components/goals-page';
import { IdeaCard, PinkCard, SuggestionCard } from '@/components/pink-card';
import { FIXED_TEXT, GAP, HAND_LINE, colors, fonts, useBoard } from '@/components/theme';
import { Trail } from '@/components/trail';
import { AppText, Button, usePressStyle } from '@/components/ui';
import { NO_TODOS, countWords, flagLine } from '@/lib/goal-words';
import { useGoalActions, useGone } from '@/state/goal-actions';
import { findGoal, findList, useGoals, type FoundGoal } from '@/state/goals';
import { useFreshStatus, usePairingStatus } from '@/state/pairing-status';
import { useTodoRows } from '@/state/todo-rows';

export default function GoalPage() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const { goals } = useGoals();
  // Goals says that it is loading, or that it cannot.
  return goals ? <MaybeGoal id={id} /> : <Redirect href="/goals" />;
}

function MaybeGoal({ id }: { id: string }) {
  const { goals } = useGoals();
  const found = findGoal(goals, id);
  useGone(found !== null);
  return found ? <OpenGoal {...found} /> : null;
}

function OpenGoal({ goal, side, isReached }: FoundGoal) {
  const router = useRouter();
  const { at } = useBoard();
  const { status } = usePairingStatus();
  const { goals, store } = useGoals();
  const { act, busy, note, error } = useGoalActions();
  useFreshStatus();

  const isMine = side === 'me';
  const partner = status?.pair?.partner.display_name ?? null;
  const pairedAt = status?.pair?.paired_at ?? null;
  const who = { isMine, partner };
  const toRow = useTodoRows(who, act);
  const { id, title } = goal;
  const list = findList(goals, side, goal.list_id);
  const canAdd = isMine && !isReached;
  const addTodo = () => router.navigate({ pathname: '/edit-todo', params: { goal: id } });

  function show() {
    Alert.alert(
      `Show ${title} to ${partner}?`,
      "They'll see its to-dos and the name of its list. You can't hide it again.",
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Show', onPress: () => act(() => store.changeGoal(id, 'show', pairedAt)) },
      ]
    );
  }

  const reach = () =>
    act(
      () => store.changeGoal(id, isReached ? 'reopen' : 'finish', null),
      () => {
        if (!isReached) AccessibilityInfo.announceForAccessibility(`You reached ${title}!`);
      }
    );

  let card: ReactNode = null;
  if (partner && isMine && goal.suggestions.length > 0) {
    const [suggestion] = goal.suggestions;
    card = (
      <SuggestionCard
        partner={partner}
        suggestion={suggestion}
        isBusy={busy}
        onAnswer={(add) => act(() => store.answer(suggestion.id, add))}
      />
    );
  } else if (partner && isMine && !goal.shared && !isReached) {
    card = (
      <PinkCard line="Only you see this goal" words={`Show it to ${partner}?`}>
        <Button kind="small" title="Show" disabled={busy} onPress={show} />
      </PinkCard>
    );
  } else if (partner && !isMine && !isReached) {
    card = (
      <IdeaCard
        partner={partner}
        onPress={() =>
          router.navigate({ pathname: '/edit-todo', params: { goal: id, of: 'them' } })
        }
      />
    );
  }

  return (
    <GoalsPage
      hasBack
      title={title}
      titleRow={(name) =>
        isMine ? (
          <TitleButton
            title={title}
            onPress={() => router.navigate({ pathname: '/edit-goal', params: { id } })}>
            {name}
          </TitleButton>
        ) : (
          name
        )
      }
      doodles="goal"
      note={note}
      error={error}
      header={
        <View style={{ paddingHorizontal: at(24), paddingTop: at(3) }}>
          <Text
            {...FIXED_TEXT}
            style={[styles.from, { fontSize: at(21), lineHeight: at(21 * HAND_LINE) }]}>
            {`from ${list?.name}`}
          </Text>
          <View style={[styles.count, { minHeight: at(66) }]}>
            <Text {...FIXED_TEXT} style={[styles.countText, { fontSize: at(goal.total ? 22 : 19) }]}>
              {goal.total > 0 ? `${countWords(goal)} this week` : NO_TODOS}
            </Text>
            {canAdd ? <Button kind="paper" title="add a to-do" onPress={addTodo} /> : null}
          </View>
        </View>
      }>
      <Trail
        rows={goal.todos.map((todo) => toRow(todo, goal, isReached))}
        end={flagLine(goal, who, isReached)}
        onEnd={canAdd && goal.total === 0 ? addTodo : undefined}
        isBusy={busy}
      />
      <View style={styles.bottom}>
        {card}
        {isMine ? (
          <Button
            kind={isReached ? 'reached' : 'wide'}
            icon={isReached ? 'heart' : 'open'}
            title={isReached ? 'You got there!' : 'I reached this goal'}
            isSelected={isReached}
            disabled={busy}
            onPress={reach}
            style={{ marginHorizontal: at(24) }}
          />
        ) : null}
        {!isMine && isReached ? (
          <AppText style={styles.got}>{`${partner} got there!`}</AppText>
        ) : null}
      </View>
    </GoalsPage>
  );
}

type TitleButtonProps = { title: string; onPress: () => void; children: ReactNode };

function TitleButton({ title, onPress, children }: TitleButtonProps) {
  const { at } = useBoard();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint="Change this goal"
      onPress={onPress}
      style={usePressStyle(styles.title)}>
      <View style={styles.titleText}>{children}</View>
      <View style={{ marginTop: at(18) }}>
        <TitleArrow />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  title: { flexDirection: 'row', alignSelf: 'flex-start', maxWidth: '100%', gap: 8, minHeight: 44 },
  titleText: { flexShrink: 1 },
  from: { fontFamily: fonts.hand, color: colors.white },
  // Large text moves the button to a line of its own.
  count: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    alignContent: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  countText: { fontFamily: fonts.bold, color: colors.white },
  bottom: { marginTop: 'auto', paddingTop: 24, gap: GAP },
  got: {
    textAlign: 'center',
    fontFamily: fonts.hand,
    fontSize: 26,
    lineHeight: 26 * HAND_LINE,
  },
});
