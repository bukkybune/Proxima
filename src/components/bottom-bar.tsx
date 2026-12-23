import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BarLine, Blob, TabIcon, type TabName } from '@/components/drawing';
import { Wiggle } from '@/components/motion';
import { FIXED_TEXT, colors, fonts } from '@/components/theme';

const LABELS: Record<TabName, string> = {
  home: 'Home',
  goals: 'Goals',
  memories: 'Memories',
  notes: 'Notes',
};

/**
 * The home bar of an iPhone or of Android gestures fits in the space the board leaves under the
 * labels. Android's three buttons are taller, and need room of their own.
 */
const GESTURE_BAR = 34;
const BOARD_SPACE = 9;

export function BottomBar({ state, emitter, navigateToTab }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  return (
    <View
      accessibilityRole="tablist"
      style={[
        styles.bar,
        {
          paddingBottom: insets.bottom > GESTURE_BAR ? insets.bottom : BOARD_SPACE,
          paddingLeft: insets.left + 12,
          paddingRight: insets.right + 12,
        },
      ]}>
      <BarLine />
      {state.routes.map((route, index) => {
        const isChosen = state.index === index;
        const open = () => {
          const event = emitter.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!isChosen && !event.defaultPrevented) navigateToTab(route.key);
        };
        return (
          <Tab key={route.key} name={route.name as TabName} isChosen={isChosen} onPress={open} />
        );
      })}
    </View>
  );
}

type TabProps = { name: TabName; isChosen: boolean; onPress: () => void };

function Tab({ name, isChosen, onPress }: TabProps) {
  const [presses, setPresses] = useState(0);
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={LABELS[name]}
      accessibilityState={{ selected: isChosen }}
      onPressIn={() => setPresses((count) => count + 1)}
      onPress={onPress}
      style={styles.tab}>
      {isChosen ? (
        <Blob isTab width={60} height={42} color={colors.pink} style={styles.chosen} />
      ) : null}
      <Wiggle count={presses} style={styles.icon}>
        <TabIcon name={name} isChosen={isChosen} />
      </Wiggle>
      <Text {...FIXED_TEXT} numberOfLines={1} style={styles.label}>
        {LABELS[name]}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', paddingTop: 9, backgroundColor: colors.page },
  tab: { flex: 1, minHeight: 70, paddingBottom: 5, alignItems: 'center' },
  chosen: { position: 'absolute', top: 0, transform: [{ rotate: '-4deg' }] },
  icon: { marginTop: 5 },
  label: { marginTop: 6, fontFamily: fonts.hand, fontSize: 18, lineHeight: 22, color: colors.ink },
});
