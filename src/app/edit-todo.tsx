import { randomUUID } from 'expo-crypto';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { DayPicker } from '@/components/day-picker';
import { FormPage, useGoBack } from '@/components/page';
import { Button, ErrorText, Field } from '@/components/ui';
import { readGoalText } from '@/lib/text';
import { findGoal, findTodo, useGoals } from '@/state/goals';
import { useStillThere } from '@/state/still-there';
import { useAction } from '@/state/use-action';
import { useVisit } from '@/state/visit';
import type { Day } from '@/types/goals';

export default function EditTodo() {
  const { id, goal } = useLocalSearchParams<{ id?: string; goal?: string }>();
  const { goals } = useGoals();
  // Wait for the words, so that the field does not start empty.
  if (!goals) return <FormPage title="To-do" fallback="/goals">{null}</FormPage>;
  return <TodoForm key={id ?? goal} id={id} goalId={goal ?? ''} />;
}

function TodoForm({ id, goalId }: { id?: string; goalId: string }) {
  const goBack = useGoBack('/goals');
  const { goals, store, setNote } = useGoals();
  const { busy, error, run } = useAction();
  const visit = useVisit();
  // Made once, so trying again after a lost reply cannot add it twice.
  const [newId] = useState(randomUUID);

  const found = id ? findTodo(goals, id) : null;
  const todo = found?.side === 'me' ? found.todo : null;
  const target = id ? null : findGoal(goals, goalId);
  const isSuggestion = target?.side === 'them';
  const isThere = id ? todo?.state === 'open' : target !== null;
  const closing = useStillThere(isThere, todo ? 'changed' : 'gone');

  const [words, setWords] = useState(todo?.words ?? '');
  const [day, setDay] = useState<Day | null>(todo?.day ?? null);

  function save() {
    const isHere = visit();
    void run(async () => {
      const read = readGoalText(words);
      if (!read.ok) return read.error;
      const { text } = read;
      if (isSuggestion) {
        // With the same id, the newest words replace the ones of an earlier try.
        const failure = await store.suggest(newId, goalId, text, day);
        if (!failure && isHere()) {
          setNote('Suggested.');
          goBack();
        }
        return failure;
      }
      // An earlier try may have worked after all, with other words.
      let failure = id ? null : await store.addTodo(newId, goalId, text, day);
      const saved = findTodo(store.getSnapshot().goals, id ?? newId)?.todo;
      const isSame = saved?.words === text && saved.day === day;
      if (!failure && (id || !isSame)) failure = await store.editTodo(id ?? newId, text, day);
      if (!failure && isHere()) goBack();
      return failure;
    });
  }

  function askToRemove() {
    const remove = () => {
      const isHere = visit();
      void run(async () => {
        const failure = await closing(() => store.removeTodo(id!), { reason: 'gone' });
        if (!failure && isHere()) goBack();
        return failure;
      });
    };
    Alert.alert(`Remove ${todo?.words}?`, "This can't be undone.", [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: remove },
    ]);
  }

  const title = isSuggestion ? 'Suggest a to-do' : id ? 'Edit to-do' : 'New to-do';
  return (
    <FormPage title={title} fallback="/goals">
      <Field
        label="One small thing"
        autoFocus={!id}
        value={words}
        onChangeText={setWords}
        returnKeyType="done"
        onSubmitEditing={save}
      />
      <DayPicker day={day} onChange={setDay} />
      <ErrorText code={error} />
      <Button
        kind="main"
        title={isSuggestion ? 'Suggest' : 'Save'}
        disabled={busy}
        onPress={save}
      />
      {id ? <Button title="Remove" disabled={busy} onPress={askToRemove} /> : null}
    </FormPage>
  );
}
