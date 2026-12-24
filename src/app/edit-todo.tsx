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
  const { id, goal, of } = useLocalSearchParams<{ id?: string; goal?: string; of?: string }>();
  const { goals } = useGoals();
  // Wait for the words, so that the field does not start empty.
  if (!goals) return <FormPage title="To-do" fallback="/goals">{null}</FormPage>;
  return (
    <TodoForm
      key={id ?? goal ?? 'new'}
      id={id}
      inGoal={goal ?? null}
      side={of === 'them' ? 'them' : 'me'}
    />
  );
}

/** Where it goes when it is not part of a goal. */
const THIS_WEEK = null;

type TodoFormProps = { id?: string; inGoal: string | null; side: Side };

function TodoForm({ id, inGoal, side }: TodoFormProps) {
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
  const [place, setPlace] = useState(found?.goal?.id ?? inGoal ?? THIS_WEEK);
  // One for each place, because a suggestion cannot move. Kept, so that trying again after a lost
  // reply cannot add it twice.
  const newIds = useRef<Record<string, string>>({});

  const places = sideOf(goals, side)?.goals ?? [];
  const target = places.find((one) => one.id === place) ?? null;
  const isThere = id ? todo?.state === 'open' : sideOf(goals, side) !== null;
  const closing = useStillThere(isThere, todo ? 'changed' : 'gone');

  // The goal went while they were writing. Their words stay, and go to this week unless they choose
  // again.
  const [hasLostPlace, setHasLostPlace] = useState(false);
  if (isThere && place !== THIS_WEEK && !target) {
    setPlace(THIS_WEEK);
    setHasLostPlace(true);
  }

  function choose(next: string | null) {
    setPlace(next);
    setHasLostPlace(false);
  }

  let news: string | null = null;
  if (partner && !isSuggestion) {
    const isShownThere = target ? target.shared : true;
    if (todo && !todo.shared) news = 'Only you see this.';
    else if (isShownThere) news = `${partner} will see this.`;
    else news = todo ? `${partner} won't see this any more.` : 'Only you see this.';
  }

  function save() {
    const isHere = visit();
    setHasLostPlace(false);
    void run(async () => {
      const read = readGoalText(words);
      if (!read.ok) return read.error;
      const written = { words: read.text, day };
      const newId = (newIds.current[isSuggestion ? String(place) : ''] ??= randomUUID());
      if (isSuggestion) {
        // With the same id, the newest words replace the ones of an earlier try.
        const failure = await store.suggest(newId, written, place, pairedAt);
        if (!failure && isHere()) {
          setNote('Suggested.');
          goBack();
        }
        return failure;
      }
      let failure = id ? null : await store.addTodo(newId, written, place, pairedAt);
      // An earlier try may have worked after all, with other words or in another place.
      const saved = findTodo(store.getSnapshot().goals, id ?? newId);
      const isSame =
        saved?.todo.words === written.words &&
        saved.todo.day === day &&
        (saved.goal?.id ?? THIS_WEEK) === place;
      if (!failure && (id || !isSame)) failure = await store.saveTodo(id ?? newId, written, place);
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
      <Question text="part of a goal?" />
      <Chips>
        <Chip
          title="no, just this week"
          index={0}
          isChosen={place === THIS_WEEK}
          onPress={() => choose(THIS_WEEK)}
        />
        {places.map((goal, index) => (
          <Chip
            key={goal.id}
            title={goal.title}
            index={index + 1}
            isChosen={place === goal.id}
            onPress={() => choose(goal.id)}
          />
        ))}
      </Chips>
      {news ? <AppText accessibilityLiveRegion="polite">{news}</AppText> : null}
      <ErrorText code={error ?? (hasLostPlace ? 'gone' : null)} />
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
