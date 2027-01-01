import { memo, useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedProps,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { Path } from 'react-native-svg';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { DoodleDrawing, DoodleSheet, PEN, PENS, doodleHeight } from '@/components/doodle';
import { LINE } from '@/components/paper';
import { MIN_TAP, colors, useBoard } from '@/components/theme';
import { Announcement, Button } from '@/components/ui';
import { addStroke, cornerBefore, endOf, isFull, pointsIn, startOf, thin } from '@/lib/doodle';
import { DOODLE, type Doodle } from '@/types/notes';

/** On the board: as wide as the lines of the paper it is on. */
const WIDTH = 310;
/** As far apart as those for the words. */
const RULES = [1, 2, 3, 4].map((i) => (i * LINE * DOODLE.width) / WIDTH);
const PEN_NAMES = ['Dark pen', 'Rose pen'];

type DoodleFieldProps = {
  doodle: Doodle;
  onChange: (change: (doodle: Doodle) => Doodle) => void;
  /** Takes back the last change, which can be "Clear". Null when there is none. */
  onUndo: (() => void) | null;
  isEditable: boolean;
  /** Where it is on the paper, once. */
  onPlace: (y: number) => void;
};

/** The place to draw, with two pens. */
export function DoodleField({ doodle, onChange, onUndo, isEditable, onPlace }: DoodleFieldProps) {
  const { at } = useBoard();
  const [pen, setPen] = useState(0);
  const isAtLimit = isFull(doodle);
  const count = doodle.length;
  const addLine = useCallback(
    (points: number[]) => onChange((now) => addStroke(now, pen, points)),
    [onChange, pen]
  );
  return (
    <View
      onLayout={({ nativeEvent }) => onPlace(nativeEvent.layout.y)}
      style={[styles.field, { paddingTop: at(14), gap: at(10) }]}>
      <View
        accessible
        accessibilityLabel={`Place to draw, ${count} ${count === 1 ? 'line' : 'lines'}`}>
        <FaintRules />
        <DoodleDrawing doodle={doodle} width={WIDTH} />
        <Finger
          color={PENS[pen]}
          room={DOODLE.points - pointsIn(doodle)}
          isEnabled={isEditable && !isAtLimit}
          onLine={addLine}
        />
      </View>
      <View style={styles.tools}>
        <View accessibilityRole="radiogroup" style={styles.pens}>
          {PENS.map((color, i) => (
            <Pressable
              key={color}
              accessibilityRole="radio"
              accessibilityLabel={PEN_NAMES[i]}
              accessibilityState={{ checked: i === pen }}
              onPress={() => setPen(i)}
              style={styles.pen}>
              <View style={[styles.ring, i === pen && styles.chosen]}>
                <View style={[styles.ink, { backgroundColor: color }]} />
              </View>
            </Pressable>
          ))}
        </View>
        <Button
          kind="tag"
          title="Undo"
          disabled={!isEditable || !onUndo}
          onPress={() => onUndo?.()}
          style={styles.tool}
        />
        <Button
          kind="tag"
          title="Clear"
          disabled={!isEditable || count === 0}
          onPress={() => onChange(() => [])}
          style={styles.tool}
        />
      </View>
      <Announcement isInRow message={isAtLimit ? "That's as much as fits." : null} />
    </View>
  );
}

const FaintRules = memo(function FaintRules() {
  return (
    <DoodleSheet width={WIDTH}>
      {RULES.map((y) => (
        <Path
          key={y}
          d={`M4 ${y}C300 ${y - 4} 700 ${y + 5} 996 ${y - 1}`}
          fill="none"
          stroke={colors.fold}
          strokeOpacity={0.55}
          strokeWidth={4}
        />
      ))}
    </DoodleSheet>
  );
});

type Line = {
  id: number;
  points: number[];
  /** The drawing of it up to the point before the last, which can't change any more. */
  drawn: string;
};

const AnimatedPath = Animated.createAnimatedComponent(Path);
/** Points closer than this are the same place. */
const STEP = 4;
const NO_FINGER = -1;
/** By then a finished line is on the sheet itself. */
const SHOWN_MS = 120;

function forget(lines: SharedValue<Line[]>, id: number) {
  'worklet';
  lines.set(lines.get().filter((line) => line.id !== id));
}

type FingerProps = {
  color: string;
  /** How many points still fit. */
  room: number;
  isEnabled: boolean;
  onLine: (points: number[]) => void;
};

/**
 * Follows the first finger, on the thread that draws, so nothing else the app does holds the line up.
 * The gesture is there from the first movement on, before the page could scroll with it.
 */
const Finger = memo(function Finger({ color, room, isEnabled, onLine }: FingerProps) {
  const { at } = useBoard();
  const toSheet = DOODLE.width / at(WIDTH);
  const finger = useSharedValue(NO_FINGER);
  const lastId = useSharedValue(0);
  const lines = useSharedValue<Line[]>([]);
  // Not a plain number: then the gesture would be set up again after each line.
  const left = useSharedValue(room);
  useEffect(() => {
    left.value = room;
  }, [left, room]);

  const keep = useCallback(
    (id: number, points: number[]) => {
      onLine(points);
      setTimeout(() => scheduleOnUI(forget, lines, id), SHOWN_MS);
    },
    // The same one for as long as this is here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onLine]
  );

  function finish() {
    'worklet';
    finger.value = NO_FINGER;
    const line = lines.get().at(-1);
    if (line) scheduleOnRN(keep, line.id, line.points);
  }

  function addPoint({ x, y }: { x: number; y: number }) {
    'worklet';
    const line = lines.get().at(-1);
    if (!line) return;
    const { points } = line;
    const px = Math.round(Math.min(DOODLE.width, Math.max(0, x * toSheet)));
    const py = Math.round(Math.min(DOODLE.height, Math.max(0, y * toSheet)));
    const isFirst = points.length === 0;
    if (!isFirst && Math.hypot(px - points.at(-2)!, py - points.at(-1)!) < STEP) return;
    points.push(px, py);
    const count = points.length / 2;
    if (isFirst) line.drawn = startOf(points);
    else if (count > 2) line.drawn += cornerBefore(points, count - 1);
    // Most points are not needed, so the pen only stops when they do not fit without those either.
    if (count > left.value) {
      const needed = thin(points);
      line.points = needed;
      line.drawn = startOf(needed);
      for (let i = 2; i < needed.length / 2; i += 1) line.drawn += cornerBefore(needed, i);
    }
    lines.set([...lines.get()]);
    if (line.points.length / 2 >= left.value) finish();
  }

  const pan = usePanGesture({
    enabled: isEnabled,
    minDistance: 0,
    shouldCancelWhenOutside: false,
    onTouchesDown: ({ changedTouches }) => {
      'worklet';
      // Another finger, or the side of a hand.
      if (finger.value !== NO_FINGER) return;
      const [touch] = changedTouches;
      finger.value = touch.id;
      lastId.value += 1;
      lines.set([...lines.get(), { id: lastId.value, points: [], drawn: '' }]);
      addPoint(touch);
    },
    onTouchesMove: ({ changedTouches }) => {
      'worklet';
      const touch = changedTouches.find(({ id }) => id === finger.value);
      if (touch) addPoint(touch);
    },
    onTouchesUp: ({ changedTouches }) => {
      'worklet';
      if (changedTouches.some(({ id }) => id === finger.value)) finish();
    },
    onTouchesCancel: () => {
      'worklet';
      if (finger.value !== NO_FINGER) finish();
    },
  });

  const animatedProps = useAnimatedProps(() => ({
    d: lines.get().map(({ points, drawn }) => drawn + endOf(points)).join('') || 'M0 0',
  }));
  return (
    <GestureDetector gesture={pan}>
      {/* Takes the touch, or a dot would put the keyboard away and move the page. */}
      <View
        testID="finger"
        collapsable={false}
        onStartShouldSetResponder={() => true}
        style={[styles.finger, { width: at(WIDTH), height: at(doodleHeight(WIDTH)) }]}>
        <DoodleSheet width={WIDTH}>
          <AnimatedPath {...PEN} stroke={color} animatedProps={animatedProps} />
        </DoodleSheet>
      </View>
    </GestureDetector>
  );
});

const styles = StyleSheet.create({
  field: { alignItems: 'flex-start' },
  finger: { position: 'absolute', left: 0, top: 0 },
  // Undo and Clear go under the pens with large text.
  tools: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  pens: { flexDirection: 'row', marginLeft: -6 },
  tool: { paddingHorizontal: 13 },
  pen: { width: MIN_TAP, height: MIN_TAP, alignItems: 'center', justifyContent: 'center' },
  ring: { padding: 4, borderRadius: 20, borderWidth: 2, borderColor: 'transparent' },
  chosen: { borderColor: colors.onion },
  ink: { width: 24, height: 24, borderRadius: 12 },
});
