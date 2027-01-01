import { isRunningInExpoGo } from 'expo';
import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';
import { Platform, TurboModuleRegistry } from 'react-native';

import { WIDGET_ART, widgetSvg, type WidgetArt } from '@/data/widget-art';
import { distanceWords } from '@/lib/distance';
import { inTime } from '@/lib/in-time';
import {
  deleteWidgets,
  findPicture,
  isPicturePath,
  readWidget,
  writeWidget,
  type ShownWidget,
} from '@/lib/picture-files';
import { deleteFile } from '@/lib/temporary-files';
import type { PairingStatus } from '@/types/pairing';
import { WIDGET_NAME } from '@/types/widget';

// The only file that knows react-native-android-widget. Where its native half is missing, merely
// loading it throws, so it is loaded late, and only where there can be a widget.

// eslint-disable-next-line @typescript-eslint/no-require-imports
const load = (): typeof import('react-native-android-widget') => require('react-native-android-widget');

/** False in Expo Go, on iPhones, and in a build from before the widget. Then nothing here does anything. */
export const isWidgetAvailable = (): boolean =>
  Platform.OS === 'android' &&
  !isRunningInExpoGo() &&
  TurboModuleRegistry.get('AndroidWidget') != null;

/** `mood` is newer than the status while it is on its way. */
export function widgetOf(
  { me, pair }: PairingStatus,
  mood: string | null = me.mood?.emoji ?? null
): ShownWidget {
  return {
    paired_at: pair?.paired_at ?? null,
    partner: pair?.partner.display_name ?? null,
    me: { picture: me.picture?.path ?? null, mood },
    them: pair && {
      picture: pair.partner.picture?.path ?? null,
      mood: pair.partner.mood?.emoji ?? null,
    },
    distance_km: pair?.home.distance_km ?? null,
  };
}

type Drawing = { svg: string; label: string };

const EMPTY: WidgetArt = {
  me: { jpeg: null, mood: null },
  them: { jpeg: null, mood: null },
  distance: null,
  km: 'no pair',
};
const emptyDrawing = (): Drawing => ({ svg: widgetSvg(EMPTY), label: 'Proxima' });

/** Null draws the empty hearts. */
type Job = { userId: string; shown: ShownWidget } | { userId: null; shown: null };

/** Goes up with every clear. What was started before one may not draw after it. */
let era = 0;
/** Goes up with every drawing from a new answer, so that an older answer does not replace it. */
let count = 0;
/** How many sign-outs are going on. The session is still there then. */
let leaving = 0;
let pending: Job | null = null;
let running: Promise<void> | null = null;

/** One at a time. If several are waiting, only the newest is drawn. */
function draw(job: Job): Promise<void> {
  pending = job;
  if (!running) {
    const run = drawPending()
      .catch(() => {})
      .finally(() => {
        if (running === run) running = null;
      });
    running = run;
  }
  return running;
}

async function drawPending() {
  const started = era;
  while (pending) {
    const job: Job = pending;
    const drawing = (await countWidgets()) > 0 ? await drawingOf(job) : null;
    // After a clear there may be another one of these, with work of its own.
    if (started !== era) return;
    if (job !== pending) continue;
    pending = null;
    if (drawing) await paint(drawing, () => started === era);
    if (started !== era) return;
  }
}

async function drawingOf({ userId, shown }: Job): Promise<Drawing> {
  if (!shown) return emptyDrawing();
  const { me, them, partner, distance_km } = shown;
  const [mine, theirs] = await Promise.all([
    inTime(smallPicture(userId, me.picture), TOO_SLOW_MS),
    inTime(smallPicture(userId, them?.picture ?? null), TOO_SLOW_MS),
  ]);
  const distance = distance_km === null ? null : distanceWords(distance_km);
  const svg = widgetSvg({
    me: { jpeg: mine, mood: me.mood },
    them: them ? { jpeg: theirs, mood: them.mood } : { jpeg: null, mood: null, isDashed: true },
    distance: distance?.shown ?? null,
    km: them ? (distance_km ?? 'unknown') : 'no pair',
  });
  const label = partner ? [`You and ${partner}`, distance?.said].filter(Boolean).join('. ') : 'Proxima';
  return { svg, label };
}

/** Three times the heart on the board, for a sharp screen. */
const SHORTER_SIDE = 320;
/** One picture that never gets ready must not keep everything after it from being drawn. */
const TOO_SLOW_MS = 8_000;

/** As base64, or null if it is not on this phone. */
async function smallPicture(userId: string, path: string | null): Promise<string | null> {
  const images: ImageRef[] = [];
  try {
    const uri = path && isPicturePath(path) ? findPicture(userId, path) : null;
    if (!uri) return null;
    let image = await ImageManipulator.manipulate(uri).renderAsync();
    images.push(image);
    const { width, height } = image;
    if (Math.min(width, height) > SHORTER_SIDE) {
      const size = width < height ? { width: SHORTER_SIDE } : { height: SHORTER_SIDE };
      image = await ImageManipulator.manipulate(image).resize(size).renderAsync();
      images.push(image);
    }
    const saved = await image.saveAsync({ base64: true, compress: 0.8, format: SaveFormat.JPEG });
    deleteFile(saved.uri);
    return saved.base64 ?? null;
  } catch {
    return null;
  } finally {
    // JavaScript does not know how much memory a picture holds, so it would wait too long.
    for (const image of images) image.release?.();
  }
}

/** The library calls back late, so this asks once more whether it may still draw. */
async function paint({ svg, label }: Drawing, isStillGood: () => boolean) {
  const { FlexWidget, SvgWidget, requestWidgetUpdate } = load();
  await requestWidgetUpdate({
    widgetName: WIDGET_NAME,
    renderWidget: ({ width, height }) => {
      const now = isStillGood() ? { svg, label } : emptyDrawing();
      const scale = Math.min(1, width / WIDGET_ART.width, height / WIDGET_ART.height);
      return (
        <FlexWidget
          clickAction="OPEN_APP"
          accessibilityLabel={now.label}
          style={{
            width: 'match_parent',
            height: 'match_parent',
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <SvgWidget
            svg={now.svg}
            style={{ width: WIDGET_ART.width * scale, height: WIDGET_ART.height * scale }}
          />
        </FlexWidget>
      );
    },
  });
  // It draws a moment after it says that it is done.
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

/** How many are on the home screen. */
export async function countWidgets(): Promise<number> {
  if (!isWidgetAvailable()) return 0;
  try {
    return (await load().getWidgetInfo(WIDGET_NAME)).length;
  } catch {
    return 0;
  }
}

/**
 * The empty hearts, and nothing kept. Starts at once and waits for no other drawing. Whoever had a pen
 * before this can't draw any more.
 */
export async function clearWidget(): Promise<void> {
  if (!isWidgetAvailable()) return;
  era += 1;
  count += 1;
  pending = null;
  running = null;
  deleteWidgets();
  await paint(emptyDrawing(), () => true).catch(() => {});
}

/**
 * Until the returned function is called, no run without the app can start to draw. For a sign-out,
 * because such a run would still find the session.
 */
export function holdTurns(): () => void {
  leaving += 1;
  let isHeld = true;
  return () => {
    if (isHeld) leaving -= 1;
    isHeld = false;
  };
}

/** Draws what is kept, or the empty hearts. */
export async function redrawWidget(): Promise<void> {
  if (!isWidgetAvailable()) return;
  await draw(readWidget() ?? { userId: null, shown: null });
}

function drawNew(userId: string, shown: ShownWidget): Promise<void> {
  count += 1;
  writeWidget(userId, shown);
  return draw({ userId, shown });
}

export type Pen = {
  isGood: () => boolean;
  draw: (userId: string, shown: ShownWidget) => Promise<void>;
};

/** For the open app. Good until the next clear. */
export function takePen(): Pen {
  const started = era;
  const isGood = () => isWidgetAvailable() && started === era;
  return {
    isGood,
    draw: async (userId, shown) => {
      if (isGood()) await drawNew(userId, shown);
    },
  };
}

/** For a run without the app. No good either once the app or another run has drawn something newer. */
export function takeTurn(): Pen & { end: () => void } {
  const pen = takePen();
  let isOver = leaving > 0;
  count += 1;
  let last = count;
  const isGood = () => !isOver && pen.isGood() && last === count;
  return {
    isGood,
    draw: async (userId, shown) => {
      if (!isGood()) return;
      const drawn = drawNew(userId, shown);
      last = count;
      await drawn;
    },
    end: () => {
      isOver = true;
    },
  };
}

/** Android asks. False if this home screen can't be asked. */
export async function addWidget(): Promise<boolean> {
  if (!isWidgetAvailable()) return false;
  try {
    return await load().requestPinWidget({ widgetName: WIDGET_NAME });
  } catch {
    return false;
  }
}

/**
 * For index.js. Android starts the task right after this file has run, so it can't wait for anything.
 * The work itself is only loaded when there is some.
 */
export function registerWidget() {
  try {
    if (!isWidgetAvailable()) return;
    load().registerWidgetTaskHandler(async ({ widgetAction }) => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const task: typeof import('@/lib/widget-task') = require('@/lib/widget-task');
        await task.runWidgetTask(widgetAction);
      } catch {
        // The widget stays as it was.
      }
    });
  } catch {
    // The app opens all the same.
  }
}
