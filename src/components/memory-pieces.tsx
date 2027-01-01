import { useRouter } from 'expo-router';
import { createContext, memo, use, useEffect, useMemo, useSyncExternalStore } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Answers, type Said } from '@/components/answers';
import { Blob, Flag, SCRIBBLE, Scribble } from '@/components/drawing';
import { Emoji, sayEmoji } from '@/components/mood';
import { Paper, Tape, useBoardSize } from '@/components/paper';
import { onionPath } from '@/components/shapes';
import { Note, TapedPicture } from '@/components/taped-picture';
import { FIXED_TEXT, HAND_LINE, colors, fonts, useBoard } from '@/components/theme';
import { usePressStyle } from '@/components/ui';
import { ONLY_YOU } from '@/lib/goal-words';
import { chance, goalFacts, hasFreeSide, vary, type MemoryRow, type PlacedPicture } from '@/lib/memory-rows';
import type { NearRows } from '@/state/near-rows';
import { usePairingStatus } from '@/state/pairing-status';
import { useSharing } from '@/state/sharing';
import type { DeletableKind, GoalMemory, Memory, MoodMemory, QuestionMemory } from '@/types/memories';

/** What a row says about all that is in it. */
const RowContext = createContext({ isNear: true, isPrivateDay: false });

/** Asks for the file, and has it to draw, only while it is on or near the screen. */
export function usePicture(path: string): string | null | undefined {
  const { pictures } = useSharing();
  const { isNear } = use(RowContext);
  useEffect(() => (isNear ? pictures.need(path) : undefined), [isNear, path, pictures]);
  const uri = useSyncExternalStore(pictures.subscribe, () => pictures.find(path));
  return isNear ? uri : undefined;
}

/** Whose it is, and whether nobody else sees it. */
export function useOwner({ mine, shared }: Pick<Memory, 'mine' | 'shared'>) {
  const { status } = usePairingStatus();
  const { isPrivateDay } = use(RowContext);
  const partner = status?.pair?.partner.display_name;
  return {
    name: mine ? 'You' : partner,
    whose: mine ? 'Your' : `${partner}'s`,
    note: mine && !shared && partner && !isPrivateDay ? ONLY_YOU : null,
  };
}

function useOpenMemory() {
  const router = useRouter();
  return (kind: DeletableKind, id: string) =>
    router.navigate({ pathname: '/memory', params: { kind, id } });
}

const say = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(', ');

/** Room at both edges of the page, on the board. */
const EDGE = 24;

type MemoryPieceProps = { row: MemoryRow; near: NearRows };

/** One row of the scrapbook. Drawn again only when it changes. */
export const MemoryPiece = memo(function MemoryPiece({ row, near }: MemoryPieceProps) {
  const { key, isPrivateDay } = row;
  const isNear = useSyncExternalStore(near.subscribe, () => near.has(key));
  const about = useMemo(() => ({ isNear, isPrivateDay }), [isNear, isPrivateDay]);
  return (
    <RowContext value={about}>
      <Row row={row} />
    </RowContext>
  );
});

const Row = memo(function Row({ row }: { row: MemoryRow }) {
  const { at } = useBoard();
  switch (row.type) {
    case 'label':
      return <DayLabel label={row} />;
    case 'goal':
      return <GoalPage goal={row.goal} />;
    case 'question':
      return <QuestionPaper question={row.question} side={row.side} />;
    case 'beside': {
      const { placed, moods } = row;
      const column = (
        <View
          key="moods"
          style={{ width: at(MOOD_ROOM), gap: at(14), paddingTop: at(vary(moods[0].id, 'drop', 2, 18)) }}>
          {moods.map((mood) => (
            <Mood key={mood.id} mood={mood} />
          ))}
        </View>
      );
      const picture = <Picture key="picture" {...placed} />;
      return (
        <View style={[styles.row, styles.apart, { paddingHorizontal: at(EDGE) }, rowRoom(at)]}>
          {placed.side === 'left' ? [picture, column] : [column, picture]}
        </View>
      );
    }
    case 'pictures': {
      const [first, second] = row.placed;
      const alone = first.side === 'left' ? styles.left : styles.right;
      return (
        <View
          style={[
            styles.row,
            second ? styles.apart : alone,
            { paddingHorizontal: at(second ? EDGE + 2 : loneEdge(first)) },
            rowRoom(at),
          ]}>
          {hasFreeSide(row) ? (
            <FreePlace
              pick={chance(`doodle ${row.key}`)}
              side={otherSide(first.side)}
              edge={vary(row.key, 'edge', 8, 16)}
              top={vary(row.key, 'top', 20, 60)}
            />
          ) : null}
          {row.placed.map((placed) => (
            <Picture key={placed.picture.id} {...placed} />
          ))}
        </View>
      );
    }
    case 'moods':
      return (
        <View
          style={[
            styles.row,
            row.side === 'left' ? styles.left : styles.right,
            { paddingHorizontal: at(EDGE - 6), gap: at(8), paddingTop: at(4), paddingBottom: at(14) },
          ]}>
          {hasFreeSide(row) ? (
            <FreePlace
              pick={chance(`doodle ${row.key}`)}
              side={otherSide(row.side)}
              edge={vary(row.key, 'edge', 22, 34)}
              top={vary(row.key, 'top', 8, 36)}
            />
          ) : null}
          {row.moods.map((mood) => (
            <View
              key={mood.id}
              style={{
                width: at(row.isWide ? WIDE_MOOD_ROOM : MOOD_ROOM),
                paddingTop: at(vary(mood.id, 'drop', 0, 16)),
              }}>
              <Mood mood={mood} />
            </View>
          ))}
        </View>
      );
  }
});

const otherSide = (side: 'left' | 'right') => (side === 'left' ? 'right' : 'left');

type FreePlaceProps = {
  /** Which doodle, from 0 up to 1. */
  pick: number;
  side: 'left' | 'right';
  /** On the board. */
  edge: number;
  top: number;
};

/** A doodle on the side of a row where nothing else is, so it never runs into words. */
function FreePlace({ pick, side, edge, top }: FreePlaceProps) {
  const { at } = useBoard();
  return (
    <View
      style={[
        styles.freePlace,
        { height: at(SCRIBBLE.height), top: at(top) },
        side === 'left' ? { left: at(edge) } : { right: at(edge) },
      ]}>
      <Scribble pick={pick} />
    </View>
  );
}

/** For the tape above, and the air below. */
const rowRoom = (at: (size: number) => number) => ({ paddingTop: at(15), paddingBottom: at(15) });

/** One on its own is not pressed against the edge. */
const loneEdge = ({ picture, isLarge }: PlacedPicture) =>
  EDGE + vary(picture.id, 'place', 4, isLarge ? 60 : 40);

type DayLabelProps = { label: Extract<MemoryRow, { type: 'label' }> };

function DayLabel({ label }: DayLabelProps) {
  const { key, text, side, turn, isFirst, isPrivateDay, doodle } = label;
  const { at } = useBoard();
  const isPaired = Boolean(usePairingStatus().status?.pair);
  return (
    <View
      style={[
        side === 'left' ? styles.startsLeft : styles.startsRight,
        { paddingHorizontal: at(26), paddingTop: at(isFirst ? 0 : 22) },
      ]}>
      {doodle === null ? null : (
        <FreePlace
          pick={doodle}
          side={otherSide(side)}
          edge={vary(key, 'edge', 16, 30)}
          top={isFirst ? -6 : vary(key, 'top', 4, 16)}
        />
      )}
      <Text
        {...FIXED_TEXT}
        accessibilityRole="header"
        style={[
          styles.label,
          { fontSize: at(26), lineHeight: at(26 * HAND_LINE) },
          { transform: [{ rotate: `${turn}deg` }] },
        ]}>
        {text}
      </Text>
      {isPrivateDay && isPaired ? <Note text={ONLY_YOU} /> : null}
    </View>
  );
}

const LARGE = 226;
const SMALL = 160;

function Picture({ picture, isLarge, side }: PlacedPicture) {
  const { at } = useBoard();
  const open = useOpenMemory();
  const uri = usePicture(picture.id);
  const { whose, note } = useOwner(picture);
  const { id, caption } = picture;
  const lean = side === 'left' ? -1 : 1;
  const width = isLarge ? LARGE : SMALL;
  const tape = {
    left: width * vary(id, 'tape', 0.27, 0.38),
    width: isLarge ? 74 : 64,
    turn: -lean * vary(id, 'tape turn', 3, 5),
  };
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={say(`${whose} picture`, caption, note)}
      onPress={() => open('picture', id)}
      style={usePressStyle({ marginTop: isLarge ? 0 : at(vary(id, 'drop', 0, 10)) })}>
      <TapedPicture
        uri={uri}
        width={width}
        height={Math.round(isLarge ? vary(id, 'height', 160, 184) : vary(id, 'height', 122, 138))}
        turn={lean * vary(id, 'turn', isLarge ? 2 : 1.2, isLarge ? 3 : 2.6)}
        tape={tape}
        caption={caption}
        note={note}
      />
    </Pressable>
  );
}

const MOOD_ROOM = 82;
const WIDE_MOOD_ROOM = 120;
const BUBBLE = 60;

function Mood({ mood }: { mood: MoodMemory }) {
  const { at } = useBoard();
  const open = useOpenMemory();
  const { name, note } = useOwner(mood);
  const { id, emoji, words } = mood;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={say(name, sayEmoji(emoji), words, note)}
      onPress={() => open('mood', id)}
      style={usePressStyle(styles.mood)}>
      <Blob width={at(BUBBLE)} color={colors.white}>
        <Emoji emoji={emoji} size={at(34)} />
      </Blob>
      <Text
        {...FIXED_TEXT}
        numberOfLines={1}
        style={[styles.name, { fontSize: at(18), lineHeight: at(18 * HAND_LINE) }]}>
        {mood.mine ? 'you' : name}
      </Text>
      {words ? (
        <Text
          {...FIXED_TEXT}
          numberOfLines={2}
          style={[styles.words, { fontSize: at(16), lineHeight: at(16 * HAND_LINE) }]}>
          {words}
        </Text>
      ) : null}
      {note ? (
        <Text
          {...FIXED_TEXT}
          style={[styles.words, { fontSize: at(15), lineHeight: at(15 * HAND_LINE) }]}>
          {note}
        </Text>
      ) : null}
    </Pressable>
  );
}

const QUESTION_WIDTH = 282;

/** Both answers to one question. */
function QuestionPaper({ question, side }: { question: QuestionMemory; side: 'left' | 'right' }) {
  const { at } = useBoard();
  const open = useOpenMemory();
  const said = useSaid(question);
  const { note } = useOwner(question);
  const { id } = question;
  const lean = side === 'left' ? -1 : 1;
  return (
    <View
      style={[
        styles.row,
        side === 'left' ? styles.left : styles.right,
        { paddingHorizontal: at(EDGE) },
        rowRoom(at),
      ]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={say(question.question, ...said.map(({ name, words }) => `${name}: ${words}`), note)}
        onPress={() => open('question', id)}
        style={usePressStyle(null)}>
        <Paper
          width={QUESTION_WIDTH}
          minHeight={110}
          turn={lean * vary(id, 'turn', 0.8, 1.8)}
          tape={{ left: QUESTION_WIDTH * vary(id, 'tape', 0.3, 0.5), width: 70, turn: -lean * vary(id, 'tape turn', 3, 5) }}
          style={{ paddingHorizontal: at(18), paddingTop: at(20), paddingBottom: at(20), gap: at(10) }}>
          <Text style={[styles.question, { fontSize: at(23), lineHeight: at(23 * HAND_LINE) }]}>
            {question.question}
          </Text>
          <Answers all={said} size={19} />
          {note ? <Note text={note} /> : null}
        </Paper>
      </Pressable>
    </View>
  );
}

/** What each has said, as far as it is still here. */
export function useSaid({ my_words, their_words }: QuestionMemory): Said[] {
  const partner = usePairingStatus().status?.pair?.partner.display_name;
  const mine = { name: 'You', words: my_words };
  return partner && their_words !== null ? [mine, { name: partner, words: their_words }] : [mine];
}

const GOAL_WIDTH = 350;

function GoalPage({ goal }: { goal: GoalMemory }) {
  const { at } = useBoard();
  const { width: w, height: h, onLayout } = useBoardSize(GOAL_WIDTH, 246);
  const { name, note } = useOwner(goal);
  const { id, title, pictures } = goal;
  const facts = goalFacts(goal);
  const turn = vary(id, 'turn', -1.4, 1.4);
  return (
    <View style={[styles.goalRow, rowRoom(at)]}>
      <View
        onLayout={onLayout}
        style={{
          width: at(GOAL_WIDTH),
          paddingHorizontal: at(22),
          paddingTop: at(15),
          paddingBottom: at(17),
          transform: [{ rotate: `${turn}deg` }],
        }}>
        <Svg
          aria-hidden
          width={at(w)}
          height={at(h)}
          viewBox={`0 0 ${w} ${h}`}
          style={styles.goalPaper}>
          <Path d={onionPath(w, h)} fill={colors.onion} />
        </Svg>
        <Tape left={36} width={80} turn={-6} />
        <Tape left={236} width={80} turn={5} />
        <View accessible style={{ paddingRight: at(56) }}>
          <Text
            {...FIXED_TEXT}
            style={[styles.did, { fontSize: at(34), lineHeight: at(34 * HAND_LINE) }]}>
            {`${name} did it!`}
          </Text>
          <Text {...FIXED_TEXT} style={[styles.goalTitle, { fontSize: at(16), lineHeight: at(21) }]}>
            {`${title}, finished`}
          </Text>
        </View>
        <View aria-hidden style={[styles.flag, { right: at(18), top: at(16) }]}>
          <Flag width={at(56)} />
        </View>
        {pictures.length > 0 ? (
          <View style={[styles.proofs, { gap: at(13), paddingTop: at(14), paddingBottom: at(8) }]}>
            {pictures.map((path) => (
              <Proof key={path} path={path} goal={goal} />
            ))}
          </View>
        ) : null}
        {facts || note ? (
          <View accessible style={{ paddingTop: at(8) }}>
            {facts ? (
              <Text
                {...FIXED_TEXT}
                style={[styles.facts, { fontSize: at(20), lineHeight: at(20 * HAND_LINE) }]}>
                {facts}
              </Text>
            ) : null}
            {note ? <Note text={note} color={colors.white} /> : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

function Proof({ path, goal }: { path: string; goal: GoalMemory }) {
  const { at } = useBoard();
  const open = useOpenMemory();
  const uri = usePicture(path);
  const { whose } = useOwner(goal);
  const size = { width: at(92), height: at(92) };
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={say(`${whose} picture`, goal.title)}
      onPress={() => open('proof', path)}
      style={usePressStyle(null)}>
      <View
        style={[styles.proof, size, { transform: [{ rotate: `${vary(path, 'turn', -4, 4)}deg` }] }]}>
        {uri ? (
          <Image
            testID="taped-picture"
            source={{ uri }}
            resizeMode="cover"
            resizeMethod="resize"
            fadeDuration={0}
            style={styles.fill}
          />
        ) : (
          <View style={styles.fill} />
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start' },
  freePlace: { position: 'absolute' },
  apart: { justifyContent: 'space-between' },
  left: { justifyContent: 'flex-start' },
  right: { justifyContent: 'flex-end' },
  startsLeft: { alignItems: 'flex-start' },
  startsRight: { alignItems: 'flex-end' },
  label: { fontFamily: fonts.hand, color: colors.ink },
  mood: { alignItems: 'center' },
  name: { fontFamily: fonts.hand, color: colors.ink, textAlign: 'center' },
  words: { fontFamily: fonts.hand, color: colors.inkSoft, textAlign: 'center' },
  question: { fontFamily: fonts.hand, color: colors.ink },
  goalRow: { alignItems: 'center' },
  goalPaper: { position: 'absolute', left: 0, top: 0 },
  did: { fontFamily: fonts.hand, color: colors.white },
  goalTitle: { fontFamily: fonts.semiBold, color: colors.white },
  flag: { position: 'absolute', transform: [{ rotate: '8deg' }] },
  proofs: { flexDirection: 'row' },
  proof: { padding: 5, backgroundColor: colors.white },
  fill: { flex: 1, backgroundColor: colors.pink },
  facts: { fontFamily: fonts.hand, color: colors.white },
});
