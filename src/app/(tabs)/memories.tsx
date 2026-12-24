import { useRouter } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import {
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type RefreshControlProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ClosingDoodles, EmptyHeart, MEMORIES_SCENE, MemoriesScene } from '@/components/drawing';
import { MemoryPiece } from '@/components/memory-pieces';
import { PageTitle } from '@/components/page';
import { TapedPicture } from '@/components/taped-picture';
import { GAP, HAND_LINE, colors, fonts, useBoard, useTextSize } from '@/components/theme';
import { AppText, Button, StatusBarOn } from '@/components/ui';
import { memoryRows, type MemoryRow } from '@/lib/memory-rows';
import { useFreshMemories, useMemories } from '@/state/memories';
import { NearRows } from '@/state/near-rows';
import { useSession } from '@/state/session';
import { useSharing } from '@/state/sharing';
import { useToday } from '@/state/today';
import type { Memory } from '@/types/memories';
import { ERROR_MESSAGES, type ErrorCode } from '@/types/pairing';

export default function Memories() {
  const { session } = useSession();
  return session.phase === 'signedIn' ? <SignedInMemories /> : <GuestMemories />;
}

function GuestMemories() {
  const router = useRouter();
  const { setGoal } = useSession();
  const open = (screen: '/sign-in' | '/sign-up') => () => {
    // They land on Home afterwards, not on pairing.
    setGoal(null);
    router.navigate(screen);
  };
  return (
    <Page>
      <Empty text="Sign in to keep your memories.">
        <Button kind="main" title="Sign in" onPress={open('/sign-in')} />
        <Button kind="link" title="Create an account" onPress={open('/sign-up')} />
      </Empty>
    </Page>
  );
}

function SignedInMemories() {
  const router = useRouter();
  const { entries, loadError, pullError, store } = useMemories();
  const refreshControl = usePull();
  useFreshMemories();

  if (entries && entries.length > 0) return <Scrapbook entries={entries} />;
  if (entries) {
    return (
      <Page refreshControl={refreshControl} error={pullError}>
        <Empty text="Your pictures and moods will gather here.">
          <Button
            kind="main"
            title="Add a picture"
            onPress={() =>
              router.navigate({ pathname: '/new-picture', params: { from: 'memories' } })
            }
          />
        </Empty>
      </Page>
    );
  }
  return (
    <Page>
      {loadError ? (
        <LoadFailed error={loadError} onRetry={() => void store.refresh()} />
      ) : (
        <SlowLoading />
      )}
    </Page>
  );
}

/** For the list and for the empty page. */
function usePull() {
  const { top } = useSafeAreaInsets();
  const { store } = useMemories();
  const { pictures } = useSharing();
  const [isPulled, setIsPulled] = useState(false);

  async function pull() {
    setIsPulled(true);
    pictures.retry();
    await store.pull();
    setIsPulled(false);
  }

  return (
    <RefreshControl
      refreshing={isPulled}
      onRefresh={() => void pull()}
      progressViewOffset={top}
      colors={[colors.onion]}
      tintColor={colors.onion}
    />
  );
}

/** Without a retry, they can simply do again what they did. */
function LoadFailed({ error, onRetry }: { error: ErrorCode; onRetry?: () => void }) {
  return (
    <View style={styles.message}>
      <AppText accessibilityRole="alert" style={styles.line}>
        {ERROR_MESSAGES[error]}
      </AppText>
      {onRetry ? <Button title="Try again" onPress={onRetry} /> : null}
    </View>
  );
}

const SLOW_MS = 1_000;

/** Most of the time it is there before anyone could read this. */
function SlowLoading() {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  return isSlow ? <AppText style={[styles.line, styles.center]}>Loading</AppText> : null;
}

/** Text this much larger leaves no room for things beside each other. */
const NARROW_FROM = 1.3;
/** How many screens above and below the one showing are kept ready, as paper without pictures. */
const SCREENS_READY = 5;
const VISIBLE = { itemVisiblePercentThreshold: 1, minimumViewTime: 0 };

function Scrapbook({ entries }: { entries: Memory[] }) {
  const { at } = useBoard();
  const isNarrow = useTextSize() >= NARROW_FROM;
  const { store, moreError, pullError } = useMemories();
  const refreshControl = usePull();
  const [scene, setScene] = useState(0);
  const [near] = useState(() => new NearRows());
  const today = useToday();
  const rows = useMemo(() => memoryRows(entries, today, isNarrow), [entries, isNarrow, today]);
  useLayoutEffect(() => near.setRows(rows.map(({ key }) => key)), [near, rows]);
  const onVisible = useCallback(
    ({ viewableItems }: { viewableItems: { key: string }[] }) =>
      near.setVisible(viewableItems.map(({ key }) => key)),
    [near]
  );

  return (
    <View style={styles.page}>
      <StatusBarOn background="light" />
      <FlatList
        testID="memories"
        data={rows}
        renderItem={({ item }: { item: MemoryRow }) => <MemoryPiece row={item} near={near} />}
        viewabilityConfig={VISIBLE}
        onViewableItemsChanged={onVisible}
        windowSize={2 * SCREENS_READY + 1}
        initialNumToRender={6}
        maxToRenderPerBatch={8}
        updateCellsBatchingPeriod={16}
        // The background is taller than the title that it hangs on.
        removeClippedSubviews={false}
        scrollEventThrottle={50}
        onScroll={({ nativeEvent }) =>
          setScene(Math.max(0, Math.floor(nativeEvent.contentOffset.y / at(MEMORIES_SCENE))))
        }
        onEndReachedThreshold={2}
        onEndReached={() => void store.loadMore()}
        refreshControl={refreshControl}
        ListHeaderComponent={<Header scene={scene} error={pullError} />}
        ListFooterComponent={
          <>
            {moreError ? (
              <LoadFailed error={moreError} onRetry={() => void store.loadMore()} />
            ) : null}
            <ClosingDoodles />
          </>
        }
        contentContainerStyle={styles.scroll}
      />
    </View>
  );
}

type HeaderProps = { scene?: number; error?: ErrorCode | null };

/** The title, and behind everything the drawing that repeats down the page. */
function Header({ scene = 0, error }: HeaderProps) {
  const { top } = useSafeAreaInsets();
  const { at } = useBoard();
  // The one showing, and those a quick scroll could reach before the next look.
  const scenes = [scene - 1, scene, scene + 1, scene + 2].filter((one) => one >= 0);
  return (
    <View style={{ paddingTop: top + at(15), paddingBottom: at(12) }}>
      {scenes.map((one) => (
        <MemoriesScene key={one} hasHeart={one === 0} top={top + one * at(MEMORIES_SCENE)} />
      ))}
      <View style={{ paddingLeft: at(22) }}>
        <PageTitle title="Memories" color={colors.ink} underline={colors.onion} />
      </View>
      {error ? <LoadFailed error={error} /> : null}
    </View>
  );
}

type PageProps = {
  refreshControl?: ReactElement<RefreshControlProps>;
  error?: ErrorCode | null;
  children: ReactNode;
};

/** The same page, when there is no list on it. */
function Page({ refreshControl, error, children }: PageProps) {
  return (
    <View style={styles.page}>
      <StatusBarOn background="light" />
      <ScrollView
        testID="page"
        bounces={Boolean(refreshControl)}
        refreshControl={refreshControl}
        contentContainerStyle={styles.scroll}>
        <Header error={error} />
        {children}
      </ScrollView>
    </View>
  );
}

function Empty({ text, children }: { text: string; children: ReactNode }) {
  const { at } = useBoard();
  return (
    <View style={[styles.empty, { paddingHorizontal: at(20), paddingTop: at(26) }]}>
      <TapedPicture
        uri={null}
        width={226}
        height={196}
        turn={-3}
        tape={{ left: 74, width: 74, turn: -4 }}>
        <EmptyHeart width={at(96)} />
      </TapedPicture>
      <AppText style={[styles.line, styles.center, { maxWidth: at(300), paddingTop: at(16) }]}>{text}</AppText>
      <View style={styles.actions}>{children}</View>
      <ClosingDoodles />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.memories },
  // The drawing behind it may be longer than the page.
  scroll: { flexGrow: 1, paddingBottom: 28, overflow: 'hidden' },
  message: { padding: 20, gap: GAP },
  line: { fontFamily: fonts.hand, fontSize: 24, lineHeight: 24 * HAND_LINE },
  center: { textAlign: 'center' },
  empty: { alignItems: 'center', gap: GAP },
  actions: { alignSelf: 'stretch', gap: GAP },
});
