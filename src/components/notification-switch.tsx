import { Linking, Pressable, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { SMALL_HEART } from "@/components/drawing";
import { PopOnChange } from "@/components/motion";
import { switchPath } from "@/components/shapes";
import { HAND_LINE, MIN_TAP, colors, fonts } from "@/components/theme";
import { AppText, Button, ErrorText, usePressStyle } from "@/components/ui";
import { useNotifications } from "@/state/notifications";
import { useAction } from "@/state/use-action";

/** The app's one switch. Nothing at all where notifications cannot work, such as in Expo Go. */
export function NotificationSwitch() {
  const { isReady, isOn, isBlocked, store } = useNotifications();
  const { busy, error, run } = useAction();
  const press = usePressStyle(styles.row);
  if (!isReady) return null;
  // As the phone says it now, not as it was at the last tap.
  const otherError = error === "notifications_not_allowed" ? null : error;
  return (
    <View style={styles.box}>
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel="Notifications"
        accessibilityState={{ checked: isOn, disabled: busy }}
        disabled={busy}
        onPress={() => void run(isOn ? store.turnOff : store.turnOn)}
        style={press}
      >
        <AppText style={styles.title}>Notifications</AppText>
        <Switch isOn={isOn} />
      </Pressable>
      <AppText style={styles.line}>
        Nudges, notes, pictures and to-dos. Quiet from 10 PM to 8 AM.
      </AppText>
      <ErrorText code={isBlocked ? "notifications_not_allowed" : otherError} />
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

const TRACK = { width: 58, height: 32 };

/** Drawn like the rest: a loose line, with a heart that is on one side or the other. */
function Switch({ isOn }: { isOn: boolean }) {
  const { width, height } = TRACK;
  return (
    <PopOnChange isGentle value={String(isOn)}>
      <Svg
        aria-hidden
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
      >
        <Path
          d={switchPath}
          fill={isOn ? colors.onion : colors.white}
          stroke={colors.onion}
          strokeWidth={2.2}
          strokeLinejoin="round"
        />
        <Path
          d={SMALL_HEART}
          transform={`translate(${isOn ? 32 : 7} 6.8) rotate(-6 10 9)`}
          fill={isOn ? colors.pink : "none"}
          stroke={isOn ? colors.pink : colors.onion}
          strokeWidth={1.8}
          strokeLinejoin="round"
        />
      </Svg>
    </PopOnChange>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: 10, paddingHorizontal: 4, gap: 2 },
  row: {
    minHeight: MIN_TAP,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  title: {
    flexShrink: 1,
    fontFamily: fonts.hand,
    fontSize: 24,
    lineHeight: 24 * HAND_LINE,
  },
  settings: { marginTop: 10 },
  line: { color: colors.inkSoft },
});
