import { Linking, StyleSheet, View } from 'react-native';

import { SettingsRow } from '@/components/settings-rows';
import { Button } from '@/components/ui';
import { useNotifications } from '@/state/notifications';
import { useAction } from '@/state/use-action';
import { ERROR_MESSAGES } from '@/types/pairing';

/** The app's one switch. Only where notifications can work, which is not in Expo Go. */
export function NotificationRow() {
  const { isOn, isBlocked, store } = useNotifications();
  const { busy, error, run } = useAction();
  // As the phone says it now, not as it was at the last tap.
  const otherError = error === 'notifications_not_allowed' ? null : error;
  const shown = isBlocked ? 'notifications_not_allowed' : otherError;
  return (
    <SettingsRow
      title="Notifications"
      isOn={isOn}
      disabled={busy}
      onPress={() => void run(isOn ? store.turnOff : store.turnOn)}
      message={shown && ERROR_MESSAGES[shown]}>
      {isBlocked ? (
        <View style={styles.settings}>
          <Button
            kind="quiet"
            title="Open settings"
            onPress={() => void Linking.openSettings().catch(() => {})}
          />
        </View>
      ) : null}
    </SettingsRow>
  );
}

const styles = StyleSheet.create({ settings: { paddingBottom: 12 } });
