import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View, type AccessibilityActionEvent } from 'react-native';

import { PenArrow, Underline } from '@/components/drawing';
import { PopOnChange } from '@/components/motion';
import { Paper } from '@/components/paper';
import { FIXED_TEXT, HAND_LINE, MIN_TAP, colors, fonts, useBoard } from '@/components/theme';
import { usePressStyle } from '@/components/ui';
import { hourAfter, minutesAfter, otherHalf, partsOf } from '@/lib/seal-time';

const WIDTH = 296;
const COLUMN = 84;
const DIGITS = 58;
const HALF = 31;

type SealTimeProps = {
  /** Minutes since midnight. */
  time: number;
  onChange: (change: (time: number) => number) => void;
};

/** The time on a small sheet, next to the calendar's. */
export function SealTime({ time, onChange }: SealTimeProps) {
  const { at } = useBoard();
  const { hour, minutes, half } = partsOf(time);
  const digits = { fontSize: at(DIGITS), lineHeight: at(DIGITS * 1.2) };
  return (
    <Paper
      width={WIDTH}
      minHeight={204}
      turn={-0.9}
      tape={{ left: 104, width: 78, turn: -4 }}
      isOnlySheetTurned
      style={[styles.sheet, { paddingTop: at(20), paddingBottom: at(16) }]}>
      <View style={styles.row}>
        <Dial
          name="Hour"
          value={hour}
          turn={-2}
          onStep={(step) => onChange((now) => hourAfter(now, step))}
        />
        <Text aria-hidden {...FIXED_TEXT} style={[styles.digits, digits, { width: at(18) }]}>
          :
        </Text>
        <Dial
          name="Minutes"
          value={minutes}
          turn={1.5}
          onStep={(step) => onChange((now) => minutesAfter(now, step))}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={half}
          accessibilityHint={`Changes it to ${half === 'AM' ? 'PM' : 'AM'}`}
          onPress={() => onChange(otherHalf)}
          style={usePressStyle([styles.half, { width: at(70), minHeight: Math.max(at(64), MIN_TAP) }])}>
          <PopOnChange isGentle value={half}>
            <Text
              {...FIXED_TEXT}
              style={[styles.digits, { fontSize: at(HALF), lineHeight: at(HALF * HAND_LINE) }]}>
              {half}
            </Text>
          </PopOnChange>
          <Underline width={40} />
        </Pressable>
      </View>
    </Paper>
  );
}

type Step = 1 | -1;

type DialProps = { name: string; value: string; turn: number; onStep: (step: Step) => void };

const ACTIONS = [
  { name: 'increment', label: 'Increase' },
  { name: 'decrement', label: 'Decrease' },
];

/** One number between its two arrows. A screen reader has it as one thing to turn up or down. */
function Dial({ name, value, turn, onStep }: DialProps) {
  const { at } = useBoard();
  const act = ({ nativeEvent }: AccessibilityActionEvent) =>
    onStep(nativeEvent.actionName === 'increment' ? 1 : -1);
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      // Read as "Hour, 3". Only a value is read again after it changed.
      accessibilityLabel={name}
      accessibilityValue={{ text: value }}
      accessibilityActions={ACTIONS}
      onAccessibilityAction={act}
      style={[styles.dial, { width: at(COLUMN) }]}>
      <StepArrow id={`${name} up`} step={1} onStep={onStep} />
      <PopOnChange isGentle value={value}>
        <Text
          {...FIXED_TEXT}
          style={[
            styles.digits,
            { fontSize: at(DIGITS), lineHeight: at(DIGITS * 1.2) },
            { transform: [{ rotate: `${turn}deg` }] },
          ]}>
          {value}
        </Text>
      </PopOnChange>
      <StepArrow id={`${name} down`} step={-1} onStep={onStep} />
    </View>
  );
}

const HOLD_MS = 400;
const REPEAT_MS = 140;

type StepArrowProps = { id: string; step: Step; onStep: (step: Step) => void };

/** Held down, it goes on by itself. */
function StepArrow({ id, step, onStep }: StepArrowProps) {
  const { at } = useBoard();
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const latest = useRef(onStep);
  useEffect(() => {
    latest.current = onStep;
  }, [onStep]);
  const stop = () => clearInterval(timer.current);
  useEffect(() => () => clearInterval(timer.current), []);

  function goOn() {
    stop();
    latest.current(step);
    timer.current = setInterval(() => latest.current(step), REPEAT_MS);
  }

  return (
    <Pressable
      testID={id}
      accessible={false}
      focusable={false}
      importantForAccessibility="no"
      delayLongPress={HOLD_MS}
      onPress={() => onStep(step)}
      onLongPress={goOn}
      onPressOut={stop}
      style={usePressStyle([
        styles.arrow,
        { width: at(COLUMN - 8), height: Math.max(at(46), MIN_TAP) },
      ])}>
      <View style={{ transform: [{ rotate: step === 1 ? '90deg' : '-90deg' }] }}>
        <PenArrow isBack />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Room for the tape above, and for the corner that turns down.
  sheet: { alignSelf: 'center', alignItems: 'center', marginTop: 14, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center' },
  dial: { alignItems: 'center' },
  arrow: { alignItems: 'center', justifyContent: 'center' },
  digits: { fontFamily: fonts.hand, color: colors.ink, textAlign: 'center' },
  half: { alignItems: 'center', justifyContent: 'center' },
});
