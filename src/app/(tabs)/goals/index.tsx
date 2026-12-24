import { useFocusEffect, useNavigation, useRouter } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GoalsPage, PartTitle } from '@/components/goals-page';
import { Heart } from '@/components/heart';
import { HeartRow } from '@/components/heart-row';
import { DashedNote, ListNote, StarterNote } from '@/components/list-note';
import { IdeaCard, SuggestionCard } from '@/components/pink-card';
import {
  FIXED_TEXT,
  GAP,
  HAND_LINE,
  colors,
  corners,
  fonts,
  useBoard,
} from '@/components/theme';
import { EmptyTrail, Proof } from '@/components/trail';
import { AppText, Button, RoundButton, usePressStyle } from '@/components/ui';
import { useGoalActions } from '@/state/goal-actions';
import { goalsIn, sideOf, useGoals, type Side } from '@/state/goals';
import { useFreshStatus, usePairingStatus } from '@/state/pairing-status';
import { useSession } from '@/state/session';
import { useSharing } from '@/state/sharing';
import { useTodoRows, type TodoRow } from '@/state/todo-rows';
import { FIRST_LISTS, type GoalsSide } from '@/types/goals';
import { ERROR_MESSAGES } from '@/types/pairing';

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
    <GoalsPage title="Goals" doodles="goals">
      <EmptyTrail />
      <Lone text="Sign in to set your goals.">
        <Button kind="main" title="Sign in" onPress={open('/sign-in')} />
        <Button kind="link" title="Create an account" onPress={open('/sign-up')} />
      </Lone>
    </GoalsPage>
  );
}

/** The air on the board: under the header, and from the last to-do to the lists. */
const UNDER_HEADER = 15;
const BETWEEN_PARTS = 43;

/** More than this, and the server says no. */
const MOST_LISTS = 10;

function SignedInGoals() {
  const router = useRouter();
  const { at } = useBoard();
  const { status } = usePairingStatus();
  const { goals, loadError, side, setSide, store } = useGoals();
  const { act, busy, note, error } = useGoalActions(true);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setIsMenuOpen(false), []);
  useFreshStatus();
  useFocusEffect(useCallback(() => closeMenu, [closeMenu]));

  const partner = status?.pair?.partner.display_name ?? null;
  const isMine = side === 'me';
  const toRow = useTodoRows({ isMine, partner }, act);
  const all = sideOf(goals, side);

  const { mine } = goals ?? {};
  const places = mine ? [{ title: undefined, ...mine.loose }, ...mine.goals] : [];
  const asked = places.find(({ suggestions }) => suggestions.length > 0);

  let body: ReactNode;
  if (!all) {
    body = loadError ? (
      <Lone text={ERROR_MESSAGES[loadError]}>
        <Button kind="main" title="Try again" onPress={() => void store.retry()} />
      </Lone>
    ) : (
      <Lone text="Loading" />
    );
  } else {
    body = (
      <>
        {isMine && partner && asked ? (
          <SuggestionCard
            partner={partner}
            suggestion={asked.suggestions[0]}
            goalTitle={asked.title}
            isBusy={busy}
            onAnswer={(add) => act(() => store.answer(asked.suggestions[0].id, add))}
          />
        ) : null}
        <ThisWeek
          rows={all.loose.todos.map((todo) => toRow(todo, null))}
          isMine={isMine}
          isBusy={busy}
        />
        <Lists side={side} all={all} partner={partner} />
        {!isMine && partner ? (
          <IdeaCard
            partner={partner}
            onPress={() => router.navigate({ pathname: '/edit-todo', params: { of: 'them' } })}
          />
        ) : null}
      </>
    );
  }

  return (
    <GoalsPage
      title="Goals"
      doodles="goals"
      note={note}
      error={error}
      action={
        isMine && all ? (
          <RoundButton
            icon="plus"
            label="Add something"
            onPress={() => setIsMenuOpen(true)}
            style={{ marginTop: at(5) }}
          />
        ) : null
      }
      header={
        partner ? <Switch partner={partner} side={side} onChange={setSide} /> : null
      }
      overlay={isMenuOpen ? <Menu onClose={closeMenu} /> : null}>
      <View
        aria-hidden={isMenuOpen}
        style={{ gap: at(BETWEEN_PARTS), paddingTop: at(UNDER_HEADER) }}>
        {body}
      </View>
    </GoalsPage>
  );
}

const MENU = [
  { title: 'A to-do', to: '/edit-todo', turn: -2 },
  { title: 'A goal', to: '/edit-goal', turn: 1.5 },
  { title: 'A list', to: '/edit-list', turn: -1.5 },
] as const;

/** Under the plus. A tap anywhere else closes it, and so does Android's Back. */
function Menu({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { at } = useBoard();
  const { top } = useSafeAreaInsets();
  const navigation = useNavigation();
  // The bottom bar is not covered, and Goals is already showing.
  useEffect(
    () => navigation.getParent()?.addListener('tabPress' as never, onClose),
    [navigation, onClose]
  );
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [onClose]);
  return (
    <View accessibilityViewIsModal style={StyleSheet.absoluteFill}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close"
        onPress={onClose}
        style={StyleSheet.absoluteFill}
      />
      <View style={[styles.menu, { top: top + at(78), right: at(18) }]}>
        {MENU.map(({ title, to, turn }) => (
          <View key={to} style={{ transform: [{ rotate: `${turn}deg` }] }}>
            <Button
              kind="tag"
              title={title}
              onPress={() => {
                onClose();
                router.navigate(to);
              }}
              style={styles.menuItem}
            />
          </View>
        ))}
      </View>
    </View>
  );
}

type ThisWeekProps = { rows: TodoRow[]; isMine: boolean; isBusy: boolean };

/** To-dos without a goal. */
function ThisWeek({ rows, isMine, isBusy }: ThisWeekProps) {
  const router = useRouter();
  const { at } = useBoard();
  return (
    <View style={[styles.part, { paddingHorizontal: at(20) }]}>
      <PartTitle text="just this week" />
      {rows.length === 0 ? (
        <AppText style={styles.empty}>
          {isMine ? 'Something small for this week?' : 'Nothing here this week'}
        </AppText>
      ) : null}
      {rows.length === 0 && isMine ? (
        <Button
          title="add a to-do"
          onPress={() => router.navigate('/edit-todo')}
          style={styles.left}
        />
      ) : null}
      {rows.map(({ todo, line, heart, button, onOpen, proof }) => (
        <View key={todo.id}>
          <View style={styles.row}>
            <View style={styles.rowWords}>
              <HeartRow
                words={todo.words}
                line={line}
                state={todo.state}
                heart={heart}
                isBusy={isBusy}
                onOpen={onOpen}
                minHeight={48}
              />
            </View>
            {button?.isMain ? (
              <Button
                kind="small"
                title={button.title}
                label={`${button.title}: ${todo.words}`}
                disabled={isBusy}
                onPress={button.onPress}
              />
            ) : null}
          </View>
          {proof ? (
            <View style={{ paddingLeft: at(48) }}>
              <Proof todo={todo} line={line} onOpen={onOpen} uri={proof.uri} />
            </View>
          ) : null}
        </View>
      ))}
    </View>
  );
}

type ListsProps = { side: Side; all: GoalsSide; partner: string | null };

function Lists({ side, all, partner }: ListsProps) {
  const router = useRouter();
  const { at } = useBoard();
  const isMine = side === 'me';
  const { lists } = all;
  return (
    <View style={[styles.part, { paddingHorizontal: at(20) }]}>
      <PartTitle text={isMine ? 'my lists' : `${partner}'s lists`} />
      {isMine && lists.length === 0 ? (
        <AppText style={styles.empty}>A list holds your goals. Tap one to start.</AppText>
      ) : null}
      <View style={[styles.notes, { rowGap: at(26), paddingTop: at(16) }]}>
        {lists.map(({ id, name }, index) => {
          const { open, reached } = goalsIn(all, id);
          return (
            <ListNote
              key={id}
              name={name}
              index={index}
              reached={reached.length}
              total={open.length + reached.length}
              onPress={() =>
                router.navigate({ pathname: '/goals/list', params: { id, of: side } })
              }
            />
          );
        })}
        {isMine && lists.length === 0
          ? FIRST_LISTS.map((name, index) => (
              <StarterNote
                key={name}
                name={name}
                index={index}
                onPress={() => router.navigate({ pathname: '/edit-list', params: { name } })}
              />
            ))
          : null}
        {isMine && lists.length < MOST_LISTS ? (
          <DashedNote
            title="+ new list"
            label="New list"
            onPress={() => router.navigate('/edit-list')}
          />
        ) : null}
        {!isMine && lists.length === 0 ? (
          <AppText style={styles.empty}>{`No goals from ${partner} yet.`}</AppText>
        ) : null}
      </View>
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
        isChosen ? styles.chosenSide : styles.otherSide,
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

/** When there is nothing else on the page: one line, and what to do about it. */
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
  part: { gap: 4 },
  left: { alignSelf: 'flex-start' },
  empty: { fontFamily: fonts.hand, fontSize: 20, lineHeight: 20 * HAND_LINE, color: colors.inkSoft },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10 },
  rowWords: { flexGrow: 1, flexShrink: 1, flexBasis: 200 },
  notes: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  menu: { position: 'absolute', gap: 12 },
  menuItem: { minWidth: 132 },
  switch: { flexDirection: 'row' },
  switchButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    ...corners(20, 16, 22, 17),
  },
  chosenSide: { backgroundColor: colors.white, borderColor: colors.white },
  // The edge shows where the header behind it is just as dark.
  otherSide: { backgroundColor: colors.patchDark, borderColor: colors.glass },
  switchHeart: { transform: [{ rotate: '-4deg' }] },
  switchName: { flex: 1, fontFamily: fonts.semiBold },
  lone: { paddingTop: GAP, gap: GAP },
  loneText: { fontFamily: fonts.hand, fontSize: 24, lineHeight: 33 },
});
