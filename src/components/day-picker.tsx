import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { FIXED_TEXT, MIN_TAP, colors, corners, fonts, useBoard } from '@/components/theme';
import { AppText, usePressStyle } from '@/components/ui';
import { DAYS } from '@/lib/goal-words';
import type { Day } from '@/types/goals';

type DayPickerProps = { day: Day | null; onChange: (day: Day | null) => void };

const DAY_GAP = 6;

/** Seven buttons. A second tap on the chosen one clears it. */
export function DayPicker({ day, onChange }: DayPickerProps) {
  const { at } = useBoard();
  const { fontScale } = useWindowDimensions();
  // In one row if each still has room for a finger and its letters, or else in two.
  const isOneRow = at(350) >= 7 * MIN_TAP + 6 * DAY_GAP && fontScale <= 1.1;
  return (
    <View style={styles.box}>
      <AppText style={styles.label}>By a day, if you like</AppText>
      <View style={styles.days}>
        {DAYS.map(({ day: one, name, short }) => (
          <DayButton
            key={one}
            name={name}
            short={short}
            isChosen={day === one}
            width={isOneRow ? MIN_TAP : at(76)}
            onPress={() => onChange(day === one ? null : one)}
          />
        ))}
      </View>
    </View>
  );
}

type DayButtonProps = {
  name: string;
  short: string;
  isChosen: boolean;
  width: number;
  onPress: () => void;
};

function DayButton({ name, short, isChosen, width, onPress }: DayButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ selected: isChosen }}
      onPress={onPress}
      style={usePressStyle([
        styles.day,
        { flexBasis: width, backgroundColor: isChosen ? colors.ink : colors.white },
      ])}>
      <Text {...FIXED_TEXT} style={[styles.short, isChosen && styles.onInk]}>
        {short}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { gap: 6 },
  label: { fontFamily: fonts.semiBold },
  days: { flexDirection: 'row', flexWrap: 'wrap', gap: DAY_GAP },
  day: {
    flexGrow: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    ...corners(14, 11, 15, 12),
  },
  short: { fontFamily: fonts.semiBold, fontSize: 15, color: colors.ink },
  onInk: { color: colors.white },
});
