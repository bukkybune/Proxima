import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Blob } from '@/components/drawing';
import { PopOnChange } from '@/components/motion';
import { FIXED_TEXT, MIN_TAP, colors, corners, useBoard } from '@/components/theme';
import { usePressStyle } from '@/components/ui';
import { isSameEmoji } from '@/lib/text';
import type { Shown, ShownMood } from '@/state/sharing';
import { QUICK_MOODS } from '@/types/emoji';

/** What a screen reader says for an emoji. It has its own names for the ones we have none for. */
export function sayEmoji(emoji: string): string {
  return QUICK_MOODS.find((quick) => isSameEmoji(quick.emoji, emoji))?.label ?? emoji;
}

/** `who`, then the mood and words if there are any. */
export function sayMood(who: string, mood: ShownMood | null): string {
  return [who, mood && sayEmoji(mood.emoji), mood?.words].filter(Boolean).join(', ');
}

/** `empty` is said when there is no picture. */
export function sayPicture(who: string, { mood, picture }: Shown, empty = 'none yet'): string {
  return sayMood(`${who} picture${picture ? '' : `, ${empty}`}`, mood);
}

type BadgeProps = { mood: ShownMood | null; size: number };

/** The mood in a white blob. Pops when it changes. Nothing without a mood. */
export function MoodBadge({ mood, size }: BadgeProps) {
  return (
    <PopOnChange value={mood?.emoji ?? null}>
      {mood ? (
        <Blob width={size} color={colors.white}>
          <Emoji emoji={mood.emoji} size={size * 0.5625} />
        </Blob>
      ) : null}
    </PopOnChange>
  );
}

export function Emoji({ emoji, size }: { emoji: string; size: number }) {
  return (
    // Android cuts an emoji off in a line that is not a good deal taller than it is.
    <Text {...FIXED_TEXT} style={[styles.emoji, { fontSize: size, lineHeight: size * 1.3 }]}>
      {emoji}
    </Text>
  );
}

const CORNERS = [
  corners(17, 13, 16, 14),
  corners(13, 17, 14, 16),
  corners(16, 14, 13, 18),
  corners(14, 16, 18, 13),
  corners(18, 13, 15, 16),
  corners(13, 16, 14, 18),
];

type QuickMoodsProps = {
  chosen: string | null;
  onChoose: (emoji: string) => void;
  /** On onion, or on the light page. */
  isOnPage?: boolean;
};

export function QuickMoods({ chosen, onChoose, isOnPage = false }: QuickMoodsProps) {
  return (
    <View style={styles.row}>
      {QUICK_MOODS.map(({ emoji, label }, index) => (
        <QuickMood
          key={emoji}
          emoji={emoji}
          label={label}
          index={index}
          isOnPage={isOnPage}
          isChosen={chosen !== null && isSameEmoji(chosen, emoji)}
          onPress={() => onChoose(emoji)}
        />
      ))}
    </View>
  );
}

type QuickMoodProps = {
  emoji: string;
  label: string;
  index: number;
  isChosen: boolean;
  isOnPage: boolean;
  onPress: () => void;
};

function QuickMood({ emoji, label, index, isChosen, isOnPage, onPress }: QuickMoodProps) {
  const { at } = useBoard();
  const background = isOnPage
    ? { backgroundColor: isChosen ? colors.pink : colors.white }
    : { backgroundColor: isChosen ? colors.white : colors.glassSoft };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: isChosen }}
      onPress={onPress}
      style={usePressStyle([
        styles.quick,
        CORNERS[index],
        { height: Math.max(at(50), MIN_TAP) },
        background,
      ])}>
      <Emoji emoji={emoji} size={at(26)} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  emoji: { textAlign: 'center', color: colors.ink },
  row: { flexDirection: 'row', gap: 6 },
  quick: { flex: 1, minWidth: MIN_TAP, alignItems: 'center', justifyContent: 'center' },
});
