import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';

import type { ErrorCode } from '@/types/pairing';

const MESSAGE_MS = 10_000;

/** An error that goes away after a while, and when the person looks at another screen. */
export function usePassingError() {
  const [error, setError] = useState<ErrorCode | null>(null);
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), MESSAGE_MS);
    return () => clearTimeout(timer);
  }, [error]);
  useFocusEffect(useCallback(() => () => setError(null), []));
  return [error, setError] as const;
}
