import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { CheckHeart } from '@/components/drawing';
import { PopOnChange } from '@/components/motion';
import { HAND_LINE, MIN_TAP, colors, fonts } from '@/components/theme';
import { AppText, usePressStyle } from '@/components/ui';

type HeartRowProps = {
  words: string;
  line: string | null;
  state: 'open' | 'waiting' | 'done';
  /** Without it the heart only shows how far it is. */
  heart?: { label: string; onPress: () => void };
  isBusy: boolean;
  /** What a tap on the words does. */
  onOpen?: () => void;
  minHeight: number;
  /** After the words. */
  children?: ReactNode;
};

/** A heart to fill, and what it is for. */
export function HeartRow({
  words,
  line,
  state,
  heart,
  isBusy,
  onOpen,
  minHeight,
  children,
}: HeartRowProps) {
  const isDone = state === 'done';
  const drawing = (
    <PopOnChange value={state} isAllowed={isDone}>
      <CheckHeart state={state} />
    </PopOnChange>
  );
  const heartStyle = usePressStyle(styles.heart);
  const wordsStyle = usePressStyle(styles.words);
  const label = [words, state === 'open' && !onOpen && 'to do', line].filter(Boolean).join(', ');
  const text = (
    <View style={styles.text}>
      <AppText style={[styles.title, isDone && styles.struck]}>{words}</AppText>
      {line ? <AppText style={styles.line}>{line}</AppText> : null}
    </View>
  );
  return (
    <View style={[styles.row, { minHeight }]}>
      {heart ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={heart.label}
          disabled={isBusy}
          onPress={heart.onPress}
          style={heartStyle}>
          {drawing}
        </Pressable>
      ) : (
        <View aria-hidden style={styles.heart}>
          {drawing}
        </View>
      )}
      {onOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={onOpen}
          style={wordsStyle}>
          {text}
          {children}
        </Pressable>
      ) : (
        <View accessible accessibilityLabel={label} style={styles.words}>
          {text}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  heart: { width: MIN_TAP, height: MIN_TAP, alignItems: 'center', justifyContent: 'center' },
  words: { flex: 1, minHeight: MIN_TAP, flexDirection: 'row', alignItems: 'center', gap: 8 },
  text: { flex: 1 },
  title: { fontFamily: fonts.semiBold, fontSize: 17, lineHeight: 21 },
  struck: { textDecorationLine: 'line-through', textDecorationColor: colors.onion },
  line: {
    fontFamily: fonts.hand,
    fontSize: 17,
    lineHeight: 17 * HAND_LINE,
    marginTop: -2,
    color: colors.inkSoft,
  },
});
