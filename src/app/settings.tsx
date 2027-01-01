import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { NotificationRow } from '@/components/notification-switch';
import { FormPage } from '@/components/page';
import { PaperWords } from '@/components/paper';
import { SettingsRow, SettingsRows } from '@/components/settings-rows';
import { AppText } from '@/components/ui';
import { countdownWords, sinceWords } from '@/lib/countdown';
import { formatDate } from '@/lib/dates';
import { distanceWords } from '@/lib/distance';
import { addWidget } from '@/lib/widget';
import { useNotifications } from '@/state/notifications';
import { usePairingStatus } from '@/state/pairing-status';
import { useSession } from '@/state/session';
import { useToday } from '@/state/today';
import { useAction } from '@/state/use-action';
import { BY_HAND, useWidgetCount } from '@/state/widget-offer';
import { ERROR_MESSAGES } from '@/types/pairing';

/** Hardly turned, so that the edges of the papers line up. */
const TURN = -0.5;

export default function Settings() {
  const router = useRouter();
  const { signOut } = useSession();
  const { status, unpair } = usePairingStatus();
  const unpairing = useAction();
  const leaving = useAction();
  const today = useToday();
  const widgetCount = useWidgetCount();
  const { isReady: hasNotifications } = useNotifications();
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
      <PaperWords turn={TURN} words={partner ? `${me.display_name} and ${partner}` : me.display_name}>
        {pair ? <AppText>{`Paired since ${formatDate(pair.paired_at)}`}</AppText> : null}
      </PaperWords>
      <SettingsRows>
        {pair ? (
          <SettingsRow
            hasArrow
            title="Distance"
            value={distance}
            onPress={() => router.navigate('/distance')}
          />
        ) : null}
        {pair ? (
          <SettingsRow
            hasArrow
            title="Countdown"
            value={countdownWords(pair.home.countdown, today)?.big ?? 'none'}
            onPress={() => router.navigate('/countdown')}
          />
        ) : null}
        {pair ? (
          <SettingsRow
            hasArrow
            title="Days together"
            value={sinceWords(pair.home.since, today)?.big ?? 'none'}
            onPress={() => router.navigate('/together')}
          />
        ) : null}
        {widgetCount === 0 ? (
          <SettingsRow
            hasArrow
            title="Widget"
            value="add"
            message={isByHand ? BY_HAND : null}
            onPress={() => void addWidget().then((isAsked) => setIsByHand(!isAsked))}
          />
        ) : null}
        {hasNotifications ? <NotificationRow /> : null}
      </SettingsRows>
      {/* The ones that can't be taken back come last. */}
      <SettingsRows>
        <SettingsRow
          title="Sign out"
          disabled={leaving.busy}
          onPress={() => void leaving.run(() => signOut().then(() => null))}
        />
        {pair ? (
          <SettingsRow
            title="Unpair"
            disabled={unpairing.busy}
            onPress={askToUnpair}
            message={unpairing.error && ERROR_MESSAGES[unpairing.error]}
          />
        ) : null}
        <SettingsRow
          hasArrow
          isSoft
          title="Delete my account"
          disabled={leaving.busy || unpairing.busy}
          onPress={() => router.navigate('/delete-account')}
        />
      </SettingsRows>
    </FormPage>
  );
}
