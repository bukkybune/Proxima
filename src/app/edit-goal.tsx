import { randomUUID } from 'expo-crypto';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { FormPage, useGoBack } from '@/components/page';
import { AppText, Button, ErrorText, Field } from '@/components/ui';
import { readGoalText } from '@/lib/text';
import { findGoal, useGoals } from '@/state/goals';
import { usePairingStatus } from '@/state/pairing-status';
import { useStillThere } from '@/state/still-there';
import { useAction } from '@/state/use-action';
import { useVisit } from '@/state/visit';

export default function EditGoal() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { goals } = useGoals();
  // Wait for the title, so that the field does not start empty.
  if (id && !goals) return <FormPage title="Edit goal" fallback="/goals">{null}</FormPage>;
  return <GoalForm key={id ?? 'new'} id={id} />;
}

function GoalForm({ id }: { id?: string }) {
  const router = useRouter();
  const goBack = useGoBack('/goals');
  const { status } = usePairingStatus();
  const { goals, store, choose, setNote } = useGoals();
  const { busy, error, run } = useAction();
  const visit = useVisit();
  const found = id ? findGoal(goals, id) : null;
  const goal = found?.side === 'me' ? found.goal : null;
  const closing = useStillThere(!id || goal !== null);
  // Made once, so trying again after a lost reply cannot add it twice.
  const [newId] = useState(randomUUID);
  const [title, setTitle] = useState(goal?.title ?? '');
  const pair = status?.pair ?? null;

  function save() {
    const isHere = visit();
    void run(async () => {
      const read = readGoalText(title);
      if (!read.ok) return read.error;
      const { text } = read;
      if (id) {
        const failure = await store.editGoal(id, text);
        if (!failure && isHere()) goBack();
        return failure;
      }
      let failure = await store.addGoal(newId, text, pair?.paired_at ?? null);
      // An earlier try may have worked after all, with another title.
      const saved = findGoal(store.getSnapshot().goals, newId)?.goal;
      if (!failure && saved?.title !== text) failure = await store.editGoal(newId, text);
      if (!failure && isHere()) {
        choose('me', newId);
        router.dismissTo('/goals');
      }
      return failure;
    });
  }

  function close(action: 'finish' | 'remove') {
    const isHere = visit();
    const note = action === 'finish' ? `You finished ${goal?.title}!` : undefined;
    void run(async () => {
      const change = () => store.changeGoal(id!, action, null);
      const failure = await closing(change, { reason: 'gone', note });
      if (failure || !isHere()) return failure;
      if (note) {
        setNote(note);
        router.dismissTo('/goals');
      } else {
        goBack();
      }
      return null;
    });
  }

  function askToFinish() {
    Alert.alert(`Finish ${goal?.title}?`, 'It leaves Goals. What you did still counts this week.', [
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
        autoFocus={!id}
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
