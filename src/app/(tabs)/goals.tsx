import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState, type ReactNode } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HeaderScene, TitleArrow } from '@/components/drawing';
import { Heart } from '@/components/heart';
import { PageTitle } from '@/components/page';
import {
  FIXED_TEXT,
  GAP,
  HAND_LINE,
  colors,
  corners,
  fonts,
  useBoard,
} from '@/components/theme';
import { Trail, type TrailRow } from '@/components/trail';
import {
  Announcement,
  AppText,
  Button,
  ErrorText,
  RoundButton,
  StatusBarOn,
  usePressStyle,
} from '@/components/ui';
import { countWords, flagLine, todoLine } from '@/lib/goal-words';
import { goalsOf, useGoals, type Side } from '@/state/goals';
import { useJustChecked, usePassingError } from '@/state/message';
import { usePairingStatus } from '@/state/pairing-status';
import { useSession } from '@/state/session';
import { useSharing } from '@/state/sharing';
import { useAction } from '@/state/use-action';
import type { Goal, Suggestion, Todo } from '@/types/goals';
import { ERROR_MESSAGES, type ErrorCode } from '@/types/pairing';

export default function Goals() {
  const { session } = useSession();
  return session.phase === 'signedIn' ? <SignedInGoals /> : <GuestGoals />;
}

function GuestGoals() {
  const router = useRouter();
  const { setGoal } = useSession();
  const open = (screen: '/sign-in' | '/sign-up') => () => {
    // They land on Home afterwards, not on pairing.
    setGoal(null);
    router.navigate(screen);
  };
  return (
    <GoalsPage>
      <Lone text="Sign in to set your goals.">
        <Button kind="main" title="Sign in" onPress={open('/sign-in')} />
        <Button kind="link" title="Create an account" onPress={open('/sign-up')} />
      </Lone>
    </GoalsPage>
  );
}

function SignedInGoals() {
  const router = useRouter();
  const { status } = usePairingStatus();
  const { goals, loadError, side, setSide, findShown, store, note, setNote } = useGoals();
  const { findProof } = useSharing();
  const { busy, run } = useAction();
  const [error, setError] = usePassingError();
  const [justChecked, remember] = useJustChecked();
  useFocusEffect(useCallback(() => () => setNote(null), [setNote]));

  const partner = status?.pair?.partner.display_name ?? null;
  const pairedAt = status?.pair?.paired_at ?? null;
  const isMine = side === 'me';
  const goal = findShown(side);
  const who = { isMine, partner };

  function act(change: () => Promise<ErrorCode | null>) {
    setNote(null);
    setError(null);
    void run(async () => {
      setError(await change());
      return null;
    });
  }

  const checkOff = (todo: Todo) =>
    act(async () => {
      const failure = await store.move(todo, 'check_off');
      if (!failure) remember(todo.id);
      return failure;
    });

  function show({ id, title }: Goal) {
    Alert.alert(
      `Show ${title} to ${partner}?`,
      "They'll see its to-dos too, and you can't hide it again.",
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Show', onPress: () => act(() => store.changeGoal(id, 'show', pairedAt)) },
      ]
    );
  }

  function toRow(todo: Todo, of: Goal): TrailRow {
    const { id, state, shared, proof } = todo;
    const canEdit = isMine && state === 'open';
    const open = () =>
      router.navigate(
        canEdit
          ? { pathname: '/edit-todo', params: { id } }
          : { pathname: '/todo', params: { id } }
      );
    let button: TrailRow['button'];
    if (state === 'done' && todo.checked_by === 'me' && justChecked.includes(id)) {
      button = { title: 'Undo', onPress: () => act(() => store.move(todo, 'undo')) };
    } else if (canEdit && shared) {
      button = {
        title: 'I did it',
        onPress: () => router.navigate({ pathname: '/did-it', params: { id } }),
      };
    } else if (canEdit) {
      button = { title: 'Done', onPress: () => checkOff(todo) };
    } else if (!isMine && state === 'waiting') {
      button = { title: 'Check off', isMain: true, onPress: () => checkOff(todo) };
    }
    // Null is a file that was refused, which counts as no picture.
    const uri = !isMine && state === 'waiting' && proof ? findProof(proof) : null;
    return {
      todo,
      line: todoLine(todo, of, who),
      button,
      onOpen: isMine || state !== 'open' ? open : undefined,
      proof: uri === null ? undefined : { uri },
    };
  }

  const plus =
    isMine && goals
      ? {
          label: goal ? 'Add a to-do' : 'Add a goal',
          onPress: () =>
            router.navigate(
              goal ? { pathname: '/edit-todo', params: { goal: goal.id } } : '/edit-goal'
            ),
        }
      : undefined;

  let body: ReactNode;
  if (!goals) {
    body = loadError ? (
      <Lone text={ERROR_MESSAGES[loadError]}>
        <Button kind="main" title="Try again" onPress={() => void store.retry()} />
      </Lone>
    ) : (
      <Lone text="Loading" />
    );
  } else if (!goal) {
    body = isMine ? (
      <Lone text="What do you want to get done?">
        <Button kind="main" title="Add a goal" onPress={() => router.navigate('/edit-goal')} />
      </Lone>
    ) : (
      <Lone text={`No goals from ${partner} yet.`} />
    );
  } else {
    body = (
      <>
        <Trail
          key={goal.id}
          rows={goal.todos.map((todo) => toRow(todo, goal))}
          end={flagLine(goal, who)}
          isBusy={busy}
        />
        <Card
          side={side}
          goal={goal}
          partner={partner}
          isBusy={busy}
          onAnswer={({ id }, add) => act(() => store.answer(id, add))}
          onShow={() => show(goal)}
        />
      </>
    );
  }

  return (
    <GoalsPage
      plus={plus}
      header={
        <>
          {partner ? <Switch partner={partner} side={side} onChange={setSide} /> : null}
          {goal ? (
            <GoalTitle
              goal={goal}
              onPress={() => router.navigate({ pathname: '/goal-list', params: { of: side } })}
            />
          ) : null}
        </>
      }
      message={
        <>
          <Announcement message={error ? null : note} />
          <ErrorText code={error} />
        </>
      }>
      {body}
    </GoalsPage>
  );
}

type GoalsPageProps = {
  plus?: { label: string; onPress: () => void };
  /** Under the title, on onion. */
  header?: ReactNode;
  /** Above the bottom bar, whatever has been scrolled to. */
  message?: ReactNode;
  children: ReactNode;
};

/** From the title down to where the wave starts, on the board. */
const TITLE_HEIGHT = 80;

function GoalsPage({ plus, header, message, children }: GoalsPageProps) {
  const { top } = useSafeAreaInsets();
  const { at, scale } = useBoard();
  // The wave goes under whatever is in the header.
  const [height, setHeight] = useState(136);
  return (
    <View style={styles.page}>
      <StatusBarOn background="dark" />
      <ScrollView bounces={false} contentContainerStyle={styles.scroll}>
        <HeaderScene height={height} top={top} />
        <View
          onLayout={({ nativeEvent }) => setHeight((nativeEvent.layout.height - top) / scale)}
          style={{ paddingTop: top + at(15), paddingBottom: at(27) }}>
          <View style={[styles.titleRow, { minHeight: at(TITLE_HEIGHT - 15), paddingLeft: at(22) }]}>
            <PageTitle title="Goals" />
            {plus ? (
              <RoundButton
                icon="plus"
                label={plus.label}
                onPress={plus.onPress}
                style={{ marginTop: at(5), marginRight: at(18) }}
              />
            ) : null}
          </View>
          {header}
        </View>
        {children}
      </ScrollView>
      <View style={styles.message}>{message}</View>
    </View>
  );
}

type SwitchProps = { partner: string; side: Side; onChange: (side: Side) => void };

/** Whose goals: You, or the other person. */
function Switch({ partner, side, onChange }: SwitchProps) {
  const { at } = useBoard();
  const { me, them } = useSharing();
  return (
    <View style={[styles.switch, { gap: at(14), paddingHorizontal: at(20) }]}>
      <SwitchButton
        name="You"
        uri={me.picture?.uri}
        isChosen={side === 'me'}
        onPress={() => onChange('me')}
      />
      <SwitchButton
        name={partner}
        uri={them.picture?.uri}
        isChosen={side === 'them'}
        onPress={() => onChange('them')}
      />
    </View>
  );
}

type SwitchButtonProps = {
  name: string;
  uri: string | null | undefined;
  isChosen: boolean;
  onPress: () => void;
};

function SwitchButton({ name, uri, isChosen, onPress }: SwitchButtonProps) {
  const { at } = useBoard();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ selected: isChosen }}
      onPress={onPress}
      style={usePressStyle([
        styles.switchButton,
        { minHeight: Math.max(at(54), 48), paddingHorizontal: at(12), gap: at(8) },
        { backgroundColor: isChosen ? colors.white : colors.glassSoft },
      ])}>
      <View style={styles.switchHeart}>
        <Heart isSmall width={at(42)} uri={uri} />
      </View>
      <Text
        {...FIXED_TEXT}
        numberOfLines={1}
        style={[
          styles.switchName,
          { fontSize: at(18), color: isChosen ? colors.ink : colors.white },
        ]}>
        {name}
      </Text>
    </Pressable>
  );
}

function GoalTitle({ goal, onPress }: { goal: Goal; onPress: () => void }) {
  const { at } = useBoard();
  const count = goal.total > 0 ? `${countWords(goal)} this week` : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[goal.title, count].filter(Boolean).join(', ')}
      accessibilityHint="Shows all goals"
      onPress={onPress}
      style={usePressStyle([styles.goal, { marginTop: at(14), marginBottom: -at(13), paddingHorizontal: at(22) }])}>
      <View style={styles.goalName}>
        <Text
          {...FIXED_TEXT}
          numberOfLines={3}
          style={[styles.goalTitle, { fontSize: at(24), lineHeight: at(30) }]}>
          {goal.title}
        </Text>
        <View style={styles.keepsSize}>
          <TitleArrow />
        </View>
      </View>
      <Text
        {...FIXED_TEXT}
        style={[styles.goalCount, { fontSize: at(20), lineHeight: at(20 * HAND_LINE) }]}>
        {count}
      </Text>
    </Pressable>
  );
}

type CardProps = {
  side: Side;
  goal: Goal;
  partner: string | null;
  isBusy: boolean;
  onAnswer: (suggestion: Suggestion, add: boolean) => void;
  onShow: () => void;
};

/** The one thing to answer or to do next, at the bottom. */
function Card({ side, goal, partner, isBusy, onAnswer, onShow }: CardProps) {
  const router = useRouter();
  const { goals } = useGoals();
  if (!partner) return null;
  if (side === 'them') {
    return (
      <PinkCard line={`Got an idea for ${partner}?`} words="Suggest a to-do">
        <Button
          kind="small"
          title="Suggest"
          onPress={() => router.navigate({ pathname: '/edit-todo', params: { goal: goal.id } })}
          style={styles.cardButton}
        />
      </PinkCard>
    );
  }
  // Each goal has its own oldest first, and no time to compare with another goal's.
  const mine = goalsOf(goals, 'me');
  const asked = goal.suggestions.length > 0 ? goal : mine.find((one) => one.suggestions.length > 0);
  if (asked) {
    const [suggestion] = asked.suggestions;
    const isElsewhere = asked.id !== goal.id;
    return (
      <PinkCard
        line={`${partner} suggested${isElsewhere ? ` for ${asked.title}` : ''}`}
        words={suggestion.words}>
        <Button
          kind="small"
          title="Add"
          label={`Add: ${suggestion.words}`}
          disabled={isBusy}
          onPress={() => onAnswer(suggestion, true)}
          style={styles.cardButton}
        />
        <Button
          kind="white"
          title="No"
          label={`No: ${suggestion.words}`}
          disabled={isBusy}
          onPress={() => onAnswer(suggestion, false)}
          style={styles.cardButton}
        />
      </PinkCard>
    );
  }
  if (goal.shared) return null;
  return (
    <PinkCard line="Only you see this goal" words={`Show it to ${partner}?`}>
      <Button
        kind="small"
        title="Show"
        disabled={isBusy}
        onPress={onShow}
        style={styles.cardButton}
      />
    </PinkCard>
  );
}

type PinkCardProps = { line: string; words: string; children: ReactNode };

function PinkCard({ line, words, children }: PinkCardProps) {
  const { at } = useBoard();
  return (
    <View style={[styles.card, { marginHorizontal: at(20) }]}>
      <View accessible style={styles.cardWords}>
        <AppText style={styles.cardLine}>{line}</AppText>
        <AppText style={styles.cardTitle}>{words}</AppText>
      </View>
      <View style={styles.cardButtons}>{children}</View>
    </View>
  );
}

/** When there is no trail: one line, and what to do about it. */
function Lone({ text, children }: { text: string; children?: ReactNode }) {
  const { at } = useBoard();
  return (
    <View style={[styles.lone, { paddingHorizontal: at(20) }]}>
      <AppText style={styles.loneText}>{text}</AppText>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  scroll: { flexGrow: 1, paddingBottom: 10 },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between' },
  message: { paddingHorizontal: 20 },
  switch: { flexDirection: 'row' },
  switchButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    ...corners(20, 16, 22, 17),
  },
  switchHeart: { transform: [{ rotate: '-4deg' }] },
  switchName: { flex: 1, fontFamily: fonts.semiBold },
  // A long title pushes the count to a line of its own.
  goal: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 10,
    minHeight: 44,
  },
  goalName: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  keepsSize: { flexShrink: 0 },
  goalTitle: { flexShrink: 1, fontFamily: fonts.bold, color: colors.white },
  goalCount: { marginLeft: 'auto', fontFamily: fonts.hand, color: colors.white },
  card: {
    marginTop: 'auto',
    paddingTop: 11,
    paddingRight: 14,
    paddingBottom: 12,
    paddingLeft: 16,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.pink,
    ...corners(22, 18, 24, 19),
  },
  cardWords: { flexGrow: 1, flexShrink: 1, flexBasis: 150 },
  cardLine: { fontFamily: fonts.hand, fontSize: 17, lineHeight: 22 },
  cardTitle: { fontFamily: fonts.bold, lineHeight: 20 },
  cardButtons: { flexDirection: 'row', gap: 8 },
  cardButton: { minHeight: 44, paddingHorizontal: 16 },
  lone: { paddingTop: GAP, gap: GAP },
  loneText: { fontFamily: fonts.hand, fontSize: 24, lineHeight: 33 },
});
