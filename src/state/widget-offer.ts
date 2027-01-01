import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';

import { countWidgets, isWidgetAvailable } from '@/lib/widget';
import { useForeground } from '@/state/foreground';
import { useHomeExtras } from '@/state/home-extras';

export const BY_HAND = 'Hold an empty spot on your home screen, tap Widgets, then Proxima.';

/** How many are on the home screen. Null where there can be none, and until the phone has said. */
export function useWidgetCount(): number | null {
  // Android's own question covers the app, so coming back is when there may be one.
  const isOpen = useForeground();
  const isFocused = useIsFocused();
  const isLooking = isOpen && isFocused;
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    if (!isLooking || !isWidgetAvailable()) return;
    let isOver = false;
    void countWidgets().then((found) => {
      if (!isOver) setCount(found);
    });
    return () => {
      isOver = true;
    };
  }, [isLooking]);

  return count;
}

/** Whether Home whispers about it. Over for good once there is one, also if it is taken away again. */
export function useWidgetOffer(): boolean {
  const { whisper, isReady, store } = useHomeExtras();
  const count = useWidgetCount();
  const hasOne = count !== null && count > 0;
  useEffect(() => {
    if (hasOne && isReady) store.markOpened('widget');
  }, [hasOne, isReady, store]);
  return whisper === 'widget' && count === 0;
}
