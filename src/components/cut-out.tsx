import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { useBoardSize } from '@/components/paper';
import { cutPath, penPath } from '@/components/shapes';
import { useBoard } from '@/components/theme';

const ROOM = 8;

type CutOutProps = {
  fill: string;
  pen: string;
  penWidth?: number;
  /** A guess on the board, until it has been measured. */
  width?: number;
  height?: number;
};

/** A cut-out piece with a loose pen line around it, as big as what it lies under. */
export function CutOut({ fill, pen, penWidth = 2, width = 170, height = 52 }: CutOutProps) {
  const { at } = useBoard();
  const { width: w, height: h, onLayout } = useBoardSize(width, height);
  return (
    <View aria-hidden onLayout={onLayout} style={styles.fill}>
      <Svg
        width={at(w + 2 * ROOM)}
        height={at(h + 2 * ROOM)}
        viewBox={`${-ROOM} ${-ROOM} ${w + 2 * ROOM} ${h + 2 * ROOM}`}
        style={{ position: 'absolute', left: -at(ROOM), top: -at(ROOM) }}>
        <Path d={cutPath(w, h)} fill={fill} />
        <Path
          d={penPath(w, h)}
          fill="none"
          stroke={pen}
          strokeWidth={penWidth}
          strokeLinecap="round"
        />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { ...StyleSheet.absoluteFill, pointerEvents: 'none' } });
