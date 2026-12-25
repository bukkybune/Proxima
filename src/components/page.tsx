import { useRouter, type Href } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HeaderScene, SHORT_HEADER, Underline } from '@/components/drawing';
import { FIXED_TEXT, GAP, HAND_LINE, colors, fonts, useBoard, useTextSize } from '@/components/theme';
import { RoundButton, StatusBarOn } from '@/components/ui';
import { useIsStill } from '@/state/reduce-motion';

/** Goes back, or to `fallback` when this screen was opened directly. */
export function useGoBack(fallback: Href = '/home') {
  const router = useRouter();
  return () => {
    if (router.canGoBack()) router.back();
    else router.replace(fallback);
  };
}

const SHOWN_MS = 100;

/**
 * For a page where something shows up below the screen. Give the result to its `scrollRef`. It goes
 * to the end each time `reason` is another one, and not for null.
 */
export function useShowEnd(reason: string | null) {
  const isStill = useIsStill();
  const page = useRef<ScrollRef>(null);
  useEffect(() => {
    if (reason === null) return;
    // Once it is there, and the keyboard is on its way out.
    const timer = setTimeout(() => page.current?.scrollToEnd({ animated: !isStill }), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [isStill, reason]);
  return page;
}

type PageTitleProps = {
  title: string;
  /** On the board. */
  size?: number;
  /** 0 for as many as it needs. */
  lines?: number;
  color?: string;
  underline?: string;
};

/** Handwriting with a pen line under it. Shrinks to stay on one line. */
const TITLE = 38;
/** A longer title would run into the doodles of a form's header. */
const ROOM_FOR_DOODLES = 16;
/** Large letters reach further. */
const ROOM_WHEN_LARGE = 15;

export function PageTitle({
  title,
  size = TITLE,
  lines = 1,
  color = colors.white,
  underline,
}: PageTitleProps) {
  const { at, scale } = useBoard();
  // A guess until the title has been measured, so the line does not jump far.
  const [width, setWidth] = useState(title.length * 15);
  return (
    <View style={styles.titleBox}>
      <Text
        {...FIXED_TEXT}
        accessibilityRole="header"
        numberOfLines={lines}
        adjustsFontSizeToFit={lines === 1}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width / scale)}
        minimumFontScale={0.6}
        style={[styles.title, { fontSize: at(size), lineHeight: at(size * HAND_LINE), color }]}>
        {title}
      </Text>
      {/* Starts below the tails of y and g, and ends just past the last letter. */}
      <Underline width={width + 5} color={underline} />
    </View>
  );
}

export type ScrollRef = ComponentRef<typeof ScrollView>;

type FormPageProps = {
  title: string;
  children: ReactNode;
  fallback?: Href;
  /** For the first page of all. */
  hasBack?: boolean;
  scrollRef?: Ref<ScrollRef>;
};

/** A screen on the page colour, under a wavy header, usually with a way back. Fits above the keyboard. */
export function FormPage({ title, children, fallback, hasBack = true, scrollRef }: FormPageProps) {
  const insets = useSafeAreaInsets();
  const { at } = useBoard();
  const textSize = useTextSize();
  const goBack = useGoBack(fallback);
  const isLong =
    title.length > ROOM_FOR_DOODLES ||
    (textSize > 1 && title.length * textSize > ROOM_WHEN_LARGE);
  return (
    <KeyboardAvoidingView style={styles.page} behavior="padding">
      <StatusBarOn background="dark" />
      <ScrollView
        ref={scrollRef}
        bounces={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, paddingBottom: insets.bottom + 24 }}>
        <View style={{ minHeight: insets.top + at(SHORT_HEADER) }}>
          <HeaderScene
            height={SHORT_HEADER}
            top={insets.top}
            doodles={isLong ? 'none' : 'form'}
          />
          <View
            style={[
              styles.header,
              { paddingTop: insets.top + at(20), paddingLeft: insets.left + at(18), gap: at(14) },
            ]}>
            {hasBack ? <RoundButton icon="back" label="Back" onPress={goBack} /> : null}
            <View style={[styles.fill, { marginTop: -at(5) }]}>
              <PageTitle title={title} />
            </View>
          </View>
        </View>
        <View
          style={[
            styles.content,
            { paddingLeft: insets.left + at(20), paddingRight: insets.right + at(20) },
          ]}>
          {children}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  fill: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'flex-start', paddingRight: 20 },
  titleBox: { alignItems: 'flex-start' },
  title: { fontFamily: fonts.hand },
  content: { paddingTop: GAP, gap: GAP },
});
