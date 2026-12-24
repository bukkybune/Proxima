import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { HAND_LINE, MIN_TAP, colors, corners, fonts } from '@/components/theme';
import { AppText, usePressStyle } from '@/components/ui';

/** A question in handwriting, above its answers. */
export function Question({ text }: { text: string }) {
  return <AppText style={styles.question}>{text}</AppText>;
}

export function Chips({ children }: { children: ReactNode }) {
  return <View style={styles.chips}>{children}</View>;
}

const TURNS = [-1, 1.2, -1.2, 0.8];

type ChipProps = {
  title: string;
  /** Where it is in its group, so that they are not all turned alike. */
  index: number;
  isChosen: boolean;
  onPress: () => void;
};

/** One answer, on a small piece of paper. */
export function Chip({ title, index, isChosen, onPress }: ChipProps) {
  return (
    // The press replaces the turn, so the two are on different boxes.
    <View style={[styles.box, { transform: [{ rotate: `${TURNS[index % TURNS.length]}deg` }] }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ selected: isChosen }}
        onPress={onPress}
        style={usePressStyle([styles.chip, isChosen && styles.chosen])}>
        <AppText style={[styles.title, isChosen && styles.onOnion]}>{title}</AppText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  question: {
    marginTop: 8,
    marginLeft: 4,
    fontFamily: fonts.hand,
    fontSize: 24,
    lineHeight: 24 * HAND_LINE,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: 2 },
  box: { maxWidth: '100%' },
  chip: {
    minHeight: MIN_TAP,
    paddingHorizontal: 17,
    paddingVertical: 6,
    justifyContent: 'center',
    backgroundColor: colors.white,
    ...corners(15, 12, 17, 11),
  },
  chosen: { backgroundColor: colors.onion },
  title: { fontFamily: fonts.hand, fontSize: 21, lineHeight: 21 * HAND_LINE },
  onOnion: { color: colors.white },
});
