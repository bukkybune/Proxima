import { memo, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path, type PathProps } from 'react-native-svg';

import { colors, useBoard } from '@/components/theme';
import { cleanDoodle, strokePath } from '@/lib/doodle';
import { DOODLE, type Doodle } from '@/types/notes';

/** By the first number of a stroke. */
export const PENS = [colors.ink, colors.onion];
export const PEN: PathProps = {
  fill: 'none',
  strokeWidth: 9,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
};
/** Around the sheet, so that a line along its edge is as wide as any other. */
const ROOM = 6;

export const doodleHeight = (width: number) => (width * DOODLE.height) / DOODLE.width;

/** One layer of the sheet, in its own numbers. `width` is on the board. */
export function DoodleSheet({ width, children }: { width: number; children: ReactNode }) {
  const { at } = useBoard();
  const room = (at(width) * ROOM) / DOODLE.width;
  const [w, h] = [DOODLE.width + 2 * ROOM, DOODLE.height + 2 * ROOM];
  return (
    <Svg
      aria-hidden
      width={at(width) + 2 * room}
      height={at(doodleHeight(width)) + 2 * room}
      viewBox={`${-ROOM} ${-ROOM} ${w} ${h}`}
      style={[styles.sheet, { left: -room, top: -room }]}>
      {children}
    </Svg>
  );
}

/** Strokes of one color after each other are one line, which is quicker to draw. */
function linesOf(doodle: Doodle) {
  const lines: { color: number; d: string }[] = [];
  for (const [color, ...points] of cleanDoodle(doodle)) {
    const last = lines.at(-1);
    if (last?.color === color) last.d += strokePath(points);
    else lines.push({ color, d: strokePath(points) });
  }
  return lines;
}

type DoodleDrawingProps = { doodle: Doodle; width: number };

export const DoodleDrawing = memo(function DoodleDrawing({ doodle, width }: DoodleDrawingProps) {
  const { at } = useBoard();
  const lines = useMemo(() => linesOf(doodle), [doodle]);
  return (
    <View testID="doodle" style={{ width: at(width), height: at(doodleHeight(width)) }}>
      <DoodleSheet width={width}>
        {lines.map(({ color, d }, i) => (
          <Path key={i} {...PEN} d={d} stroke={PENS[color]} />
        ))}
      </DoodleSheet>
    </View>
  );
});

const styles = StyleSheet.create({ sheet: { position: 'absolute', pointerEvents: 'none' } });
