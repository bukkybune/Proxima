import { randomUUID } from 'expo-crypto';
import { useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Keyboard, StyleSheet } from 'react-native';

import { Chip, Chips, Question } from '@/components/chips';
import { NoteField } from '@/components/note-field';
import { FormPage, useGoBack, type ScrollRef } from '@/components/page';
import { SealCalendar } from '@/components/seal-calendar';
import { HAND_LINE, fonts } from '@/components/theme';
import { AppText, Button, ErrorText } from '@/components/ui';
import { opensAt, sealRange } from '@/lib/calendar';
import { formatTime } from '@/lib/dates';
import { openDay } from '@/lib/note-words';
import { isBlank, readNote, readWords } from '@/lib/text';
import type { NewNote } from '@/lib/notes';
import { useNotes } from '@/state/notes';
import { usePairingStatus } from '@/state/pairing-status';
import { useIsStill } from '@/state/reduce-motion';
import { useToday } from '@/state/today';
import { useAction } from '@/state/use-action';
import { useVisit } from '@/state/visit';
import type { ErrorCode } from '@/types/pairing';

export default function WriteNote() {
  const { seal } = useLocalSearchParams<{ seal?: string }>();
  const { status } = usePairingStatus();
  const pair = status?.pair;
  if (!pair) return null;
  // Written for one person. Another pair starts with an empty paper.
  return (
    <NoteForm
      key={pair.paired_at}
      isSealed={seal === '1'}
      pairedAt={pair.paired_at}
      partner={pair.partner.display_name}
    />
  );
}

const SHOWN_MS = 100;

type NoteFormProps = { isSealed: boolean; pairedAt: string; partner: string };

function NoteForm({ isSealed, pairedAt, partner }: NoteFormProps) {
  const goBack = useGoBack('/notes');
  const { store } = useNotes();
  const { busy, error, run } = useAction();
  const visit = useVisit();
  const today = useToday();

  const [words, setWords] = useState('');
  const [isQuote, setIsQuote] = useState(false);
  const [saidBy, setSaidBy] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const range = sealRange(today);
  // A day can pass while the form is open.
  const day = picked && picked >= range.first && picked <= range.last ? picked : null;

  // Made once, so trying again after a lost reply cannot send it twice.
  const [firstId] = useState(randomUUID);
  const tries = useRef({ id: firstId, content: '' });
  const [isSent, setIsSent] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const isThrownAway = useRef(false);

  const hasWords = !isBlank(words) || (isQuote && !isBlank(saidBy));
  usePreventRemove(hasWords && !isSent && !isLeaving, ({ repeat }) => {
    const leave = () => {
      setIsLeaving(true);
      isThrownAway.current = true;
      // It may be on its way, or have arrived without a reply. This waits until that is over.
      if (tries.current.content) void store.remove(tries.current.id);
      repeat();
    };
    Alert.alert('Throw this note away?', undefined, [
      { text: 'Keep writing', style: 'cancel' },
      { text: 'Throw away', style: 'destructive', onPress: leave },
    ]);
  });

  const isHere = useRef<() => boolean>(() => true);
  useEffect(() => {
    if (isSent && isHere.current()) goBack();
    // Once, after it was sent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSent]);

  /** An earlier try may have arrived after all. If the words are others now, it makes room for these. */
  async function sendOnce(note: Omit<NewNote, 'id'>): Promise<ErrorCode | null> {
    const content = JSON.stringify(note);
    const earlier = tries.current;
    if (earlier.content && earlier.content !== content) {
      const failure = await store.remove(earlier.id);
      if (failure) return failure;
      if (isThrownAway.current) return null;
      tries.current = { id: randomUUID(), content };
    } else {
      tries.current = { ...earlier, content };
    }
    const failure = await store.add({ id: tries.current.id, ...note });
    const isUnknown = failure === 'network' || failure === 'unexpected';
    if (!isUnknown) tries.current.content = '';
    return failure;
  }

  function send() {
    isHere.current = visit();
    void run(async () => {
      const read = readNote(words);
      if (!read.ok) return read.error;
      const name = isQuote ? readWords(saidBy) : ({ ok: true, words: null } as const);
      if (!name.ok) return name.error;
      const note = {
        words: read.text,
        isQuote,
        saidBy: name.words,
        opensOn: isSealed ? day : null,
        pairedAt,
      };
      const failure = await sendOnce(note);
      if (!failure) setIsSent(true);
      return failure;
    });
  }

  // What comes after the calendar is below the screen on most phones.
  const isStill = useIsStill();
  const page = useRef<ScrollRef>(null);
  useEffect(() => {
    if (!picked) return;
    // Once it is there, and the keyboard is on its way out.
    const timer = setTimeout(() => page.current?.scrollToEnd({ animated: !isStill }), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [isStill, picked]);

  const isNameTooLong = error === 'words_too_long';
  const hasPassed = picked !== null && !day;
  return (
    <FormPage
      title={isSealed ? 'Seal a note' : 'Write a note'}
      fallback="/notes"
      scrollRef={page}>
      <NoteField
        label={`to ${partner}`}
        words={words}
        onChangeWords={setWords}
        isQuote={isQuote}
        saidBy={saidBy}
        onChangeSaidBy={setSaidBy}
        saidByError={isNameTooLong ? error : null}
        isEditable={!busy}
      />
      <Chips>
        <Chip
          title="it's a quote"
          index={0}
          isChosen={isQuote}
          onPress={() => setIsQuote(!isQuote)}
        />
      </Chips>
      {isSealed ? (
        <>
          <Question text="until which day?" />
          <SealCalendar
            day={day}
            range={range}
            today={today}
            onChange={(next) => {
              Keyboard.dismiss();
              setPicked(next);
            }}
          />
          {day ? (
            <AppText accessibilityLiveRegion="polite" style={styles.opens}>
              {`It opens ${openDay(opensAt(day), today)} at ${formatTime(opensAt(day))}, your time.`}
            </AppText>
          ) : null}
        </>
      ) : null}
      <ErrorText code={isNameTooLong ? null : (error ?? (hasPassed ? 'day_invalid' : null))} />
      {isSealed && !day ? null : (
        <Button
          kind="main"
          title={isSealed ? 'Seal it' : 'Send'}
          icon={isSealed ? 'heart' : null}
          disabled={busy}
          onPress={send}
        />
      )}
    </FormPage>
  );
}

const styles = StyleSheet.create({
  opens: {
    fontFamily: fonts.hand,
    fontSize: 22,
    lineHeight: 22 * HAND_LINE,
    textAlign: 'center',
    alignSelf: 'center',
    // So that the day and the time are on two lines.
    maxWidth: 260,
  },
});
