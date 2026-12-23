import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { ClipPath, Defs, Image, Path } from 'react-native-svg';

import { useSvgId } from '@/components/drawing';
import { FIXED_TEXT, HAND_LINE, colors, fonts, useBoard } from '@/components/theme';

const WIDTH = 216;
const HEIGHT = 199;
/** The pen line goes around the outside. */
const ROOM = 12;

const SHAPE =
  'M112.3 190.1C51.8 144.7 6.5 108 8.6 60.5C10.8 28.1 36.7 8.6 60.5 8.6C84.2 8.6 101.5 23.8 108 43.2C116.6 21.6 136.1 6.5 162 8.6C190.1 10.8 209.5 34.6 207.4 64.8C205.2 108 168.5 142.6 112.3 190.1Z';
const PEN_LINE =
  'M101.5 32.4C88.6 6.5 64.8 -6.5 41 0C10.8 8.6 -8.6 36.7 -4.3 71.3C2.2 116.6 51.8 159.8 108 205.2C168.5 159.8 218.2 116.6 220.3 67C222.5 30.2 198.7 0 164.2 -4.3C138.2 -6.5 118.8 8.6 110.2 34.6';

export const heartHeight = (width: number): number => (width * HEIGHT) / WIDTH;

type HeartProps = {
  width: number;
  /** Fills the heart. Without one it is pink. */
  uri?: string | null;
  /** For a heart nobody is in yet. */
  isDashed?: boolean;
  /** A few words inside an empty heart. */
  text?: string;
  /** Next to a name: a thicker frame and no pen line. */
  isSmall?: boolean;
  children?: ReactNode;
};

/** Only the drawing. What a screen reader says belongs to whatever holds it. */
export function Heart({ width, uri, isDashed = false, isSmall = false, text, children }: HeartProps) {
  const clip = useSvgId();
  const scale = width / WIDTH;
  // The line does not get thicker with the heart, as on the boards.
  const penWidth = Math.min(scale, useBoard().scale) * 2.1;
  return (
    <View style={{ width, height: heartHeight(width) }}>
      <Svg
        aria-hidden
        width={(WIDTH + 2 * ROOM) * scale}
        height={(HEIGHT + 2 * ROOM) * scale}
        viewBox={`${-ROOM} ${-ROOM} ${WIDTH + 2 * ROOM} ${HEIGHT + 2 * ROOM}`}
        style={[styles.drawing, { left: -ROOM * scale, top: -ROOM * scale }]}>
        {isDashed ? (
          <Path
            d={SHAPE}
            fill={colors.white}
            fillOpacity={0.1}
            stroke={colors.white}
            strokeWidth={2.6}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={[7, 7]}
          />
        ) : (
          <>
            <Defs>
              <ClipPath id={clip}>
                <Path d={SHAPE} />
              </ClipPath>
            </Defs>
            <Path d={SHAPE} fill={colors.white} stroke={colors.white} strokeWidth={isSmall ? 20 : 8} strokeLinejoin="round" />
            {isSmall ? null : (
              <Path
                d={PEN_LINE}
                fill="none"
                stroke={colors.pink}
                strokeWidth={penWidth / scale}
                strokeLinecap="round"
                transform="translate(1 1)"
              />
            )}
            <Path d={SHAPE} fill={colors.pink} />
            {uri ? (
              <Image
                testID="heart-picture"
                href={uri}
                width={WIDTH}
                height={HEIGHT}
                preserveAspectRatio="xMidYMid slice"
                clipPath={`url(#${clip})`}
              />
            ) : null}
          </>
        )}
      </Svg>
      <View style={styles.inside}>
        {text ? (
          <Text {...FIXED_TEXT} style={[styles.text, { fontSize: 24 * scale, lineHeight: 24 * HAND_LINE * scale }]}>
            {text}
          </Text>
        ) : null}
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  drawing: { position: 'absolute', pointerEvents: 'none' },
  // A heart is widest above its middle.
  inside: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: '15%',
    paddingBottom: '14%',
  },
  text: { fontFamily: fonts.hand, color: colors.ink, textAlign: 'center' },
});
