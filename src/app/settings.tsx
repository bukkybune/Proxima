import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { NotificationSwitch } from '@/components/notification-switch';
import { FormPage } from '@/components/page';
import { PaperWords } from '@/components/paper';
import { SettingsRow, SettingsRows } from '@/components/settings-rows';
import { Announcement, AppText, Button, ErrorText } from '@/components/ui';
import { countdownWords } from '@/lib/countdown';
import { formatDate } from '@/lib/dates';
import { distanceWords } from '@/lib/distance';
import { addWidget } from '@/lib/widget';
import { usePairingStatus } from '@/state/pairing-status';
import { useSession } from '@/state/session';
import { useToday } from '@/state/today';
import { useAction } from '@/state/use-action';
import { BY_HAND, useWidgetCount } from '@/state/widget-offer';

export default function Settings() {
  const router = useRouter();
  const { signOut } = useSession();
  const { status, unpair } = usePairingStatus();
  const unpairing = useAction();
  const leaving = useAction();
  const today = useToday();
  const widgetCount = useWidgetCount();
  const [isByHand, setIsByHand] = useState(false);
  if (!status) return null;

  const { me, pair } = status;
  const partner = pair?.partner.display_name;
  const km = pair?.home.distance_km ?? null;
  // On, but the other person's is not.
  const noDistance = pair?.home.has_place ? 'on' : 'off';
  const distance = km === null ? noDistance : distanceWords(km).shown;

  function askToUnpair() {
    Alert.alert(
      `Unpair from ${partner}?`,
      "This happens right away for both of you. You each keep what you made. You won't see each other's things any more, not even if you pair again. To pair again, you'll need a new code.",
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
      <SettingsRows>
        {pair ? (
          <SettingsRow
            title="Distance"
            value={distance}
            onPress={() => router.navigate('/distance')}
          />
        ) : null}
        {pair ? (
          <SettingsRow
            title="Countdown"
            value={countdownWords(pair.home.countdown, today)?.big ?? 'none'}
            onPress={() => router.navigate('/countdown')}
          />
        ) : null}
        {widgetCount === 0 ? (
          <SettingsRow
            title="Widget"
            value="add"
            onPress={() => void addWidget().then((isAsked) => setIsByHand(!isAsked))}
          />
        ) : null}
      </SettingsRows>
      <Announcement
        message={widgetCount === 0 && isByHand ? BY_HAND : null}
        style={styles.byHand}
      />
      <NotificationSwitch />
      <View style={styles.leaving}>
        <Button
          kind="link"
          title="Sign out"
          disabled={leaving.busy}
          onPress={() => void leaving.run(() => signOut().then(() => null))}
        />
        {pair ? (
          <Button kind="link" title="Unpair" disabled={unpairing.busy} onPress={askToUnpair} />
        ) : null}
      </View>
      <ErrorText code={unpairing.error} />
      <Button
        kind="link"
        isSmall
        title="Delete my account"
        disabled={leaving.busy || unpairing.busy}
        onPress={() => router.navigate('/delete-account')}
        style={styles.deleting}
      />
    </FormPage>
  );
}

const styles = StyleSheet.create({
  byHand: { paddingHorizontal: 15 },
  // Quiet, and too far from each other to tap the wrong one.
  leaving: {
    marginTop: 30,
    paddingHorizontal: 2,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 40,
    rowGap: 18,
  },
  deleting: { marginTop: 34, paddingHorizontal: 20, alignSelf: 'flex-start' },
});
