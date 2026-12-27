import { act, fireEvent, screen } from 'expo-router/testing-library';
import { Alert } from 'react-native';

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

/** The app opens on Sign in for a guest. Most tests start behind it, on Home. */
export async function skipSignIn(initialUrl: string) {
  if (initialUrl === '/' && screen.queryByLabelText('Continue as guest')) await press('Continue as guest');
}

/** Presses a button that asks first, then the button that confirms. Returns what was asked. */
export async function pressAndConfirm(name: string) {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  alert.mockClear();
  await press(name);
  const [title, message, buttons] = alert.mock.calls[0];
  await act(async () => buttons?.[1].onPress?.());
  await settle();
  return { question: `${title} ${message}`, buttons: buttons?.map((button) => button.text) };
}
