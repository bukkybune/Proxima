import { useRouter } from 'expo-router';
import { Alert } from 'react-native';

import { NotificationSwitch } from '@/components/notification-switch';
import { FormPage } from '@/components/page';
import { PaperWords } from '@/components/paper';
import { AppText, Button, ErrorText } from '@/components/ui';
import { WidgetButton } from '@/components/widget-button';
import { formatDate } from '@/lib/dates';
import { usePairingStatus } from '@/state/pairing-status';
import { useSession } from '@/state/session';
import { useAction } from '@/state/use-action';

export default function Settings() {
  const router = useRouter();
  const { signOut } = useSession();
  const { status, unpair } = usePairingStatus();
  const unpairing = useAction();
  const leaving = useAction();
  if (!status) return null;

  const { me, pair } = status;
  const partner = pair?.partner.display_name;

  function askToUnpair() {
    Alert.alert(
      `Unpair from ${partner}?`,
      "This happens right away for both of you. You each keep what you made. To pair again, you'll need a new code.",
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Unpair', style: 'destructive', onPress: () => void unpairing.run(unpair) },
      ]
    );
  }

  return (
    <FormPage title="Settings">
      <PaperWords words={partner ? `${me.display_name} and ${partner}` : me.display_name}>
        {pair ? <AppText>{`Paired since ${formatDate(pair.paired_at)}`}</AppText> : null}
      </PaperWords>
      {pair ? (
        <>
          <Button title="Distance" onPress={() => router.navigate('/distance')} />
          <Button title="Countdown" onPress={() => router.navigate('/countdown')} />
        </>
      ) : null}
      <WidgetButton />
      <ErrorText code={unpairing.error} />
      {pair ? <Button title="Unpair" disabled={unpairing.busy} onPress={askToUnpair} /> : null}
      <Button
        title="Sign out"
        disabled={leaving.busy}
        onPress={() => void leaving.run(() => signOut().then(() => null))}
      />
      <NotificationSwitch />
    </FormPage>
  );
}
