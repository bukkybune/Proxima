import { ImageManipulator } from 'expo-image-manipulator';
import type { ReactElement } from 'react';
import { Platform, TurboModuleRegistry } from 'react-native';
import * as Library from 'react-native-android-widget';

/**
 * A home screen. Needs, in the test itself, because Jest passes for Expo Go:
 * jest.mock('expo', () => ({ ...jest.requireActual('expo'), isRunningInExpoGo: () => false }));
 */

type Size = { width: number; height: number };
type Root = ReactElement<{ accessibilityLabel: string; children: ReactElement<{ svg: string; style: Size }> }>;
export type Drawn = { label: string; svg: string; size: Size };

const library = jest.mocked(Library);

export const homeScreen = {
  /** One for each widget on it. */
  widgets: [] as Size[],
  /** Everything that was drawn, the newest last. */
  drawn: [] as Drawn[],
  get now(): Drawn {
    return homeScreen.drawn.at(-1)!;
  },
};

export const ROW: Size = { width: 378, height: 130 };

/** A picture in a drawing says whose file it is. */
export const hasPicture = (drawn: Drawn, path: string) => drawn.svg.includes(`base64,small-${path}`);
export const isEmpty = (drawn: Drawn) =>
  drawn.label === 'Proxima' && !/base64|<text/.test(drawn.svg) && !drawn.svg.includes('dasharray="6 6"');

/** An Android phone with the newest build, and one widget. */
export function resetHomeScreen() {
  homeScreen.widgets = [ROW];
  homeScreen.drawn = [];
  jest.replaceProperty(Platform, 'OS', 'android');
  const get = TurboModuleRegistry.get;
  jest
    .spyOn(TurboModuleRegistry, 'get')
    .mockImplementation((name) => (name === 'AndroidWidget' ? ({} as never) : get(name)));
  library.getWidgetInfo.mockReset().mockImplementation(async () => homeScreen.widgets as never);
  library.requestPinWidget.mockReset().mockResolvedValue(true);
  // As in its source: it does not wait for its own drawings.
  library.requestWidgetUpdate.mockReset().mockImplementation(async ({ renderWidget }) => {
    await Promise.resolve();
    homeScreen.widgets.forEach(async (size) => {
      const root = (await renderWidget(size as never)) as Root;
      const { accessibilityLabel: label, children } = root.props;
      homeScreen.drawn.push({ label, svg: children.props.svg, size: children.props.style });
    });
  });
  jest.mocked(ImageManipulator.manipulate).mockReset().mockImplementation((source) => {
    const name = typeof source === 'string' ? source.split('/').pop() : (source as never as { name: string }).name;
    const image = {
      name,
      width: 1080,
      height: 810,
      release: jest.fn(),
      saveAsync: jest.fn(async () => ({ uri: 'file:///mock/small.jpg', base64: `small-${name}` })),
    };
    const context = { resize: jest.fn().mockReturnThis(), renderAsync: jest.fn(async () => image) };
    return context as never;
  });
}

/** What Android starts. index.js must have run. */
export const startTask = (widgetAction: string) =>
  library.registerWidgetTaskHandler.mock.calls.at(-1)![0]({ widgetAction } as never);
