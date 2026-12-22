import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Share } from 'react-native';

import { Announcement, AppText, Button, Screen } from '@/components/ui';
import { formatDateTime, parseTimestamp } from '@/lib/dates';
import { formatInviteCode, inviteMessage } from '@/lib/invite-code';
import { useInvitePolling, usePairingStatus } from '@/state/pairing-status';
import { useSession } from '@/state/session';
import { useAction } from '@/state/use-action';
import { ERROR_MESSAGES, type PairingStatus } from '@/types/pairing';

export default function Pair() {
  const router = useRouter();
  const { signOut } = useSession();
  const { status, createInvite } = usePairingStatus();
  const code = useAction();
  const leaving = useAction();
  const [message, setMessage] = useState<string | null>(null);
  useInvitePolling();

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
    <Screen>
      <AppText>{`Hi ${status.me.display_name}`}</AppText>
      <AppText>
        Create a code and send it to one person, or enter the code they sent you.
      </AppText>
      {/* Creating clears the message, so if there are both, the message is newer. */}
      <Announcement message={message ?? (code.error && ERROR_MESSAGES[code.error])} />
      {invite ? (
        <>
          <AppText selectable accessibilityLabel={`Your code: ${invite.code.split('').join(' ')}`}>
            {formatInviteCode(invite.code)}
          </AppText>
          <AppText>{`Works until ${formatDateTime(invite.expires_at)}`}</AppText>
          <Button title="Share" disabled={code.busy} onPress={() => share(invite)} />
          <Button title="Make a new code" disabled={code.busy} onPress={askToReplace} />
        </>
      ) : (
        <Button title="Create a code" disabled={code.busy} onPress={create} />
      )}
      <Button title="I have a code" onPress={() => router.navigate('/enter-code')} />
      <Button
        title="Sign out"
        disabled={leaving.busy}
        onPress={() => void leaving.run(() => signOut().then(() => null))}
      />
    </Screen>
  );
}
