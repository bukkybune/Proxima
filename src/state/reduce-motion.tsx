import { createContext, use, useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo } from 'react-native';

// Still until the phone has answered, so nobody who turned motion off sees any.
const StillContext = createContext(true);

export function ReduceMotionProvider({ children }: { children: ReactNode }) {
  const [isStill, setIsStill] = useState(true);
  useEffect(() => {
    let changed = false;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      changed = true;
      setIsStill(value);
    });
    AccessibilityInfo.isReduceMotionEnabled().then(
      (value) => {
        if (!changed) setIsStill(value);
      },
      () => {}
    );
    return () => subscription.remove();
  }, []);
  return <StillContext value={isStill}>{children}</StillContext>;
}

/** Reanimated's own `useReducedMotion` only reads the setting once, at launch. */
export function useIsStill(): boolean {
  return use(StillContext);
}
