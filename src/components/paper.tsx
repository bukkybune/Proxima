import { useState, type ReactNode, type Ref } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import Svg, { G, Path } from 'react-native-svg';

import { foldPath, paperPath, rulePath } from '@/components/shapes';
import { FIXED_TEXT, HAND_LINE, colors, fonts, useBoard } from '@/components/theme';
import type { FieldRef } from '@/components/ui';

/** How big something turned out to be, on the board. Until then, a guess. */
export function useBoardSize(width: number, height: number) {
  const { scale } = useBoard();
  const [size, setSize] = useState({ width, height });
  const onLayout = ({ nativeEvent }: LayoutChangeEvent) => {
    const { layout } = nativeEvent;
    // Nothing has a size while another screen covers it.
    if (layout.width > 0) {
      setSize({ width: layout.width / scale, height: layout.height / scale });
    }
  };
  return { ...size, onLayout };
}

export type TapeProps = { left: number; width: number; turn: number };

export function Tape({ left, width, turn }: TapeProps) {
  const { at } = useBoard();
  return (
    <View
      style={[
        styles.tape,
        { left: at(left), top: -at(13), width: at(width), height: at(25) },
        { transform: [{ rotate: `${turn}deg` }] },
      ]}
    />
  );
}

/** A soft edge, as wide as each of these. Android cannot blur the shadow of a drawn shape. */
const SHADOW = [2, 5, 9];
const ROOM = 10;

type PaperProps = {
  /** On the board. The sheet grows with what is on it. */
  width: number;
  minHeight: number;
  color?: 'white' | 'pink';
  turn: number;
  tape?: TapeProps;
  /** Heights of the ruled lines. */
  rules?: number[];
  hasBoldRules?: boolean;
  /** Turns the sheet under what is on it, which stays straight. */
  isOnlySheetTurned?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
};

/** A sheet with a folded corner, held by a piece of tape. */
export function Paper({
  width,
  minHeight,
  color = 'white',
  turn,
  tape,
  rules = [],
  hasBoldRules = false,
  isOnlySheetTurned = false,
  style,
  children,
}: PaperProps) {
  const { at } = useBoard();
  const { width: w, height: h, onLayout } = useBoardSize(width, minHeight);
  const isWhite = color === 'white';
  const shape = paperPath(w, h);
  const turned = { transform: [{ rotate: `${turn}deg` }] };
  return (
    <View
      onLayout={onLayout}
      style={[
        { width: at(width), minHeight: at(minHeight) },
        isOnlySheetTurned ? null : turned,
        style,
      ]}>
      <View aria-hidden style={[styles.sheet, isOnlySheetTurned && turned]}>
        <Svg
          width={at(w + 2 * ROOM)}
          height={at(h + 2 * ROOM)}
          viewBox={`${-ROOM} ${-ROOM} ${w + 2 * ROOM} ${h + 2 * ROOM}`}
          style={{ position: 'absolute', left: -at(ROOM), top: -at(ROOM) }}>
          <G transform="translate(0 2)" stroke={colors.ink} strokeOpacity={0.03} fill="none">
            {SHADOW.map((size) => (
              <Path key={size} d={shape} strokeWidth={size} strokeLinejoin="round" />
            ))}
          </G>
          <Path d={shape} fill={isWhite ? colors.white : colors.memoriesPatch} />
          <Path d={foldPath(w, h)} fill={isWhite ? colors.fold : colors.pinkFold} />
        </Svg>
        {tape ? <Tape {...tape} /> : null}
      </View>
      {rules.length > 0 ? (
        <Svg
          aria-hidden
          width={at(w)}
          height={at(h)}
          viewBox={`0 0 ${w} ${h}`}
          style={styles.rules}>
          {rules.map((y) => (
            <Path
              key={y}
              d={rulePath(w, y)}
              fill="none"
              stroke={colors.fold}
              strokeWidth={hasBoldRules ? 2.6 : 1.4}
            />
          ))}
        </Svg>
      ) : null}
      {children}
    </View>
  );
}

/** The sheet of a form. */
export const FORM = {
  width: 350,
  minHeight: 142,
  turn: -1.2,
  tape: { left: 134, width: 84, turn: -4 },
} as const;

export const WRITING = 29;
/** From one ruled line to the next. */
export const LINE = WRITING * HAND_LINE;
/** The rule is a little above the end of the line, just under the letters. */
const UNDER_LETTERS = 3;

type WritingProps = { y: number; height: number };

/** Where the ruled lines go, under writing that starts at `y`. At least two. */
export function useRules(least: number) {
  const { scale } = useBoard();
  const { fontScale } = useWindowDimensions();
  const step = LINE * fontScale;
  const [writing, setWriting] = useState<WritingProps>({ y: 46, height: least * step });
  const count = Math.max(least, Math.round(writing.height / step));
  return {
    rules: Array.from({ length: count }, (_, i) => writing.y + (i + 1) * step - UNDER_LETTERS),
    onLayout: ({ nativeEvent }: LayoutChangeEvent) => {
      const { y, height } = nativeEvent.layout;
      if (height > 0) setWriting({ y: y / scale, height: height / scale });
    },
  };
}

type PaperFieldProps = Omit<TextInputProps, 'style' | 'multiline'> & { label: string };

/** Android draws typing, its cursor and its handles less well on something turned. */
export const IS_TYPING_STRAIGHT = Platform.OS === 'android';

/** Something short to write on ruled paper. It grows with the words. */
export function PaperField({ label, onFocus, onBlur, ...props }: PaperFieldProps) {
  const { at } = useBoard();
  const { rules, onLayout } = useRules(2);
  const [isFocused, setIsFocused] = useState(false);
  return (
    <Paper
      {...FORM}
      rules={rules}
      hasBoldRules={isFocused}
      isOnlySheetTurned={IS_TYPING_STRAIGHT}
      style={[styles.form, { paddingHorizontal: at(20), paddingTop: at(16), paddingBottom: at(16) }]}>
      <PaperLabel text={label} />
      <View onLayout={onLayout}>
        <TextInput
          accessibilityLabel={label}
          multiline
          scrollEnabled={false}
          // Return ends it, because these are all one line of words.
          submitBehavior="blurAndSubmit"
          returnKeyType="done"
          selectionColor={colors.onion}
          cursorColor={colors.onion}
          {...props}
          onFocus={(event) => {
            setIsFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setIsFocused(false);
            onBlur?.(event);
          }}
          style={[styles.writing, { minHeight: at(2 * LINE), fontSize: at(WRITING), lineHeight: at(LINE) }]}
        />
      </View>
    </Paper>
  );
}

/** The input carries the same label, so a screen reader would say it twice. */
export function PaperLabel({ text }: { text: string }) {
  const { at } = useBoard();
  return (
    <Text aria-hidden style={[styles.label, { fontSize: at(19), lineHeight: at(19 * HAND_LINE) }]}>
      {text}
    </Text>
  );
}

type PaperWordsProps = {
  /** Large, on ruled lines. */
  words: string;
  /** Under them, smaller. */
  children?: ReactNode;
  turn?: number;
};

/** Words on the same paper, only to read. */
export function PaperWords({ words, children, turn = FORM.turn }: PaperWordsProps) {
  const { at } = useBoard();
  const { rules, onLayout } = useRules(1);
  return (
    <Paper
      {...FORM}
      turn={turn}
      minHeight={110}
      rules={rules}
      style={[styles.form, { paddingHorizontal: at(20), paddingTop: at(26), paddingBottom: at(24) }]}>
      <Text
        onLayout={onLayout}
        style={[styles.writing, { fontSize: at(WRITING), lineHeight: at(LINE) }]}>
        {words}
      </Text>
      {children ? <View style={{ paddingTop: at(8), paddingRight: at(16) }}>{children}</View> : null}
    </Paper>
  );
}

/** Anything else on the paper of a form, without ruled lines. */
export function PaperSheet({ children }: { children: ReactNode }) {
  const { at } = useBoard();
  return (
    <Paper
      {...FORM}
      minHeight={100}
      style={[
        styles.form,
        { paddingLeft: at(20), paddingRight: at(26), paddingTop: at(26), paddingBottom: at(24), gap: 8 },
      ]}>
      {children}
    </Paper>
  );
}

const EMOJI = 60;

/** One emoji, large on a small sheet. */
export function EmojiField({ label, ...props }: PaperFieldProps & { ref?: Ref<FieldRef> }) {
  const { at } = useBoard();
  return (
    <Paper
      width={150}
      minHeight={142}
      turn={1.2}
      tape={{ left: 42, width: 64, turn: 3 }}
      isOnlySheetTurned={IS_TYPING_STRAIGHT}
      style={[styles.emojiPaper, { paddingTop: at(16), paddingBottom: at(18) }]}>
      <PaperLabel text={label} />
      <View style={styles.emojiBox}>
        <TextInput
          {...FIXED_TEXT}
          accessibilityLabel={label}
          selectionColor={colors.onion}
          {...props}
          // Emoji are not in the app's fonts, and Android cuts them off in a tight line.
          style={[styles.emoji, { fontSize: at(EMOJI), lineHeight: at(EMOJI * 1.3), minHeight: at(EMOJI * 1.4) }]}
        />
      </View>
    </Paper>
  );
}

const styles = StyleSheet.create({
  sheet: { ...StyleSheet.absoluteFill, pointerEvents: 'none' },
  rules: { position: 'absolute', left: 0, top: 0, pointerEvents: 'none' },
  tape: { position: 'absolute', backgroundColor: colors.tape },
  // Room for the tape above, and for the corner that turns down.
  form: { alignSelf: 'center', marginTop: 12, marginBottom: 6 },
  label: { fontFamily: fonts.hand, color: colors.inkSoft },
  writing: {
    padding: 0,
    fontFamily: fonts.hand,
    color: colors.ink,
    textAlignVertical: 'top',
    includeFontPadding: false,
  },
  emojiPaper: { alignSelf: 'center', alignItems: 'center', marginTop: 12, marginBottom: 6 },
  emojiBox: { alignSelf: 'stretch' },
  emoji: { padding: 0, textAlign: 'center', color: colors.ink },
});
