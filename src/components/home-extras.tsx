import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Sun } from '@/components/drawing';
import { Celebration, PopWhen } from '@/components/motion';
import { slipPath } from '@/components/shapes';
import { FIXED_TEXT, HAND_LINE, MIN_TAP, colors, fonts, useBoard, useTextSize } from '@/components/theme';
import { usePressStyle } from '@/components/ui';
import type { Slip } from '@/lib/countdown';
import { distanceWords } from '@/lib/distance';
import { lengthOf } from '@/lib/text';
import { addWidget } from '@/lib/widget';
import { useHomeExtras } from '@/state/home-extras';
import { BY_HAND } from '@/state/widget-offer';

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
          { width: at(DISTANCE.width), fontSize: at(size), lineHeight: at(size * HAND_LINE) },
          styles.distance,
        ]}>
        {words?.shown ?? 'how far?'}
      </Text>
    </Pressable>
  );
}

/** Right of the point of the lower heart, where there is never anything else. */
const WIDGET = { left: 284, top: 498, width: 88 };

/** Once, after the other two whispers. */
export function WidgetWhisper({ top }: { top: number }) {
  const { at } = useBoard();
  const { store } = useHomeExtras();
  const height = Math.max(at(30), MIN_TAP);
  const press = usePressStyle([
    styles.tap,
    {
      left: at(WIDGET.left),
      // The moods start below it.
      top: top + at(WIDGET.top + 32) - height,
      minHeight: height,
      paddingHorizontal: at(4),
    },
  ]);

  function add() {
    store.markOpened('widget');
    void addWidget().then((isAsked) => {
      if (!isAsked) Alert.alert('Add widget', BY_HAND);
    });
  }

  return (
    <Pressable accessibilityRole="button" accessibilityLabel="add widget?" onPress={add} style={press}>
      <Text
        {...FIXED_TEXT}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
        style={[
          styles.onOnion,
          styles.distance,
          { width: at(WIDGET.width), fontSize: at(17), lineHeight: at(17 * HAND_LINE) },
        ]}>
        add widget?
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

const SLIP = { left: 16, bottom: 388, width: 122, height: 54, paddingLeft: 12, paddingRight: 7 };
/** For words that need a second line. The paper grows upwards, where nothing else is. */
const SECOND_LINE = 18;
const BIG = 22;
const SMALL = 16;
/** Smaller cannot be read. */
const SMALLEST = 14;
/** Until the words have been measured, more than this many do not fit on one line. */
const ONE_LINE = 22;

type CountdownSlipProps = {
  slip: Slip | null;
  isWhisper: boolean;
  isCelebrating: boolean;
  top: number;
};

/** The paper above the other person's name. */
export function CountdownSlip({ slip, isWhisper, isCelebrating, top }: CountdownSlipProps) {
  const router = useRouter();
  const { at } = useBoard();
  const countdown = slip?.words ?? null;
  const { lines, measure } = useLines(countdown?.small ?? '');
  const { width } = SLIP;
  const height = SLIP.height + (countdown && lines === 2 ? SECOND_LINE : 0);
  const y = SLIP.bottom - height;
  const press = usePressStyle([
    styles.tap,
    { left: at(SLIP.left), top: top + at(y), width: at(width), minHeight: at(height) },
  ]);
  if (!countdown && !isWhisper) return null;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={countdown?.said ?? 'count the days?'}
        onPress={() => router.navigate(slip?.page ?? '/countdown')}
        style={press}>
        {countdown ? (
          <PopWhen isOn={isCelebrating}>
            <View
              testID="slip"
              style={[styles.slip, { width: at(width), height: at(height) }]}>
              <Svg
                aria-hidden
                width={at(width)}
                height={at(height)}
                viewBox={`0 0 ${width} ${height}`}
                style={styles.sheet}>
                <Path d={slipPath(height)} fill={colors.memoriesPatch} />
              </Svg>
              <View
                style={{
                  paddingTop: at(4),
                  paddingLeft: at(SLIP.paddingLeft),
                  paddingRight: at(SLIP.paddingRight),
                }}>
                <Line text={countdown.big} size={BIG} lines={1} />
                <Line text={countdown.small} size={SMALL} lines={lines} />
              </View>
              {measure}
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
          style={[styles.hearts, { left: at(SLIP.left + 8), top: top + at(y - 14) }]}>
          <Celebration />
        </View>
      ) : null}
    </>
  );
}

/** The paper hardly grows, so large text stops early. */
const TEXT_ON_SLIP = 1.05;

/** One line as long as the words can still be read then. `measure` goes with them, unseen. */
function useLines(text: string): { lines: 1 | 2; measure: ReactNode } {
  const { at } = useBoard();
  const [measured, setMeasured] = useState({ text: '', width: 0 });
  const room = SLIP.width - SLIP.paddingLeft - SLIP.paddingRight;
  const fits =
    measured.text === text
      ? measured.width * (SMALLEST / SMALL) <= at(room)
      : lengthOf(text) <= ONE_LINE;
  const measure = (
    <View aria-hidden style={styles.measure}>
      <Text
        testID="slip-measure"
        maxFontSizeMultiplier={TEXT_ON_SLIP}
        onLayout={({ nativeEvent }) => {
          const { width } = nativeEvent.layout;
          if (width > 0) setMeasured({ text, width });
        }}
        style={[styles.onPaper, { fontSize: at(SMALL) }]}>
        {text}
      </Text>
    </View>
  );
  return { lines: fits ? 1 : 2, measure };
}

function Line({ text, size, lines }: { text: string; size: number; lines: 1 | 2 }) {
  const { at } = useBoard();
  return (
    <Text
      maxFontSizeMultiplier={TEXT_ON_SLIP}
      numberOfLines={lines}
      adjustsFontSizeToFit
      minimumFontScale={SMALLEST / SMALL}
      style={[styles.onPaper, { fontSize: at(size), lineHeight: at(size * 1.12) }]}>
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  tap: { position: 'absolute', justifyContent: 'center' },
  onOnion: { fontFamily: fonts.hand, color: colors.white },
  onPaper: { fontFamily: fonts.hand, color: colors.ink },
  distance: { transform: [{ rotate: '-4deg' }] },
  bothUp: { position: 'absolute', flexDirection: 'row', alignItems: 'center' },
  slip: { transform: [{ rotate: '-4deg' }] },
  sheet: { position: 'absolute', left: 0, top: 0 },
  // Wide enough for any words in one line.
  measure: { position: 'absolute', left: 0, top: 0, width: 1000, flexDirection: 'row', opacity: 0 },
  hearts: { position: 'absolute', pointerEvents: 'none' },
});
