import { useEffect, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PanelEdge, PictureScene } from '@/components/drawing';
import { Heart, heartHeight } from '@/components/heart';
import { MoodBadge } from '@/components/mood';
import { Beat } from '@/components/motion';
import { useGoBack } from '@/components/page';
import { FIXED_TEXT, GAP, HAND_LINE, colors, fonts, useBoard, useTextSize } from '@/components/theme';
import { AppText, Button, RoundButton, StatusBarOn } from '@/components/ui';
import { timeAgo } from '@/lib/dates';
import { lengthOf } from '@/lib/text';
import type { ShownMood, ShownPicture } from '@/state/sharing';

type FrameProps = {
  /** How far down the light panel starts, on the board. More text pushes it further. */
  panelTop: number;
  /** On onion, drawn from the top of the board. */
  drawing: ReactNode;
  /** The text is wide enough to run into the doodles beside it. */
  isCrowded?: boolean;
  /** On onion, under the drawing. */
  textTop?: number;
  text?: ReactNode;
  /** On the light panel. */
  children: ReactNode;
};

/** Onion with a way back on top, and a light panel with a wavy edge below. */
export function PictureFrame({
  panelTop,
  drawing,
  isCrowded = false,
  textTop = 0,
  text,
  children,
}: FrameProps) {
  const insets = useSafeAreaInsets();
  const { at } = useBoard();
  const goBack = useGoBack();
  const { top } = insets;
  return (
    <KeyboardAvoidingView style={styles.fill} behavior="padding">
      <StatusBarOn background="dark" />
      <ScrollView
        bounces={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.scroll}>
        <View style={{ minHeight: top + at(panelTop), paddingTop: top + at(textTop) }}>
          {/* Goes on behind the wave. */}
          <View style={[styles.clip, { bottom: -at(12) }]}>
            <PictureScene top={top} isCrowded={isCrowded} />
          </View>
          <View style={[styles.drawing, { top }]}>{drawing}</View>
          <RoundButton
            icon="back"
            label="Back"
            onPress={goBack}
            style={{ position: 'absolute', left: at(18), top: top + at(20) }}
          />
          {text}
        </View>
        <PanelEdge />
        <View
          style={[
            styles.panel,
            { paddingHorizontal: at(20), paddingTop: at(18), paddingBottom: insets.bottom + 24 },
          ]}>
          {children}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const HEART = 328;
/** Letters that fit between the doodles. */
const CAPTION_ROOM = 14;
const WHEN_ROOM = 28;

type PicturePageProps = {
  /** "You" or "Tolu". */
  who: string;
  picture: ShownPicture | null;
  mood?: ShownMood | null;
  /** What a screen reader says for the heart. */
  label: string;
  action: string;
  onAction: () => void;
  /** On the light panel, above the button. */
  children?: ReactNode;
};

/** One picture, big. */
export function PicturePage({
  who,
  picture,
  mood,
  label,
  action,
  onAction,
  children,
}: PicturePageProps) {
  const { at } = useBoard();
  useMinutes();
  const textSize = useTextSize();
  const caption = picture ? picture.caption : 'No picture yet';
  const when = picture ? `${who}, ${timeAgo(picture.at)}` : null;
  const isCrowded =
    lengthOf(caption ?? '') * textSize > CAPTION_ROOM || lengthOf(when ?? '') * textSize > WHEN_ROOM;
  return (
    <PictureFrame
      panelTop={544}
      isCrowded={isCrowded}
      textTop={429}
      drawing={
        <>
          <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={label}
            style={{
              position: 'absolute',
              left: at(31),
              top: at(92),
              width: at(HEART),
              height: heartHeight(at(HEART)),
              transform: [{ rotate: '-3deg' }],
            }}>
            <Beat>
              <Heart width={at(HEART)} uri={picture?.uri} />
            </Beat>
          </View>
          <View aria-hidden style={[styles.badge, { left: at(300), top: at(78) }]}>
            <MoodBadge mood={mood ?? null} size={at(66)} />
          </View>
        </>
      }
      text={
        <View style={[styles.text, { paddingHorizontal: at(24), paddingBottom: at(20) }]}>
          {caption ? (
            <Text
              {...FIXED_TEXT}
              accessibilityRole="header"
              style={[styles.caption, { fontSize: at(38), lineHeight: at(38 * HAND_LINE) }]}>
              {caption}
            </Text>
          ) : null}
          {when ? <AppText style={styles.when}>{when}</AppText> : null}
        </View>
      }>
      {children}
      <Button kind="main" title={action} onPress={onAction} />
    </PictureFrame>
  );
}

/** Draws again every minute, so "3 min ago" stays true. */
function useMinutes() {
  const [, setMinutes] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setMinutes((count) => count + 1), 60_000);
    return () => clearInterval(timer);
  }, []);
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.page },
  scroll: { flexGrow: 1, backgroundColor: colors.onion },
  clip: { ...StyleSheet.absoluteFill, overflow: 'hidden', pointerEvents: 'none' },
  drawing: { position: 'absolute', left: 0, right: 0 },
  badge: { position: 'absolute', pointerEvents: 'none' },
  text: { alignItems: 'center' },
  caption: { fontFamily: fonts.hand, color: colors.white, textAlign: 'center' },
  when: { color: colors.white, textAlign: 'center' },
  panel: { flexGrow: 1, gap: GAP, backgroundColor: colors.page },
});
