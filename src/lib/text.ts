import { EMOJI_SOURCE } from '@/types/emoji';
import { MAX_GOAL_TEXT_LENGTH, MAX_LIST_NAME_LENGTH } from '@/types/goals';
import type { ErrorCode } from '@/types/pairing';
import { MAX_COUNTDOWN_LENGTH } from '@/types/home';
import { MAX_ANSWER_LENGTH } from '@/types/more';
import { MAX_NOTE_LENGTH } from '@/types/notes';
import { MAX_WORDS_LENGTH } from '@/types/sharing';

/**
 * Characters that show nothing: spaces, controls, zero-width, direction-changing, fillers, joiners,
 * variation selectors, emoji tags, private-use characters and an empty note head. The one list for
 * names, words and captions. The database cleans them the same way.
 */
const INVISIBLE =
  /[\s\u0000-\u001f\u007f-\u00a0\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164\ue000-\uf8ff\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb\u{1bca0}-\u{1bca3}\u{1d159}\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}\u{f0000}-\u{10ffff}]/gu;

export function isBlank(text: string): boolean {
  return !text.replace(INVISIBLE, '');
}

/** The way emails are compared, whatever the keyboard did to them. */
export function tidyEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Characters as Postgres counts them, so an emoji is one. */
export function lengthOf(text: string): number {
  return [...text].length;
}

export type WordsResult = { ok: true; words: string | null } | { ok: false; error: ErrorCode };

/** One line without spare spaces. Empty when nothing in it can be seen. */
function tidyLine(input: string): string {
  const line = input.replace(/\s+/g, ' ').trim();
  return isBlank(line) ? '' : line;
}

/** For a mood's words and for a caption. Nothing visible becomes null. */
export function readWords(input: string): WordsResult {
  const words = tidyLine(input);
  if (lengthOf(words) > MAX_WORDS_LENGTH) return { ok: false, error: 'words_too_long' };
  return { ok: true, words: words || null };
}

export type GoalTextResult = { ok: true; text: string } | { ok: false; error: ErrorCode };

/** For a goal's title and a to-do's words. */
export function readGoalText(input: string): GoalTextResult {
  const text = tidyLine(input);
  if (!text) return { ok: false, error: 'text_missing' };
  if (lengthOf(text) > MAX_GOAL_TEXT_LENGTH) return { ok: false, error: 'text_too_long' };
  return { ok: true, text };
}

export function readListName(input: string): GoalTextResult {
  const text = tidyLine(input);
  if (!text) return { ok: false, error: 'text_missing' };
  if (lengthOf(text) > MAX_LIST_NAME_LENGTH) return { ok: false, error: 'words_too_long' };
  return { ok: true, text };
}

/** For a note. Who said a quote is read with `readWords`. */
export function readNote(input: string): GoalTextResult {
  const text = tidyLine(input);
  if (!text) return { ok: false, error: 'text_missing' };
  if (lengthOf(text) > MAX_NOTE_LENGTH) return { ok: false, error: 'note_too_long' };
  return { ok: true, text };
}

/** For the question of the day. */
export function readAnswer(input: string): GoalTextResult {
  const text = tidyLine(input);
  if (!text) return { ok: false, error: 'text_missing' };
  if (lengthOf(text) > MAX_ANSWER_LENGTH) return { ok: false, error: 'answer_too_long' };
  return { ok: true, text };
}

/** What the days are counted to, or from. */
export function readCountdown(input: string): GoalTextResult {
  const text = tidyLine(input);
  if (!text) return { ok: false, error: 'text_missing' };
  if (lengthOf(text) > MAX_COUNTDOWN_LENGTH) return { ok: false, error: 'countdown_too_long' };
  return { ok: true, text };
}

/** The last emoji in whatever was typed or pasted, or null if there is none. */
export function lastEmoji(text: string): string | null {
  return text.match(new RegExp(EMOJI_SOURCE, 'gu'))?.at(-1) ?? null;
}

/** Some keyboards add a colour selector and some do not. */
export function isSameEmoji(a: string, b: string): boolean {
  return a.replaceAll('\ufe0f', '') === b.replaceAll('\ufe0f', '');
}
