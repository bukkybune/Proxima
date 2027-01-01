import { Tabs } from 'expo-router/js-tabs';

import { BottomBar } from '@/components/bottom-bar';
import { OldLine } from '@/components/old-line';
import { colors } from '@/components/theme';

export default function TabsLayout() {
  return (
    <Tabs tabBar={(props) => (
        <>
          <OldLine />
          <BottomBar {...props} />
        </>
      )} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.page } }}>
      <Tabs.Screen name="home" options={{ title: 'Home' }} />
      <Tabs.Screen name="goals"
        // The tab always leads to Goals itself, not to the list or goal that was open.
        options={{ title: 'Goals', popToTopOnBlur: true }}
      />
      <Tabs.Screen name="memories" options={{ title: 'Memories' }} />
      <Tabs.Screen name="notes" options={{ title: 'Notes' }} />
    </Tabs>
  );
}
