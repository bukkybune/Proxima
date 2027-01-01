// Shared contract types for the question of the day and the days together. Owned by the architect: see
// docs/more.md.
import type { DatabaseErrorCode } from './pairing';

export type MoreErrorCode = 'answer_too_long' | 'question_over' | 'day_not_past' | 'doodle_invalid';

/** In the status, as `pair.home.since`. */
export type Since = {
  /** As typed, read after "since". The same for both people. */
  words: string;
  /** `2019-05-04`. Each phone counts by its own day. */
  day: string;
  /** Sent back unchanged as `p_seen` to change or remove it. */
  changed_at: string;
};

/** In the status, as `pair.question`. null: nothing to do today. */
export type QuestionState = {
  day: string;
  words: string;
  they_answered: boolean;
  todo: 'answer' | 'read';
} | null;

export type Question = {
  day: string;
  words: string;
  /** `words` is null once it was taken back. That counts as answered. */
  mine: { id: string; words: string | null } | null;
  they_answered: boolean;
  /** Only once there is one of the caller's own. */
  theirs: { words: string | null } | null;
};

export type QuestionsPage = {
  today: Question;
  /** Only if someone answered it. */
  yesterday: Question | null;
};

/** get_questions and answer_question. */
export type QuestionsResult =
  | { ok: true; data: QuestionsPage }
  | { ok: false; error: DatabaseErrorCode };

/** Counted as `[...text].length`. */
export const MAX_ANSWER_LENGTH = 80;

/** The countdown has the paper on Home from this many days before. Until then the days together do. */
export const COUNTDOWN_FIRST_DAYS = 30;
