import Svg, { Path } from 'react-native-svg';

import { SMALL_HEART } from '@/components/drawing';
import { PopOnChange } from '@/components/motion';
import { switchPath } from '@/components/shapes';
import { colors } from '@/components/theme';

const TRACK = { width: 58, height: 32 };

/** Drawn like the rest: a loose line, with a heart that is on one side or the other. */
export function DrawnSwitch({ isOn, size = 1 }: { isOn: boolean; size?: number }) {
  const { width, height } = TRACK;
  return (
    <PopOnChange isGentle value={String(isOn)}>
      <Svg
        aria-hidden
        width={width * size}
        height={height * size}
        viewBox={`0 0 ${width} ${height}`}>
        <Path
          d={switchPath}
          fill={isOn ? colors.onion : colors.white}
          stroke={colors.onion}
          strokeWidth={2.2}
          strokeLinejoin="round"
        />
        <Path
          d={SMALL_HEART}
          transform={`translate(${isOn ? 32 : 7} 6.8) rotate(-6 10 9)`}
          fill={isOn ? colors.pink : 'none'}
          stroke={isOn ? colors.pink : colors.onion}
          strokeWidth={1.8}
          strokeLinejoin="round"
        />
      </Svg>
    </PopOnChange>
  );
}
