import { useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type TextLayoutEvent,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { DoodleDrawing, doodleHeight } from '@/components/doodle';
import { PenDash, QuoteMark, SealHeart } from '@/components/drawing';
import { useBoardSize } from '@/components/paper';
import { foldPath, paperPath, rulePath } from '@/components/shapes';
import {
  FIXED_TEXT,
  HAND_LINE,
  colors,
  fonts,
  useBoard,
  useTextSize,
} from '@/components/theme';
import type { Doodle } from '@/types/notes';

const WORDS = 23;
/** From one ruled line to the next. */
const LINE = 30;
const TOP = 12;
const LEFT = 18;
const RIGHT = 14;
const MARK = 46;

type NotePaperProps = {
  /** On the board. The paper grows with the words. */
  width: number;
  color: 'white' | 'pink';
  /** Null for only a doodle. */
  words: string | null;
  doodle: Doodle | null;
  isQuote: boolean;
  saidBy: string | null;
  /** Small, at the bottom. */
  lines: string[];
  hasSeal?: boolean;
  /** How much of its lower end is hidden, on the board. */
  tucked?: number;
  onLayout?: (event: LayoutChangeEvent) => void;
};

/** A note on ruled paper with a folded corner. */
export function NotePaper(props: NotePaperProps) {
  const { width, color, words, doodle, isQuote, saidBy, lines, hasSeal = false, tucked = 0 } = props;
  const { at, scale } = useBoard();
  const step = LINE * useTextSize();
  const room = width - LEFT - RIGHT;
  const drawn = doodle ? doodleHeight(room) : 0;
  const { width: w, height: h, onLayout } = useBoardSize(width, 118 + tucked + drawn);
  const [lineCount, setLineCount] = useState(1);
  const count = words === null ? 0 : lineCount;
  const [end, setEnd] = useState<{ x: number; y: number } | null>(null);
  const isWhite = color === 'white';
  const rule = isWhite ? colors.fold : colors.pinkFold;

  function findEnd({ nativeEvent }: TextLayoutEvent) {
    const last = nativeEvent.lines.at(-1);
    if (last) setEnd({ x: (last.x + last.width) / scale, y: last.y / scale });
  }
  // Until the phone has said where the last word ends: at the end of the last line.
  const closing = end ?? { x: room, y: (count - 1) * step };

  return (
    <View
      onLayout={(event) => {
        onLayout(event);
        props.onLayout?.(event);
      }}
      style={{
        width: at(width),
        paddingTop: at(TOP),
        paddingLeft: at(LEFT),
        paddingRight: at(RIGHT),
        paddingBottom: at(11 + tucked),
      }}>
      <Svg
        aria-hidden
        width={at(w)}
        height={at(h)}
        viewBox={`0 0 ${w} ${h}`}
        style={styles.sheet}>
        <Path d={paperPath(w, h)} fill={isWhite ? colors.white : colors.memoriesPatch} />
        <Path d={foldPath(w, h)} fill={rule} />
        {Array.from({ length: count }, (_, i) => (
          <Path
            key={i}
            d={rulePath(w, TOP + (i + 1) * step - 2)}
            fill="none"
            stroke={rule}
            strokeWidth={1.4}
          />
        ))}
      </Svg>
      {words === null ? null : (
        <View>
          {isQuote ? (
            <>
              <View style={[styles.mark, { left: -at(9), top: -at(5) }]}>
                <QuoteMark width={at(MARK)} />
              </View>
              <View
                style={[
                  styles.mark,
                  {
                    left: at(Math.min(closing.x - 4, room - MARK + 6)),
                    top: at(closing.y + (closing.x > room - MARK ? 4 : -4)),
                  },
                ]}>
                <QuoteMark isClosing width={at(MARK)} />
              </View>
            </>
          ) : null}
          <Text
            {...FIXED_TEXT}
            onLayout={({ nativeEvent }) => {
              const { height } = nativeEvent.layout;
              if (height > 0) setLineCount(Math.max(1, Math.round(height / at(step))));
            }}
            onTextLayout={findEnd}
            style={[styles.words, { fontSize: at(WORDS), lineHeight: at(LINE) }]}>
            {words}
          </Text>
        </View>
      )}
      {isQuote && saidBy ? (
        <View style={[styles.saidBy, { gap: at(7), paddingTop: at(8), paddingLeft: at(40) }]}>
          <View style={{ paddingTop: at(10) }}>
            <PenDash width={at(24)} />
          </View>
          <Text
            {...FIXED_TEXT}
            style={[styles.name, { fontSize: at(20), lineHeight: at(20 * HAND_LINE) }]}>
            {saidBy}
          </Text>
        </View>
      ) : null}
      {doodle ? (
        <View style={{ paddingTop: at(words === null ? 4 : 10) }}>
          <DoodleDrawing doodle={doodle} width={room} />
        </View>
      ) : null}
      <View style={{ paddingTop: at(saidBy || doodle ? 8 : 16), paddingRight: at(24) }}>
        {lines.map((line) => (
          <Text
            key={line}
            {...FIXED_TEXT}
            style={[styles.line, { fontSize: at(14), lineHeight: at(18) }]}>
            {line}
          </Text>
        ))}
      </View>
      {hasSeal ? (
        <View style={[styles.seal, { right: at(3), bottom: at(5) }]}>
          <SealHeart width={at(32)} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { position: 'absolute', left: 0, top: 0 },
  mark: { position: 'absolute' },
  words: { fontFamily: fonts.hand, color: colors.ink },
  saidBy: { flexDirection: 'row', alignSelf: 'flex-end' },
  name: { flexShrink: 1, fontFamily: fonts.hand, color: colors.ink },
  line: { fontFamily: fonts.medium, color: colors.inkSoft },
  seal: { position: 'absolute', transform: [{ rotate: '8deg' }] },
});
