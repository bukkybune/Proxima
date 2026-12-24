import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Question } from '@/components/chips';
import {
  FIXED_TEXT,
  HAND_LINE,
  MIN_TAP,
  colors,
  fonts,
  useBoard,
  useTextSize,
} from '@/components/theme';
import { usePressStyle } from '@/components/ui';
import { DAYS } from '@/lib/goal-words';
import type { Day } from '@/types/goals';

type DayPickerProps = { day: Day | null; onChange: (day: Day | null) => void };

export const HEART =
  'M52 88C24 67 3 50 4 28C5 13 17 4 28 4C39 4 47 11 50 20C54 10 63 3 75 4C88 5 97 16 96 30C95 50 78 66 52 88Z';
const TURNS = [-5, 3, -2, 4, -4, 3, -3];

/** Seven hearts. A second tap on the chosen one clears it. They wrap when they no longer fit. */
export function DayPicker({ day, onChange }: DayPickerProps) {
  const { at } = useBoard();
  const size = Math.max(at(50) * useTextSize(), MIN_TAP);
  return (
    <View style={styles.box}>
      <Question text="by which day? (you can skip it)" />
      <View style={styles.days}>
        {DAYS.map(({ day: one, name, short }, index) => (
          <DayHeart
            key={one}
            name={name}
            short={short}
            size={size}
            turn={TURNS[index]}
            isChosen={day === one}
            onPress={() => onChange(day === one ? null : one)}
          />
        ))}
      </View>
    </View>
  );
}

type DayHeartProps = {
  name: string;
  short: string;
  size: number;
  turn: number;
  isChosen: boolean;
  onPress: () => void;
};

function DayHeart({ name, short, size, turn, isChosen, onPress }: DayHeartProps) {
  const { at } = useBoard();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ selected: isChosen }}
      onPress={onPress}
      style={usePressStyle([styles.day, { width: size, height: size }])}>
      <Svg
        aria-hidden
        width={size}
        height={size * 0.94}
        viewBox="-3 -3 106 99"
        style={[styles.heart, { transform: [{ rotate: `${turn}deg` }] }]}>
        <Path
          d={HEART}
          fill={isChosen ? colors.onion : colors.white}
          stroke={colors.onion}
          strokeWidth={3.5}
          strokeLinejoin="round"
        />
      </Svg>
      <Text
        {...FIXED_TEXT}
        style={[
          styles.short,
          { fontSize: at(18), lineHeight: at(18 * HAND_LINE), marginTop: -at(7) },
          isChosen && styles.onOnion,
        ]}>
        {short}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { gap: 6 },
  days: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
  day: { alignItems: 'center', justifyContent: 'center' },
  heart: { position: 'absolute', left: 0, top: 1 },
  short: { fontFamily: fonts.hand, color: colors.ink },
  onOnion: { color: colors.white },
});
