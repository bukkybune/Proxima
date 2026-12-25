import { useState } from 'react';
import { Alert, Keyboard } from 'react-native';

import { Question } from '@/components/chips';
import { MonthCalendar } from '@/components/month-calendar';
import { FormPage, useGoBack, usePageScroll } from '@/components/page';
import { PaperField } from '@/components/paper';
import { Button, ErrorText } from '@/components/ui';
import { yearAhead } from '@/lib/calendar';
import { isBlank, readCountdown } from '@/lib/text';
import { useOpened } from '@/state/home-extras';
import { usePairingStatus } from '@/state/pairing-status';
import { useToday } from '@/state/today';
import { useAction } from '@/state/use-action';
import { useVisit } from '@/state/visit';
import type { Countdown } from '@/types/home';
import type { ErrorCode } from '@/types/pairing';

export default function CountdownPage() {
  useOpened('countdown');
  const { status } = usePairingStatus();
  const pair = status?.pair;
  if (!pair) return null;
  // Another pair starts with its own.
  return (
    <CountdownForm key={pair.paired_at} pairedAt={pair.paired_at} saved={pair.home.countdown} />
  );
}

type CountdownFormProps = { pairedAt: string; saved: Countdown | null };

function CountdownForm({ pairedAt, saved }: CountdownFormProps) {
  const goBack = useGoBack();
  const { store } = usePairingStatus();
  const { busy, error, run } = useAction();
  const visit = useVisit();
  const today = useToday();

  // As it was when they last looked. Only `changed` puts a newer one in the form. The database keeps
  // one until its day is over everywhere, and it has to be named even where that is already so.
  const [seen, setSeen] = useState(saved);
  const isOver = (one: Countdown | null) => one !== null && one.day < today;
  const shown = isOver(seen) ? null : seen;
  const [words, setWords] = useState(shown?.words ?? '');
  const [picked, setPicked] = useState(shown?.day ?? null);
  const [tapped, setTapped] = useState<string | null>(null);
  const range = yearAhead(today);
  const day = picked && picked >= range.first && picked <= range.last ? picked : null;
  // A day can pass while the form is open.
  const hasPassed = tapped !== null && picked === tapped && !day;
  const canSave = day !== null && !isBlank(words);
  const { scroll, scrollTo } = usePageScroll();

  /** `change` says why it did not work. Nobody writes over what they have not seen. */
  function send(change: () => Promise<ErrorCode | null>) {
    const isHere = visit();
    void run(async () => {
      const failure = await change();
      if (failure === 'changed') {
        const newest = store.getSnapshot().status?.pair?.home.countdown ?? null;
        setSeen(newest);
        if (newest && !isOver(newest)) {
          setWords(newest.words);
          setPicked(newest.day);
        }
        // Where the new words are.
        scrollTo('top');
      }
      if (!failure && isHere()) goBack();
      return failure;
    });
  }

  const save = () =>
    send(async () => {
      const read = readCountdown(words);
      if (!read.ok) return read.error;
      if (!day) return 'day_invalid';
      return store.saveCountdown(read.text, day, seen?.changed_at ?? null, pairedAt);
    });

  function askToRemove({ changed_at }: Countdown) {
    Alert.alert('Remove this countdown?', 'It goes away for both of you.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => send(() => store.removeCountdown(changed_at)),
      },
    ]);
  }

  return (
    <FormPage title="Count the days" scroll={scroll}>
      <PaperField label="till" autoFocus={!shown} value={words} onChangeText={setWords} />
      <ErrorText code={error === 'changed' ? error : null} />
      <Question text="which day?" />
      <MonthCalendar
        // Opens at the month of what is new in it.
        key={seen?.changed_at ?? 'new'}
        day={day}
        range={range}
        today={today}
        onChange={(next) => {
          Keyboard.dismiss();
          setPicked(next);
          setTapped(next);
          // "Save" is below the screen on most phones.
          if (!isBlank(words)) scrollTo('end');
        }}
      />
      <ErrorText
        code={error === 'changed' ? null : (error ?? (hasPassed ? 'day_invalid' : null))}
      />
      {canSave ? <Button kind="main" title="Save" disabled={busy} onPress={save} /> : null}
      {shown ? (
        <Button title="Remove" icon="bin" disabled={busy} onPress={() => askToRemove(shown)} />
      ) : null}
    </FormPage>
  );
}
