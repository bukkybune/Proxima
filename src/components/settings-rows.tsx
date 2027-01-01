import { Children, Fragment, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { RowArrow } from '@/components/drawing';
import { Paper } from '@/components/paper';
import { HAND_LINE, colors, fonts, useBoard } from '@/components/theme';
import { AppText, usePressStyle } from '@/components/ui';

/** Rows on one sheet, with a pen line between them. Nothing at all without rows. */
export function SettingsRows({ children }: { children: ReactNode }) {
  const { at } = useBoard();
  const rows = Children.toArray(children);
  if (rows.length === 0) return null;
  return (
    <Paper
      width={350}
      minHeight={60}
      turn={0.5}
      style={[styles.sheet, { paddingHorizontal: at(18), paddingVertical: at(8) }]}>
      {rows.map((row, index) => (
        <Fragment key={index}>
          {index > 0 ? (
            <View aria-hidden>
              <PenRule />
            </View>
          ) : null}
          {row}
        </Fragment>
      ))}
    </Paper>
  );
}

function PenRule() {
  const { at } = useBoard();
  return (
    <Svg width={at(314)} height={4} viewBox="0 0 314 4" preserveAspectRatio="none">
      <Path
        d="M1 2.4C90 .8 220 3.4 313 1.8"
        fill="none"
        stroke={colors.fold}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
    </Svg>
  );
}

type SettingsRowProps = { title: string; value: string; onPress: () => void };

export function SettingsRow({ title, value, onPress }: SettingsRowProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityValue={{ text: value }}
      onPress={onPress}
      style={usePressStyle(styles.row)}>
      {/* With large text the value goes under the title. */}
      <View style={styles.words}>
        <AppText style={styles.title}>{title}</AppText>
        <AppText style={styles.value}>{value}</AppText>
      </View>
      <View aria-hidden>
        <RowArrow />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sheet: { alignSelf: 'center', marginTop: 4 },
  row: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 10 },
  words: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 12,
  },
  title: { fontFamily: fonts.hand, fontSize: 24, lineHeight: 24 * HAND_LINE },
  value: { fontFamily: fonts.hand, fontSize: 20, lineHeight: 20 * HAND_LINE, color: colors.inkSoft },
});
