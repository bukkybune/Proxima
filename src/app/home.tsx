import { Alert } from 'react-native';

import { AppText, Button, ErrorText, Screen } from '@/components/ui';
import { formatDate } from '@/lib/dates';
import { usePairingStatus, usePolling } from '@/state/pairing-status';
import { useSession } from '@/state/session';
import { useAction } from '@/state/use-action';

const POLL_MS = 15_000;

export default function Home() {
  const { signOut } = useSession();
  const { status, unpair } = usePairingStatus();
  const unpairing = useAction();
  const leaving = useAction();
  usePolling(POLL_MS);

  if (!status?.pair) return null;
  const { me, pair } = status;
  const partner = pair.partner.display_name;

  function askToUnpair() {
    Alert.alert(`Unpair from ${partner}?`, 'This happens right away for both of you.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Unpair', style: 'destructive', onPress: () => void unpairing.run(unpair) },
    ]);
  }

  return (
    <Screen>
      <AppText>{me.display_name}</AppText>
      <AppText>{partner}</AppText>
      <AppText>{`Paired since ${formatDate(pair.paired_at)}`}</AppText>
      <ErrorText code={unpairing.error} />
      <Button title="Unpair" disabled={unpairing.busy} onPress={askToUnpair} />
      <Button
        title="Sign out"
        disabled={leaving.busy}
        onPress={() => void leaving.run(() => signOut().then(() => null))}
      />
    </Screen>
  );
}
