import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FormPage, useGoBack } from '@/components/page';
import { PictureSources } from '@/components/picture-sources';
import { TapedPicture } from '@/components/taped-picture';
import { GAP, fonts } from '@/components/theme';
import { Announcement, AppText, Button, ErrorText } from '@/components/ui';
import { useDraftPicture, type Draft } from '@/state/draft-picture';
import { findTodo, useGoals } from '@/state/goals';
import { usePairingStatus } from '@/state/pairing-status';
import { useSharing } from '@/state/sharing';
import { useStillThere } from '@/state/still-there';
import { useAction } from '@/state/use-action';
import { useVisit } from '@/state/visit';
import type { ErrorCode } from '@/types/pairing';

/** What a try sent. If only its reply was lost, this is what the other person sees. */
type Try = { draft: Draft | null; path: string | null };

export default function DidIt() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const goBack = useGoBack('/goals');
  const { status } = usePairingStatus();
  const { goals, store } = useGoals();
  const { sendProof } = useSharing();
  const { busy, error, run } = useAction();
  const visit = useVisit();
  const { draft, pick, clear, isHere } = useDraftPicture();
  const [isSending, setIsSending] = useState(false);
  const [lastTry, setLastTry] = useState<Try | null>(null);

  const found = findTodo(goals, id);
  const todo = found?.side === 'me' ? found.todo : null;
  const isWaiting = todo?.state === 'waiting';
  const isSameTry = lastTry?.draft === draft;
  // An earlier try worked without a reply, but the person has chosen otherwise since. The other
  // person sees the old picture until this is sent again.
  const isOtherwise = isWaiting && lastTry !== null && !(isSameTry && todo.proof === lastTry.path);
  const canSay = todo?.shared === true && (todo.state === 'open' || isOtherwise);
  // Already waiting as they wanted it: there is nothing left to do or say.
  const reason = isWaiting ? null : todo ? 'changed' : 'gone';
  const closing = useStillThere(canSay, reason);

  async function say(): Promise<ErrorCode | null> {
    if (todo && (isOtherwise || (lastTry && !isSameTry))) {
      const failure = await store.move(todo, 'take_back');
      if (failure || !isHere.current) return failure;
    }
    if (!draft) {
      setLastTry({ draft: null, path: null });
      return store.didIt(id, null, () => isHere.current);
    }
    return sendProof({
      todoId: id,
      bytes: draft.bytes,
      uploadedPath: isSameTry && !isOtherwise ? lastTry.path : null,
      onUploaded: (path) => setLastTry({ draft, path }),
      isWanted: () => isHere.current,
    });
  }

  function send() {
    const isStillHere = visit();
    void run(async () => {
      setIsSending(true);
      const failure = await closing(say).finally(() => setIsSending(false));
      if (!failure && isStillHere()) goBack();
      return failure;
    });
  }

  const partner = status?.pair?.partner.display_name;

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
      <Button kind="main" title={partner ? `Tell ${partner}` : 'I did it'} disabled={busy || !canSay} onPress={send} />
    </FormPage>
  );
}

const styles = StyleSheet.create({
  words: { fontFamily: fonts.semiBold, fontSize: 20, lineHeight: 27 },
  picture: { alignItems: 'center', paddingVertical: GAP },
});
