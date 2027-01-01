import { useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Keyboard, StyleSheet } from 'react-native';

import { QuickMoods } from '@/components/mood';
import { FormPage, useGoBack } from '@/components/page';
import { EmojiField, PaperField } from '@/components/paper';
import { colors } from '@/components/theme';
import { AppText, Button, ErrorText, type FieldRef } from '@/components/ui';
import { lastEmoji, readWords } from '@/lib/text';
import { useSharing } from '@/state/sharing';
import { useAction } from '@/state/use-action';
import { useVisit } from '@/state/visit';

export default function Mood() {
  const goBack = useGoBack();
  const { me, setMood } = useSharing();
  const { busy, error, run } = useAction();
  const visit = useVisit();
  /** From the plus on Home, which is about the emoji. */
  const { choose } = useLocalSearchParams<{ choose?: string }>();
  const field = useRef<FieldRef>(null);
  const [emoji, setEmoji] = useState(me.mood?.emoji ?? '');
  const [words, setWords] = useState(me.mood?.words ?? '');

  function typeEmoji() {
    // Android can close the keyboard and leave the field in focus, which then does nothing.
    if (!Keyboard.isVisible()) field.current?.blur();
    field.current?.focus();
  }

  function save() {
    const isHere = visit();
    void run(async () => {
      if (!emoji) return 'emoji_invalid';
      const read = readWords(words);
      if (!read.ok) return read.error;
      const failure = await setMood(emoji, read.words);
      if (!failure && isHere()) goBack();
      return failure;
    });
  }

  return (
    <FormPage title="How are you?">
      <EmojiField
        ref={field}
        label="Any emoji"
        autoFocus={choose !== undefined}
        value={emoji}
        // Whatever is typed, one emoji stays.
        onChangeText={(text) => setEmoji(lastEmoji(text) ?? emoji)}
        autoCorrect={false}
        autoComplete="off"
        // Shows where to type, but does not blink over a chosen emoji.
        caretHidden={emoji !== ''}
      />
      <AppText style={styles.hint}>Pick one from your keyboard, or here:</AppText>
      <QuickMoods
        isOnPage
        chosen={emoji || null}
        onChoose={setEmoji}
        onOther={typeEmoji}
      />
      <PaperField
        label="A few words"
        value={words}
        onChangeText={setWords}
        onSubmitEditing={save}
      />
      <ErrorText code={error} />
      <Button kind="main" title="Save" disabled={busy} onPress={save} />
    </FormPage>
  );
}

const styles = StyleSheet.create({
  hint: { textAlign: 'center', color: colors.inkSoft },
});
