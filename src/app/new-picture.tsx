import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Heart, heartHeight } from '@/components/heart';
import { Beat } from '@/components/motion';
import { PaperField } from '@/components/paper';
import { PictureFrame } from '@/components/picture-page';
import { PictureSources } from '@/components/picture-sources';
import { useBoard } from '@/components/theme';
import { Announcement, Button, ErrorText } from '@/components/ui';
import { readWords } from '@/lib/text';
import { useDraftPicture, type Draft } from '@/state/draft-picture';
import { usePairingStatus } from '@/state/pairing-status';
import { useSharing } from '@/state/sharing';
import { useAction } from '@/state/use-action';

const HEART = 270;

export default function NewPicture() {
  const router = useRouter();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const { at } = useBoard();
  const { status } = usePairingStatus();
  const { savePicture } = useSharing();
  const { busy, error, run } = useAction();
  const { draft, pick, isHere } = useDraftPicture();
  const [caption, setCaption] = useState('');
  const [isSending, setIsSending] = useState(false);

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
      if (!failure && isHere.current) router.dismissTo(from === 'memories' ? '/memories' : '/home');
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
          <PaperField
            label="Add a few words"
            value={caption}
            onChangeText={setCaption}
            editable={!busy}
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
      <PictureSources disabled={busy} onPick={(source) => void run(() => pick(source))} />
    </PictureFrame>
  );
}
