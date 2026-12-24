import { createContext, use, useState } from 'react';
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
import { DashedPath, DriftingPath, PopOnChange, useFlow } from '@/components/motion';
import { TapedPicture } from '@/components/taped-picture';
import {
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
  /** What a tap on the heart does. */
  heart?: { label: string; onPress: () => void };
  /** The picture under a to-do that waits: undefined while it is on its way. */
  proof?: { uri: string | undefined };
};

type TrailProps = {
  rows: TrailRow[];
  /** Beside the flag. */
  end: string;
  /** Makes the words beside the flag a button. */
  onEnd?: () => void;
  isBusy: boolean;
  /** How far down the page the part with this trail starts. */
  partTop?: number;
};

/** Where the hearts are across the board, a little uneven. The flag takes the next place. */
const ACROSS = [42, 82, 46, 84, 48, 80];
/** From one heart to the next, unless a row needs more. */
const STEP = 65;
/** How far the line bends away. */
const BEND = 18;
const HAND = 17;

const acrossAt = (index: number) => ACROSS[index % ACROSS.length];

type Point = [x: number, y: number];
type Piece = { points: Point[]; before: number };

const pointAt = ([a, b, c, d]: Point[], t: number): Point => {
  const along = (axis: 0 | 1) =>
    (1 - t) ** 3 * a[axis] +
    3 * (1 - t) ** 2 * t * b[axis] +
    3 * (1 - t) * t ** 2 * c[axis] +
    t ** 3 * d[axis];
  return [along(0), along(1)];
};

const LENGTH_STEPS = 24;

function lengthOf(points: Point[]): number {
  let length = 0;
  for (let step = 0; step < LENGTH_STEPS; step += 1) {
    const [x0, y0] = pointAt(points, step / LENGTH_STEPS);
    const [x1, y1] = pointAt(points, (step + 1) / LENGTH_STEPS);
    length += Math.hypot(x1 - x0, y1 - y0);
  }
  return length;
}

/** The line from heart to heart, bending outwards at each. One piece for each step. */
function trailPieces(middles: number[]): Piece[] {
  let before = 0;
  return middles.slice(1).map((y1, index) => {
    const [x0, x1, y0] = [acrossAt(index), acrossAt(index + 1), middles[index]];
    const reach = Math.max((y1 - y0) / 2, 34);
    const out = index % 2 === 0 ? -BEND : BEND;
    const points: Point[] = [[x0, y0], [x0 + out, y0 + reach], [x1 - out, y1 - reach], [x1, y1]];
    const piece = { points, before };
    before += lengthOf(points);
    return piece;
  });
}

/** Room around a piece for the pen. */
const PEN = 3;

/** A steady distance to scroll before the trail looks again at what is on the screen. */
export const SCROLL_STEP = 200;
/** How many of those steps the page has been scrolled. */
export const ScrolledSteps = createContext(0);

/**
 * Each piece is a small drawing of its own. Moving dashes are drawn again for every frame, and one
 * drawing as tall as the list is too much for some phones. Only pieces on the screen move.
 */
function TrailLine({ middles, top }: { middles: number[]; top: number }) {
  const { at } = useBoard();
  const { height } = useWindowDimensions();
  const { flow, isMoving } = useFlow();
  const scrolled = use(ScrolledSteps) * SCROLL_STEP - top;
  return trailPieces(middles).map(({ points, before }, index) => {
    const across = points.map(([x]) => x);
    const [left, right] = [Math.min(...across) - PEN, Math.max(...across) + PEN];
    const [start, end] = [points[0][1] - PEN, points[3][1] + PEN];
    const isOnScreen = at(end) > scrolled && at(start) < scrolled + SCROLL_STEP + height;
    const [from, ...rest] = points.map((point) => point.join(' '));
    const line = {
      d: `M${from}C${rest.join(' ')}`,
      before,
      fill: 'none',
      stroke: colors.onion,
      strokeWidth: 3,
      strokeLinecap: 'round',
    } as const;
    return (
      <Svg
        key={index}
        width={at(right - left)}
        height={at(end - start)}
        viewBox={`${left} ${start} ${right - left} ${end - start}`}
        style={{ position: 'absolute', left: at(left), top: at(start) }}>
        {isMoving && isOnScreen ? <DriftingPath {...line} flow={flow} /> : <DashedPath {...line} />}
      </Svg>
    );
  });
}

/** Room for the finger around a heart, also on the narrowest phones. */
const TAP = 54;

const EMPTY_HEIGHT = 2 * STEP;

/** Where a trail will be: one heart that waits, the line, and the flag. */
export function EmptyTrail() {
  const { at } = useBoard();
  const [heart, flag] = [STEP / 2, STEP * 1.5];
  return (
    <View aria-hidden style={{ height: at(EMPTY_HEIGHT) }}>
      <TrailLine middles={[heart, flag]} top={0} />
      <View style={{ position: 'absolute', ...placeOf(at, 0, heart, TRAIL_HEART, HEART_MIDDLE) }}>
        <TrailHeart state="waiting" />
      </View>
      <View style={{ position: 'absolute', ...placeOf(at, 1, flag, TRAIL_FLAG, 0.5) }}>
        <TrailFlag />
      </View>
    </View>
  );
}

/** The heart's own middle is a little above the middle of its square. */
const HEART_MIDDLE = 0.452;

const placeOf = (
  at: (size: number) => number,
  index: number,
  middle: number,
  size: number,
  down: number
) => ({ left: at(acrossAt(index) - 0.5 * size), top: at(middle - down * size) });

/** This week's to-dos, from the first heart down to the flag. */
export function Trail({ rows, end, onEnd, isBusy, partTop = 0 }: TrailProps) {
  const { at, scale } = useBoard();
  // Rows grow with their words, so the hearts go where the rows turn out to be.
  const [tops, setTops] = useState<Record<string, number>>({});
  const [heights, setHeights] = useState<Record<string, number>>({});

  const ids = [...rows.map(({ todo }) => todo.id), 'flag'];
  const middles = ids.map((id, index) => {
    const top = tops[id] ?? index * at(STEP);
    return (top + (heights[id] ?? at(STEP)) / 2) / scale;
  });
  const [top, setTop] = useState(0);

  const measureRow = (id: string) => ({ nativeEvent }: LayoutChangeEvent) =>
    setTops((now) => ({ ...now, [id]: nativeEvent.layout.y }));
  const measureWords = (id: string) => ({ nativeEvent }: LayoutChangeEvent) =>
    setHeights((now) => ({ ...now, [id]: nativeEvent.layout.height }));

  const place = (index: number, size: number, down: number): ViewStyle => ({
    position: 'absolute',
    ...placeOf(at, index, middles[index], size, down),
  });

  return (
    <View onLayout={({ nativeEvent }) => setTop(nativeEvent.layout.y)}>
      <View aria-hidden style={styles.drawing}>
        <TrailLine middles={middles} top={partTop + top} />
        {rows.map(({ todo }, index) => (
          <PopOnChange
            key={todo.id}
            value={todo.state}
            isAllowed={todo.state === 'done'}
            style={place(index, TRAIL_HEART, HEART_MIDDLE)}>
            <TrailHeart state={todo.state} />
          </PopOnChange>
        ))}
        <View style={place(rows.length, TRAIL_FLAG, 0.5)}>
          <TrailFlag />
        </View>
      </View>
      {rows.map((row) => (
        <View
          key={row.todo.id}
          testID={`row-${row.todo.words}`}
          onLayout={measureRow(row.todo.id)} style={{ paddingLeft: at(118) }}>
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
      {rows.map(({ todo, heart, button }, index) => {
        if (!heart) return null;
        // When the row's button does the same, a screen reader needs only the button.
        const isExtra = button?.onPress === heart.onPress;
        return (
          <Pressable
            key={todo.id}
            testID={`heart-${todo.words}`}
            accessible={!isExtra}
            accessibilityRole="button"
            accessibilityLabel={isExtra ? undefined : heart.label}
            disabled={isBusy}
            onPress={heart.onPress}
            style={place(index, TAP, 0.5)}>
            <View style={{ width: at(TAP), height: at(TAP) }} />
          </Pressable>
        );
      })}
      <View
        onLayout={(event) => {
          measureRow('flag')(event);
          measureWords('flag')(event);
        }}
        style={[
          styles.row,
          { minHeight: at(STEP), paddingLeft: at(118), paddingRight: at(20) },
        ]}>
        {onEnd ? (
          <Button kind="smallSoft" title={end} onPress={onEnd} style={styles.endButton} />
        ) : (
          <Text
            {...FIXED_TEXT}
            style={[styles.end, { fontSize: at(21), lineHeight: at(21 * HAND_LINE) }]}>
            {end}
          </Text>
        )}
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
    // Or else the words of a short row stay at its top, above the middle of the heart.
    alignContent: 'center',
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
  endButton: { flexShrink: 1 },
  end: { flex: 1, fontFamily: fonts.hand, color: colors.ink },
});
