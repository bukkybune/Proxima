import { memo, useEffect, useState } from 'react';
import { AccessibilityInfo, Alert, Pressable, StyleSheet, View } from 'react-native';

import { SCRIBBLE, Scribble } from '@/components/drawing';
import { Envelope, EnvelopeCaption, OpenEnvelope } from '@/components/envelope';
import { Beat, Wiggle, useOpening } from '@/components/motion';
import { NotePaper } from '@/components/note-paper';
import { colors, fonts, useBoard } from '@/components/theme';
import { Announcement, Button, usePressStyle } from '@/components/ui';
import { chance, vary } from '@/lib/memory-rows';
import { noteLines, openMoment, sayNote, tooEarly, untilMoment } from '@/lib/note-words';
import { useNotes } from '@/state/notes';
import { useToday } from '@/state/today';
import { useAction } from '@/state/use-action';
import type { Envelope as EnvelopeEntry, Note } from '@/types/notes';
import { ERROR_MESSAGES } from '@/types/pairing';

export type NoteRow =
  /** On top: one that can be opened, or was on this visit. */
  | { type: 'top'; note: Note; isOpen: boolean }
  | { type: 'note'; note: Note }
  | { type: 'envelope'; envelope: EnvelopeEntry };

/** Which note shows its "Delete", or null for none. */
type Choose = (id: string | null) => void;

type NotePieceProps = {
  row: NoteRow;
  /** Its "Delete" shows. */
  isChosen: boolean;
  onChoose: Choose;
};

export const NotePiece = memo(function NotePiece({ row, isChosen, onChoose }: NotePieceProps) {
  switch (row.type) {
    case 'top':
      return <SealedNote note={row.note} isOpen={row.isOpen} onChoose={onChoose} />;
    case 'envelope':
      return <ClosedEnvelope envelope={row.envelope} onChoose={onChoose} />;
    case 'note':
      return <NoteOnPage note={row.note} isChosen={isChosen} onChoose={onChoose} />;
  }
});

/** How a note is signed, and what a screen reader says about it. */
function useSigned(note: Note) {
  const { partner } = useNotes();
  const today = useToday();
  const name = note.mine ? 'You' : (partner ?? '');
  const lines = noteLines(note, name, today, partner !== null);
  return { lines, said: sayNote(note, name, lines) };
}

/** What is on the paper. `words` may only be for an app that can't draw the doodle. */
const contentOf = ({ has_words, words, doodle }: Note) => ({
  words: has_words ? words : null,
  doodle,
});

const THEIRS = 272;
const MINE = 260;

type NoteOnPageProps = { note: Note; isChosen: boolean; onChoose: Choose };

function NoteOnPage({ note, isChosen, onChoose }: NoteOnPageProps) {
  const { at } = useBoard();
  const { lines, said } = useSigned(note);
  const { id, mine } = note;
  const turn = (mine ? 1 : -1) * vary(id, 'turn', 0.9, 2);
  const pressStyle = usePressStyle(null);
  const paper = (
    <View style={{ transform: [{ rotate: `${turn}deg` }] }}>
      <NotePaper
        width={mine ? MINE : THEIRS}
        color={mine ? 'white' : 'pink'}
        {...contentOf(note)}
        isQuote={note.quote}
        saidBy={note.said_by}
        lines={lines}
        hasSeal={note.waiting}
      />
    </View>
  );
  const edge = at(vary(id, 'edge', 17, 24));
  return (
    <View
      style={[
        mine ? styles.mine : styles.theirs,
        { paddingVertical: at(8), paddingLeft: edge, paddingRight: edge },
      ]}>
      <FreePlace id={id} side={mine ? 'left' : 'right'} />
      {mine ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={said}
          accessibilityState={{ expanded: isChosen }}
          onPress={() => onChoose(isChosen ? null : id)}
          style={pressStyle}>
          {paper}
        </Pressable>
      ) : (
        <View accessible accessibilityLabel={said}>
          {paper}
        </View>
      )}
      {isChosen ? <Delete note={note} onDone={() => onChoose(null)} /> : null}
    </View>
  );
}

function Delete({ note, onDone }: { note: Note; onDone: () => void }) {
  const { store } = useNotes();
  const { busy, error, run } = useAction();

  async function remove() {
    const failure = await store.remove(note.id);
    if (!failure) onDone();
    return failure;
  }

  function ask() {
    Alert.alert('Delete this note?', note.shared ? 'It goes away for both of you.' : undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void run(remove) },
    ]);
  }

  return (
    <View style={styles.delete}>
      <Button kind="brightTag" title="Delete" icon="bin" disabled={busy} onPress={ask} />
      <Announcement message={error ? ERROR_MESSAGES[error] : null} style={styles.onOnion} />
    </View>
  );
}

/** A doodle beside some of the notes, where there are never any words. */
function FreePlace({ id, side }: { id: string; side: 'left' | 'right' }) {
  const { at } = useBoard();
  if (chance(`has doodle ${id}`) > 0.6) return null;
  return (
    <View
      style={[
        styles.freePlace,
        { height: at(SCRIBBLE.height), top: at(vary(id, 'doodle top', 26, 50)) },
        side === 'left' ? { left: at(14) } : { right: at(10) },
      ]}>
      <Scribble isOnOnion pick={chance(`doodle ${id}`)} />
    </View>
  );
}

const TOO_EARLY_MS = 4_000;

/** Theirs, before its day. */
function ClosedEnvelope({ envelope, onChoose }: { envelope: EnvelopeEntry; onChoose: Choose }) {
  const { at } = useBoard();
  const { partner } = useNotes();
  const today = useToday();
  const [taps, setTaps] = useState(0);
  const [isEarly, setIsEarly] = useState(false);
  useEffect(() => {
    if (taps === 0) return;
    const timer = setTimeout(() => setIsEarly(false), TOO_EARLY_MS);
    return () => clearTimeout(timer);
  }, [taps]);
  return (
    <View style={[styles.center, { paddingTop: at(18), paddingBottom: at(14), gap: at(4) }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Sealed note from ${partner}, opens ${openMoment(envelope.opens_at, today)}`}
        onPress={() => {
          onChoose(null);
          setTaps((count) => count + 1);
          setIsEarly(true);
        }}>
        <Wiggle count={taps}>
          <Envelope />
        </Wiggle>
      </Pressable>
      <EnvelopeCaption
        text={
          isEarly
            ? tooEarly(envelope, today)
            : `sealed by ${partner} until ${untilMoment(envelope.opens_at, today)}`
        }
      />
    </View>
  );
}

const IN_ENVELOPE = 238;
/** What stays in the envelope has nothing written on it, and reaches below the lowest point of its edge. */
const TUCKED = 104;

type SealedNoteProps = { note: Note; isOpen: boolean; onChoose: Choose };

/** One whose day has come. It opens at a tap, and the note stays there until they leave the page. */
function SealedNote({ note, isOpen, onChoose }: SealedNoteProps) {
  const { at } = useBoard();
  const { partner, store } = useNotes();
  const { lines, said } = useSigned(note);
  const progress = useOpening(isOpen);
  const { id, doodle } = note;
  const { words } = contentOf(note);

  function open() {
    onChoose(null);
    void store.open(id);
    AccessibilityInfo.announceForAccessibility(said);
  }

  return (
    <View style={[styles.center, { paddingTop: at(18), paddingBottom: at(14) }]}>
      <Pressable
        accessible={!isOpen}
        disabled={isOpen}
        accessibilityRole="button"
        accessibilityLabel={`Sealed note from ${partner}, you can open it now`}
        onPress={open}>
        <Beat isOver={isOpen}>
          <OpenEnvelope
            progress={progress}
            tucked={TUCKED}
            paperHeight={90 + TUCKED + 30 * Math.floor((words?.length ?? 0) / 24) + (doodle ? 130 : 0)}
            caption={isOpen ? undefined : `from ${partner}, you can open it now`}>
            {isOpen ? (
              <View
                accessible
                accessibilityLabel={said}
                style={{ transform: [{ rotate: `${vary(id, 'turn', -1.2, 1.2)}deg` }] }}>
                <NotePaper
                  width={IN_ENVELOPE}
                  color="pink"
                  {...contentOf(note)}
                  isQuote={note.quote}
                  saidBy={note.said_by}
                  lines={lines}
                  tucked={TUCKED}
                />
              </View>
            ) : null}
          </OpenEnvelope>
        </Beat>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  theirs: { alignItems: 'flex-start' },
  mine: { alignItems: 'flex-end' },
  center: { alignItems: 'center' },
  freePlace: { position: 'absolute' },
  delete: { alignItems: 'flex-end', paddingTop: 10, paddingBottom: 6, gap: 6 },
  onOnion: { fontFamily: fonts.semiBold, color: colors.white, textAlign: 'right' },
});
