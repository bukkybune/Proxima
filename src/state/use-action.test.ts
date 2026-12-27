import { act, renderHook } from '@testing-library/react-native';

import { useAction } from '@/state/use-action';
import type { ErrorCode } from '@/types/pairing';

it('ignores a second tap that lands before the button is disabled', async () => {
  const { result } = await renderHook(() => useAction());
  let finish!: (error: ErrorCode | null) => void;
  const action = jest.fn(() => new Promise<ErrorCode | null>((resolve) => (finish = resolve)));
  const { run } = result.current;
  await act(async () => {
    void run(action);
    void run(action);
  });
  expect(action).toHaveBeenCalledTimes(1);
  await act(async () => finish('network'));
  expect(result.current).toMatchObject({ busy: false, error: 'network' });
  await act(async () => void run(action));
  expect(action).toHaveBeenCalledTimes(2);
});
