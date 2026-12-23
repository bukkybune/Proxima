import { useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FormPage, useGoBack } from '@/components/page';
import { PictureSources } from '@/components/picture-sources';
import { TapedPicture } from '@/components/taped-picture';
import { GAP, fonts } from '@/components/theme';
import { Announcement, AppText, Button, ErrorText } from '@/components/ui';
import { useDraftPicture, type Draft } from '@/state/draft-picture';
import { findTodo, useGoals } from '@/state/goals';
import { useSharing } from '@/state/sharing';
import { useStillThere } from '@/state/still-there';
import { useAction } from '@/state/use-action';

export default function DidIt() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const goBack = useGoBack('/goals');
  const { goals, store } = useGoals();
  const { sendProof } = useSharing();
  const { busy, error, run } = useAction();
  const { draft, pick, clear, isHere } = useDraftPicture();
  const [isSending, setIsSending] = useState(false);
  /** Where an earlier try put this picture, in case only its last reply was lost. */
  const uploaded = useRef<{ draft: Draft; path: string } | null>(null);

  const found = findTodo(goals, id);
  const todo = found?.side === 'me' ? found.todo : null;
  const canSay = todo?.shared === true && todo.state === 'open';
  // Already waiting means an earlier try worked, and only its reply was lost.
  const reason = todo?.state === 'waiting' ? null : todo ? 'changed' : 'gone';
  const closing = useStillThere(canSay, reason);

  function send() {
    void run(async () => {
      setIsSending(true);
      const failure = await closing(() =>
        draft
          ? sendProof({
              todoId: id,
              bytes: draft.bytes,
              uploadedPath: uploaded.current?.draft === draft ? uploaded.current.path : null,
              onUploaded: (path) => {
                uploaded.current = { draft, path };
              },
              isWanted: () => isHere.current,
            })
          : store.didIt(id, null)
      ).finally(() => setIsSending(false));
      if (!failure && isHere.current) goBack();
      return failure;
    });
  }

  return (
    <FormPage title="I did it" fallback="/goals">
      {todo ? <AppText style={styles.words}>{todo.words}</AppText> : null}
      <AppText>Add a picture if you like</AppText>
      {draft ? (
        <View style={styles.picture}>
          <View accessible accessibilityRole="image" accessibilityLabel="Your picture">
            <TapedPicture isWhole uri={draft.uri} width={250} />
          </View>
        </View>
      ) : null}
      <PictureSources disabled={busy} onPick={(source) => void run(() => pick(source))} />
      {draft ? <Button title="Remove the picture" disabled={busy} onPress={clear} /> : null}
      <ErrorText code={error} />
      <Announcement message={isSending ? 'Sending' : null} />
      <Button kind="main" title="I did it" disabled={busy || !canSay} onPress={send} />
    </FormPage>
  );
}

const styles = StyleSheet.create({
  words: { fontFamily: fonts.semiBold, fontSize: 20, lineHeight: 27 },
  picture: { alignItems: 'center', paddingVertical: GAP },
});
