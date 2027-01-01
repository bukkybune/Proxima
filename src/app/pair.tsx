import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Share, StyleSheet } from 'react-native';

import { FormPage } from '@/components/page';
import { PaperSheet } from '@/components/paper';
import { colors, fonts, useBoard } from '@/components/theme';
import { Announcement, AppText, Button } from '@/components/ui';
import { formatDateTime, parseTimestamp } from '@/lib/dates';
import { formatInviteCode, inviteMessage } from '@/lib/invite-code';
import { usePairingStatus } from '@/state/pairing-status';
import { useAction } from '@/state/use-action';
import { ERROR_MESSAGES, type PairingStatus } from '@/types/pairing';

const LARGEST_CODE = 42;
/** On the board, inside the paper, without the room between the letters. */
const ROOM_FOR_CODE = 288;
/** How wide the widest letters of a code are, as a part of its size. The others are all narrower. */
const WIDE: Record<string, number> = { W: 0.99, M: 0.86 };
const NOT_WIDE = 0.76;
const DASH = 0.41;

/** As large as fits on the paper in one line, on any phone. */
function codeSize(code: string): number {
  const width = [...code].reduce((sum, letter) => sum + (WIDE[letter] ?? NOT_WIDE), DASH);
  return Math.min(LARGEST_CODE, ROOM_FOR_CODE / width);
}

export default function Pair() {
  const { at } = useBoard();
  const router = useRouter();
  const { status, createInvite } = usePairingStatus();
  const code = useAction();
  const [message, setMessage] = useState<string | null>(null);

  const invite = status?.invite ?? null;
  // Follows the code itself, so it is also right when the reply to a create was lost.
  const [shownCode, setShownCode] = useState(invite?.code);
  if (invite?.code !== shownCode) {
    setShownCode(invite?.code);
    setMessage(invite ? 'Your code is ready.' : 'Your code expired. Create a new one.');
  }

  if (!status) return null;

  function create() {
    setMessage(null);
    void code.run(createInvite);
  }

  function askToReplace() {
    Alert.alert('Make a new code?', 'The old one will stop working.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Make new code', onPress: create },
    ]);
  }

  function share({ code: shared, expires_at }: NonNullable<PairingStatus['invite']>) {
    void code.run(async () => {
      const msLeft = parseTimestamp(expires_at) - Date.now();
      await Share.share({ message: inviteMessage(shared, msLeft) });
      return null;
    });
  }

  return (
    <FormPage title="Invite">
      <AppText>
        {invite
          ? 'Send this to one person. They get a link with the code in it.'
          : 'Create a code and send it to one person, or enter the code they sent you.'}
      </AppText>
      {/* Creating clears the message, so if there are both, the message is newer. */}
      <Announcement message={message ?? (code.error && ERROR_MESSAGES[code.error])} />
      {invite ? (
        <>
          <PaperSheet>
            <AppText
              selectable
              numberOfLines={1}
              // It always fits as it is, so it does not grow with the phone's text.
              maxFontSizeMultiplier={1}
              accessibilityLabel={`Your code: ${invite.code.split('').join(' ')}`}
              style={[styles.code, { fontSize: at(codeSize(invite.code)) }]}>
              {formatInviteCode(invite.code)}
            </AppText>
            <AppText style={styles.until}>
              {`Works until ${formatDateTime(invite.expires_at)}`}
            </AppText>
          </PaperSheet>
          <Button kind="main" title="Share" disabled={code.busy} onPress={() => share(invite)} />
          <Button title="Make a new code" disabled={code.busy} onPress={askToReplace} />
        </>
      ) : (
        <Button kind="main" title="Create a code" disabled={code.busy} onPress={create} />
      )}
      <Button title="I have a code" onPress={() => router.navigate('/enter-code')} />
    </FormPage>
  );
}

const styles = StyleSheet.create({
  // Plain letters, so that none is mistaken for another.
  code: { fontFamily: fonts.bold, lineHeight: 54, letterSpacing: 1, textAlign: 'center' },
  until: { textAlign: 'center', color: colors.inkSoft },
});
