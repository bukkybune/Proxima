import { useEffect, useRef, type ComponentProps } from 'react';

import { Button } from '@/components/ui';

const SETTLED_MS = 500;

/**
 * Another button can turn into this one under a finger. So it does nothing until it has been seen.
 * Give it a key that says what it is about, or it does not know that it is a new one.
 */
export function SettledButton({ onPress, ...props }: ComponentProps<typeof Button>) {
  const shownAt = useRef(Infinity);
  useEffect(() => {
    shownAt.current = Date.now();
  }, []);
  return (
    <Button
      {...props}
      onPress={() => {
        if (Date.now() - shownAt.current >= SETTLED_MS) onPress();
      }}
    />
  );
}
