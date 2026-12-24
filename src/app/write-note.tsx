import { randomUUID } from 'expo-crypto';
import { useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Keyboard, StyleSheet, View } from 'react-native';

import { Chip, Chips, Question } from '@/components/chips';
import { NoteField } from '@/components/note-field';
import { FormPage, useGoBack, type ScrollRef } from '@/components/page';
import { SealCalendar } from '@/components/seal-calendar';
import { SealTime } from '@/components/seal-time';
import { GAP, HAND_LINE, fonts } from '@/components/theme';
import { AppText, Button, ErrorText } from '@/components/ui';
import { sealRange } from '@/lib/calendar';
import { openMoment } from '@/lib/note-words';
import { firstTime, isTooFar, momentOf } from '@/lib/seal-time';
import { isBlank, readNote, readWords } from '@/lib/text';
import type { NewNote } from '@/lib/notes';
import { useHasPassed } from '@/state/has-passed';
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
  const [time, setTime] = useState(0);
  const [hasSetTime, setHasSetTime] = useState(false);
  const moment = day ? momentOf(day, time) : null;
  const hasPassed = useHasPassed(moment);
  const opensAt = moment === null ? null : new Date(moment).toISOString();
  /** What the last answer was about. Another time makes a message about the old one untrue. */
  const [triedAt, setTriedAt] = useState<string | null>(null);

  function pickDay(next: string) {
    Keyboard.dismiss();
    setPicked(next);
    if (!hasSetTime) setTime(firstTime(next, today));
  }

  function changeTime(change: (time: number) => number) {
    setTime(change);
    setHasSetTime(true);
  }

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
    setTriedAt(opensAt);
    void run(async () => {
      const read = readNote(words);
      if (!read.ok) return read.error;
      const name = isQuote ? readWords(saidBy) : ({ ok: true, words: null } as const);
      if (!name.ok) return name.error;
      const note = {
        words: read.text,
        isQuote,
        saidBy: name.words,
        opensAt: isSealed ? opensAt : null,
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
  let wrongTime: ErrorCode | null = null;
  if (picked && !day) wrongTime = 'day_invalid';
  // While it is being sent, only the answer counts.
  else if (moment !== null && !busy) {
    if (hasPassed) wrongTime = 'time_passed';
    else if (isTooFar(moment)) wrongTime = 'day_invalid';
  }
  const isAboutTime = error === 'time_passed' || error === 'day_invalid';
  const isOld = isNameTooLong || (isAboutTime && triedAt !== opensAt);
  // What is under the time keeps its room, so that nothing moves under a finger on the arrows.
  const [room, setRoom] = useState(0);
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
            onChange={pickDay}
          />
          {day ? (
            <>
              <Question text="at what time?" />
              <SealTime time={time} onChange={changeTime} />
            </>
          ) : null}
        </>
      ) : null}
      <View
        onLayout={({ nativeEvent }) => {
          const { height } = nativeEvent.layout;
          if (day) setRoom((least) => Math.max(least, height));
        }}
        style={[styles.end, { minHeight: day ? room : 0 }]}>
        {isSealed && opensAt && !wrongTime ? (
          <AppText accessibilityLiveRegion="polite" style={styles.opens}>
            {`It opens ${openMoment(opensAt, today)}, your\u00a0time.`}
          </AppText>
        ) : null}
        <ErrorText code={wrongTime ?? (isOld ? null : error)} />
        {isSealed && (!day || wrongTime) ? null : (
          <Button
            kind="main"
            title={isSealed ? 'Seal it' : 'Send'}
            icon={isSealed ? 'heart' : null}
            disabled={busy}
            onPress={send}
          />
        )}
      </View>
    </FormPage>
  );
}

const styles = StyleSheet.create({
  end: { gap: GAP },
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
