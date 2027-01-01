import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { HEART } from '@/components/day-picker';
import { PenArrow, Underline } from '@/components/drawing';
import { Paper } from '@/components/paper';
import { FIXED_TEXT, HAND_LINE, MIN_TAP, colors, fonts, useBoard } from '@/components/theme';
import { usePressStyle } from '@/components/ui';
import { monthAfter, monthName, monthOf, weeksOf, type DayRange } from '@/lib/calendar';
import { formatDay } from '@/lib/dates';
import { vary } from '@/lib/memory-rows';

const WIDTH = 356;
/** So that a day is wide enough for a finger. */
const EDGE = 8;
const DAY = (WIDTH - 2 * EDGE) / 7;
const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

type MonthCalendarProps = {
  day: string | null;
  range: DayRange;
  today: string;
  /** Arrows for a whole year too, when a day can be long ago. */
  hasYears?: boolean;
  onChange: (day: string) => void;
};

/** One month at a time, written by hand on a sheet. */
export function MonthCalendar({ day, range, today, hasYears = false, onChange }: MonthCalendarProps) {
  const { at } = useBoard();
  const [month, setMonth] = useState(monthOf(day ?? (hasYears ? range.last : range.first)));
  // The year is above it then.
  const name = monthName(month, hasYears ? month : today);
  const [first, last] = [monthOf(range.first), monthOf(range.last)];
  const go = (step: number) => {
    const next = monthAfter(month, step);
    setMonth(next < first ? first : next > last ? last : next);
  };
  return (
    <Paper
      width={WIDTH}
      minHeight={330}
      turn={0.7}
      tape={{ left: 128, width: 84, turn: 3 }}
      isOnlySheetTurned
      style={[styles.sheet, { paddingHorizontal: at(EDGE), paddingTop: at(20), paddingBottom: at(22) }]}>
      {hasYears ? (
        <View style={[styles.top, { paddingHorizontal: at(6) }]}>
          <Arrow isBack label="Earlier year" disabled={month <= first} onPress={() => go(-12)} />
          <Text
            {...FIXED_TEXT}
            accessibilityLiveRegion="polite"
            style={[styles.year, { fontSize: at(23), lineHeight: at(23 * HAND_LINE) }]}>
            {month.slice(0, 4)}
          </Text>
          <Arrow label="Later year" disabled={month >= last} onPress={() => go(12)} />
        </View>
      ) : null}
      <View style={[styles.top, { paddingHorizontal: at(6), paddingBottom: at(6) }]}>
        <Arrow
          isBack
          label="Earlier month"
          disabled={month <= first}
          onPress={() => go(-1)}
        />
        <View style={styles.name}>
          <Text
            {...FIXED_TEXT}
            accessibilityRole="header"
            accessibilityLiveRegion="polite"
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[styles.month, { fontSize: at(30), lineHeight: at(30 * HAND_LINE) }]}>
            {name}
          </Text>
          <Underline width={name.length * 12 + 8} />
        </View>
        <Arrow
          label="Later month"
          disabled={month >= last}
          onPress={() => go(1)}
        />
      </View>
      <View aria-hidden style={styles.week}>
        {WEEKDAYS.map((letter, i) => (
          <Text
            key={i}
            {...FIXED_TEXT}
            style={[
              styles.letter,
              { width: at(DAY), fontSize: at(17), lineHeight: at(17 * HAND_LINE) },
            ]}>
            {letter}
          </Text>
        ))}
      </View>
      {weeksOf(month).map((week, i) => (
        <View key={`${month} ${i}`} style={styles.week}>
          {week.map((one, place) =>
            one ? (
              <DayNumber
                key={one}
                day={one}
                label={formatDay(one, today)}
                isChosen={one === day}
                isOpen={one >= range.first && one <= range.last}
                onPress={() => onChange(one)}
              />
            ) : (
              <View key={place} style={{ width: at(DAY) }} />
            )
          )}
        </View>
      ))}
    </Paper>
  );
}

type ArrowProps = { isBack?: boolean; label: string; disabled: boolean; onPress: () => void };

function Arrow({ isBack = false, label, disabled, onPress }: ArrowProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={usePressStyle([styles.arrow, disabled && styles.faint])}>
      <PenArrow isBack={isBack} />
    </Pressable>
  );
}

type DayNumberProps = {
  day: string;
  label: string;
  isChosen: boolean;
  /** Whether it can be chosen. */
  isOpen: boolean;
  onPress: () => void;
};

/** Not quite in line and not quite straight, always the same for the same day. */
function DayNumber({ day, label, isChosen, isOpen, onPress }: DayNumberProps) {
  const { at } = useBoard();
  const height = Math.max(at(47), MIN_TAP);
  const written = {
    transform: [
      { translateX: at(vary(day, 'across', -2.5, 2.5)) },
      { translateY: at(vary(day, 'down', -3, 3)) },
      { rotate: `${vary(day, 'turn', -7, 7)}deg` },
    ],
  };
  const heart = at(50);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: isChosen, disabled: !isOpen }}
      disabled={!isOpen}
      onPress={onPress}
      style={usePressStyle([styles.day, { width: at(DAY), height }])}>
      <View style={[styles.written, { width: heart, height: heart }, written]}>
        {isChosen ? (
          <Svg
            aria-hidden
            width={heart}
            height={heart * 0.94}
            viewBox="-3 -3 106 99"
            style={styles.heart}>
            <Path d={HEART} fill={colors.onion} />
          </Svg>
        ) : null}
        <Text
          {...FIXED_TEXT}
          style={[
            styles.number,
            { fontSize: at(24), lineHeight: at(24 * HAND_LINE) },
            isChosen && { color: colors.white, marginTop: -at(6) },
            !isOpen && styles.faint,
          ]}>
          {Number(day.slice(8))}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Room for the tape above, and for the corner that turns down.
  sheet: { alignSelf: 'center', marginTop: 14, marginBottom: 6 },
  top: { flexDirection: 'row', alignItems: 'center' },
  name: { flex: 1, alignItems: 'center' },
  month: { fontFamily: fonts.hand, color: colors.ink },
  year: { flex: 1, textAlign: 'center', fontFamily: fonts.hand, color: colors.inkSoft },
  arrow: { width: MIN_TAP, height: MIN_TAP, alignItems: 'center', justifyContent: 'center' },
  week: { flexDirection: 'row' },
  letter: { fontFamily: fonts.hand, color: colors.inkSoft, textAlign: 'center' },
  day: { alignItems: 'center', justifyContent: 'center' },
  written: { alignItems: 'center', justifyContent: 'center' },
  heart: { position: 'absolute', left: 0, top: 1 },
  number: { fontFamily: fonts.hand, color: colors.ink },
  faint: { opacity: 0.3 },
});
