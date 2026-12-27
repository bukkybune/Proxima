import { useState } from 'react';

import { QuickMoods } from '@/components/mood';
import { FormPage, useGoBack } from '@/components/page';
import { EmojiField, PaperField } from '@/components/paper';
import { Button, ErrorText } from '@/components/ui';
import { lastEmoji, readWords } from '@/lib/text';
import { useSharing } from '@/state/sharing';
import { useAction } from '@/state/use-action';
import { useVisit } from '@/state/visit';

export default function Mood() {
  const goBack = useGoBack();
  const { me, setMood } = useSharing();
  const { busy, error, run } = useAction();
  const visit = useVisit();
  const [emoji, setEmoji] = useState(me.mood?.emoji ?? '');
  const [words, setWords] = useState(me.mood?.words ?? '');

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
        label="Any emoji"
        value={emoji}
        // Whatever is typed, one emoji stays.
        onChangeText={(text) => setEmoji(lastEmoji(text) ?? emoji)}
        autoCorrect={false}
        autoComplete="off"
        // Shows where to type, but does not blink over a chosen emoji.
        caretHidden={emoji !== ''}
      />
      <QuickMoods isOnPage chosen={emoji || null} onChoose={setEmoji} />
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
