// Shared contract types for what a new person needs. Owned by the architect: see docs/join.md.
import type { DatabaseErrorCode } from './pairing';

export type JoinErrorCode = 'password_needed';

/** Files of theirs that are still in storage. Remove them and call again. With none, the account is gone. */
export type DeleteAccountResult =
  | { ok: true; data: { remove: string[] } }
  | { ok: false; error: DatabaseErrorCode };

/** A code from an email, however long Supabase is set to make it. */
export const EMAIL_CODE = /^\d{6,10}$/;

/** Supabase sends one address nothing new any sooner. */
export const EMAIL_AGAIN_MS = 60_000;

/** Followed by the code, as `K7M4-2RXH`. The page is in site/. */
export const INVITE_PAGE = 'https://bukkybune.github.io/proxima/#';

/** What the app saw last, for when it opens without internet. */
export const SEEN_KINDS = ['status', 'goals', 'memories', 'notes'] as const;
export type SeenKind = (typeof SEEN_KINDS)[number];

/** In a file of its own, encrypted, in the folder of this person's pictures. */
export type Seen<Data> = {
  /** Raise it when the shape of any of them changes, and old ones are not read. */
  version: 1;
  /** The pair it is about, as in the status. */
  paired_at: string | null;
  /** When it came from the server, by this phone's clock. */
  at: number;
  data: Data;
};
