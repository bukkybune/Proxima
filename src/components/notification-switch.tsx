import { Linking, Pressable, StyleSheet, View } from 'react-native';

import { DrawnSwitch } from '@/components/drawn-switch';
import { HAND_LINE, MIN_TAP, colors, fonts } from '@/components/theme';
import { AppText, Button, ErrorText, usePressStyle } from '@/components/ui';
import { useNotifications } from '@/state/notifications';
import { useAction } from '@/state/use-action';

/** The app's one switch. Nothing at all where notifications cannot work, such as in Expo Go. */
export function NotificationSwitch() {
  const { isReady, isOn, isBlocked, store } = useNotifications();
  const { busy, error, run } = useAction();
  const press = usePressStyle(styles.row);
  if (!isReady) return null;
  // As the phone says it now, not as it was at the last tap.
  const otherError = error === 'notifications_not_allowed' ? null : error;
  return (
    <View style={styles.box}>
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel="Notifications"
        accessibilityState={{ checked: isOn, disabled: busy }}
        disabled={busy}
        onPress={() => void run(isOn ? store.turnOff : store.turnOn)}
        style={press}>
        <AppText style={styles.title}>Notifications</AppText>
        <DrawnSwitch isOn={isOn} />
      </Pressable>
      <AppText style={styles.line}>Quiet from 10 PM to 8 AM.</AppText>
      <ErrorText code={isBlocked ? 'notifications_not_allowed' : otherError} />
      {isBlocked ? (
        <View style={styles.settings}>
          <Button
            kind="quiet"
            title="Open settings"
            onPress={() => void Linking.openSettings().catch(() => {})}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: 10, paddingHorizontal: 15, gap: 2 },
  row: {
    minHeight: MIN_TAP,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  title: { flexShrink: 1, fontFamily: fonts.hand, fontSize: 24, lineHeight: 24 * HAND_LINE },
  settings: { marginTop: 10 },
  line: { color: colors.inkSoft },
});
