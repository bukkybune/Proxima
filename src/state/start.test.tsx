import { render, screen } from '@testing-library/react-native';
import { AppRegistry, type ComponentProvider } from 'react-native';
import { registerWidgetTaskHandler } from 'react-native-android-widget';

import { resetFakes } from '@/test/fake-supabase';
import { resetHomeScreen } from '@/test/fake-widget';
import { advance, settle } from '@/test/helpers';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));
jest.mock('expo', () => ({ ...jest.requireActual('expo'), isRunningInExpoGo: () => false }));
// Metro finds the screens, and Jest has no Metro.
jest.mock('expo-router/_ctx', () => ({
  ctx: jest
    .requireActual('expo-router/build/testing-library/require-context-ponyfill')
    .default(`${process.cwd()}/src/app`),
}));

it('starts the app and the widget through index.js, with the real entry of expo-router', async () => {
  jest.useFakeTimers();
  resetFakes();
  resetHomeScreen();
  const registered = jest.spyOn(AppRegistry, 'registerComponent');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('../../index.js');
  expect(registered).toHaveBeenCalledWith('main', expect.any(Function));
  expect(registerWidgetTaskHandler).toHaveBeenCalledTimes(1);

  const App = (registered.mock.calls[0][1] as ComponentProvider)();
  await render(<App />);
  await settle();
  await advance(1_000);
  expect(screen.getByLabelText('Continue as guest')).toBeTruthy();
});
