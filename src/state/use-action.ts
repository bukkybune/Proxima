import { useCallback, useRef, useState } from 'react';

import type { ErrorCode } from '@/types/pairing';

/** Runs one request at a time and keeps its error. A second tap while it runs does nothing. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorCode | null>(null);
  const running = useRef(false);

  const run = useCallback(async (action: () => Promise<ErrorCode | null>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    const result = await action().catch((): ErrorCode => 'unexpected');
    running.current = false;
    setError(result);
    setBusy(false);
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return { busy, error, run, clearError };
}
