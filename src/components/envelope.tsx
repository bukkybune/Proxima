import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import Svg, { G, Path } from 'react-native-svg';

import { SMALL_HEART } from '@/components/drawing';
import { useBoardSize } from '@/components/paper';
import { ENVELOPE } from '@/components/shapes';
import { FIXED_TEXT, HAND_LINE, colors, fonts, useBoard } from '@/components/theme';

const WIDTH = 266;
const HEIGHT = 158;
/** Its upper edge, where the flap hangs. */
const HINGE = 7;
/** How far the open flap reaches above that. */
const FLAP = 97;
/** Between the envelope and what is written under it. */
const CAPTION_GAP = 6;
const CAPTION_EDGE = 26;
const CAPTION_LINE = 22 * HAND_LINE;

const PEN = {
  stroke: colors.onion,
  strokeWidth: 2.2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

function Drawing({ children }: { children: ReactNode }) {
  const { at } = useBoard();
  return (
    <Svg
      aria-hidden
      width={at(WIDTH)}
      height={at(HEIGHT)}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      style={styles.drawing}>
      {children}
    </Svg>
  );
}

const Seal = () => (
  <G transform="translate(108 74) scale(2.5)">
    <Path d={SMALL_HEART} fill={colors.onion} stroke={colors.white} strokeWidth={0.9} />
  </G>
);

/** Its inside is darker, so that light paper stands out in front of it. */
const Flap = ({ isInside = false }: { isInside?: boolean }) => (
  <Path d={ENVELOPE.flap} fill={isInside ? colors.pinkFold : colors.memoriesPatch} {...PEN} />
);

/** Closed, with a heart on it. */
export function Envelope() {
  const { at } = useBoard();
  return (
    <View style={{ width: at(WIDTH), height: at(HEIGHT) }}>
      <Drawing>
        <Path d={ENVELOPE.body} fill={colors.pink} />
        <Path d={ENVELOPE.folds} fill="none" {...PEN} />
        <Flap />
        <Seal />
      </Drawing>
    </View>
  );
}

/** What is written under an envelope. */
export function EnvelopeCaption({ text }: { text: string }) {
  const { at } = useBoard();
  return (
    <Text
      {...FIXED_TEXT}
      accessibilityLiveRegion="polite"
      style={[styles.caption, { paddingHorizontal: at(CAPTION_EDGE), fontSize: at(22), lineHeight: at(22 * HAND_LINE) }]}>
      {text}
    </Text>
  );
}

/** How far of the way, when it starts and ends within the whole. */
function part(progress: number, from: number, to: number): number {
  'worklet';
  return Math.min(1, Math.max(0, (progress - from) / (to - from)));
}

/** Fast at first, then it settles. */
function settle(x: number): number {
  'worklet';
  return 1 - (1 - x) ** 3;
}

type OpenEnvelopeProps = {
  /** 0 is closed, 1 is open with the paper out. */
  progress: SharedValue<number>;
  /** The paper, or null while it is closed. Give it `tucked` for what stays in the envelope. */
  children: ReactNode;
  /** Of the paper that stays inside, on the board. */
  tucked: number;
  /** A guess at how tall the paper is, on the board. */
  paperHeight: number;
  caption?: string;
};

/**
 * The flap goes up, and the envelope slides down from the paper that was in it. The top stays where
 * it is, and what is below makes room.
 */
export function OpenEnvelope({
  progress,
  children,
  tucked,
  paperHeight,
  caption,
}: OpenEnvelopeProps) {
  const { at } = useBoard();
  const { height: paper, onLayout } = useBoardSize(WIDTH, paperHeight);
  // A long name or large text needs more than one line.
  const { height: captionHeight, onLayout: onCaption } = useBoardSize(WIDTH, CAPTION_LINE);
  const slide = at(Math.max(paper - tucked - HINGE, FLAP));
  const paperTop = slide + at(HINGE + tucked - paper);
  const [height, room, hidden, clip] = [
    HEIGHT,
    CAPTION_GAP + captionHeight + CAPTION_GAP,
    16,
    148,
  ].map(at);

  const box = useAnimatedStyle(() => {
    const out = settle(part(progress.value, 0.15, 1));
    return { height: height + slide * out + room * (1 - out) };
  });
  const envelope = useAnimatedStyle(() => ({
    transform: [{ translateY: slide * settle(part(progress.value, 0.15, 1)) }],
  }));
  const inside = useAnimatedStyle(() => ({
    height: clip + slide * settle(part(progress.value, 0.15, 1)),
  }));
  const sheet = useAnimatedStyle(() => ({
    // While it is closed, no edge of the paper looks out.
    transform: [{ translateY: hidden * (1 - part(progress.value, 0.1, 0.4)) }],
  }));
  const front = useAnimatedStyle(() => {
    const lifted = 1 - 2 * part(progress.value, 0, 0.32);
    return { opacity: lifted > 0 ? 1 : 0, transform: [{ scaleY: Math.max(lifted, 0.001) }] };
  });
  const back = useAnimatedStyle(() => {
    const lifted = 1 - 2 * part(progress.value, 0, 0.32);
    return { opacity: lifted < 0 ? 1 : 0, transform: [{ scaleY: Math.min(lifted, -0.001) }] };
  });
  const words = useAnimatedStyle(() => ({ opacity: 1 - part(progress.value, 0, 0.2) }));
  const hinge = { transformOrigin: [at(WIDTH / 2), at(HINGE), 0] };
  const place = [styles.layer, { width: at(WIDTH), height: at(HEIGHT) }];

  return (
    <Animated.View style={[{ width: at(WIDTH) }, box]}>
      <Animated.View style={[place, envelope]}>
        <Drawing>
          <Path d={ENVELOPE.body} fill={colors.pinkFold} />
        </Drawing>
        <Animated.View testID="open-flap" style={[place, hinge, back]}>
          <Drawing>
            <Flap isInside />
          </Drawing>
        </Animated.View>
      </Animated.View>
      <Animated.View style={[styles.inside, inside]}>
        <Animated.View onLayout={onLayout} style={[styles.sheet, { top: paperTop }, sheet]}>
          {children}
        </Animated.View>
      </Animated.View>
      <Animated.View style={[place, styles.untouched, envelope]}>
        <Drawing>
          <Path d={ENVELOPE.pocket} fill={colors.pink} />
          <Path d={ENVELOPE.folds} fill="none" {...PEN} />
          <Path d={ENVELOPE.edge} fill="none" {...PEN} />
        </Drawing>
        <Animated.View style={[place, hinge, front]}>
          <Drawing>
            <Flap />
            <Seal />
          </Drawing>
        </Animated.View>
      </Animated.View>
      {caption ? (
        <Animated.View
          testID="caption"
          onLayout={onCaption}
          style={[styles.captionBox, { top: at(HEIGHT + CAPTION_GAP) }, words]}>
          <EnvelopeCaption text={caption} />
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  drawing: { position: 'absolute', left: 0, top: 0, overflow: 'visible' },
  layer: { position: 'absolute', left: 0, top: 0 },
  untouched: { pointerEvents: 'none' },
  // Wider than the envelope, for the corners of a turned paper.
  inside: { position: 'absolute', left: -20, right: -20, top: 0, overflow: 'hidden' },
  sheet: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  caption: { fontFamily: fonts.hand, color: colors.white, textAlign: 'center' },
  captionBox: { position: 'absolute', left: -50, right: -50 },
});
