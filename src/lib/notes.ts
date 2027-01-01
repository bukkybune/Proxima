import { call, isObject, isText, isTextOrNull, type Reply } from '@/lib/rpc';
import type { Doodle, Envelope, Note, NotesPage } from '@/types/notes';

export type NotesReply = Reply<NotesPage>;

/** `after` is the `next` of an earlier page, or null for the first. The first marks it all as seen. */
export const getNotes = (after: string | null): Promise<NotesReply> =>
  call('get_notes', isPage, { p_after: after });

export type NewNote = {
  id: string;
  /** Null for a note that is only a doodle. */
  words: string | null;
  doodle: Doodle | null;
  isQuote: boolean;
  saidBy: string | null;
  /** The moment it opens, or null for one that is not sealed. */
  opensAt: string | null;
  /** Who it is for: the pair as it was when they began to write. */
  pairedAt: string;
};

/** Sending the same `id` again changes nothing, so it is safe after a lost reply. */
export const addNote = (note: NewNote): Promise<NotesReply> =>
  call('send_note', isPage, {
    p_id: note.id,
    p_words: note.words,
    p_is_quote: note.isQuote,
    p_said_by: note.saidBy,
    p_opens_at: note.opensAt,
    p_paired_at: note.pairedAt,
    p_doodle: note.doodle,
  });

export const openNote = (id: string): Promise<NotesReply> =>
  call('open_note', isPage, { p_id: id });

export const deleteNote = (id: string): Promise<NotesReply> =>
  call('delete_note', isPage, { p_id: id });

const isFlag = (value: unknown) => typeof value === 'boolean';

function isNote(value: unknown): value is Note {
  return (
    isObject(value) &&
    value.kind === 'note' &&
    [value.id, value.at, value.words].every(isText) &&
    [value.mine, value.shared, value.quote, value.waiting, value.has_words].every(isFlag) &&
    // What is in it is looked at once it is drawn.
    (value.doodle === null || Array.isArray(value.doodle)) &&
    isTextOrNull(value.said_by) &&
    isTextOrNull(value.opens_at)
  );
}

function isEnvelope(value: unknown): value is Envelope {
  return (
    isObject(value) && value.kind === 'envelope' && isText(value.id) && isText(value.opens_at)
  );
}

export function isPage(value: unknown): value is NotesPage {
  return (
    isObject(value) &&
    isText(value.version) &&
    Array.isArray(value.ready) &&
    value.ready.every(isNote) &&
    Array.isArray(value.notes) &&
    value.notes.every((one) => isNote(one) || isEnvelope(one)) &&
    isTextOrNull(value.next)
  );
}
