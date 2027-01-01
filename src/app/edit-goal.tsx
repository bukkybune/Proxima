import { randomUUID } from 'expo-crypto';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { Chip, Chips, Question } from '@/components/chips';
import { FormPage, useGoBack } from '@/components/page';
import { PaperField } from '@/components/paper';
import { SharedToggle } from '@/components/shared-toggle';
import { AppText, Button, ErrorText } from '@/components/ui';
import { confirmRemove } from '@/lib/confirm';
import { readGoalText, readListName } from '@/lib/text';
import { findGoal, findList, useGoals } from '@/state/goals';
import { useOpenList } from '@/state/open-list';
import { usePairingStatus } from '@/state/pairing-status';
import { useStillThere } from '@/state/still-there';
import { useAction } from '@/state/use-action';
import { useVisit } from '@/state/visit';
import { FIRST_LISTS, type Goal } from '@/types/goals';
import type { ErrorCode } from '@/types/pairing';

export default function EditGoal() {
  const { id, list } = useLocalSearchParams<{ id?: string; list?: string }>();
  const { goals } = useGoals();
  // Wait for the title and the lists, so that the form does not start empty.
  if (!goals) return <FormPage title="Goal" fallback="/goals">{null}</FormPage>;
  return <GoalForm key={id ?? 'new'} id={id} inList={list} />;
}

function GoalForm({ id, inList }: { id?: string; inList?: string }) {
  const goBack = useGoBack('/goals');
  const openList = useOpenList();
  const { status } = usePairingStatus();
  const { goals, store } = useGoals();
  const { busy, error, run } = useAction();
  const visit = useVisit();

  const found = id ? findGoal(goals, id) : null;
  const goal = found?.side === 'me' ? found.goal : null;
  const closing = useStillThere(!id || goal !== null);
  const lists = goals?.mine.lists ?? [];

  // Made once, so trying again after a lost reply cannot add anything twice.
  const [newId] = useState(randomUUID);
  const [newListId] = useState(randomUUID);
  const [title, setTitle] = useState(goal?.title ?? '');
  const [listId, setListId] = useState(
    () => goal?.list_id ?? lists.find((one) => one.id === inList)?.id ?? lists[0]?.id ?? null
  );
  // Kept as it was when the form opened: a new list is there before its goal is.
  const [hadLists] = useState(lists.length > 0);
  const [isNewList, setIsNewList] = useState(!hadLists);
  const [listName, setListName] = useState('');
  const [isShared, setIsShared] = useState(true);

  const pair = status?.pair ?? null;
  const partner = pair?.partner.display_name;
  const isPrivate = Boolean(partner && goal && !goal.shared && !found?.isReached);
  let news: string | null = null;
  if (partner && goal?.shared && (isNewList || listId !== goal.list_id)) {
    news = `${partner} will see this list's name.`;
  }

  async function saveList(name: string): Promise<ErrorCode | null> {
    const failure = await store.addList(newListId, name);
    // An earlier try may have worked after all, with another name.
    const saved = findList(store.getSnapshot().goals, 'me', newListId);
    return failure || saved?.name === name ? failure : store.editList(newListId, name);
  }

  async function saveGoal(text: string, target: string): Promise<ErrorCode | null> {
    if (id) return store.saveGoal(id, text, target);
    const pairedAt = isShared ? (pair?.paired_at ?? null) : null;
    const add = () => store.addGoal(newId, target, text, pairedAt);
    const find = () => findGoal(store.getSnapshot().goals, newId)?.goal;
    let failure = await add();
    if (failure) return failure;
    // An earlier try may have worked after all, with the other choice. What was shown can't be hidden,
    // so that one goes, and this one takes its place.
    if (pairedAt === null && find()?.shared) failure = (await store.changeGoal(newId, 'remove', null)) ?? (await add());
    else if (pairedAt !== null && find()?.shared === false) failure = await store.changeGoal(newId, 'show', pairedAt);
    if (failure) return failure;
    const saved = find();
    const isSame = saved?.title === text && saved.list_id === target;
    return isSame ? null : store.saveGoal(newId, text, target);
  }

  function save() {
    const isHere = visit();
    void run(async () => {
      const read = readGoalText(title);
      if (!read.ok) return read.error;
      let target = listId;
      if (isNewList) {
        const readName = readListName(listName);
        if (!readName.ok) return readName.error;
        const failure = await saveList(readName.text);
        if (failure) return failure;
        target = newListId;
      }
      if (!target) return 'text_missing';
      const failure = await saveGoal(read.text, target);
      if (failure || !isHere()) return failure;
      if (id && target === goal?.list_id) goBack();
      else openList(target);
      return null;
    });
  }

  function remove() {
    const isHere = visit();
    void run(async () => {
      const change = () => store.changeGoal(id!, 'remove', null);
      const failure = await closing(change, { reason: 'gone' });
      if (!failure && isHere()) openList(goal!.list_id);
      return failure;
    });
  }

  function askToShow() {
    const show = () =>
      void run(() => store.changeGoal(id!, 'show', pair?.paired_at ?? null));
    Alert.alert(
      `Show ${goal?.title} to ${partner}?`,
      "They'll also see its to-dos and the name of its list. You can't hide it again.",
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Show', onPress: show },
      ]
    );
  }

  function askToRemove({ title: name, todos }: Goal) {
    const what = todos.length === 1 ? 'to-do goes' : `${todos.length} to-dos go`;
    confirmRemove(name, remove, todos.length > 0 ? `Its ${what} with it. ` : '');
  }

  return (
    <FormPage title={id ? 'Edit goal' : 'New goal'} fallback="/goals">
      <PaperField
        label="I want to"
        autoFocus={!id}
        value={title}
        onChangeText={setTitle}
        onSubmitEditing={save}
      />
      {hadLists ? (
        <>
          <Question text="which list?" />
          <Chips>
            {lists
              .filter((one) => one.id !== newListId)
              .map(({ id: one, name }, index) => (
                <Chip
                  key={one}
                  title={name}
                  index={index}
                  isChosen={!isNewList && listId === one}
                  onPress={() => {
                    setListId(one);
                    setIsNewList(false);
                  }}
                />
              ))}
          </Chips>
        </>
      ) : null}
      {isNewList ? (
        <>
          <PaperField
            label="a list called"
            autoFocus={hadLists}
            value={listName}
            onChangeText={setListName}
            onSubmitEditing={save}
          />
          {hadLists ? null : (
            <Chips>
              {FIRST_LISTS.map((name, index) => (
                <Chip
                  key={name}
                  title={name}
                  index={index}
                  isChosen={listName === name}
                  onPress={() => setListName(name)}
                />
              ))}
            </Chips>
          )}
        </>
      ) : (
        <Button kind="quiet" title="start a new list" onPress={() => setIsNewList(true)} />
      )}
      {isPrivate ? (
        <>
          <AppText>Only you see this goal.</AppText>
          <Button
            kind="quiet"
            title={`Show it to ${partner}?`}
            disabled={busy}
            onPress={askToShow}
          />
        </>
      ) : null}
      {partner && !id ? (
        <SharedToggle
          partner={partner}
          isShared={isShared}
          onChange={setIsShared}
          also="and the name of its list"
        />
      ) : null}
      {news ? <AppText accessibilityLiveRegion="polite">{news}</AppText> : null}
      <ErrorText code={error} />
      <Button kind="main" title="Save" disabled={busy} onPress={save} />
      {goal && !found?.isReached ? (
        <Button
          title="Remove"
          icon="bin"
          disabled={busy}
          onPress={() => askToRemove(goal)}
        />
      ) : null}
    </FormPage>
  );
}
