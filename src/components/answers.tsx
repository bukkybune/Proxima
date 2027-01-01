import { StyleSheet, Text, View } from 'react-native';

import { HAND_LINE, colors, fonts, useBoard } from '@/components/theme';

export type Said = {
  name: string;
  /** Null once it was taken back. */
  words: string | null;
};

const WORDS = 23;
const NAME = 17;

/** Both answers under each other, on whatever paper they are on. */
export function Answers({ all, size = WORDS }: { all: Said[]; size?: number }) {
  const { at } = useBoard();
  const name = (size * NAME) / WORDS;
  return (
    <View style={{ gap: at(10) }}>
      {all.map((one) => (
        <View key={one.name} accessible>
          <Text style={[styles.name, { fontSize: at(name), lineHeight: at(name * HAND_LINE) }]}>
            {one.name}
          </Text>
          <Text
            style={[
              styles.words,
              one.words === null && styles.gone,
              { fontSize: at(size), lineHeight: at(size * HAND_LINE) },
            ]}>
            {one.words ?? 'Taken back.'}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  name: { fontFamily: fonts.hand, color: colors.onion },
  words: { fontFamily: fonts.hand, color: colors.ink },
  gone: { color: colors.inkSoft },
});
