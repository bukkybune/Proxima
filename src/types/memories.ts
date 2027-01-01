// Shared contract types for Memories. Owned by the architect: see docs/memories.md.

type Entry = {
  /** With `kind`, names this entry for good. Sent back unchanged to delete it. */
  id: string;
  at: string;
  mine: boolean;
  /** The other person sees it too. Always false while solo. */
  shared: boolean;
};

/** `id` is also the file's name in the pictures bucket. */
export type PictureMemory = Entry & { kind: 'picture'; caption: string | null };

export type MoodMemory = Entry & { kind: 'mood'; emoji: string; words: string | null };

export type GoalMemory = Entry & {
  kind: 'goal';
  title: string;
  /** Whole weeks it took, and to-dos done for it, as far as the person asking may know. */
  weeks: number;
  todos: number;
  /** The last three proof pictures, oldest first: names in the pictures bucket. */
  pictures: string[];
};

/** Once both have answered. `id` is the caller's own answer. */
export type QuestionMemory = Entry & {
  kind: 'question';
  question: string;
  my_words: string;
  /** null from an earlier pair. */
  their_words: string | null;
};

/** Only get_scrapbook has questions. */
export type Memory = PictureMemory | MoodMemory | GoalMemory | QuestionMemory;

export type MemoriesPage = {
  /** Newest first, and only whole days: a day is never split over two pages. */
  entries: Memory[];
  /** Pass as `p_before` for the next page, as it is. null: there is nothing older. */
  next: string | null;
  /** The caller's own files that nothing shows any more. Remove them from storage. */
  remove: string[];
  /** Only on the first page: files the other person took away. Delete this phone's copies. */
  gone: string[];
};

export type MemoriesResult =
  | { ok: true; data: MemoriesPage }
  | { ok: false; error: 'not_signed_in' };

/** `question` goes to take_back_answer, the others to delete_memory. `proof` is a picture on a goal's page. A goal itself cannot be deleted here. */
export type DeletableKind = 'picture' | 'mood' | 'proof' | 'question';

export type DeleteMemoryResult =
  | { ok: true; data: { remove: string[] } }
  | { ok: false; error: 'not_signed_in' };
