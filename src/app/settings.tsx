import { Alert, StyleSheet } from 'react-native';

import { FormPage } from '@/components/page';
import { fonts } from '@/components/theme';
import { AppText, Button, ErrorText } from '@/components/ui';
import { formatDate } from '@/lib/dates';
import { usePairingStatus } from '@/state/pairing-status';
import { useSession } from '@/state/session';
import { useAction } from '@/state/use-action';

export default function Settings() {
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
      "This happens right away for both of you. To pair again, you'll need a new code.",
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Unpair', style: 'destructive', onPress: () => void unpairing.run(unpair) },
      ]
    );
  }

  return (
    <FormPage title="Settings">
      <AppText style={styles.names}>
        {partner ? `${me.display_name} and ${partner}` : me.display_name}
      </AppText>
      {pair ? <AppText>{`Paired since ${formatDate(pair.paired_at)}`}</AppText> : null}
      <ErrorText code={unpairing.error} />
      {pair ? <Button title="Unpair" disabled={unpairing.busy} onPress={askToUnpair} /> : null}
      <Button
        title="Sign out"
        disabled={leaving.busy}
        onPress={() => void leaving.run(() => signOut().then(() => null))}
      />
    </FormPage>
  );
}

const styles = StyleSheet.create({
  names: { fontFamily: fonts.hand, fontSize: 28, lineHeight: 39 },
});
