import { useRouter, type Href } from 'expo-router';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from 'react';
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

type PageScroll = {
  page: RefObject<ScrollRef | null>;
  /** Hears where the content starts, under the header. */
  onContentTop: (y: number) => void;
};

/**
 * For a page that shows something new outside the screen. Give `scroll` to the page. A number is a
 * place in its content, as `onLayout` says it.
 */
export function usePageScroll() {
  const isStill = useIsStill();
  const page = useRef<ScrollRef>(null);
  const contentTop = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const scrollTo = useCallback(
    (place: 'top' | 'end' | number) => {
      clearTimeout(timer.current);
      const animated = !isStill;
      // Once it is there, and the keyboard is on its way in or out.
      timer.current = setTimeout(() => {
        if (place === 'end') page.current?.scrollToEnd({ animated });
        else page.current?.scrollTo({ y: place === 'top' ? 0 : contentTop.current + place, animated });
      }, SHOWN_MS);
    },
    [isStill]
  );
  const onContentTop = useCallback((y: number) => {
    contentTop.current = y;
  }, []);
  const scroll = useMemo((): PageScroll => ({ page, onContentTop }), [onContentTop]);
  return { scroll, scrollTo };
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

type ScrollRef = ComponentRef<typeof ScrollView>;

type FormPageProps = {
  title: string;
  children: ReactNode;
  fallback?: Href;
  /** For the first page of all. */
  hasBack?: boolean;
  scroll?: PageScroll;
};

/** A screen on the page colour, under a wavy header, usually with a way back. Fits above the keyboard. */
export function FormPage({ title, children, fallback, hasBack = true, scroll }: FormPageProps) {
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
        ref={scroll?.page}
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
          onLayout={({ nativeEvent }) => scroll?.onContentTop(nativeEvent.layout.y)}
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
