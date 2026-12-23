import { useEffect } from 'react';
import { BackHandler } from 'react-native';

/** Android's Back closes the app instead of moving to a screen the person can't or shouldn't see. */
export function useBackToLeave(isNeeded: boolean) {
  useEffect(() => {
    if (!isNeeded) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      BackHandler.exitApp();
      return true;
    });
    return () => subscription.remove();
  }, [isNeeded]);
}
