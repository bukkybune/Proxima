import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { CheckHeart } from '@/components/drawing';
import { Paper, useBoardSize } from '@/components/paper';
import { dashedPath } from '@/components/shapes';
import { FIXED_TEXT, HAND_LINE, colors, fonts, useBoard } from '@/components/theme';
import { usePressStyle } from '@/components/ui';

const WIDTH = 166;
const HEIGHT = 128;

/** Turned and coloured in turn, so that no two beside each other are alike. */
const LOOKS = [
  { color: 'white', turn: -1.6, tape: { left: 50, width: 64, turn: -4 } },
  { color: 'pink', turn: 1.4, tape: { left: 48, width: 64, turn: 5 } },
  { color: 'pink', turn: 1.2, tape: { left: 54, width: 64, turn: 3 } },
  { color: 'white', turn: -1.4, tape: { left: 50, width: 64, turn: -3 } },
] as const;

type ListNoteProps = {
  name: string;
  /** Where it is among the notes. */
  index: number;
  reached: number;
  total: number;
  onPress: () => void;
};

/** One list, with a heart for each goal. */
export function ListNote({ name, index, reached, total, onPress }: ListNoteProps) {
  const { at } = useBoard();
  // Five hearts reach the corner that is folded over.
  const isLastRowFull = total > 0 && total % 5 === 0;
  const count = total > 0 ? `${reached} of ${total} goals reached` : 'no goals yet';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${count}`}
      onPress={onPress}
      style={usePressStyle(null)}>
      <Paper
        {...LOOKS[index % LOOKS.length]}
        width={WIDTH}
        minHeight={HEIGHT}
        style={{ paddingLeft: at(16), paddingRight: at(12), paddingTop: at(13), paddingBottom: at(isLastRowFull ? 26 : 18) }}>
        <Text
          {...FIXED_TEXT}
          numberOfLines={2}
          style={[styles.name, { fontSize: at(NAME), lineHeight: at(NAME * HAND_LINE) }]}>
          {name}
        </Text>
        {total > 0 ? (
          <View style={[styles.hearts, { gap: at(5), paddingTop: at(4) }]}>
            {Array.from({ length: total }, (_, heart) => (
              <CheckHeart key={heart} width={at(23)} state={heart < reached ? 'done' : 'open'} />
            ))}
          </View>
        ) : (
          <Text
            {...FIXED_TEXT}
            style={[styles.none, { fontSize: at(17), lineHeight: at(17 * HAND_LINE) }]}>
            {count}
          </Text>
        )}
      </Paper>
    </Pressable>
  );
}

type StarterNoteProps = { name: string; index: number; onPress: () => void };

/** A name to start a list with. Pale, and with a plus where a list has its hearts. */
export function StarterNote({ name, index, onPress }: StarterNoteProps) {
  const { at } = useBoard();
  const { turn, tape } = LOOKS[index % LOOKS.length];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`New list: ${name}`}
      onPress={onPress}
      style={usePressStyle(null)}>
      <Paper
        color="pink"
        turn={turn}
        tape={tape}
        width={WIDTH}
        minHeight={HEIGHT}
        style={{ paddingLeft: at(16), paddingRight: at(12), paddingTop: at(13), paddingBottom: at(14) }}>
        <Text
          {...FIXED_TEXT}
          style={[styles.name, { fontSize: at(NAME), lineHeight: at(NAME * HAND_LINE) }]}>
          {name}
        </Text>
        <Text
          {...FIXED_TEXT}
          style={[styles.plus, { fontSize: at(30), lineHeight: at(30 * HAND_LINE) }]}>
          +
        </Text>
      </Paper>
    </Pressable>
  );
}

const NAME = 25;

type DashedNoteProps = {
  title: string;
  label: string;
  onPress: () => void;
};

/** A place for a list that is not there yet. */
export function DashedNote({ title, label, onPress }: DashedNoteProps) {
  const { at } = useBoard();
  const { width: w, height: h, onLayout } = useBoardSize(WIDTH, HEIGHT);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onLayout={onLayout}
      onPress={onPress}
      style={usePressStyle([styles.dashed, { width: at(WIDTH), minHeight: at(HEIGHT), padding: at(16) }])}>
      <Svg
        aria-hidden
        width={at(w)}
        height={at(h)}
        viewBox={`0 0 ${w} ${h}`}
        style={[styles.line, { transform: [{ rotate: '1.5deg' }] }]}>
        <Path
          d={dashedPath(w, h)}
          fill="none"
          stroke={colors.onion}
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeDasharray={[8, 9]}
        />
      </Svg>
      <Text {...FIXED_TEXT} style={[styles.new, { fontSize: at(23), lineHeight: at(23 * HAND_LINE) }]}>
        {title}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  name: { fontFamily: fonts.hand, color: colors.ink },
  none: { marginTop: 'auto', fontFamily: fonts.hand, color: colors.inkSoft },
  plus: { marginTop: 'auto', fontFamily: fonts.hand, color: colors.onion },
  hearts: { marginTop: 'auto', flexDirection: 'row', flexWrap: 'wrap' },
  dashed: { alignItems: 'center', justifyContent: 'center' },
  line: { position: 'absolute', left: 0, top: 0 },
  new: { fontFamily: fonts.hand, color: colors.ink, textAlign: 'center' },
});
