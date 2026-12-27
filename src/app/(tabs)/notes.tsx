import { useFocusEffect, useRouter } from 'expo-router';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type RefreshControlProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSharedValue } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { ClosingDoodles, NOTES_SCENE, NotesScene, SealHeart } from '@/components/drawing';
import { OpenEnvelope } from '@/components/envelope';
import { NotePiece, type NoteRow } from '@/components/note-pieces';
import { PageTitle } from '@/components/page';
import { paperPath } from '@/components/shapes';
import { GAP, HAND_LINE, colors, fonts, useBoard } from '@/components/theme';
import { AppText, Button, RoundButton, StatusBarOn } from '@/components/ui';
import { useFreshNotes, useNotes } from '@/state/notes';
import { useSession } from '@/state/session';
import type { Envelope, Note } from '@/types/notes';
import { ERROR_MESSAGES, type ErrorCode } from '@/types/pairing';

export default function Notes() {
  const { session } = useSession();
  return session.phase === 'signedIn' ? <SignedInNotes /> : <GuestNotes />;
}

function GuestNotes() {
  const router = useRouter();
  const { setGoal } = useSession();
  const open = (screen: '/sign-in' | '/sign-up') => () => {
    // They land on Home afterwards, not on pairing.
    setGoal(null);
    router.navigate(screen);
  };
  return (
    <Page>
      <Empty text="Sign in to write notes.">
        <Button kind="bright" title="Sign in" icon="heart" onPress={open('/sign-in')} />
        <Button kind="lightLink" title="Create an account" onPress={open('/sign-up')} />
      </Empty>
    </Page>
  );
}

function useWrite() {
  const router = useRouter();
  return {
    write: () => router.navigate('/write-note'),
    seal: () => router.navigate({ pathname: '/write-note', params: { seal: '1' } }),
  };
}

function SignedInNotes() {
  const router = useRouter();
  const { notes, ready, opened, loadError, pullError, partner, store } = useNotes();
  const { write } = useWrite();
  const refreshControl = usePull();
  useFreshNotes();
  const rows = useMemo(() => rowsOf(notes ?? [], ready, opened), [notes, opened, ready]);

  if (!notes) {
    return (
      <Page>
        {loadError ? (
          <LoadFailed error={loadError} onRetry={() => void store.load()} />
        ) : (
          <SlowLoading />
        )}
      </Page>
    );
  }
  const empty = partner ? (
    <Empty text={`Write ${partner} something small.`}>
      <Button kind="bright" title="Write a note" onPress={write} />
    </Empty>
  ) : (
    <Empty text="Notes are for two.">
      <Button
        kind="bright"
        title="Invite"
        icon="heart"
        onPress={() => router.navigate('/pair')}
      />
    </Empty>
  );
  if (rows.length === 0) {
    return (
      <Page refreshControl={refreshControl} error={pullError}>
        {empty}
      </Page>
    );
  }
  return <Letters rows={rows}>{partner ? null : empty}</Letters>;
}

/** Those to open first, also once they are open. In the same order either way. */
function rowsOf(notes: (Note | Envelope)[], ready: Note[], opened: Note[]): NoteRow[] {
  const isOpen = (id: string) => opened.some((one) => one.id === id);
  const top = [...ready.filter(({ id }) => !isOpen(id)), ...opened].sort((a, b) =>
    `${a.opens_at} ${a.id}` < `${b.opens_at} ${b.id}` ? 1 : -1
  );
  return [
    ...top.map((note): NoteRow => ({ type: 'top', note, isOpen: isOpen(note.id) })),
    ...notes.flatMap((one): NoteRow[] => {
      if (one.kind === 'envelope') return [{ type: 'envelope', envelope: one }];
      return isOpen(one.id) ? [] : [{ type: 'note', note: one }];
    }),
  ];
}

const idOf = (row: NoteRow) => (row.type === 'envelope' ? row.envelope.id : row.note.id);

function usePull() {
  const { top } = useSafeAreaInsets();
  const { store } = useNotes();
  const [isPulled, setIsPulled] = useState(false);

  async function pull() {
    setIsPulled(true);
    await store.pull();
    setIsPulled(false);
  }

  return (
    <RefreshControl
      refreshing={isPulled}
      onRefresh={() => void pull()}
      progressViewOffset={top}
      colors={[colors.onion]}
      tintColor={colors.white}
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
      {onRetry ? <Button kind="bright" title="Try again" onPress={onRetry} /> : null}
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

/** Near the top, a new note is shown instead. */
const KEEP_PLACE = { minIndexForVisible: 0, autoscrollToTopThreshold: 60 };

/** `children` go above the notes. */
function Letters({ rows, children }: { rows: NoteRow[]; children: ReactNode }) {
  const { at } = useBoard();
  const { store, moreError, pullError, sent } = useNotes();
  const refreshControl = usePull();
  const [scene, setScene] = useState(0);
  const [chosen, setChosen] = useState<string | null>(null);
  const letGo = useCallback(() => setChosen(null), []);
  useFocusEffect(useCallback(() => letGo, [letGo]));

  // What was just sent is at the top.
  const list = useRef<FlatList<NoteRow>>(null);
  const shownSent = useRef(sent);
  useEffect(() => {
    if (shownSent.current === sent) return;
    shownSent.current = sent;
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [sent]);

  return (
    <View style={styles.page}>
      <StatusBarOn background="dark" />
      <FlatList
        ref={list}
        testID="notes"
        data={rows}
        keyExtractor={idOf}
        extraData={chosen}
        renderItem={({ item }) => (
          <Elsewhere onPress={letGo}>
            <NotePiece row={item} isChosen={idOf(item) === chosen} onChoose={setChosen} />
          </Elsewhere>
        )}
        windowSize={11}
        initialNumToRender={8}
        // Someone who is reading further down stays there when a note comes in above.
        maintainVisibleContentPosition={KEEP_PLACE}
        // The background is taller than the title that it hangs on.
        removeClippedSubviews={false}
        scrollEventThrottle={50}
        onScroll={({ nativeEvent }) =>
          setScene(Math.max(0, Math.floor(nativeEvent.contentOffset.y / at(NOTES_SCENE))))
        }
        onEndReachedThreshold={2}
        onEndReached={() => void store.loadMore()}
        refreshControl={refreshControl}
        ListHeaderComponent={
          <Elsewhere onPress={letGo}>
            <Header scene={scene} error={pullError} />
            {children}
          </Elsewhere>
        }
        ListFooterComponent={
          <Elsewhere onPress={letGo}>
            {moreError ? (
              <LoadFailed error={moreError} onRetry={() => void store.loadMore()} />
            ) : null}
            <ClosingDoodles isOnOnion />
          </Elsewhere>
        }
        ListFooterComponentStyle={styles.rest}
        contentContainerStyle={styles.scroll}
      />
    </View>
  );
}

/** A tap beside things hides what a tap on a note showed. A screen reader does not need it. */
function Elsewhere({ onPress, children }: { onPress: () => void; children: ReactNode }) {
  return (
    <Pressable accessible={false} focusable={false} onPress={onPress} style={styles.elsewhere}>
      {children}
    </Pressable>
  );
}

type HeaderProps = { scene?: number; error?: ErrorCode | null };

/** The title with the ways to write, and behind everything the drawing that repeats down the page. */
function Header({ scene = 0, error }: HeaderProps) {
  const { top } = useSafeAreaInsets();
  const { at } = useBoard();
  const { partner } = useNotes();
  const { write, seal } = useWrite();
  // The one showing, and those a quick scroll could reach before the next look.
  const scenes = [scene - 1, scene, scene + 1, scene + 2].filter((one) => one >= 0);
  return (
    <View style={{ paddingTop: top + at(15), paddingBottom: at(12) }}>
      {scenes.map((one) => (
        <NotesScene key={one} top={top + one * at(NOTES_SCENE)} />
      ))}
      <View style={[styles.header, { paddingLeft: at(22), paddingRight: at(18), gap: at(10) }]}>
        <View style={styles.title}>
          <PageTitle title="Notes" />
        </View>
        {partner ? (
          <>
            <Button kind="glass" title="Seal one" onPress={seal} style={{ marginTop: at(5) }} />
            <RoundButton
              isWhite
              icon="plus"
              label="Write a note"
              onPress={write}
              style={{ marginTop: at(5) }}
            />
          </>
        ) : null}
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
      <StatusBarOn background="dark" />
      <ScrollView
        testID="page"
        bounces={Boolean(refreshControl)}
        refreshControl={refreshControl}
        contentContainerStyle={styles.scroll}>
        <Header error={error} />
        {children}
        <ClosingDoodles isOnOnion />
      </ScrollView>
    </View>
  );
}

/** On the board. Most of it is in the envelope. */
const BLANK = { width: 214, height: 180, tucked: 104 };

/** An open envelope with an empty sheet in it. */
function Empty({ text, children }: { text: string; children: ReactNode }) {
  const { at } = useBoard();
  const progress = useSharedValue(1);
  const { width: w, height: h } = BLANK;
  return (
    <View style={[styles.empty, { paddingHorizontal: at(20), paddingTop: at(26), paddingBottom: at(22) }]}>
      <View aria-hidden>
        <OpenEnvelope progress={progress} tucked={BLANK.tucked} paperHeight={h}>
          <View style={{ width: at(w), height: at(h), transform: [{ rotate: '-2deg' }] }}>
            <Svg width={at(w)} height={at(h)} viewBox={`0 0 ${w} ${h}`} style={styles.blank}>
              <Path d={paperPath(w, h)} fill={colors.white} />
            </Svg>
            <View style={{ alignItems: 'center', paddingTop: at(22) }}>
              <SealHeart width={at(48)} />
            </View>
          </View>
        </OpenEnvelope>
      </View>
      <AppText style={[styles.line, styles.center, { maxWidth: at(320), paddingTop: at(12) }]}>
        {text}
      </AppText>
      <View style={styles.actions}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.onion },
  // The drawing behind it may be longer than the page.
  scroll: { flexGrow: 1, paddingBottom: 12, overflow: 'hidden' },
  rest: { flexGrow: 1 },
  elsewhere: { flexGrow: 1, cursor: 'auto' },
  header: { flexDirection: 'row', alignItems: 'flex-start' },
  title: { flex: 1 },
  message: { padding: 20, gap: GAP },
  line: { fontFamily: fonts.hand, fontSize: 24, lineHeight: 24 * HAND_LINE, color: colors.white },
  center: { textAlign: 'center' },
  empty: { alignItems: 'center', gap: GAP },
  blank: { position: 'absolute', left: 0, top: 0 },
  actions: { alignSelf: 'stretch', gap: 6 },
});
