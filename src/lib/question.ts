import { dayBefore } from '@/lib/dates';
import { call, isObject, isText, isTextOrNull, type Reply } from '@/lib/rpc';
import { isBlank } from '@/lib/text';
import type { Question, QuestionsPage } from '@/types/more';

export type QuestionsReply = Reply<QuestionsPage>;

/** Says that what is on the page was read. */
export const getQuestions = (): Promise<QuestionsReply> => call('get_questions', isQuestionsPage);

/** Sending the same `id` again changes nothing, so it is safe after a lost reply. */
export const answerQuestion = (
  id: string,
  day: string,
  words: string,
  pairedAt: string
): Promise<QuestionsReply> =>
  call('answer_question', isQuestionsPage, { p_id: id, p_day: day, p_words: words, p_paired_at: pairedAt });

/** `remove` is always empty: an answer has no file. */
export const takeBackAnswer = (id: string): Promise<Reply<{ remove: string[] }>> =>
  call('take_back_answer', isTakenBack, { p_id: id });

function isTakenBack(value: unknown): value is { remove: string[] } {
  return isObject(value) && Array.isArray(value.remove) && value.remove.every(isText);
}

function isQuestion(value: unknown): value is Question {
  if (!isObject(value)) return false;
  const { day, words, mine, they_answered, theirs } = value;
  return (
    [day, words].every(isText) &&
    typeof they_answered === 'boolean' &&
    (mine === null || (isObject(mine) && isText(mine.id) && isTextOrNull(mine.words))) &&
    (theirs === null || (isObject(theirs) && isTextOrNull(theirs.words)))
  );
}

function isQuestionsPage(value: unknown): value is QuestionsPage {
  return (
    isObject(value) &&
    isQuestion(value.today) &&
    (value.yesterday === null || isQuestion(value.yesterday))
  );
}

/** What was typed for each day's question. */
export type Drafts = Record<string, string>;

/**
 * The page as it comes back, without losing what was typed. Yesterday's question can still be answered,
 * so it stays while there is something in its field, and older words move to today's.
 */
export function keepDrafts(
  before: QuestionsPage | null,
  page: QuestionsPage,
  drafts: Drafts
): { page: QuestionsPage; drafts: Drafts } {
  const written = Object.keys(drafts).filter((day) => !isBlank(drafts[day]));
  const last = before?.today;
  const isLastOpen =
    last && !last.mine && last.day === dayBefore(page.today.day) && written.includes(last.day);
  const next = !page.yesterday && isLastOpen ? { ...page, yesterday: last } : page;
  const open = [next.today, next.yesterday].flatMap((one) => (one && !one.mine ? [one.day] : []));
  const kept = Object.fromEntries(written.filter((day) => open.includes(day)).map((day) => [day, drafts[day]]));
  const lost = written.find((day) => !open.includes(day));
  const { day, mine } = next.today;
  if (lost && !mine && !kept[day]) kept[day] = drafts[lost];
  return { page: next, drafts: kept };
}
