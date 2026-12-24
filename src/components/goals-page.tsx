import { Redirect } from 'expo-router';
import { useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HeaderScene } from '@/components/drawing';
import { PageTitle, useGoBack } from '@/components/page';
import { GAP, HAND_LINE, colors, fonts, useBoard } from '@/components/theme';
import { SCROLL_STEP, ScrolledSteps } from '@/components/trail';
import { Announcement, AppText, ErrorText, RoundButton, StatusBarOn } from '@/components/ui';
import { lengthOf } from '@/lib/text';
import { useGoals } from '@/state/goals';
import { useSession } from '@/state/session';
import type { ErrorCode } from '@/types/pairing';

/** A longer title of a goal runs into the doodles beside it. */
const ROOM_FOR_DOODLES = 13;

type GoalsPageProps = {
  title: string;
  /** Makes the title a button. */
  titleRow?: (title: ReactNode) => ReactNode;
  doodles: 'goals' | 'list' | 'goal';
  hasBack?: boolean;
  /** At the end of the title's row. */
  action?: ReactNode;
  /** Under the title, on onion. */
  header?: ReactNode;
  /** Above the bottom bar, whatever has been scrolled to. */
  note?: string | null;
  error?: ErrorCode | null;
  /** On top of everything on the page. */
  overlay?: ReactNode;
  children: ReactNode;
};

/** A page of the Goals tab: the wavy header, what scrolls, and a message at the bottom. */
export function GoalsPage({
  title,
  titleRow = (node) => node,
  doodles,
  hasBack = false,
  action,
  header,
  note = null,
  error = null,
  overlay,
  children,
}: GoalsPageProps) {
  const { top } = useSafeAreaInsets();
  const { at, scale } = useBoard();
  const goBack = useGoBack('/goals');
  // The wave goes under whatever is in the header.
  const [height, setHeight] = useState(124);
  const [steps, setSteps] = useState(0);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const seen = useRef({ from: 0, height: 0, content: 0 });
  const length = lengthOf(title);
  const isCrowded = doodles === 'goal' && length > ROOM_FOR_DOODLES;
  const size = length <= 12 ? 38 : length <= 24 ? 31 : 26;
  return (
    <View style={styles.page}>
      <StatusBarOn background="dark" />
      <ScrollView
        testID="goals-scroll"
        bounces={false}
        contentContainerStyle={styles.scroll}
        ref={scroll}
        scrollEventThrottle={100}
        onScroll={({ nativeEvent }) => {
          seen.current.from = nativeEvent.contentOffset.y;
          setSteps(Math.max(0, Math.floor(nativeEvent.contentOffset.y / SCROLL_STEP)));
        }}
        onContentSizeChange={(_width, content) => {
          // Nothing has a size while another screen covers this one.
          if (content > 0) seen.current.content = content;
        }}
        onLayout={({ nativeEvent }) => {
          // A message takes room at the bottom. Whoever was at the end still sees all of it.
          if (nativeEvent.layout.height === 0) return;
          const { from, height: before, content } = seen.current;
          seen.current.height = nativeEvent.layout.height;
          if (before > 0 && from + before >= content - 5) {
            scroll.current?.scrollToEnd({ animated: false });
          }
        }}>
        <HeaderScene height={height} top={top} doodles={isCrowded ? 'none' : doodles} />
        <View
          onLayout={({ nativeEvent }) => setHeight((nativeEvent.layout.height - top) / scale)}
          style={{ minHeight: top + at(124), paddingTop: top + at(15), paddingBottom: at(27) }}>
          <View style={[styles.titleRow, { paddingLeft: at(hasBack ? 18 : 22), paddingRight: at(18), gap: at(14), minHeight: at(65) }]}>
            {hasBack ? (
              <RoundButton icon="back" label="Back" onPress={goBack} style={{ marginTop: at(5) }} />
            ) : null}
            <View style={[styles.title, { marginTop: at((38 - size) * 0.7) }]}>
              {titleRow(<PageTitle title={title} size={size} lines={hasBack ? 3 : 1} />)}
            </View>
            {action}
          </View>
          {header}
        </View>
        <ScrolledSteps value={steps}>{children}</ScrolledSteps>
        {overlay}
      </ScrollView>
      <View style={[styles.message, (note || error) && styles.hasMessage]}>
        <Announcement message={error ? null : note} />
        <ErrorText code={error} />
      </View>
    </View>
  );
}

/** Instead of a list or a goal that was opened before anything has arrived. */
export function NoGoalsYet() {
  const { session } = useSession();
  const { loadError } = useGoals();
  // Goals has what a guest can do, and a way to try again.
  if (session.phase === 'signedOut' || loadError) return <Redirect href="/goals" />;
  return (
    <GoalsPage hasBack title="Goals" doodles="list">
      <AppText style={styles.loading}>Loading</AppText>
    </GoalsPage>
  );
}

/** The handwriting above a part of a page. */
export function PartTitle({ text }: { text: string }) {
  return (
    <AppText accessibilityRole="header" style={styles.part}>
      {text}
    </AppText>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  scroll: { flexGrow: 1, paddingBottom: 16 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start' },
  title: { flex: 1 },
  // The gap makes up for the empty one of the two, which takes back as much.
  message: { paddingHorizontal: 20, gap: GAP },
  hasMessage: { paddingVertical: 10 },
  loading: { paddingTop: GAP, textAlign: 'center' },
  part: { fontFamily: fonts.hand, fontSize: 26, lineHeight: 26 * HAND_LINE },
});
