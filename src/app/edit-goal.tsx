import { randomUUID } from 'expo-crypto';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { FormPage, useGoBack } from '@/components/page';
import { AppText, Button, ErrorText, Field } from '@/components/ui';
import { readGoalText } from '@/lib/text';
import { findGoal, goalsOf, useGoals } from '@/state/goals';
import { usePairingStatus } from '@/state/pairing-status';
import { useStillThere } from '@/state/still-there';
import { useAction } from '@/state/use-action';

export default function EditGoal() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { goals } = useGoals();
  // Wait for the title, so that the field does not start empty.
  if (id && !goals) return <FormPage title="Edit goal" fallback="/goals">{null}</FormPage>;
  return <GoalForm key={id ?? 'new'} id={id} />;
}

function GoalForm({ id }: { id?: string }) {
  const goBack = useGoBack('/goals');
  const { status } = usePairingStatus();
  const { goals, store } = useGoals();
  const { busy, error, run } = useAction();
  const found = id ? findGoal(goals, id) : null;
  const goal = found?.side === 'me' ? found.goal : null;
  const closing = useStillThere(!id || goal !== null);
  // Made once, so trying again after a lost reply cannot add it twice.
  const [newId] = useState(randomUUID);
  const [title, setTitle] = useState(goal?.title ?? '');
  const pair = status?.pair ?? null;

  function save() {
    void run(async () => {
      const read = readGoalText(title);
      if (!read.ok) return read.error;
      const target = id ?? newId;
      // An earlier try may have worked after all.
      const isSaved = id !== undefined || goalsOf(goals, 'me').some((one) => one.id === newId);
      const failure = isSaved
        ? await store.editGoal(target, read.text)
        : await store.addGoal(target, read.text, pair?.paired_at ?? null);
      if (!failure) goBack();
      return failure;
    });
  }

  const close = (action: 'finish' | 'remove') =>
    void run(async () => {
      const failure = await closing(() => store.changeGoal(id!, action, null));
      if (!failure) goBack();
      return failure;
    });

  function askToFinish() {
    Alert.alert(`Finish ${goal?.title}?`, "It leaves this page, and what's done is kept.", [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Finish', onPress: () => close('finish') },
    ]);
  }

  function askToRemove() {
    Alert.alert(`Remove ${goal?.title}?`, "This can't be undone.", [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => close('remove') },
    ]);
  }

  return (
    <FormPage title={id ? 'Edit goal' : 'New goal'} fallback="/goals">
      <Field
        label="What do you want to get done?"
        value={title}
        onChangeText={setTitle}
        returnKeyType="done"
        onSubmitEditing={save}
      />
      {pair && !id ? (
        <AppText>{`${pair.partner.display_name} will see this goal.`}</AppText>
      ) : null}
      <ErrorText code={error} />
      <Button kind="main" title="Save" disabled={busy} onPress={save} />
      {id ? (
        <>
          <Button title="Mark as finished" disabled={busy} onPress={askToFinish} />
          <Button title="Remove" disabled={busy} onPress={askToRemove} />
        </>
      ) : null}
    </FormPage>
  );
}
