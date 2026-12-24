import { randomUUID } from 'expo-crypto';
import { useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';

import { Chip, Chips, Question } from '@/components/chips';
import { DayPicker } from '@/components/day-picker';
import { FormPage, useGoBack } from '@/components/page';
import { PaperField } from '@/components/paper';
import { AppText, Button, ErrorText } from '@/components/ui';
import { confirmRemove } from '@/lib/confirm';
import { readGoalText } from '@/lib/text';
import { findTodo, sideOf, useGoals, type Side } from '@/state/goals';
import { usePairingStatus } from '@/state/pairing-status';
import { useStillThere } from '@/state/still-there';
import { useAction } from '@/state/use-action';
import { useVisit } from '@/state/visit';
import type { Day } from '@/types/goals';

export default function EditTodo() {
  const { id, of } = useLocalSearchParams<{ id?: string; of?: string }>();
  const { goals } = useGoals();
  // Wait for the words, so that the field does not start empty.
  if (!goals) return <FormPage title="To-do" fallback="/goals">{null}</FormPage>;
  return <TodoForm key={id ?? 'new'} id={id} side={of === 'them' ? 'them' : 'me'} />;
}

type TodoFormProps = { id?: string; side: Side };

function TodoForm({ id, side }: TodoFormProps) {
  const goBack = useGoBack('/goals');
  const { status } = usePairingStatus();
  const { goals, store, setNote } = useGoals();
  const { busy, error, run } = useAction();
  const visit = useVisit();

  const isSuggestion = side === 'them' && !id;
  const pair = status?.pair ?? null;
  const partner = pair?.partner.display_name;
  const pairedAt = pair?.paired_at ?? null;
  const found = id ? findTodo(goals, id) : null;
  const todo = found?.side === 'me' ? found.todo : null;

  const [words, setWords] = useState(todo?.words ?? '');
  const [day, setDay] = useState<Day | null>(todo?.day ?? null);
  const [goalId, setGoalId] = useState(found?.goal?.id ?? null);
  // One for each goal, because a suggestion cannot move. Kept, so that trying again after a lost
  // reply cannot add it twice.
  const newIds = useRef<Record<string, string>>({});

  const choices = sideOf(goals, side)?.goals ?? [];
  const goal = choices.find((one) => one.id === goalId) ?? null;
  const isThere = id ? todo?.state === 'open' : sideOf(goals, side) !== null;
  const closing = useStillThere(isThere, todo ? 'changed' : 'gone');

  // The goal went while they were writing. Their words stay, for no goal unless they choose again.
  const [hasLostGoal, setHasLostGoal] = useState(false);
  if (isThere && goalId !== null && !goal) {
    setGoalId(null);
    setHasLostGoal(true);
  }

  function choose(next: string | null) {
    setGoalId(next);
    setHasLostGoal(false);
  }

  let news: string | null = null;
  if (partner && !isSuggestion) {
    const isShownThere = goal ? goal.shared : true;
    if (todo && !todo.shared) news = 'Only you see this.';
    else if (isShownThere) news = `${partner} will see this.`;
    else news = todo ? `${partner} won't see this any more.` : 'Only you see this.';
  }

  function save() {
    const isHere = visit();
    setHasLostGoal(false);
    void run(async () => {
      const read = readGoalText(words);
      if (!read.ok) return read.error;
      const written = { words: read.text, day };
      const newId = (newIds.current[isSuggestion ? String(goalId) : ''] ??= randomUUID());
      if (isSuggestion) {
        // With the same id, the newest words replace the ones of an earlier try.
        const failure = await store.suggest(newId, written, goalId, pairedAt);
        if (!failure && isHere()) {
          setNote('Suggested.');
          goBack();
        }
        return failure;
      }
      let failure = id ? null : await store.addTodo(newId, written, goalId, pairedAt);
      // An earlier try may have worked after all, with other words or for another goal.
      const saved = findTodo(store.getSnapshot().goals, id ?? newId);
      const isSame =
        saved?.todo.words === written.words &&
        saved.todo.day === day &&
        (saved.goal?.id ?? null) === goalId;
      if (!failure && (id || !isSame)) failure = await store.saveTodo(id ?? newId, written, goalId);
      if (!failure && isHere()) goBack();
      return failure;
    });
  }

  function remove() {
    const isHere = visit();
    void run(async () => {
      const failure = await closing(() => store.removeTodo(id!), { reason: 'gone' });
      if (!failure && isHere()) goBack();
      return failure;
    });
  }

  const title = isSuggestion ? 'Suggest a to-do' : id ? 'Edit to-do' : 'New to-do';
  return (
    <FormPage title={title} fallback="/goals">
      <PaperField
        label="one small thing"
        autoFocus={!id}
        value={words}
        onChangeText={setWords}
        onSubmitEditing={save}
      />
      <DayPicker day={day} onChange={setDay} />
      {choices.length > 0 ? (
        <>
          <Question text="is it for a goal? (you can skip it)" />
          <Chips>
            <Chip title="no" index={0} isChosen={goalId === null} onPress={() => choose(null)} />
            {choices.map(({ id: one, title: name }, index) => (
              <Chip
                key={one}
                title={name}
                index={index + 1}
                isChosen={goalId === one}
                onPress={() => choose(one)}
              />
            ))}
          </Chips>
        </>
      ) : null}
      {news ? <AppText accessibilityLiveRegion="polite">{news}</AppText> : null}
      <ErrorText code={error ?? (hasLostGoal ? 'gone' : null)} />
      <Button
        kind="main"
        title={isSuggestion ? 'Suggest' : 'Save'}
        disabled={busy}
        onPress={save}
      />
      {id ? (
        <Button
          title="Remove"
          icon="bin"
          disabled={busy}
          onPress={() => confirmRemove(todo?.words ?? '', remove)}
        />
      ) : null}
    </FormPage>
  );
}
