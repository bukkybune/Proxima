import { useRouter } from 'expo-router';
import { Share } from 'react-native';

import { AppText, Button, ErrorText, Screen } from '@/components/ui';
import { formatDateTime } from '@/lib/dates';
import { formatInviteCode } from '@/lib/invite-code';
import { usePairingStatus, usePolling } from '@/state/pairing-status';
import { useSession } from '@/state/session';
import { useAction } from '@/state/use-action';

const POLL_MS = 3_000;

export default function Pair() {
  const router = useRouter();
  const { signOut } = useSession();
  const { status, createInvite } = usePairingStatus();
  const code = useAction();
  const leaving = useAction();
  const invite = status?.invite ?? null;
  usePolling(invite ? POLL_MS : null);

  if (!status) return null;

  const create = () => void code.run(createInvite);

  function share(shownCode: string) {
    void code.run(async () => {
      await Share.share({ message: `Pair with me on Proxima. My code is ${shownCode}.` });
      return null;
    });
  }

  return (
    <Screen>
      <AppText>{`Hi ${status.me.display_name}`}</AppText>
      {invite ? (
        <>
          <AppText selectable accessibilityLabel={`Your code: ${invite.code.split('').join(' ')}`}>
            {formatInviteCode(invite.code)}
          </AppText>
          <AppText>{`Works until ${formatDateTime(invite.expires_at)}`}</AppText>
          <Button
            title="Share"
            disabled={code.busy}
            onPress={() => share(formatInviteCode(invite.code))}
          />
          <Button title="Make a new code" disabled={code.busy} onPress={create} />
        </>
      ) : (
        <Button title="Create a code" disabled={code.busy} onPress={create} />
      )}
      <ErrorText code={code.error} />
      <Button title="I have a code" onPress={() => router.push('/enter-code')} />
      <Button
        title="Sign out"
        disabled={leaving.busy}
        onPress={() => void leaving.run(() => signOut().then(() => null))}
      />
    </Screen>
  );
}
