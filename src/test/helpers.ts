import { act, fireEvent, screen } from 'expo-router/testing-library';

/** Lets pending promises finish without moving the clock. */
export async function settle() {
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
}

export async function advance(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

export async function press(name: string) {
  await fireEvent.press(screen.getByLabelText(name, { exact: true }));
  await settle();
}

export async function type(label: string, value: string) {
  await fireEvent.changeText(screen.getByLabelText(label), value);
}
