import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Heart, heartHeight } from '@/components/heart';
import { Beat } from '@/components/motion';
import { PictureFrame } from '@/components/picture-page';
import { useBoard } from '@/components/theme';
import { Announcement, Button, ErrorText, Field } from '@/components/ui';
import { deleteDraft, saveDraft } from '@/lib/picture-draft';
import { pickPicture, type PictureSource } from '@/lib/pictures';
import type { PictureBytes } from '@/lib/temporary-files';
import { readWords } from '@/lib/text';
import { usePairingStatus } from '@/state/pairing-status';
import { useSharing } from '@/state/sharing';
import { useAction } from '@/state/use-action';

type Draft = { bytes: PictureBytes; uri: string };

const HEART = 270;

export default function NewPicture() {
  const router = useRouter();
  const { at } = useBoard();
  const { status } = usePairingStatus();
  const { savePicture } = useSharing();
  const { busy, error, run } = useAction();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [caption, setCaption] = useState('');
  const [isSending, setIsSending] = useState(false);

  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  useEffect(() => {
    if (draft) return () => deleteDraft(draft.uri);
  }, [draft]);

  function pick(source: PictureSource) {
    void run(async () => {
      const picked = await pickPicture(source);
      if (!picked.ok) return picked.error;
      if (!picked.data || !isHere.current) return null;
      const uri = await saveDraft(picked.data);
      if (isHere.current) setDraft({ bytes: picked.data, uri });
      else deleteDraft(uri);
      return null;
    });
  }

  function send(chosen: Draft) {
    void run(async () => {
      const read = readWords(caption);
      if (!read.ok) return read.error;
      setIsSending(true);
      const failure = await savePicture({
        bytes: chosen.bytes,
        caption: read.words,
        isWanted: () => isHere.current,
      }).finally(() => setIsSending(false));
      if (!failure && isHere.current) router.dismissTo('/home');
      return failure;
    });
  }

  return (
    <PictureFrame
      panelTop={362}
      drawing={
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={draft ? 'Your new picture' : 'No picture yet'}
          style={{
            position: 'absolute',
            left: at((390 - HEART) / 2),
            top: at(76),
            width: at(HEART),
            height: heartHeight(at(HEART)),
            transform: [{ rotate: '-3deg' }],
          }}>
          <Beat>
            <Heart width={at(HEART)} isDashed={!draft} uri={draft?.uri} />
          </Beat>
        </View>
      }>
      {draft ? (
        <>
          <Field
            label="Add a few words"
            value={caption}
            onChangeText={setCaption}
            editable={!busy}
            returnKeyType="done"
          />
          <ErrorText code={error} />
          <Announcement message={isSending ? 'Sending' : null} />
          <Button
            kind="main"
            title={status?.pair ? 'Send' : 'Save'}
            disabled={busy}
            onPress={() => send(draft)}
          />
        </>
      ) : (
        <ErrorText code={error} />
      )}
      <View style={styles.sources}>
        <Button
          title="Take a picture"
          disabled={busy}
          onPress={() => pick('camera')}
          style={styles.source}
        />
        <Button
          title="Choose a picture"
          disabled={busy}
          onPress={() => pick('library')}
          style={styles.source}
        />
      </View>
    </PictureFrame>
  );
}

const styles = StyleSheet.create({
  // Side by side like the board's pink buttons, until large text needs the room.
  sources: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  source: { flexGrow: 1, flexBasis: 140, paddingHorizontal: 8 },
});
