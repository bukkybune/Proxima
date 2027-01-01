// Shared contract types. Owned by the architect: see docs/contract.md before changing anything here.
import type { GoalErrorCode } from './goals';
import type { NoteErrorCode } from './notes';
import type { NudgeErrorCode, Nudges } from './nudges';
import type { HomeErrorCode, HomeExtras } from './home';
import type { JoinErrorCode } from './join';
import type { MoreErrorCode, QuestionState } from './more';
import type { Mood, Picture, SharingErrorCode } from './sharing';

/** Codes from the four pairing functions. `not_signed_in` can come from any function. */
export type PairingErrorCode =
  | 'not_signed_in'
  | 'already_paired'
  | 'not_paired'
  | 'invalid_code_format'
  | 'code_not_found'
  | 'code_expired'
  | 'own_code'
  | 'too_many_attempts';

/** Every code a database function can return in `error`. */
export type DatabaseErrorCode = PairingErrorCode | SharingErrorCode | GoalErrorCode | NoteErrorCode | HomeErrorCode
  | NudgeErrorCode
  | JoinErrorCode
  | MoreErrorCode;

/** Codes the app produces itself, from Supabase Auth errors, form checks or a failed request. */
export type AppErrorCode =
  | 'invalid_credentials'
  | 'email_not_confirmed'
  | 'email_taken'
  | 'email_invalid'
  | 'email_not_allowed'
  | 'weak_password'
  | 'name_invalid'
  | 'rate_limited'
  | 'camera_not_allowed'
  | 'picture_unreadable'
  | 'location_not_allowed'
  | 'location_unavailable'
  | 'notifications_not_allowed'
  | 'notifications_unavailable'
  | 'email_code_wrong'
  | 'password_wrong'
  | 'update_database'
  | 'not_ready'
  | 'network'
  | 'unexpected';

export type ErrorCode = DatabaseErrorCode | AppErrorCode;

/** Field names match the JSON the database returns, so nothing has to be renamed. */
export type PairingStatus = {
  me: {
    display_name: string;
    /** While paired, only what the other person can see too. Otherwise the caller's latest. */
    mood: Mood | null;
    picture: Picture | null;
    /** True once this account has ever saved a mood or a picture, in any pair or none. */
    has_history: boolean;
  };
  /** null when not in an active pair. */
  pair: {
    paired_at: string;
    partner: { display_name: string; mood: Mood | null; picture: Picture | null };
    home: HomeExtras;
    nudges: Nudges;
    question: QuestionState;
  } | null;
  /** The caller's own live code: 8 characters, no dash. null when there is none or it expired. */
  invite: { code: string; expires_at: string } | null;
  /** Changes whenever get_goals would answer differently. */
  goals_version: string;
  /** Changes with everything on the Notes page, except that an envelope was opened. */
  notes_version: string;
  /** Something for this person in Notes that they have not had on the screen, or can open now. */
  notes_new: boolean;
  /** How far the database's migrations have got. Compare with NEEDED_DATABASE_LEVEL. */
  level: number;
};

/** This app needs a database at least this new. Raise it with every migration the app relies on. */
export const NEEDED_DATABASE_LEVEL = 10;

/** What the pairing, mood and picture functions return, except start_picture. */
export type PairingResult =
  | { ok: true; data: PairingStatus }
  | { ok: false; error: DatabaseErrorCode };

export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  not_signed_in: 'Please sign in again.',
  already_paired: "You're already paired with someone.",
  not_paired: "You're not paired with anyone.",
  invalid_code_format: 'A code has 8 letters and numbers. Check it and try again.',
  code_not_found: "That code doesn't work. Check it, or ask for a new one.",
  code_expired: 'That code has expired. Ask for a new one.',
  own_code: "That's your own code. Enter the one the other person sent you.",
  too_many_attempts: 'Too many wrong codes. Wait 15 minutes and try again.',
  emoji_invalid: 'Pick one emoji.',
  words_too_long: 'Use up to 40 characters.',
  daily_limit: "That's a lot for one day. Try again later.",
  storage_full: "You've used all your space for pictures.",
  picture_not_uploaded: "The picture didn't send. Try again.",
  gone: "That isn't here any more.",
  changed: 'That just changed. Take another look.',
  text_missing: 'Write a few words first.',
  text_too_long: 'Use up to 60 characters.',
  too_many_lists: 'You can have 10 lists.',
  list_not_empty: 'Move or remove its goals first.',
  too_many_goals: 'A list can hold 10 goals.',
  too_many_todos: "That's enough to-dos for now. Finish or remove one first.",
  too_many_suggestions: 'Wait for an answer to your other ideas first.',
  note_too_long: 'Use up to 160 characters.',
  day_invalid: 'Pick a day from today, up to a year ahead.',
  time_passed: 'That time has passed. Pick a later one.',
  too_many_sealed: 'You have 3 sealed notes waiting. Let one open first.',
  place_invalid: "That place can't be used. Pick another one.",
  place_limit: 'Your place changed a lot today. Try again tomorrow.',
  countdown_too_long: 'Use up to 24 characters.',
  nudge_limit: 'You just sent one. Try again in a bit.',
  phone_not_saved: "Couldn't turn on notifications. Try again.",
  password_needed: 'Type your password again.',
  answer_too_long: 'Use up to 80 characters.',
  question_over: 'There is a new question now.',
  day_not_past: 'Pick a day up to today.',
  doodle_invalid: "That doodle didn't work. Try a simpler one.",
  invalid_credentials: 'Wrong email or password.',
  email_not_confirmed: 'Confirm your email first, with the code we sent you.',
  email_taken: 'That email already has an account. Sign in instead.',
  email_invalid: 'Enter a valid email address.',
  email_not_allowed: "We can't send email to that address. Use a different one.",
  weak_password: 'Choose a stronger password with at least 8 characters.',
  name_invalid: 'Enter a name up to 40 characters long.',
  rate_limited: 'Too many tries. Wait a few minutes and try again.',
  camera_not_allowed: "Proxima can't use the camera. Turn it on in your phone's settings.",
  picture_unreadable: "That picture can't be opened. Choose a different one.",
  location_not_allowed: "Proxima can't use your location. Turn it on in your phone's settings, or pick a city.",
  location_unavailable: "Can't find where you are right now. Try again, or pick a city.",
  notifications_not_allowed: "Notifications are off in your phone's settings.",
  notifications_unavailable: 'Notifications only work in the installed app.',
  email_code_wrong: "That code doesn't work. Check it, or get a new one.",
  password_wrong: "That's not your password.",
  update_database: 'The app is newer than the database. Run the latest SQL file in Supabase.',
  not_ready: 'Proxima is being updated. Try again in a little while.',
  network: "Can't connect. Check your internet and try again.",
  unexpected: 'Something went wrong. Please try again.',
};
