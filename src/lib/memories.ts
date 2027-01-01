import { takeBackAnswer } from '@/lib/question';
import { call, isObject, isText, isTextOrNull, type Reply } from '@/lib/rpc';
import { supabase } from '@/lib/supabase';
import type {
  DeletableKind,
  GoalMemory,
  MemoriesPage,
  Memory,
  MoodMemory,
  PictureMemory,
  QuestionMemory,
} from '@/types/memories';
import { PICTURES_BUCKET } from '@/types/sharing';

/** Days are the phone's own. The database counts in UTC when a phone cannot say where it is. */
export const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';

/** `before` is a day, as `next` of an earlier page gave it, or null for the newest. */
export const getMemories = (zone: string, before: string | null): Promise<Reply<MemoriesPage>> =>
  call('get_scrapbook', isPage, { p_zone: zone, p_before: before });

export const deleteMemory = (
  kind: DeletableKind,
  id: string
): Promise<Reply<{ remove: string[] }>> =>
  kind === 'question'
    ? takeBackAnswer(id)
    : call('delete_memory', isRemoved, { p_kind: kind, p_id: id, p_zone: timeZone() });

/** Never throws. Names that could not be removed come back with the next page. */
export async function removeFiles(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  try {
    await supabase.storage.from(PICTURES_BUCKET).remove(paths);
  } catch {
    // Tried again after the next first page.
  }
}

const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);

function isMemory(value: unknown): value is Memory {
  if (!isObject(value) || ![value.id, value.at].every(isText)) return false;
  if (typeof value.mine !== 'boolean' || typeof value.shared !== 'boolean') return false;
  const { kind } = value as Memory;
  if (kind === 'picture') return isTextOrNull((value as PictureMemory).caption);
  if (kind === 'mood') {
    const { emoji, words } = value as MoodMemory;
    return isText(emoji) && isTextOrNull(words);
  }
  if (kind === 'question') {
    const { question, my_words, their_words } = value as QuestionMemory;
    return [question, my_words].every(isText) && isTextOrNull(their_words);
  }
  const { title, weeks, todos, pictures } = value as GoalMemory;
  return (
    kind === 'goal' &&
    isText(title) &&
    [weeks, todos].every((count) => typeof count === 'number') &&
    isTexts(pictures)
  );
}

function isRemoved(value: unknown): value is { remove: string[] } {
  return isObject(value) && isTexts(value.remove);
}

export function isPage(value: unknown): value is MemoriesPage {
  return (
    isObject(value) &&
    Array.isArray(value.entries) &&
    value.entries.every(isMemory) &&
    isTextOrNull(value.next) &&
    isTexts(value.remove) &&
    isTexts(value.gone)
  );
}
