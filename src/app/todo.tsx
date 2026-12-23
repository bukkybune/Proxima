import { useLocalSearchParams } from 'expo-router';
import { Alert, StyleSheet, View } from 'react-native';

import { FormPage, useGoBack } from '@/components/page';
import { TapedPicture } from '@/components/taped-picture';
import { GAP, HAND_LINE, colors, fonts } from '@/components/theme';
import { AppText, Button, ErrorText } from '@/components/ui';
import { todoLine } from '@/lib/goal-words';
import { findTodo, useGoals } from '@/state/goals';
import { usePairingStatus } from '@/state/pairing-status';
import { useSharing } from '@/state/sharing';
import { useStillThere } from '@/state/still-there';
import { useAction } from '@/state/use-action';
import type { ErrorCode } from '@/types/pairing';

export default function TodoPage() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const goBack = useGoBack('/goals');
  const { status } = usePairingStatus();
  const { goals, store } = useGoals();
  const { findProof } = useSharing();
  const { busy, error, run } = useAction();

  const partner = status?.pair?.partner.display_name ?? null;
  const found = findTodo(goals, id);
  const todo = found?.todo;
  const isMine = found?.side === 'me';
  // An open one has nothing to show here. Their own is open because they took it back.
  const reason = !todo ? 'gone' : isMine ? null : 'changed';
  const closing = useStillThere(todo !== undefined && todo.state !== 'open', reason);

  const answer = (change: () => Promise<ErrorCode | null>) =>
    void run(async () => {
      const failure = await closing(change);
      if (!failure) goBack();
      return failure;
    });

  function askToRemove() {
    Alert.alert(`Remove ${todo?.words}?`, "This can't be undone.", [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => answer(() => store.removeTodo(id)),
      },
    ]);
  }

  // Null is a file that was refused, which counts as no picture.
  const uri = todo?.proof ? findProof(todo.proof) : null;
  const isWaiting = todo?.state === 'waiting';
  return (
    <FormPage title="To-do" fallback="/goals">
      {found && todo ? (
        <>
          <View>
            <AppText style={styles.words}>{todo.words}</AppText>
            <AppText style={styles.line}>
              {todoLine(todo, found.goal, { isMine, partner })}
            </AppText>
          </View>
          {uri === null ? null : (
            <View
              accessible
              accessibilityRole="image"
              accessibilityLabel={`Picture: ${todo.words}`}
              style={styles.picture}>
              <TapedPicture isWhole uri={uri} width={310} />
            </View>
          )}
          <ErrorText code={error} />
          {isWaiting && !isMine ? (
            <>
              <Button
                kind="main"
                title="Check off"
                disabled={busy}
                onPress={() => answer(() => store.move(todo, 'check_off'))}
              />
              <Button
                title="Not yet"
                disabled={busy}
                onPress={() => answer(() => store.move(todo, 'not_yet'))}
              />
            </>
          ) : null}
          {isWaiting && isMine ? (
            <Button
              title="Take back"
              disabled={busy}
              onPress={() => answer(() => store.move(todo, 'take_back'))}
            />
          ) : null}
          {todo.state === 'done' && isMine ? (
            <Button title="Remove" disabled={busy} onPress={askToRemove} />
          ) : null}
        </>
      ) : null}
    </FormPage>
  );
}

const styles = StyleSheet.create({
  words: { fontFamily: fonts.semiBold, fontSize: 20, lineHeight: 27 },
  line: {
    fontFamily: fonts.hand,
    fontSize: 20,
    lineHeight: 20 * HAND_LINE,
    color: colors.inkSoft,
  },
  picture: { alignItems: 'center', paddingVertical: GAP },
});
