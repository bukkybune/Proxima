import { useState, type ReactNode } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type TextInputProps,
} from 'react-native';

import { QuoteMark } from '@/components/drawing';
import { FORM, IS_TYPING_STRAIGHT, LINE, Paper, PaperLabel, WRITING, useRules } from '@/components/paper';
import { FIXED_TEXT, HAND_LINE, MIN_TAP, colors, fonts, useBoard } from '@/components/theme';
import { ErrorText } from '@/components/ui';
import { lengthOf } from '@/lib/text';
import { MAX_NOTE_LENGTH } from '@/types/notes';
import type { ErrorCode } from '@/types/pairing';

/** From here on it says how many characters are left. */
const NEAR_LIMIT = 20;
const NAME = 24;

type NoteFieldProps = {
  label: string;
  words: string;
  onChangeWords: (words: string) => void;
  isQuote: boolean;
  saidBy: string;
  onChangeSaidBy: (name: string) => void;
  /** Shown under that line, because the note has a limit of its own. */
  saidByError: ErrorCode | null;
  /** False while it is being sent. The words stay as they look. */
  isEditable: boolean;
  /** At the end of the paper. */
  children?: ReactNode;
};

const WHO = 'who said it? (you can skip it)';

/** The paper that will be sent. A quote has a line for who said it. */
export function NoteField(props: NoteFieldProps) {
  const { label, words, onChangeWords, isQuote, saidBy, onChangeSaidBy } = props;
  const { saidByError, isEditable } = props;
  const { at } = useBoard();
  const { fontScale } = useWindowDimensions();
  const { rules, onLayout } = useRules(3);
  const [isFocused, setIsFocused] = useState(false);
  const left = MAX_NOTE_LENGTH - lengthOf(words.trim());
  return (
    <Paper
      {...FORM}
      rules={rules}
      hasBoldRules={isFocused}
      isOnlySheetTurned={IS_TYPING_STRAIGHT}
      style={[styles.paper, { paddingHorizontal: at(20), paddingTop: at(16), paddingBottom: at(24) }]}>
      <PaperLabel text={label} />
      <View onLayout={onLayout}>
        {isQuote ? (
          <View style={[styles.mark, { left: -at(12), top: -at(4) }]}>
            <QuoteMark width={at(54)} />
          </View>
        ) : null}
        {/* In a box of its own, so that the mark stays behind the words. */}
        <View>
          <TextInput
            {...HAND}
            accessibilityLabel={label}
            autoFocus
            editable={isEditable}
            multiline
            scrollEnabled={false}
            // A note is one stretch of words, so Return only puts the keyboard away.
            submitBehavior="blurAndSubmit"
            returnKeyType="done"
            value={words}
            onChangeText={onChangeWords}
            onFocus={() => setIsFocused(true)}
            onBlur={() => setIsFocused(false)}
            style={[
              styles.writing,
              { minHeight: at(3 * LINE) * fontScale, fontSize: at(WRITING), lineHeight: at(LINE) },
            ]}
          />
        </View>
      </View>
      {left <= NEAR_LIMIT ? (
        <Text
          {...FIXED_TEXT}
          accessibilityLabel={`${left} characters left`}
          accessibilityLiveRegion="polite"
          style={[
            styles.left,
            left < 0 && styles.over,
            { fontSize: at(18), lineHeight: at(18 * HAND_LINE) },
          ]}>
          {left}
        </Text>
      ) : null}
      {isQuote ? (
        <View style={{ paddingTop: at(8), paddingRight: at(18) }}>
          <PaperLabel text={WHO} />
          <TextInput
            {...HAND}
            accessibilityLabel={WHO}
            editable={isEditable}
            returnKeyType="done"
            value={saidBy}
            onChangeText={onChangeSaidBy}
            style={[
              styles.writing,
              styles.name,
              { minHeight: Math.max(at(38), MIN_TAP), fontSize: at(NAME) },
            ]}
          />
          {saidByError ? (
            <View style={{ paddingTop: at(6) }}>
              <ErrorText code={saidByError} />
            </View>
          ) : null}
        </View>
      ) : null}
      {props.children}
    </Paper>
  );
}

const HAND: TextInputProps = { selectionColor: colors.onion, cursorColor: colors.onion };

const styles = StyleSheet.create({
  // Room for the tape above, and for the corner that turns down.
  paper: { alignSelf: 'center', marginTop: 12, marginBottom: 6 },
  mark: { position: 'absolute' },
  writing: {
    padding: 0,
    fontFamily: fonts.hand,
    color: colors.ink,
    textAlignVertical: 'top',
    includeFontPadding: false,
  },
  name: {
    borderBottomWidth: 1.6,
    borderBottomColor: colors.fold,
    textAlignVertical: 'center',
  },
  left: { fontFamily: fonts.hand, color: colors.inkSoft, textAlign: 'right', paddingRight: 10 },
  over: { color: colors.onion },
});
