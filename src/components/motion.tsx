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
} from 'react-native-reanimated';
import { Path, type PathProps } from 'react-native-svg';

import { FIXED_TEXT } from '@/components/theme';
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

/** A heartbeat. The second heart on a screen is `late`. */
export function Beat({ children, style, late = false }: BoxProps & { late?: boolean }) {
  const isMoving = useIsMoving();
  return (
    <Animated.View
      testID="beat"
      style={[style, isMoving && BEAT, isMoving && late && { animationDelay: '0.5s' }]}>
      {children}
    </Animated.View>
  );
}

type PopProps = BoxProps & { value: string | null; isAllowed?: boolean };

/** Pops when `value` changes, but not when the screen opens. */
export function PopOnChange({ children, style, value, isAllowed = true }: PopProps) {
  const isStill = useIsStill();
  const [shown, setShown] = useState({ value, changes: 0 });
  if (shown.value !== value) setShown({ value, changes: shown.changes + 1 });
  return (
    // A new key starts the motion again.
    <Animated.View
      key={shown.changes}
      testID="pop"
      style={[style, !isStill && isAllowed && shown.changes > 0 && POP]}>
      {children}
    </Animated.View>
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

const AnimatedPath = Animated.createAnimatedComponent(Path);
const DASH_LENGTH = 34;

/** A dashed line that flows from its start to its end. */
export function FlowingPath(props: PathProps) {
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
  const animatedProps = useAnimatedProps(() => ({ strokeDashoffset: offset.value }));
  return (
    <AnimatedPath {...props} strokeDasharray={[8, 9]} animatedProps={animatedProps} testID="flow" />
  );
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
