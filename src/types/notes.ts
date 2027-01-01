// Shared contract types for Notes. Owned by the architect: see docs/notes.md.

export type NoteErrorCode = 'note_too_long' | 'day_invalid' | 'time_passed' | 'too_many_sealed';

/** A paper note that can be read. */
export type Note = {
  kind: 'note';
  id: string;
  mine: boolean;
  /** False for the person's own from an earlier pair, and for all of them while solo. */
  shared: boolean;
  /** When it was written or sealed. */
  at: string;
  /** For a note that is only a doodle, a line for apps that can't draw it. */
  words: string;
  has_words: boolean;
  doodle: Doodle | null;
  quote: boolean;
  /** Only on a quote. */
  said_by: string | null;
  /** Set if it was sealed, for as long as it is shared. */
  opens_at: string | null;
  /** The person's own, and the other person cannot open it yet. Decided by the server's clock. */
  waiting: boolean;
};

/**
 * Strokes, each a color and then points: `[color, x, y, x, y, ...]`. Color 0 is ink, 1 is onion. Whole
 * numbers on a sheet of DOODLE. Check it with the same limits before drawing it.
 */
export type Doodle = number[][];

export const DOODLE = { width: 1000, height: 600, strokes: 40, points: 1000 };

/** From the other person, before its time. This is all the database tells about it. */
export type Envelope = { kind: 'envelope'; id: string; opens_at: string };

export type NotesPage = {
  /** Differs from `notes_version` in the status: this page is out of date. */
  version: string;
  /** Only on the first page: envelopes whose time has come and that were not opened. Always `mine: false`. */
  ready: Note[];
  /** In the order to draw them, newest first. */
  notes: (Note | Envelope)[];
  /** Pass as `p_after` for the next page. null: there is nothing older. */
  next: string | null;
};

/** What every notes function returns. All but the next pages of get_notes answer with the first page. */
export type NotesResult =
  | { ok: true; data: NotesPage }
  | {
      ok: false;
      error:
        | NoteErrorCode
        | 'not_signed_in'
        | 'not_paired'
        | 'gone'
        | 'changed'
        | 'text_missing'
        | 'words_too_long'
        | 'daily_limit'
        | 'doodle_invalid';
    };

/** Counted as `[...text].length`. Who said a quote uses MAX_WORDS_LENGTH. */
export const MAX_NOTE_LENGTH = 160;
