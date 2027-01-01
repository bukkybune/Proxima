import { Pressable, StyleSheet, View } from 'react-native';

import { DrawnSwitch } from '@/components/drawn-switch';
import { HAND_LINE, MIN_TAP, colors, fonts } from '@/components/theme';
import { AppText, usePressStyle } from '@/components/ui';

type SharedToggleProps = {
  partner: string;
  isShared: boolean;
  onChange: (isShared: boolean) => void;
  /** What they will see with it. */
  also?: string;
};

/** Who will see something new. */
export function SharedToggle({ partner, isShared, onChange, also }: SharedToggleProps) {
  return (
    <Pressable
      accessibilityRole="switch"
      // The same both ways, because a screen reader says whether it is on.
      accessibilityLabel={`${partner} will see this`}
      accessibilityHint={also}
      accessibilityState={{ checked: isShared }}
      onPress={() => onChange(!isShared)}
      style={usePressStyle(styles.row)}>
      <DrawnSwitch isOn={isShared} size={0.8} />
      <View style={styles.box}>
        <AppText style={styles.words}>
          {isShared ? `${partner} will see this` : 'Only you see this'}
        </AppText>
        {isShared && also ? <AppText style={styles.also}>{also}</AppText> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MIN_TAP,
    marginTop: 4,
    paddingHorizontal: 4,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 11,
  },
  box: { flexShrink: 1 },
  words: { fontFamily: fonts.hand, fontSize: 21, lineHeight: 21 * HAND_LINE },
  also: {
    marginTop: -3,
    fontFamily: fonts.hand,
    fontSize: 17,
    lineHeight: 17 * HAND_LINE,
    color: colors.inkSoft,
  },
});
