import { useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Blob, ClosingDoodles, MEMORIES_SCENE, MemoriesScene } from '@/components/drawing';
import { Answers } from '@/components/answers';
import { PaperWords } from '@/components/paper';
import { useOwner, usePicture, useSaid } from '@/components/memory-pieces';
import { Emoji, sayEmoji } from '@/components/mood';
import { useGoBack } from '@/components/page';
import { Note, TapedPicture } from '@/components/taped-picture';
import { GAP, HAND_LINE, colors, fonts, useBoard } from '@/components/theme';
import { AppText, Button, ErrorText, RoundButton, StatusBarOn } from '@/components/ui';
import { formatDay } from '@/lib/dates';
import { memoryDay } from '@/lib/memory-rows';
import { findMemory } from '@/state/memories-store';
import { useMemories } from '@/state/memories';
import { useToday } from '@/state/today';
import { useAction } from '@/state/use-action';
import type { DeletableKind, Memory, QuestionMemory } from '@/types/memories';

const KINDS: DeletableKind[] = ['picture', 'proof', 'mood', 'question'];

/** One picture, mood or question, large. */
export default function MemoryScreen() {
  const { kind: asked, id = '' } = useLocalSearchParams<{ kind?: string; id?: string }>();
  const kind = KINDS.find((one) => one === asked) ?? 'picture';
  const { entries } = useMemories();
  const memory = findMemory(entries, kind, id);
  const goBack = useGoBack('/memories');
  const isGone = memory === null;
  useEffect(() => {
    // Deleted here or by the other person, or the pair ended.
    if (isGone) goBack();
    // Only when it goes, not each time there is a new way back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isGone]);
  return memory ? <OpenMemory memory={memory} kind={kind} id={id} onBack={goBack} /> : null;
}

type OpenMemoryProps = { memory: Memory; kind: DeletableKind; id: string; onBack: () => void };

function OpenMemory({ memory, kind, id, onBack }: OpenMemoryProps) {
  const { top, bottom } = useSafeAreaInsets();
  const { at } = useBoard();
  const { store } = useMemories();
  const { busy, error, run } = useAction();
  const { name, whose, note } = useOwner(memory);

  const isQuestion = memory.kind === 'question';
  const verb = isQuestion ? 'Take back' : 'Delete';

  function askToDelete() {
    Alert.alert(
      isQuestion ? 'Take back your answer?' : kind === 'mood' ? 'Delete this mood?' : 'Delete this picture?',
      memory.shared ? 'It goes away for both of you.' : undefined,
      [
        { text: 'Cancel', style: 'cancel' },
        // Once it is gone, the screen closes itself.
        { text: verb, style: 'destructive', onPress: () => void run(() => store.remove(kind, id)) },
      ]
    );
  }

  const day = formatDay(memoryDay(memory), useToday());
  return (
    <View style={styles.page}>
      <StatusBarOn background="light" />
      <ScrollView
        bounces={false}
        contentContainerStyle={[
          styles.scroll,
          { paddingTop: top + at(20), paddingBottom: bottom + 24, paddingHorizontal: at(20) },
        ]}>
        <MemoriesScene hasHeart top={top} />
        <MemoriesScene top={top + at(MEMORIES_SCENE)} />
        <RoundButton isWhite icon="back" label="Back" onPress={onBack} style={styles.back} />
        <View style={[styles.memory, { paddingTop: at(34) }]}>
          {memory.kind === 'question' ? (
            <BigQuestion question={memory} />
          ) : memory.kind === 'mood' ? (
            <View accessible accessibilityLabel={`${name}, ${sayEmoji(memory.emoji)}`}>
              <Blob width={at(180)} color={colors.white}>
                <Emoji emoji={memory.emoji} size={at(102)} />
              </Blob>
            </View>
          ) : (
            <BigPicture
              path={id}
              label={`${whose} picture`}
            />
          )}
          <Words memory={memory} />
          <AppText style={styles.when}>{isQuestion ? day : `${name}, ${day}`}</AppText>
          {note ? <Note text={note} /> : null}
        </View>
        <View style={styles.doodles}>
          <ClosingDoodles />
        </View>
        <ErrorText code={error} />
        {memory.mine ? (
          <Button
            kind="quiet"
            title={verb}
            icon={isQuestion ? undefined : 'bin'}
            disabled={busy}
            onPress={askToDelete}
            style={styles.delete}
          />
        ) : null}
      </ScrollView>
    </View>
  );
}

function BigQuestion({ question }: { question: QuestionMemory }) {
  return (
    <PaperWords words={question.question}>
      <Answers all={useSaid(question)} />
    </PaperWords>
  );
}

function BigPicture({ path, label }: { path: string; label: string }) {
  const uri = usePicture(path);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label}>
      <TapedPicture uri={uri} width={326} />
    </View>
  );
}

function Words({ memory }: { memory: Memory }) {
  const { at } = useBoard();
  const words = {
    mood: 'words' in memory ? memory.words : null,
    goal: 'title' in memory ? memory.title : null,
    picture: 'caption' in memory ? memory.caption : null,
    // On the paper already.
    question: null,
  }[memory.kind];
  if (!words) return null;
  return (
    <Text style={[styles.words, { fontSize: at(30), lineHeight: at(30 * HAND_LINE) }]}>{words}</Text>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.memories },
  // The drawing behind it may be longer than the page.
  scroll: { flexGrow: 1, gap: GAP, overflow: 'hidden' },
  back: { alignSelf: 'flex-start' },
  memory: { alignItems: 'center', gap: 6 },
  words: { marginTop: 12, fontFamily: fonts.hand, color: colors.ink, textAlign: 'center' },
  when: { color: colors.inkSoft, textAlign: 'center' },
  // At the bottom, and as wide as the screen.
  doodles: { marginTop: 'auto', alignItems: 'center' },
  delete: { alignSelf: 'center' },
});
