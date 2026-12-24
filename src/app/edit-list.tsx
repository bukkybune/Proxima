import { randomUUID } from 'expo-crypto';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';

import { FormPage, useGoBack } from '@/components/page';
import { PaperField } from '@/components/paper';
import { AppText, Button, ErrorText } from '@/components/ui';
import { confirmRemove } from '@/lib/confirm';
import { readListName } from '@/lib/text';
import { findList, goalsIn, useGoals } from '@/state/goals';
import { useOpenGoal } from '@/state/open-goal';
import { useStillThere } from '@/state/still-there';
import { useAction } from '@/state/use-action';
import { useVisit } from '@/state/visit';

export default function EditList() {
  const { id, name } = useLocalSearchParams<{ id?: string; name?: string }>();
  const { goals } = useGoals();
  // Wait for the name, so that the field does not start empty.
  if (!goals) return <FormPage title="List" fallback="/goals">{null}</FormPage>;
  return <ListForm key={id ?? name ?? 'new'} id={id} firstName={name ?? ''} />;
}

function ListForm({ id, firstName }: { id?: string; firstName: string }) {
  const router = useRouter();
  const goBack = useGoBack('/goals');
  const { openList } = useOpenGoal();
  const { goals, store } = useGoals();
  const { busy, error, run } = useAction();
  const visit = useVisit();
  const list = id ? findList(goals, 'me', id) : null;
  const closing = useStillThere(!id || list !== null);
  // Made once, so trying again after a lost reply cannot add it twice.
  const [newId] = useState(randomUUID);
  const [name, setName] = useState(list?.name ?? firstName);

  const inIt = goals && id ? goalsIn(goals.mine, id) : null;
  const isEmpty = inIt ? inIt.open.length + inIt.reached.length === 0 : true;

  function save() {
    const isHere = visit();
    void run(async () => {
      const read = readListName(name);
      if (!read.ok) return read.error;
      const { text } = read;
      if (id) {
        const failure = await store.editList(id, text);
        if (!failure && isHere()) goBack();
        return failure;
      }
      let failure = await store.addList(newId, text);
      // An earlier try may have worked after all, with another name.
      const saved = findList(store.getSnapshot().goals, 'me', newId);
      if (!failure && saved?.name !== text) failure = await store.editList(newId, text);
      if (!failure && isHere()) openList(newId);
      return failure;
    });
  }

  function remove() {
    const isHere = visit();
    void run(async () => {
      const failure = await closing(() => store.removeList(id!), { reason: 'gone' });
      if (!failure && isHere()) router.dismissTo('/goals');
      return failure;
    });
  }

  return (
    <FormPage title={id ? 'Edit list' : 'New list'} fallback="/goals">
      <PaperField
        label="a list called"
        autoFocus={!id}
        value={name}
        onChangeText={setName}
        onSubmitEditing={save}
      />
      <ErrorText code={error} />
      <Button kind="main" title="Save" disabled={busy} onPress={save} />
      {id && isEmpty ? (
        <Button
          title="Remove"
          icon="bin"
          disabled={busy}
          onPress={() => confirmRemove(list?.name ?? '', remove)}
        />
      ) : null}
      {isEmpty ? null : (
        <AppText>To remove this list, move or remove its goals first.</AppText>
      )}
    </FormPage>
  );
}
