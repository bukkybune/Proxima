import { useId, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, Path, Rect } from 'react-native-svg';

import { BOARD_WIDTH, colors, useBoard } from '@/components/theme';

// Every shape is copied from the approved boards. Coordinates are the boards' own.

export const SMALL_HEART =
  'M10 18C4 14 0 10 .4 5.5 1 .8 7.5-.2 10 5c2.6-5 9.2-4 9.6.6.3 4.4-3.8 8.5-9.6 12.4Z';
const SPARK = 'M8 0c.4 4.5 2.8 7 8 8-5 .8-7.6 3.3-8 8-.6-4.7-3-7.2-8-8 5-1 7.4-3.5 8-8Z';

/** What to draw, where, how big, and turned how far. */
type Doodle = [shape: 'heart' | 'spark', x: number, y: number, scale: number, turn?: number];

const when = (isShown: boolean, items: Doodle[]): Doodle[] => (isShown ? items : []);

type DoodlesProps = {
  items: Doodle[];
  dots?: string;
  squiggle?: string;
  color?: string;
  opacity?: number;
};

function Doodles({
  items,
  dots,
  squiggle,
  color = colors.pink,
  opacity = 0.5,
}: DoodlesProps) {
  return (
    <G
      fill="none"
      stroke={color}
      strokeOpacity={opacity}
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round">
      {items.map(([shape, x, y, scale, turn = 0]) => (
        <Path
          key={`${x} ${y}`}
          transform={`translate(${x} ${y}) rotate(${turn}) scale(${scale})`}
          d={shape === 'heart' ? SMALL_HEART : SPARK}
        />
      ))}
      {squiggle ? <Path d={squiggle} /> : null}
      {dots ? <Path d={dots} strokeWidth={4} /> : null}
    </G>
  );
}

/** Full width, at the top of the content, and never read out. */
function Scene({ height, top, children }: { height: number; top: number; children: ReactNode }) {
  const { width, at } = useBoard();
  return (
    <View aria-hidden style={[styles.scene, { top }]}>
      <Svg width={width} height={at(height)} viewBox={`0 0 ${BOARD_WIDTH} ${height}`}>
        {children}
      </Svg>
    </View>
  );
}

type HomeSceneProps = {
  top: number;
  /** Leaves out the doodles that this much text would run into. */
  isCrowdedMine: boolean;
  isCrowdedTheirs: boolean;
  /** Something is where the countdown goes. */
  hasCountdown: boolean;
  /** Something is right of the lower heart's point. */
  hasWidgetWhisper: boolean;
};

export function HomeScene({
  top,
  isCrowdedMine,
  isCrowdedTheirs,
  hasCountdown,
  hasWidgetWhisper,
}: HomeSceneProps) {
  return (
    <Scene height={640} top={top}>
      <Path
        d="M-20 60C40 18 130 34 214 44S352 96 330 176 214 262 150 330-20 392-20 392Z"
        fill={colors.patchLight}
      />
      <Path
        d="M410 250C346 232 286 262 232 300S120 380 134 452 214 548 300 546 410 512 410 512Z"
        fill={colors.patchDark}
      />
      <Path
        d="M-10 500C70 470 150 520 230 536S350 566 400 548V650H-10Z"
        fill={colors.patchLight}
      />
      <Doodles
        items={[
          ...when(!hasCountdown, [
            ['heart', 44, 346, 1.15, -14],
            ['spark', 104, 364, 0.95],
          ]),
          ...when(!isCrowdedMine, [['heart', 352, 166, 0.8, 16]]),
          ...when(!isCrowdedTheirs, [
            ['heart', 116, 486, 0.75, 10],
            ['spark', 28, 494, 0.8],
          ]),
          ['spark', 222, 74, 0.75],
          ...when(!hasWidgetWhisper, [
            ['heart', 330, 500, 0.95, -10],
            ['spark', 284, 514, 0.7],
          ]),
        ]}
        squiggle="M160 512c6-7 11-7 15 0s10 7 15 0 10-7 15 0 9 7 14 0"
        dots={`M372 252l.1.1M246 80l.1.1${isCrowdedTheirs ? '' : 'M74 516l.1.1'}${hasCountdown ? '' : 'M62 372l.1.1M136 340l.1.1'}`}
      />
    </Scene>
  );
}

type PictureSceneProps = {
  top: number;
  /** Leaves out the doodles beside the caption. */
  isCrowded: boolean;
};

export function PictureScene({ top, isCrowded }: PictureSceneProps) {
  return (
    // Taller than the board, for a caption that pushes the panel down.
    <Scene height={1000} top={top}>
      <Path
        d="M-10 40C90 0 170 90 270 60S400 120 400 120V360C310 320 250 420 150 400S-10 460-10 460Z"
        fill={colors.patchLight}
      />
      <Path
        d="M400 400C300 380 260 470 160 480S-10 560-10 560V1000H400Z"
        fill={colors.patchDark}
      />
      <Doodles
        items={[
          ['heart', 28, 96, 1, -14],
          ['spark', 66, 82, 0.7],
          ...when(!isCrowded, [
            ['spark', 330, 430, 1],
            ['heart', 330, 474, 0.8, 12],
            ['spark', 40, 430, 0.9],
            ['heart', 56, 478, 0.8, -8],
          ]),
        ]}
      />
    </Scene>
  );
}

/** After this it starts again, and the second one goes on where the first one ended. */
export const MEMORIES_SCENE = 844;

type MemoriesSceneProps = {
  top: number;
  /** Beside the title or the way back, where there are never any words. */
  hasHeart?: boolean;
};

export function MemoriesScene({ top, hasHeart = false }: MemoriesSceneProps) {
  return (
    <Scene height={MEMORIES_SCENE} top={top}>
      <Path
        d="M-10 60C80 20 180 90 260 70S400 130 400 130V330C300 300 220 380 130 340S-10 360-10 360Z"
        fill={colors.memoriesPatch}
      />
      <Path
        d="M-10 560C90 520 190 600 290 560S400 580 400 580V806C320 776 230 846 130 812S-10 826-10 826Z"
        fill={colors.memoriesPatch}
      />
      {hasHeart ? (
        <Doodles
          {...ON_MEMORIES}
          items={[['heart', 336, 42, 0.9, 12]]}
          dots="M322 72l.1.1"
        />
      ) : null}
    </Scene>
  );
}

const ON_MEMORIES = { color: colors.onion, opacity: 0.55 };
const ON_ONION = { color: colors.pink, opacity: 0.5 };

const SCRIBBLES: Omit<DoodlesProps, 'color' | 'opacity'>[] = [
  { items: [['heart', 38, 8, 0.9, 12]], dots: 'M22 36l.1.1' },
  { items: [['spark', 20, 12, 0.9]], dots: 'M44 38l.1.1' },
  { items: [], squiggle: 'M6 22c6-7 11-7 15 0s10 7 15 0 10-7 15 0 9 7 14 0' },
];

/** On the board. */
export const SCRIBBLE = { width: 72, height: 44 };

/** A doodle for a free place between other things. `pick` is from 0 up to 1. */
export function Scribble({ pick, isOnOnion = false }: { pick: number; isOnOnion?: boolean }) {
  const { at } = useBoard();
  const { width, height } = SCRIBBLE;
  return (
    <Svg aria-hidden width={at(width)} height={at(height)} viewBox={`0 0 ${width} ${height}`}>
      <Doodles {...(isOnOnion ? ON_ONION : ON_MEMORIES)} {...SCRIBBLES[Math.floor(pick * SCRIBBLES.length + 0.001)]} />
    </Svg>
  );
}

/** Doodles with a place of their own, after everything else. */
export function ClosingDoodles({ isOnOnion = false }: { isOnOnion?: boolean }) {
  const { width, at } = useBoard();
  return (
    <Svg
      aria-hidden
      width={width}
      height={at(CLOSING)}
      viewBox={`0 0 ${BOARD_WIDTH} ${CLOSING}`}>
      <Doodles
        {...(isOnOnion ? ON_ONION : ON_MEMORIES)}
        items={[
          ['heart', 32, 42, 0.9, -12],
          ['spark', 346, 14, 0.8],
        ]}
        squiggle="M270 76c6-7 11-7 15 0s10 7 15 0 10-7 15 0 9 7 14 0"
        dots="M66 64l.1.1M362 44l.1.1"
      />
    </Svg>
  );
}

const CLOSING = 100;

/** After this it starts again. */
export const NOTES_SCENE = 844;

export function NotesScene({ top }: { top: number }) {
  return (
    <Scene height={NOTES_SCENE} top={top}>
      <Path
        d="M-10 70C70 30 160 110 250 90S400 160 400 160V400C300 360 210 440 110 400S-10 420-10 420Z"
        fill={colors.patchLight}
      />
      <Path
        d="M400 430C330 420 260 480 200 520S90 600 110 680 250 780 400 770Z"
        fill={colors.patchDark}
      />
    </Scene>
  );
}

const QUOTE_MARK =
  'M13.6 3.4C6.8 7 3 12.8 3.2 19.2 3.4 24.8 7.4 27.8 11.6 26.8 15.8 25.8 17 20.4 13.8 17.4 12 15.8 9.8 15.8 8.2 16.8 8.6 12.4 11.2 8.8 15.4 6.4 16.4 5.6 15.2 2.8 13.6 3.4Z';

/** One end of a quote, drawn with a thick pen. */
export function QuoteMark({ width, isClosing = false }: { width: number; isClosing?: boolean }) {
  return (
    <Svg aria-hidden width={width} height={width * 0.79} viewBox="0 0 38 30">
      <G transform={isClosing ? 'rotate(180 19 15)' : undefined} fill={colors.pink}>
        <Path d={QUOTE_MARK} />
        <Path d={QUOTE_MARK} transform="translate(18.5 -1) rotate(4 10 15)" />
      </G>
    </Svg>
  );
}

/** A plus in a loose, dashed ring, drawn with a pen. */
export function PenPlus({ size, color }: { size: number; color: string }) {
  return (
    <Svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 42 42"
      fill="none"
      stroke={color}
      strokeLinecap="round">
      <Path
        d="M21.6 2.8C31.4 2.4 39 10 39.2 20.2 39.4 31 31.6 39 21 39.2 10.6 39.4 3 31.8 2.8 21.4 2.6 11 10.4 3.4 20 3"
        strokeWidth={1.9}
        strokeDasharray={[5.4, 5]}
      />
      <Path d="M21.4 13.2C20.8 18 21.2 24 20.8 29M13 21.4C18 20.6 24 21.4 29.2 20.8" strokeWidth={2.6} />
    </Svg>
  );
}

/** For "you're both up". */
export function Sun({ size }: { size: number }) {
  return (
    <Svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke={colors.pink}
      strokeWidth={1.9}
      strokeLinecap="round">
      <Circle cx={10} cy={10} r={3.7} fill={colors.pink} />
      <Path d="M10 1.5v2.2M10 16.5v2.2M1.5 10h2.2M16.3 10h2.2M4 4l1.5 1.5M14.6 14.5L16 16M16 4l-1.5 1.5M5.5 14.5L4 16" />
    </Svg>
  );
}

/** What keeps a sealed note shut. Also the tiny one that says that something is new. */
export function SealHeart({ width, isTiny = false }: { width: number; isTiny?: boolean }) {
  return (
    <Svg aria-hidden width={width} height={(width * 21) / 22} viewBox="-1 -1 22 21">
      <Path
        d={SMALL_HEART}
        fill={isTiny ? colors.pink : colors.onion}
        stroke={isTiny ? colors.ink : colors.white}
        strokeWidth={isTiny ? 2.2 : 0.9}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/** The short pen line before a name, or beside a word. */
export function PenDash({ width, color = colors.inkSoft }: { width: number; color?: string }) {
  return (
    <Svg aria-hidden width={width} height={width * 0.3} viewBox="0 0 24 7">
      <Path
        d="M2 4.4C8 2.4 14 5.2 22 3"
        fill="none"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/** To another month. */
export function PenArrow({ isBack = false }: { isBack?: boolean }) {
  return (
    <Svg
      aria-hidden
      width={30}
      height={30}
      viewBox="0 0 26 26"
      fill="none"
      stroke={colors.ink}
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round">
      <Path d={ARROW} transform={isBack ? undefined : 'translate(26 0) scale(-1 1)'} />
    </Svg>
  );
}

/** How tall the header is over a form. On Goals it is as tall as what is in it. */
export const SHORT_HEADER = 124;

const HEADER_DOODLES = {
  goals: [
    ['heart', 214, 30, 0.8, 12],
    ['spark', 172, 40, 0.8],
    ['spark', 262, 54, 0.7],
  ],
  form: [
    ['heart', 328, 64, 0.8, 12],
    ['spark', 290, 78, 0.8],
    ['spark', 352, 38, 0.7],
  ],
  list: [
    ['heart', 328, 78, 0.8, 12],
    ['spark', 290, 84, 0.8],
  ],
  none: [],
} satisfies Record<string, Doodle[]>;

/** The wavy onion header of the Goals board. `top` is the room above it for the status bar. */
type HeaderSceneProps = {
  height: number;
  top: number;
  /** Each kind of page has its own place for them. `none` under a long title. */
  doodles?: keyof typeof HEADER_DOODLES;
};

export function HeaderScene({ height, top, doodles = 'goals' }: HeaderSceneProps) {
  const { width, scale, at } = useBoard();
  const clip = useSvgId();
  const above = top / scale;
  const wave = `V${height - 12}C330 ${height - 6} 262 ${height - 16} 196 ${height - 11}S60 ${height - 5} 0 ${height - 13}Z`;
  return (
    <View aria-hidden style={styles.scene}>
      <Svg
        width={width}
        height={at(height) + top}
        viewBox={`0 ${-above} ${BOARD_WIDTH} ${height + above}`}>
        <Defs>
          <ClipPath id={clip}>
            <Path d={`M0 ${-above}H${BOARD_WIDTH}${wave}`} />
          </ClipPath>
        </Defs>
        <G clipPath={`url(#${clip})`}>
          <Rect y={-above} width={BOARD_WIDTH} height={height + above} fill={colors.onion} />
          <Path
            d={`M250 ${-10 - above}V-10C230 50 300 80 280 140S330 210 400 210V${-10 - above}Z`}
            fill={colors.patchDark}
          />
          <Path
            d="M-10 120C60 90 120 150 200 160S250 210 250 210H-10Z"
            fill={colors.patchLight}
          />
          <Doodles items={HEADER_DOODLES[doodles]} />
        </G>
      </Svg>
    </View>
  );
}

/** The wavy top of a light panel. Its flat part goes on below in the same colour. */
export function PanelEdge() {
  const { width, at } = useBoard();
  return (
    <View aria-hidden style={styles.edge}>
      <Svg width={width} height={at(16)} viewBox={`0 0 ${BOARD_WIDTH} 16`}>
        <Path d="M0 9C60 3 118 13 190 8S330 4 390 10V16H0Z" fill={colors.page} />
      </Svg>
    </View>
  );
}

type UnderlineProps = { width: number; color?: string };

/** The pen line under a page's title. `width` is on the board. */
export function Underline({ width, color = colors.pink }: UnderlineProps) {
  const { at } = useBoard();
  const end = width - 3;
  return (
    <View aria-hidden>
      <Svg width={at(width)} height={at(9)} viewBox={`0 0 ${width} 9`}>
        <Path
          d={`M2 5.5C${0.3 * end} 1 ${0.61 * end} 8 ${end} 3.5`}
          fill="none"
          stroke={color}
          strokeWidth={2.6}
          strokeLinecap="round"
        />
      </Svg>
    </View>
  );
}

/** Corner sizes as parts of the width, then of the height, clockwise from the top left. */
type BlobShape = [across: number[], down: number[]];

const ROUND: BlobShape = [
  [0.52, 0.48, 0.55, 0.45],
  [0.48, 0.54, 0.46, 0.52],
];
const TAB: BlobShape = [
  [0.48, 0.52, 0.46, 0.54],
  [0.56, 0.48, 0.54, 0.46],
];

/** React Native has no `border-radius: a / b`, so the uneven circles are drawn. */
function blobPath(w: number, h: number, [across, down]: BlobShape): string {
  const [ax, bx, cx, dx] = across.map((part) => part * w);
  const [ay, by, cy, dy] = down.map((part) => part * h);
  return (
    `M${ax} 0H${w - bx}A${bx} ${by} 0 0 1 ${w} ${by}V${h - cy}A${cx} ${cy} 0 0 1 ${w - cx} ${h}` +
    `H${dx}A${dx} ${dy} 0 0 1 0 ${h - dy}V${ay}A${ax} ${ay} 0 0 1 ${ax} 0Z`
  );
}

type BlobProps = {
  width: number;
  height?: number;
  color: string;
  isTab?: boolean;
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
};

export function Blob({ width, height = width, color, isTab, children, style }: BlobProps) {
  return (
    <View style={[styles.blob, { width, height }, style]}>
      <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
        <Path d={blobPath(width, height, isTab ? TAB : ROUND)} fill={color} />
      </Svg>
      <View>{children}</View>
    </View>
  );
}

export function TitleHeart({ size }: { size: number }) {
  return (
    <Svg
      width={size}
      height={(size * 25) / 27}
      viewBox="-1 -1 22 21"
      style={{ transform: [{ rotate: '-8deg' }] }}>
      <Path d={SMALL_HEART} fill={colors.pink} />
    </Svg>
  );
}

const GEAR =
  'M23.6 13.0L23.4 13.7L22.8 14.3L21.9 14.8L21.1 15.2L20.4 15.5L20.0 15.9L20.0 16.5L20.2 17.2L20.6 18.1L20.8 19.0L20.8 19.9L20.5 20.5L19.9 20.8L19.0 20.8L18.1 20.6L17.2 20.2L16.5 20.0L15.9 20.0L15.5 20.4L15.2 21.1L14.8 21.9L14.3 22.8L13.7 23.4L13.0 23.6L12.3 23.4L11.7 22.8L11.2 21.9L10.8 21.1L10.5 20.4L10.1 20.0L9.5 20.0L8.8 20.2L7.9 20.6L7.0 20.8L6.1 20.8L5.5 20.5L5.2 19.9L5.2 19.0L5.4 18.1L5.8 17.2L6.0 16.5L6.0 15.9L5.6 15.5L4.9 15.2L4.1 14.8L3.2 14.3L2.6 13.7L2.4 13.0L2.6 12.3L3.2 11.7L4.1 11.2L4.9 10.8L5.6 10.5L6.0 10.1L6.0 9.5L5.8 8.8L5.4 7.9L5.2 7.0L5.2 6.1L5.5 5.5L6.1 5.2L7.0 5.2L7.9 5.4L8.8 5.8L9.5 6.0L10.1 6.0L10.5 5.6L10.8 4.9L11.2 4.1L11.7 3.2L12.3 2.6L13.0 2.4L13.7 2.6L14.3 3.2L14.8 4.1L15.2 4.9L15.5 5.6L15.9 6.0L16.5 6.0L17.2 5.8L18.1 5.4L19.0 5.2L19.9 5.2L20.5 5.5L20.8 6.1L20.8 7.0L20.6 7.9L20.2 8.8L20.0 9.5L20.0 10.1L20.4 10.5L21.1 10.8L21.9 11.2L22.8 11.7L23.4 12.3Z';
const ARROW = 'M15.5 5.5C12 8 9 10.3 6.8 13c2.5 2.8 5.3 5 8.9 7.5M7.5 13c4.5-.4 8.5-.3 12.5 0';

const PLUS = 'M13 5.5c.3 5 .2 10-.1 15M5.5 13.2c5-.4 10-.4 15-.1';

export type RoundIconName = 'gear' | 'back' | 'plus';

const ROUND_ICONS: Record<RoundIconName, string> = { gear: GEAR, back: ARROW, plus: PLUS };

export function RoundIcon({ name, color }: { name: RoundIconName; color: string }) {
  return (
    <Svg
      width={26}
      height={26}
      viewBox="0 0 26 26"
      fill="none"
      stroke={color}
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round">
      <Path d={ROUND_ICONS[name]} />
      {name === 'gear' ? <Circle cx={13} cy={13} r={3.4} /> : null}
    </Svg>
  );
}

/** After a row, for "there is more here". */
export function RowArrow({ color = colors.onion }: { color?: string }) {
  const { at } = useBoard();
  return (
    <Svg width={at(14)} height={at(18)} viewBox="0 0 14 18">
      <Path
        d="M3.5 2.5C6 4.8 8.4 6.9 10.6 9.2C8.3 11.3 6.2 13.4 4 15.8"
        fill="none"
        stroke={color}
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

const BIN =
  'M4.5 7.5c5.5-.7 11.5-.7 17 0M10 7c-.2-3.5 6-3.7 6 0M6.5 8c.3 5.5.7 9.5 1.4 14 3.4.6 6.8.6 10.2 0 .7-4.5 1.1-8.5 1.4-14M11 12l.4 6M15 12l-.4 6';

export type ButtonIconName = 'heart' | 'bin';

export function ButtonIcon({ name }: { name: ButtonIconName }) {
  if (name === 'bin') {
    return (
      <Svg width={25} height={25} viewBox="0 0 26 26">
        <Path
          d={BIN}
          fill="none"
          stroke={colors.ink}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    );
  }
  return (
    <Svg width={28} height={26} viewBox="-1 -1 22 21">
      <Path d={SMALL_HEART} fill={colors.pink} />
    </Svg>
  );
}

type CheckHeartProps = { state: 'open' | 'waiting' | 'done'; width?: number };

/** Beside a to-do or a goal. Without a tick when it is small, on a note. */
export function CheckHeart({ state, width = 34 }: CheckHeartProps) {
  const isDone = state === 'done';
  const isSmall = width < 30;
  return (
    <Svg width={width} height={(width * 21) / 22} viewBox="-1 -1 22 21">
      <Path
        d={SMALL_HEART}
        fill={isDone ? colors.onion : 'none'}
        stroke={colors.onion}
        strokeWidth={isSmall ? 1.6 : 1.5}
        strokeLinejoin="round"
        strokeDasharray={state === 'waiting' ? [2.6, 2.8] : undefined}
      />
      {isDone && !isSmall ? (
        <Path
          d="M6 8.2l3 3.2 5.2-5.8"
          fill="none"
          stroke={colors.white}
          strokeWidth={1.9}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
    </Svg>
  );
}

/** A pen stroke through something that is done. */
export function Strike({ width }: { width: number }) {
  const end = width + 4;
  return (
    <Svg width={width + 6} height={16} viewBox={`0 0 ${width + 6} 16`} style={styles.strike}>
      <Path
        d={`M2 9C${0.18 * end} 4 ${0.34 * end} 12 ${0.52 * end} 7S${0.86 * end} 5 ${end} 8`}
        fill="none"
        stroke={colors.onion}
        strokeWidth={3.2}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/** With room around it for the pen. */
export const TRAIL_HEART = 41.8;
export const TRAIL_FLAG = 48;

/** Filled with a tick when done, dashed while it waits, an outline while it is open. */
export function TrailHeart({ state }: { state: 'open' | 'waiting' | 'done' }) {
  const { at } = useBoard();
  const isDone = state === 'done';
  return (
    <Svg width={at(TRAIL_HEART)} height={at(TRAIL_HEART)} viewBox="-1 -1 22 22">
      <Path
        d={SMALL_HEART}
        fill={isDone ? colors.onion : colors.page}
        stroke={colors.onion}
        strokeWidth={1.3}
        strokeLinejoin="round"
        strokeDasharray={state === 'waiting' ? [2.6, 2.8] : undefined}
      />
      {isDone ? (
        <Path
          d="M6 8.2l3 3.2 5.2-5.8"
          fill="none"
          stroke={colors.white}
          strokeWidth={1.9}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
    </Svg>
  );
}

export function TrailFlag() {
  const { at } = useBoard();
  const [filled, lines] = TAB_ICONS.goals;
  return (
    <Svg width={at(TRAIL_FLAG)} height={at(TRAIL_FLAG)} viewBox="0 0 48 48">
      <Circle cx={24} cy={24} r={24} fill={colors.pink} />
      <G
        transform="translate(9 8) scale(1.05)"
        stroke={colors.ink}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round">
        <Path d={filled} fill={colors.white} />
        <Path d={lines} fill="none" />
      </G>
    </Svg>
  );
}

/** On the page of a goal that was reached. */
export function Flag({ width }: { width: number }) {
  const [filled, pole] = TAB_ICONS.goals;
  return (
    <Svg
      width={width}
      height={width * 1.07}
      viewBox="0 0 30 30"
      fill="none"
      stroke={colors.white}
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round">
      <Path d={filled} fill={colors.pink} />
      <Path d={pole} />
    </Svg>
  );
}

/** Where a picture will be. */
export function EmptyHeart({ width }: { width: number }) {
  return (
    <Svg width={width} height={(width * 21) / 22} viewBox="-1 -1 22 21">
      <Path
        d={SMALL_HEART}
        fill="none"
        stroke={colors.onion}
        strokeWidth={0.9}
        strokeLinecap="round"
        strokeDasharray={[1.8, 1.9]}
      />
    </Svg>
  );
}

export type TabName = 'home' | 'goals' | 'memories' | 'notes';

/** The filled part, then the lines on top of it. */
const TAB_ICONS: Record<TabName, [filled: string, lines: string]> = {
  home: [
    'M7.5 13.2V24.6c5.2.7 10 .6 15.2 0V13',
    'M4.3 15.2C8 11.8 11.3 8.6 15 5c3.7 3.4 7.2 6.5 11 9.8M12.8 24.6c-.2-2.5-.1-4.4.1-6.6 1.5-.3 2.9-.3 4.4 0 .2 2.2.2 4.2 0 6.6',
  ],
  goals: [
    'M8.6 5.4c4.9-1.8 8.6 1.9 14.4.2-1.3 3.1-1.2 5.5.2 8.6-5.5 1.7-9.4-2-14.4-.1Z',
    'M8.5 4.5c.2 7.5.1 14.6-.2 21.6',
  ],
  memories: [
    'M15.2 20.2c-3.1-2-5.2-4-5-6.4.3-2.7 3.7-3.1 5-.6 1.4-2.5 4.8-2 5 .7.1 2.3-2 4.3-5 6.3Z',
    'M5 6.8c6.7-.8 13.3-.9 20-.2.6 5.7.6 11.2 0 16.9-6.7.7-13.3.7-20 0-.6-5.6-.6-11.1 0-16.7Z',
  ],
  notes: [
    'M6.5 4.8c5.3-.6 9.3-.5 13 0l4.4 4.6c.5 5.6.4 10.7 0 16-5.9.6-11.5.6-17.3 0-.5-7-.5-13.7-.1-20.6Z',
    'M10.7 12.9c3-.3 5.8-.3 8.6 0M10.7 17c3 .3 5.8.2 8.8 0M10.8 21c2 .2 3.5.2 5.4 0',
  ],
};

export function TabIcon({ name, isChosen }: { name: TabName; isChosen: boolean }) {
  const [filled, lines] = TAB_ICONS[name];
  return (
    <Svg
      width={32}
      height={32}
      viewBox="0 0 30 30"
      fill="none"
      stroke={colors.ink}
      strokeWidth={2.1}
      strokeLinecap="round"
      strokeLinejoin="round">
      <Path d={filled} fill={isChosen ? colors.white : colors.pink} />
      <Path d={lines} />
    </Svg>
  );
}

/** The pen line along the top of the bottom bar. */
export function BarLine() {
  const { width } = useBoard();
  return (
    <Svg
      width={width}
      height={8}
      viewBox={`0 0 ${BOARD_WIDTH} 8`}
      preserveAspectRatio="none"
      style={styles.barLine}>
      <Path
        d="M14 4C70 1 128 6 196 3.5S322 2 376 4.5"
        fill="none"
        stroke={colors.pink}
        strokeWidth={2.2}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/** Each clip needs its own id, or one picture is cut with another's shape. */
export function useSvgId(): string {
  return `id${useId().replace(/\W/g, '')}`;
}

const styles = StyleSheet.create({
  scene: { position: 'absolute', left: 0, top: 0, pointerEvents: 'none' },
  edge: { pointerEvents: 'none', marginBottom: -1 },
  strike: { position: 'absolute', left: -3, top: 4 },
  blob: { alignItems: 'center', justifyContent: 'center' },
  barLine: { position: 'absolute', left: 0, top: 0 },
});
