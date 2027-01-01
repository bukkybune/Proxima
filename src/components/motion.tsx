import { useIsFocused } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  cancelAnimation,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type CSSAnimationProperties,
  type SharedValue,
} from 'react-native-reanimated';
import { Path, type PathProps } from 'react-native-svg';

import { TitleHeart } from '@/components/drawing';
import { FIXED_TEXT, useBoard } from '@/components/theme';
import { useForeground } from '@/state/foreground';
import { useIsStill } from '@/state/reduce-motion';

const scaleTo = (scale: number) => ({ transform: [{ scale }] });
const turnTo = (degrees: number) => ({ transform: [{ rotate: `${degrees}deg` }] });

const BEAT: CSSAnimationProperties = {
  animationName: {
    '0%': scaleTo(1),
    '72%': scaleTo(1),
    '80%': scaleTo(1.035),
    '86%': scaleTo(1),
    '92%': scaleTo(1.02),
    '100%': scaleTo(1),
  },
  animationDuration: '4s',
  animationTimingFunction: 'ease-in-out',
  animationIterationCount: 'infinite',
};

const POP: CSSAnimationProperties = {
  animationName: { '0%': scaleTo(0.4), '60%': scaleTo(1.2), '100%': scaleTo(1) },
  animationDuration: '0.4s',
  animationTimingFunction: 'ease-out',
};

/** The same, but hardly there. */
const TICK: CSSAnimationProperties = {
  animationName: { '0%': scaleTo(0.86), '60%': scaleTo(1.05), '100%': scaleTo(1) },
  animationDuration: '0.18s',
  animationTimingFunction: 'ease-out',
};

const WIG: CSSAnimationProperties = {
  animationName: {
    '0%': turnTo(0),
    '25%': turnTo(-6),
    '50%': turnTo(5),
    '75%': turnTo(-3),
    '100%': turnTo(0),
  },
  animationDuration: '0.5s',
  animationTimingFunction: 'ease-in-out',
};

type BoxProps = { children: ReactNode; style?: StyleProp<ViewStyle> };

/** Endless motion runs only on the screen that is showing. */
function useIsMoving(): boolean {
  const isStill = useIsStill();
  const isFocused = useIsFocused();
  const isOpen = useForeground();
  return !isStill && isFocused && isOpen;
}

type BeatProps = BoxProps & { late?: boolean; isOver?: boolean };

/** A heartbeat. The second heart on a screen is `late`. */
export function Beat({ children, style, late = false, isOver = false }: BeatProps) {
  const isMoving = useIsMoving() && !isOver;
  return (
    <Animated.View
      testID="beat"
      style={[style, isMoving && BEAT, isMoving && late && { animationDelay: '0.5s' }]}>
      {children}
    </Animated.View>
  );
}

type PopProps = BoxProps & { value: string | null; isAllowed?: boolean; isGentle?: boolean };

/** Pops when `value` changes, but not when the screen opens. */
export function PopOnChange({
  children,
  style,
  value,
  isAllowed = true,
  isGentle = false,
}: PopProps) {
  const isStill = useIsStill();
  const [shown, setShown] = useState({ value, changes: 0 });
  if (shown.value !== value) setShown({ value, changes: shown.changes + 1 });
  return (
    // A new key starts the motion again.
    <Animated.View
      key={shown.changes}
      testID="pop"
      style={[style, !isStill && isAllowed && shown.changes > 0 && (isGentle ? TICK : POP)]}>
      {children}
    </Animated.View>
  );
}

export const SLIP_MS = 320;

const SLIP: CSSAnimationProperties = {
  animationName: {
    '0%': { opacity: 1, transform: [{ translateX: 0 }] },
    '100%': { opacity: 0, transform: [{ translateX: 36 }] },
  },
  animationDuration: `${SLIP_MS}ms`,
  animationTimingFunction: 'ease-in',
  animationFillMode: 'forwards',
};

/** Goes to the side and fades. Whoever leaves it there for `SLIP_MS` then takes it away. */
export function SlipAway({ children, isLeaving }: { children: ReactNode; isLeaving: boolean }) {
  const isStill = useIsStill();
  return (
    <Animated.View
      testID="slip-away"
      style={[isLeaving && styles.untouched, isLeaving && !isStill && SLIP]}>
      {children}
    </Animated.View>
  );
}

/** Pops when `isOn` turns true. */
export function PopWhen({ children, isOn }: { children: ReactNode; isOn: boolean }) {
  return (
    <Animated.View testID="pop-when" style={isOn && POP}>
      {children}
    </Animated.View>
  );
}

const RISE_MS = 1_100;

const RISE: CSSAnimationProperties = {
  animationName: {
    '0%': { opacity: 0, transform: [{ translateY: 0 }, { scale: 0.6 }] },
    '15%': { opacity: 1 },
    '80%': { opacity: 1 },
    '100%': { opacity: 0, transform: [{ translateY: -330 }, { scale: 1.5 }] },
  },
  animationDuration: `${RISE_MS}ms`,
  animationTimingFunction: 'ease-out',
  animationFillMode: 'both',
};

type RisingEmojiProps = { emoji: string; size: number; onDone: () => void };

/** Give it a new key for each time. Render nothing when motion is reduced. */
export function RisingEmoji({ emoji, size, onDone }: RisingEmojiProps) {
  useEffect(() => {
    const timer = setTimeout(onDone, RISE_MS);
    return () => clearTimeout(timer);
  }, [onDone]);
  return (
    <Animated.View aria-hidden testID="rise" style={[styles.untouched, RISE]}>
      <Animated.Text {...FIXED_TEXT} style={{ fontSize: size, lineHeight: size * 1.3 }}>
        {emoji}
      </Animated.Text>
    </Animated.View>
  );
}

const rise = (x: number): CSSAnimationProperties['animationName'] => ({
  '0%': { opacity: 0, transform: [{ translateY: 0 }, { translateX: 0 }, { scale: 0.5 }] },
  '20%': { opacity: 1, transform: [{ translateY: -20 }, { translateX: x * 0.3 }, { scale: 1 }] },
  '65%': { opacity: 1, transform: [{ translateY: -62 }, { translateX: x * 0.8 }, { scale: 1 }] },
  '100%': { opacity: 0, transform: [{ translateY: -96 }, { translateX: x }, { scale: 0.9 }] },
});

/** Where each starts, how large it is, where it drifts and when it goes. */
const RISING = [
  { left: 0, size: 15, x: -8, delay: 0 },
  { left: 26, size: 20, x: 7, delay: 0.16 },
  { left: 52, size: 13, x: -5, delay: 0.36 },
  { left: 74, size: 18, x: 9, delay: 0.08 },
  { left: 96, size: 14, x: 4, delay: 0.28 },
];

/** A few small hearts, once, in under two seconds. Not for when things are still. */
export function Celebration() {
  const { at } = useBoard();
  return (
    <>
      {RISING.map(({ left, size, x, delay }) => (
        <Animated.View
          key={left}
          testID="rising-heart"
          style={[
            styles.rising,
            { left: at(left) },
            {
              animationName: rise(x),
              animationDuration: '1.4s',
              animationDelay: `${delay}s`,
              animationTimingFunction: 'ease-out',
              animationFillMode: 'both',
            },
          ]}>
          <TitleHeart size={at(size)} />
        </Animated.View>
      ))}
    </>
  );
}

/** Wiggles each time `count` goes up. */
export function Wiggle({ children, style, count }: BoxProps & { count: number }) {
  const isStill = useIsStill();
  return (
    <Animated.View key={count} testID="wiggle" style={[style, !isStill && count > 0 && WIG]}>
      {children}
    </Animated.View>
  );
}

const OPEN_MS = 900;

/** From 0 to 1 when `isOpen` turns true. What is open from the start stays as it is. */
export function useOpening(isOpen: boolean): SharedValue<number> {
  const isStill = useIsStill();
  const progress = useSharedValue(isOpen ? 1 : 0);
  useEffect(() => {
    if (!isOpen) progress.value = 0;
    else if (isStill) progress.value = 1;
    else {
      progress.value = withTiming(1, {
        duration: OPEN_MS,
        easing: Easing.linear,
        reduceMotion: ReduceMotion.Never,
      });
    }
    // Turning motion off halfway does not matter in under a second.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, progress]);
  return progress;
}

const AnimatedPath = Animated.createAnimatedComponent(Path);
const DASH_LENGTH = 34;

/** How far the dashes have drifted. One can move several lines. */
export function useFlow(): { flow: SharedValue<number>; isMoving: boolean } {
  const isMoving = useIsMoving();
  const offset = useSharedValue(0);
  useEffect(() => {
    offset.value = 0;
    if (!isMoving) return;
    // This file decides when things are still, so Reanimated must not decide it again.
    const reduceMotion = ReduceMotion.Never;
    const once = withTiming(-DASH_LENGTH, { duration: 2600, easing: Easing.linear, reduceMotion });
    offset.value = withRepeat(once, -1, false, undefined, reduceMotion);
    return () => cancelAnimation(offset);
  }, [isMoving, offset]);
  return { flow: offset, isMoving };
}

const DASHES = [8, 9];

type DashedPathProps = PathProps & {
  flow: SharedValue<number>;
  /** How long the line before this one is, so that the dashes go on evenly. */
  before?: number;
};

/** A dashed line that flows from its start to its end. */
export function FlowingPath(props: PathProps) {
  return <DriftingPath {...props} flow={useFlow().flow} />;
}

export function DriftingPath({ flow, before = 0, ...props }: DashedPathProps) {
  const animatedProps = useAnimatedProps(() => ({ strokeDashoffset: flow.value + before }));
  return (
    <AnimatedPath {...props} strokeDasharray={DASHES} animatedProps={animatedProps} testID="flow" />
  );
}

/** The same line, standing still. */
export function DashedPath({ before = 0, ...props }: PathProps & { before?: number }) {
  return <Path {...props} strokeDasharray={DASHES} strokeDashoffset={before} testID="still-flow" />;
}

/** From the person's own badge to the other heart, on the board. */
const FLIGHT = [
  [44, 116],
  [170, 60],
  [372, 150],
  [356, 300],
] as const;
const FLY_MS = 1100;
const FLY_BOX = 48;

type FlyingEmojiProps = { emoji: string; scale: number; top: number; onDone: () => void };

/** Give it a new key for each flight. Render nothing when motion is reduced. */
export function FlyingEmoji({ emoji, scale, top, onDone }: FlyingEmojiProps) {
  const time = useSharedValue(0);
  useEffect(() => {
    time.value = withTiming(1, {
      duration: FLY_MS,
      easing: Easing.linear,
      reduceMotion: ReduceMotion.Never,
    });
    const timer = setTimeout(onDone, FLY_MS);
    return () => {
      clearTimeout(timer);
      cancelAnimation(time);
    };
  }, [onDone, time]);
  const style = useAnimatedStyle(() => {
    const t = time.value;
    // Ease in and out along the curve, like the design.
    const u = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
    const along = (axis: 0 | 1) =>
      (1 - u) ** 3 * FLIGHT[0][axis] +
      3 * (1 - u) ** 2 * u * FLIGHT[1][axis] +
      3 * (1 - u) * u ** 2 * FLIGHT[2][axis] +
      u ** 3 * FLIGHT[3][axis];
    return {
      opacity: t < 0.12 ? t / 0.12 : t > 0.85 ? (1 - t) / 0.15 : 1,
      transform: [
        { translateX: along(0) * scale - FLY_BOX / 2 },
        { translateY: along(1) * scale + top - FLY_BOX / 2 },
      ],
    };
  });
  return (
    <Animated.View aria-hidden testID="fly" style={[styles.flying, style]}>
      <Animated.Text {...FIXED_TEXT} style={styles.flyingEmoji}>
        {emoji}
      </Animated.Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  untouched: { pointerEvents: 'none' },
  rising: { position: 'absolute', top: 0 },
  flying: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: FLY_BOX,
    height: FLY_BOX,
    alignItems: 'center',
    justifyContent: 'center',
    pointerEvents: 'none',
  },
  flyingEmoji: { fontSize: 34, lineHeight: 44 },
});
