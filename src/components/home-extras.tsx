import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Sun } from '@/components/drawing';
import { Celebration, PopWhen } from '@/components/motion';
import { slipPath } from '@/components/shapes';
import { FIXED_TEXT, HAND_LINE, MIN_TAP, colors, fonts, useBoard, useTextSize } from '@/components/theme';
import { usePressStyle } from '@/components/ui';
import type { CountdownWords } from '@/lib/countdown';
import { distanceWords } from '@/lib/distance';

// The three small things on Home. Each has its own free place on the board, so nothing moves for them.

/** From the letters out to where a finger may land. */
const REACH = 11;
const DISTANCE = { left: 312, top: 212, width: 70 };

type DistanceProps = { km: number | null; isWhisper: boolean; top: number };

/** Beside the dashed line. */
export function Distance({ km, isWhisper, top }: DistanceProps) {
  const router = useRouter();
  const { at } = useBoard();
  const press = usePressStyle([
    styles.tap,
    {
      left: at(DISTANCE.left - REACH),
      top: top + at(DISTANCE.top) - (Math.max(at(MIN_TAP), MIN_TAP) - at(24)) / 2,
      paddingLeft: at(REACH),
      minHeight: Math.max(at(MIN_TAP), MIN_TAP),
    },
  ]);
  if (km === null && !isWhisper) return null;
  const words = km === null ? null : distanceWords(km);
  const size = words ? 21 : 17;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={words?.said ?? 'how far?'}
      onPress={() => router.navigate('/distance')}
      style={press}>
      <Text
        {...FIXED_TEXT}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.6}
        style={[
          styles.onOnion,
          !words && styles.whisper,
          { width: at(DISTANCE.width), fontSize: at(size), lineHeight: at(size * HAND_LINE) },
          styles.distance,
        ]}>
        {words?.shown ?? 'how far?'}
      </Text>
    </Pressable>
  );
}

/** Under the title. Only something to read. */
export function BothUp({ top }: { top: number }) {
  const { at } = useBoard();
  // A larger title reaches further down.
  const y = 60 + (useTextSize() - 1) * 15;
  return (
    <View
      accessible
      accessibilityLabel="You're both up"
      style={[styles.bothUp, { left: at(66), top: top + at(y), gap: at(6) }]}>
      <Sun size={at(19)} />
      <Text
        // Larger, it would run into the title.
        maxFontSizeMultiplier={1.05}
        style={[styles.onOnion, { fontSize: at(18), lineHeight: at(18 * HAND_LINE) }]}>
        {"you're both up"}
      </Text>
    </View>
  );
}

const SLIP = { left: 16, top: 334, width: 122, height: 54 };

type CountdownSlipProps = {
  countdown: CountdownWords | null;
  isWhisper: boolean;
  isCelebrating: boolean;
  top: number;
};

/** The paper above the other person's name. */
export function CountdownSlip({ countdown, isWhisper, isCelebrating, top }: CountdownSlipProps) {
  const router = useRouter();
  const { at } = useBoard();
  const { width, height } = SLIP;
  const press = usePressStyle([
    styles.tap,
    { left: at(SLIP.left), top: top + at(SLIP.top), width: at(width), minHeight: at(height) },
  ]);
  if (!countdown && !isWhisper) return null;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={countdown?.said ?? 'count the days?'}
        onPress={() => router.navigate('/countdown')}
        style={press}>
        {countdown ? (
          <PopWhen isOn={isCelebrating}>
            <View style={[styles.slip, { width: at(width), height: at(height) }]}>
              <Svg
                aria-hidden
                width={at(width)}
                height={at(height)}
                viewBox={`0 0 ${width} ${height}`}
                style={styles.sheet}>
                <Path d={slipPath} fill={colors.memoriesPatch} />
              </Svg>
              <View style={{ paddingTop: at(4), paddingLeft: at(12), paddingRight: at(7) }}>
                <Line text={countdown.big} size={22} />
                <Line text={countdown.small} size={16} />
              </View>
            </View>
          </PopWhen>
        ) : (
          <Text
            {...FIXED_TEXT}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
            style={[
              styles.onOnion,
              styles.whisper,
              styles.slip,
              { paddingLeft: at(8), fontSize: at(17), lineHeight: at(17 * HAND_LINE) },
            ]}>
            count the days?
          </Text>
        )}
      </Pressable>
      {isCelebrating ? (
        <View
          aria-hidden
          style={[styles.hearts, { left: at(SLIP.left + 8), top: top + at(SLIP.top - 14) }]}>
          <Celebration />
        </View>
      ) : null}
    </>
  );
}

/** Stays one line, however long the words are. The paper keeps its size, so large text stops early. */
function Line({ text, size }: { text: string; size: number }) {
  const { at } = useBoard();
  return (
    <Text
      maxFontSizeMultiplier={1.1}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.5}
      style={[styles.onPaper, { fontSize: at(size), lineHeight: at(size * 1.12) }]}>
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  tap: { position: 'absolute', justifyContent: 'center' },
  onOnion: { fontFamily: fonts.hand, color: colors.white },
  onPaper: { fontFamily: fonts.hand, color: colors.ink },
  whisper: { opacity: 0.72 },
  distance: { transform: [{ rotate: '-4deg' }] },
  bothUp: { position: 'absolute', flexDirection: 'row', alignItems: 'center' },
  slip: { transform: [{ rotate: '-4deg' }] },
  sheet: { position: 'absolute', left: 0, top: 0 },
  hearts: { position: 'absolute', pointerEvents: 'none' },
});
