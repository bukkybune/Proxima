// Shared contract types for moods and pictures. Owned by the architect: see docs/moods-and-pictures.md.

export type SharingErrorCode =
  | 'emoji_invalid'
  | 'words_too_long'
  | 'daily_limit'
  | 'storage_full'
  | 'picture_not_uploaded';

/** Field names match the JSON the database returns, so nothing has to be renamed. */
export type Mood = { emoji: string; words: string | null; set_at: string };

/** `path` is the file's name in the pictures bucket. It never changes and never points elsewhere. */
export type Picture = { path: string; caption: string | null; sent_at: string };

/** What start_picture returns. */
export type StartPictureResult =
  | { ok: true; data: { path: string } }
  | { ok: false; error: 'not_signed_in' | 'daily_limit' | 'storage_full' };

export const PICTURES_BUCKET = 'pictures';

/** For a mood's words and for a caption, in characters as Postgres counts them: `[...text].length`. */
export const MAX_WORDS_LENGTH = 40;

/** The bucket refuses anything larger. */
export const MAX_PICTURE_BYTES = 1_048_576;
