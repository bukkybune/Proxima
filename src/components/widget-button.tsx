import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';

import { Announcement, Button } from '@/components/ui';
import { addWidget, countWidgets, isWidgetAvailable } from '@/lib/widget';
import { useForeground } from '@/state/foreground';

const BY_HAND = 'Hold an empty spot on your home screen, tap Widgets, then Proxima.';

/** Only on Android, and only until the widget is on the home screen. */
export function WidgetButton() {
  // Android's own question covers the app, so coming back is when there may be one.
  const isOpen = useForeground();
  const isFocused = useIsFocused();
  const isLooking = isOpen && isFocused;
  const [isMissing, setIsMissing] = useState(false);
  const [isByHand, setIsByHand] = useState(false);

  useEffect(() => {
    if (!isLooking || !isWidgetAvailable()) return;
    let isOver = false;
    void countWidgets().then((count) => {
      if (!isOver) setIsMissing(count === 0);
    });
    return () => {
      isOver = true;
    };
  }, [isLooking]);

  if (!isMissing) return null;
  return (
    <>
      <Button
        title="Add the widget"
        onPress={() => void addWidget().then((isAsked) => setIsByHand(!isAsked))}
      />
      <Announcement message={isByHand ? BY_HAND : null} />
    </>
  );
}
