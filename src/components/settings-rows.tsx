import { Children, Fragment, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { RowArrow } from '@/components/drawing';
import { DrawnSwitch } from '@/components/drawn-switch';
import { Paper } from '@/components/paper';
import { HAND_LINE, colors, fonts, useBoard } from '@/components/theme';
import { Announcement, AppText, usePressStyle } from '@/components/ui';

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
      style={[styles.sheet, { paddingHorizontal: at(20), paddingVertical: at(8) }]}>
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
    <Svg width={at(310)} height={4} viewBox="0 0 310 4" preserveAspectRatio="none">
      <Path
        d="M1 2.4C90 .8 217 3.4 309 1.8"
        fill="none"
        stroke={colors.fold}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
    </Svg>
  );
}

type SettingsRowProps = {
  title: string;
  onPress: () => void;
  /** How it is now. */
  value?: string;
  /** With a switch at the end. */
  isOn?: boolean;
  /** Leads to another page. */
  hasArrow?: boolean;
  isSoft?: boolean;
  disabled?: boolean;
  /** Under the row, about what was tapped. Read out when it comes. */
  message?: string | null;
  /** Under the message. */
  children?: ReactNode;
};

export function SettingsRow({
  title,
  onPress,
  value,
  isOn,
  hasArrow = false,
  isSoft = false,
  disabled = false,
  message = null,
  children,
}: SettingsRowProps) {
  const isSwitch = isOn !== undefined;
  const pressStyle = usePressStyle(styles.row, disabled && !isSwitch);
  return (
    <View>
      <Pressable
        accessibilityRole={isSwitch ? 'switch' : 'button'}
        accessibilityLabel={title}
        accessibilityValue={value === undefined ? undefined : { text: value }}
        accessibilityState={isSwitch ? { checked: isOn, disabled } : { disabled }}
        disabled={disabled}
        onPress={onPress}
        style={pressStyle}>
        {/* With large text the value goes under the title. */}
        <View style={styles.words}>
          <AppText style={[styles.title, isSoft && styles.soft]}>{title}</AppText>
          {value === undefined ? null : <AppText style={styles.value}>{value}</AppText>}
        </View>
        {isSwitch ? <DrawnSwitch isOn={isOn} /> : null}
        {hasArrow ? (
          <View aria-hidden>
            <RowArrow color={isSoft ? colors.inkSoft : undefined} />
          </View>
        ) : null}
      </Pressable>
      <Announcement isInRow message={message} style={styles.message} />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  // The same room between all the papers of the page.
  sheet: { alignSelf: 'center', marginTop: 4, marginBottom: 6 },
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
  soft: { color: colors.inkSoft },
  message: { paddingBottom: 12 },
});
