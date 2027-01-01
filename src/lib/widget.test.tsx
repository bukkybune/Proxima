import { ImageManipulator } from 'expo-image-manipulator';
import { getLocales } from 'expo-localization';
import { Platform, TurboModuleRegistry } from 'react-native';
import * as Library from 'react-native-android-widget';

import { distanceWords } from '@/lib/distance';
import { deleteAllPictures, readWidget, savePicture, writeWidget, type ShownWidget } from '@/lib/picture-files';
import {
  addWidget,
  clearWidget,
  countWidgets,
  isWidgetAvailable,
  redrawWidget,
  registerWidget,
  takePen,
  takeTurn,
} from '@/lib/widget';
import { jpeg, resetFakes } from '@/test/fake-supabase';
import { hasPicture, homeScreen, isEmpty, resetHomeScreen } from '@/test/fake-widget';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));
const mockOrder: string[] = [];
jest.mock('expo-router/entry', () => void mockOrder.push('app'));
let mockIsExpoGo = false;
jest.mock('expo', () => ({ ...jest.requireActual('expo'), isRunningInExpoGo: () => mockIsExpoGo }));

const SHOWN: ShownWidget = {
  paired_at: 'p1',
  partner: 'Tolu',
  me: { picture: 'mine.jpg', mood: '🔥' },
  them: { picture: 'theirs.jpg', mood: '🥰' },
  distance_km: 22,
};
const withMood = (mood: string): ShownWidget => ({ ...SHOWN, me: { ...SHOWN.me, mood } });
const draw = (shown: ShownWidget) => takePen().draw('user-a', shown);

beforeEach(async () => {
  jest.useRealTimers();
  mockIsExpoGo = false;
  resetFakes();
  resetHomeScreen();
  await savePicture('user-a', 'mine.jpg', jpeg());
  await savePicture('user-a', 'theirs.jpg', jpeg());
});
afterEach(() => jest.restoreAllMocks());

describe('the drawing', () => {
  it('has both hearts, the moods, the distance, and says who and how far', async () => {
    await draw(SHOWN);
    const { now } = homeScreen;
    expect([hasPicture(now, 'mine.jpg'), hasPicture(now, 'theirs.jpg')]).toEqual([true, true]);
    expect(now.svg).toContain('>🔥</text>');
    expect(now.svg).toContain('>🥰</text>');
    expect(now.label).toBe('You and Tolu. You are 14 miles apart');
  });

  it('leaves the distance out, and is pink without a picture', async () => {
    await draw({ ...SHOWN, me: { picture: null, mood: null }, distance_km: null });
    expect(homeScreen.now.label).toBe('You and Tolu');
    expect(homeScreen.now.svg.match(/base64/g)).toHaveLength(1);
  });

  it('has a dashed heart for nobody', async () => {
    await draw({ ...SHOWN, paired_at: null, partner: null, them: null, distance_km: null });
    expect(homeScreen.now.label).toBe('Proxima');
    expect(homeScreen.now.svg).toContain('dasharray="6 6"');
    expect(hasPicture(homeScreen.now, 'mine.jpg')).toBe(true);
  });

  it('has the hearts as far apart as the distance says', async () => {
    const theirs = () => Number(homeScreen.now.svg.match(/translate\(([\d.]+) 31\) scale/)![1]);
    const at = async (distance_km: number | null) => {
      await draw({ ...SHOWN, distance_km });
      return theirs();
    };
    const [kiss, near, unknown, far] = [await at(0), await at(22), await at(null), await at(9_600)];
    expect([kiss, near, unknown, far]).toEqual([...new Set([kiss, near, unknown, far])].sort((a, b) => a - b));
    await draw({ ...SHOWN, paired_at: null, partner: null, them: null, distance_km: null });
    expect(theirs()).toBe(far);
  });

  it('keeps an emoji with several parts whole, and a strange one out of the drawing', async () => {
    await draw(withMood('👩🏽\u200d💻'));
    expect(homeScreen.now.svg).toContain('>👩🏽\u200d💻</text>');
    await draw(withMood('</text><&'));
    expect(homeScreen.now.svg).toContain('>&lt;/text&gt;&lt;&amp;</text>');
  });

  it.each([
    ['small', { width: 189, height: 200 }, 0.5],
    ['low', { width: 378, height: 65 }, 0.5],
    ['large', { width: 800, height: 700 }, 1],
  ])('is scaled as a whole on a %s widget', async (_name, size, scale) => {
    homeScreen.widgets = [size];
    await draw(SHOWN);
    expect(homeScreen.now.size).toEqual({ width: 378 * scale, height: 130 * scale });
  });

  it('has a shape for every letter a distance can have', async () => {
    for (const km of [0, 1, 22, 345, 6_789, 20_000]) {
      for (const system of ['us', 'metric']) {
        jest.mocked(getLocales).mockReturnValue([{ measurementSystem: system }] as never);
        await draw({ ...SHOWN, distance_km: km });
        const letters = distanceWords(km).shown.replaceAll(' ', '').length;
        // Each is there twice: its white edge and itself.
        expect(homeScreen.now.svg.match(/translate\([\d.]+ 0\)"\/>/g)).toHaveLength(2 * letters);
      }
    }
    jest.mocked(getLocales).mockReturnValue([{ measurementSystem: 'us' }] as never);
  });

  it('becomes what the library sends to Android', async () => {
    const source = 'react-native-android-widget/src';
    const { FlexWidget } = jest.requireActual(`${source}/widgets/FlexWidget`);
    const { SvgWidget } = jest.requireActual(`${source}/widgets/SvgWidget`);
    const { buildWidgetTree } = jest.requireActual(`${source}/api/build-widget-tree`);
    const library = jest.requireMock('react-native-android-widget');
    jest.replaceProperty(library, 'FlexWidget', FlexWidget);
    jest.replaceProperty(library, 'SvgWidget', SvgWidget);
    let tree: unknown;
    jest.mocked(Library.requestWidgetUpdate).mockImplementation(async ({ renderWidget }) => {
      tree = buildWidgetTree(await renderWidget({ width: 378, height: 130 } as never));
    });
    await draw(SHOWN);
    expect(tree).toEqual({
      type: 'LinearLayoutWidget',
      props: {
        width: 'match_parent',
        height: 'match_parent',
        orientation: 'VERTICAL',
        // The middle, both ways.
        gravity: 1 | 16,
        clickAction: 'OPEN_APP',
        clickActionData: {},
        accessibilityLabel: 'You and Tolu. You are 14 miles apart',
      },
      children: [
        {
          type: 'SvgWidget',
          props: { width: 378, height: 130, svgString: expect.stringMatching(/^<svg /) },
          children: [],
        },
      ],
    });
  });
});

describe('the order', () => {
  it('draws once for several quick changes, and the newest', async () => {
    const pen = takePen();
    await Promise.all(['😊', '😴', '🔥'].map((mood) => pen.draw('user-a', withMood(mood))));
    expect(homeScreen.drawn).toHaveLength(1);
    expect(homeScreen.now.svg).toContain('>🔥<');
    expect(readWidget()?.shown.me.mood).toBe('🔥');
  });

  it.each([
    ['the picture is made small', () => jest.mocked(ImageManipulator.manipulate).mock.calls.length > 0],
    ['the library looks for widgets', () => jest.mocked(Library.requestWidgetUpdate).mock.calls.length > 0],
    ['it is counted', () => jest.mocked(Library.getWidgetInfo).mock.calls.length > 0],
  ])('draws nothing after a clear that came while %s', async (_name, isThere) => {
    const pen = takePen();
    const drawing = pen.draw('user-a', SHOWN);
    while (!isThere()) await Promise.resolve();
    await clearWidget();
    await drawing;
    await pen.draw('user-a', SHOWN);
    expect(homeScreen.drawn.every(isEmpty)).toBe(true);
    expect(isEmpty(homeScreen.now)).toBe(true);
    expect(readWidget()).toBeNull();
    expect(pen.isGood()).toBe(false);
  });

  it('clears at once, while a slow picture is still being made small', async () => {
    jest.mocked(ImageManipulator.manipulate).mockReturnValue({
      renderAsync: () => new Promise(() => {}),
    } as never);
    jest.useFakeTimers();
    void takePen().draw('user-a', SHOWN);
    await jest.advanceTimersByTimeAsync(5);
    await clearWidget();
    expect(isEmpty(homeScreen.now)).toBe(true);
    // And it does not hold up the next person.
    await draw({ ...SHOWN, me: { picture: null, mood: '😊' }, them: null });
    expect(homeScreen.now.svg).toContain('>😊<');
  });

  it('lets a run without the app go on only until something newer was drawn', async () => {
    const turn = takeTurn();
    await turn.draw('user-a', withMood('😴'));
    expect(turn.isGood()).toBe(true);
    // A new size is no news.
    await redrawWidget();
    expect(turn.isGood()).toBe(true);
    await draw(withMood('🔥'));
    await turn.draw('user-a', withMood('😊'));
    expect(homeScreen.now.svg).toContain('>🔥<');
    expect(turn.isGood()).toBe(false);
  });

  it('only keeps what it would show while there is no widget', async () => {
    homeScreen.widgets = [];
    await draw(SHOWN);
    expect(readWidget()).toEqual({ userId: 'user-a', shown: SHOWN });
    expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
    expect(homeScreen.drawn).toEqual([]);
  });

  it('goes on after the library failed once', async () => {
    jest.mocked(Library.requestWidgetUpdate).mockRejectedValueOnce(new Error('no'));
    await draw(SHOWN);
    await draw(SHOWN);
    expect(homeScreen.drawn).toHaveLength(1);
  });
});

describe('what is kept', () => {
  it('goes with the pictures, and anything strange counts as nothing', async () => {
    await draw(SHOWN);
    writeWidget('user-b', SHOWN);
    expect(readWidget()).toBeNull();
    deleteAllPictures();
    expect(readWidget()).toBeNull();
    for (const strange of [null, [], { ...SHOWN, me: null }, { ...SHOWN, distance_km: 'far' }]) {
      writeWidget('user-a', strange as never);
      expect(readWidget()).toBeNull();
    }
    await redrawWidget();
    expect(isEmpty(homeScreen.now)).toBe(true);
  });
});

describe('where there can be no widget', () => {
  it.each([
    ['in Expo Go', () => void (mockIsExpoGo = true)],
    ['on an iPhone', () => void jest.replaceProperty(Platform, 'OS', 'ios')],
    ['in an older build', () => void jest.spyOn(TurboModuleRegistry, 'get').mockReturnValue(null)],
  ])('touches nothing %s', async (_name, become) => {
    become();
    const said = [jest.spyOn(console, 'warn'), jest.spyOn(console, 'error')];
    jest.mocked(Library.registerWidgetTaskHandler).mockClear();
    expect(isWidgetAvailable()).toBe(false);
    registerWidget();
    await draw(SHOWN);
    await redrawWidget();
    await clearWidget();
    expect(await countWidgets()).toBe(0);
    expect(await addWidget()).toBe(false);
    expect(readWidget()).toBeNull();
    for (const one of ['getWidgetInfo', 'requestWidgetUpdate', 'requestPinWidget', 'registerWidgetTaskHandler'] as const) {
      expect(Library[one]).not.toHaveBeenCalled();
    }
    for (const spy of said) expect(spy).not.toHaveBeenCalled();
  });
});

describe('index.js', () => {
  it('starts the app first, and the handler is there at once', () => {
    jest
      .mocked(Library.registerWidgetTaskHandler)
      .mockImplementation(() => void mockOrder.push('handler'));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../../index.js');
    expect(mockOrder).toEqual(['app', 'handler']);
  });

  it('lets the app start also when the library breaks', () => {
    jest.mocked(Library.registerWidgetTaskHandler).mockImplementation(() => {
      throw new Error('not linked');
    });
    expect(registerWidget).not.toThrow();
  });
});
