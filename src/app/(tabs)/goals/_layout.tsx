import { Stack } from 'expo-router';

import { colors } from '@/components/theme';

// A link straight to a list or a goal still has Goals behind it.
export const unstable_settings = { anchor: 'index' };

/** Lists and goals open inside the tab, above the bottom bar. */
export default function GoalsLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.page } }}>
      <Stack.Screen name="index" options={{ title: 'Goals' }} />
      <Stack.Screen name="list" options={{ title: 'List' }} />
      <Stack.Screen name="goal" options={{ title: 'Goal' }} />
    </Stack>
  );
}
