import { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg from 'react-native-svg';

import { TRAIL_FLAG, TRAIL_HEART, TrailFlag, TrailHeart } from '@/components/drawing';
import { FlowingPath, PopOnChange } from '@/components/motion';
import { TapedPicture } from '@/components/taped-picture';
import {
  BOARD_WIDTH,
  FIXED_TEXT,
  HAND_LINE,
  colors,
  corners,
  fonts,
  useBoard,
} from '@/components/theme';
import { AppText, Button, usePressStyle } from '@/components/ui';
import type { Todo } from '@/types/goals';

export type TrailRow = {
  todo: Todo;
  /** Under the words. */
  line: string | null;
  /** The row's one button. */
  button?: { title: string; isMain?: boolean; onPress: () => void };
  onOpen?: () => void;
  /** The picture under a to-do that waits: undefined while it is on its way. */
  proof?: { uri: string | undefined };
};

type TrailProps = {
  rows: TrailRow[];
  /** Beside the flag. */
  end: string;
  isBusy: boolean;
};

/** Where the hearts are across the board, a little uneven. The flag takes the next place. */
const ACROSS = [42, 82, 46, 84, 48, 80];
/** From one heart to the next, unless a row needs more. */
const STEP = 65;
/** How far the line bends away. */
const BEND = 18;
const HAND = 17;

const acrossAt = (index: number) => ACROSS[index % ACROSS.length];

/** The line from heart to heart, bending outwards at each. */
function trailPath(middles: number[]): string {
  return middles.slice(1).reduce((path, y1, index) => {
    const [x0, x1, y0] = [acrossAt(index), acrossAt(index + 1), middles[index]];
    const reach = Math.max((y1 - y0) / 2, 34);
    const out = index % 2 === 0 ? -BEND : BEND;
    return `${path}C${x0 + out} ${y0 + reach} ${x1 - out} ${y1 - reach} ${x1} ${y1}`;
  }, `M${acrossAt(0)} ${middles[0]}`);
}

/** This week's to-dos, from the first heart down to the flag. */
export function Trail({ rows, end, isBusy }: TrailProps) {
  const { at, scale } = useBoard();
  // Rows grow with their words, so the hearts go where the rows turn out to be.
  const [tops, setTops] = useState<Record<string, number>>({});
  const [heights, setHeights] = useState<Record<string, number>>({});

  const ids = [...rows.map(({ todo }) => todo.id), 'flag'];
  const middles = ids.map((id, index) => {
    const top = tops[id] ?? index * at(STEP);
    return (top + (heights[id] ?? at(STEP)) / 2) / scale;
  });
  const bottom = middles[middles.length - 1] + TRAIL_FLAG / 2;

  const measureRow = (id: string) => ({ nativeEvent }: LayoutChangeEvent) =>
    setTops((now) => ({ ...now, [id]: nativeEvent.layout.y }));
  const measureWords = (id: string) => ({ nativeEvent }: LayoutChangeEvent) =>
    setHeights((now) => ({ ...now, [id]: nativeEvent.layout.height }));

  const place = (index: number, size: number, x: number, y: number): ViewStyle => ({
    position: 'absolute',
    left: at(acrossAt(index) - x * size),
    top: at(middles[index] - y * size),
  });

  return (
    <View>
      <View aria-hidden style={styles.drawing}>
        <Svg width={at(BOARD_WIDTH)} height={at(bottom)} viewBox={`0 0 ${BOARD_WIDTH} ${bottom}`}>
          <FlowingPath
            d={trailPath(middles)}
            fill="none"
            stroke={colors.onion}
            strokeWidth={3}
            strokeLinecap="round"
          />
        </Svg>
        {rows.map(({ todo }, index) => (
          <PopOnChange
            key={todo.id}
            value={todo.state}
            isAllowed={todo.state === 'done'}
            // The heart's own middle is a little above the middle of its square.
            style={place(index, TRAIL_HEART, 0.5, 0.452)}>
            <TrailHeart state={todo.state} />
          </PopOnChange>
        ))}
        <View style={place(rows.length, TRAIL_FLAG, 0.5, 0.5)}>
          <TrailFlag />
        </View>
      </View>
      {rows.map((row) => (
        <View key={row.todo.id} onLayout={measureRow(row.todo.id)} style={{ paddingLeft: at(118) }}>
          <View
            onLayout={measureWords(row.todo.id)}
            style={[styles.row, { minHeight: at(STEP), paddingRight: at(20) }]}>
            <Words {...row} />
            {row.button ? (
              <Button
                kind={row.button.isMain ? 'small' : 'smallSoft'}
                title={row.button.title}
                label={`${row.button.title}: ${row.todo.words}`}
                disabled={isBusy}
                onPress={row.button.onPress}
                style={styles.button}
              />
            ) : null}
          </View>
          {row.proof ? <Proof {...row} uri={row.proof.uri} /> : null}
        </View>
      ))}
      <View
        onLayout={(event) => {
          measureRow('flag')(event);
          measureWords('flag')(event);
        }}
        style={[
          styles.row,
          { minHeight: at(STEP), paddingLeft: at(118), paddingRight: at(20) },
        ]}>
        <Text
          {...FIXED_TEXT}
          style={[styles.end, { fontSize: at(21), lineHeight: at(21 * HAND_LINE) }]}>
          {end}
        </Text>
      </View>
    </View>
  );
}

function Words({ todo, line, onOpen }: TrailRow) {
  const { fontScale } = useWindowDimensions();
  const room = [styles.words, { flexBasis: 100 * fontScale }];
  const pressStyle = usePressStyle(room);
  const content = (
    <>
      <AppText style={styles.title}>{todo.words}</AppText>
      {line ? <AppText style={styles.line}>{line}</AppText> : null}
    </>
  );
  // An open to-do has no line that says so, only its heart.
  const label = [todo.words, todo.state === 'open' && 'to do', line].filter(Boolean).join(', ');
  if (!onOpen) {
    return (
      <View accessible accessibilityLabel={label} style={room}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onOpen}
      style={pressStyle}>
      {content}
    </Pressable>
  );
}

function Proof({ todo, onOpen, uri }: TrailRow & { uri: string | undefined }) {
  const { at } = useBoard();
  const style: StyleProp<ViewStyle> = [
    styles.proof,
    { marginLeft: at(6), marginTop: at(10), marginBottom: at(6) },
  ];
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={`Picture: ${todo.words}`}
      onPress={onOpen}
      style={usePressStyle(style)}>
      <TapedPicture uri={uri} width={172} caption="proof!" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  drawing: { ...StyleSheet.absoluteFill, pointerEvents: 'none' },
  // With large text the button moves below the words.
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 10,
    paddingVertical: 1,
  },
  words: { flexGrow: 1, flexShrink: 1, minHeight: 44, justifyContent: 'center' },
  title: { fontFamily: fonts.semiBold, fontSize: 17, lineHeight: 21 },
  line: {
    fontFamily: fonts.hand,
    fontSize: HAND,
    lineHeight: HAND * HAND_LINE,
    marginTop: -2,
    color: colors.inkSoft,
  },
  button: { minHeight: 44, paddingHorizontal: 16, ...corners(14, 11, 15, 12) },
  proof: { alignSelf: 'flex-start' },
  end: { flex: 1, fontFamily: fonts.hand, color: colors.ink },
});
