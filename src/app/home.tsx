import { useEffect } from 'react';
import { AccessibilityInfo, Alert } from 'react-native';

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

  const pair = status?.pair;
  const heading = pair ? `You're paired with ${pair.partner.display_name}.` : null;

  // A live region only reports changes, and this text is there from the start. Queued, so that it
  // does not cut off the screen's title.
  useEffect(() => {
    if (heading) AccessibilityInfo.announceForAccessibilityWithOptions(heading, { queue: true });
  }, [heading]);

  if (!pair) return null;

  function askToUnpair(partner: string) {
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
    <Screen>
      <AppText>{heading}</AppText>
      <AppText>{`Paired since ${formatDate(pair.paired_at)}`}</AppText>
      <ErrorText code={unpairing.error} />
      <Button title="Unpair" disabled={unpairing.busy} onPress={() => askToUnpair(pair.partner.display_name)} />
      <Button
        title="Sign out"
        disabled={leaving.busy}
        onPress={() => void leaving.run(() => signOut().then(() => null))}
      />
    </Screen>
  );
}
