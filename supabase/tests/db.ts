// TypeScript 6 no longer loads these by itself, and tsconfig.json does not list them.
/// <reference types="node" />
/// <reference types="jest" />

import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PGlite } from '@electric-sql/pglite';

import type {
  Goal,
  GoalAction,
  Goals,
  GoalsResult,
  StartProofResult,
  Todo,
  TodoAction,
} from '../../src/types/goals';
import type {
  DeletableKind,
  DeleteMemoryResult,
  MemoriesPage,
  MemoriesResult,
} from '../../src/types/memories';
import type { DeleteAccountResult } from '../../src/types/join';
import type { NotesPage, NotesResult } from '../../src/types/notes';
import type { PairingResult, PairingStatus } from '../../src/types/pairing';
import type { StartPictureResult } from '../../src/types/sharing';

const MIGRATIONS = join(__dirname, '..', 'migrations');

/** Of the newest migration. The app can need a lower one: NEEDED_DATABASE_LEVEL. */
export const DATABASE_LEVEL = 11;

export type Role = 'anon' | 'authenticated';

export async function openDb(): Promise<PGlite> {
  const db = await PGlite.create();
  for (const stub of ['auth-stub.sql', 'storage-stub.sql', 'push-stub.sql']) {
    await db.exec(readFileSync(join(__dirname, stub), 'utf8'));
  }
  const files = readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql'));
  for (const file of files.sort()) {
    await db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
  }
  return db;
}

/** Signs someone up the way Supabase Auth does, and returns their id. */
export async function signUp(db: PGlite, displayName: string): Promise<string> {
  return signUpWithMetadata(db, { display_name: displayName });
}

export async function signUpWithMetadata(db: PGlite, metadata: unknown): Promise<string> {
  const id = randomUUID();
  await db.query('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3::text::jsonb)', [
    id,
    `${id}@secret.example`,
    metadata === null ? null : JSON.stringify(metadata),
  ]);
  return id;
}

/** Runs one statement as a role, in its own transaction, then goes back to being the owner. */
export async function runAs<T>(
  db: PGlite,
  role: Role,
  userId: string | null,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const claims = userId === null ? '' : JSON.stringify({ sub: userId, role });
  await db.query("select set_config('request.jwt.claims', $1, false)", [claims]);
  await db.exec(`set role ${role}`);
  try {
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claims', '', false)");
  }
}

async function call<T = PairingResult>(
  db: PGlite,
  userId: string | null,
  sql: string,
  params: unknown[] = [],
): Promise<T> {
  const rows = await runAs<{ result: T }>(db, 'authenticated', userId, sql, params);
  return rows[0]!.result;
}

export const getMyStatus = (db: PGlite, userId: string | null) =>
  call(db, userId, 'select public.get_my_status() as result');
export const createInvite = (db: PGlite, userId: string | null) =>
  call(db, userId, 'select public.create_invite() as result');
export const redeemInvite = (db: PGlite, userId: string | null, code: string | null) =>
  call(db, userId, 'select public.redeem_invite($1) as result', [code]);
export const unpair = (db: PGlite, userId: string | null) =>
  call(db, userId, 'select public.unpair() as result');
export const setMood = (
  db: PGlite,
  userId: string | null,
  emoji: string | null,
  words: string | null = null,
  clientId: string | null = randomUUID(),
) => call(db, userId, 'select public.set_mood($1, $2, $3) as result', [clientId, emoji, words]);
export const startPicture = (db: PGlite, userId: string | null) =>
  call<StartPictureResult>(db, userId, 'select public.start_picture() as result');
export const finishPicture = (
  db: PGlite,
  userId: string | null,
  path: string | null,
  caption: string | null = null,
) => call(db, userId, 'select public.finish_picture($1, $2) as result', [path, caption]);

type Id = string | null;
const callGoals = (db: PGlite, userId: Id, sql: string, params: unknown[] = []) =>
  call<GoalsResult>(db, userId, sql, params);

export const getGoals = (db: PGlite, userId: Id) =>
  callGoals(db, userId, 'select public.get_goals() as result');
export const addGoal = (db: PGlite, userId: Id, title: Id, pairedAt: Id = null, id: Id = randomUUID()) =>
  callGoals(db, userId, 'select public.add_goal($1, $2, $3) as result', [id, title, pairedAt]);
export const editGoal = (db: PGlite, userId: Id, id: Id, title: Id) =>
  callGoals(db, userId, 'select public.edit_goal($1, $2) as result', [id, title]);
export const changeGoal = (db: PGlite, userId: Id, id: Id, action: GoalAction, pairedAt: Id = null) =>
  callGoals(db, userId, 'select public.change_goal($1, $2, $3) as result', [id, action, pairedAt]);
export const addTodo = (
  db: PGlite,
  userId: Id,
  goalId: Id,
  words: Id,
  day: number | null = null,
  id: Id = randomUUID(),
) => callGoals(db, userId, 'select public.add_todo($1, $2, $3, $4) as result', [id, goalId, words, day]);
export const editTodo = (db: PGlite, userId: Id, id: Id, words: Id, day: number | null = null) =>
  callGoals(db, userId, 'select public.edit_todo($1, $2, $3) as result', [id, words, day]);
export const removeTodo = (db: PGlite, userId: Id, id: Id) =>
  callGoals(db, userId, 'select public.remove_todo($1) as result', [id]);
export const suggestTodo = (
  db: PGlite,
  userId: Id,
  goalId: Id,
  words: Id,
  day: number | null = null,
  id: Id = randomUUID(),
) => callGoals(db, userId, 'select public.suggest_todo($1, $2, $3, $4) as result', [id, goalId, words, day]);
export const answerSuggestion = (db: PGlite, userId: Id, id: Id, add: boolean | null) =>
  callGoals(db, userId, 'select public.answer_suggestion($1, $2) as result', [id, add]);
export const startProof = (db: PGlite, userId: Id, todoId: Id) =>
  call<StartProofResult>(db, userId, 'select public.start_proof($1) as result', [todoId]);
export const moveTodo = (
  db: PGlite,
  userId: Id,
  id: Id,
  action: TodoAction,
  { seen = null as Id, proof = null as Id } = {},
) => callGoals(db, userId, 'select public.move_todo($1, $2, $3, $4) as result', [id, action, seen, proof]);

export const addList = (db: PGlite, userId: Id, name: Id, id: Id = randomUUID()) =>
  callGoals(db, userId, 'select public.add_list($1, $2) as result', [id, name]);
export const editList = (db: PGlite, userId: Id, id: Id, name: Id) =>
  callGoals(db, userId, 'select public.edit_list($1, $2) as result', [id, name]);
export const removeList = (db: PGlite, userId: Id, id: Id) =>
  callGoals(db, userId, 'select public.remove_list($1) as result', [id]);
export const addListGoal = (
  db: PGlite,
  userId: Id,
  listId: Id,
  title: Id,
  pairedAt: Id = null,
  id: Id = randomUUID(),
) => callGoals(db, userId, 'select public.add_list_goal($1, $2, $3, $4) as result', [id, listId, title, pairedAt]);
export const saveGoal = (db: PGlite, userId: Id, id: Id, title: Id, listId: Id) =>
  callGoals(db, userId, 'select public.save_goal($1, $2, $3) as result', [id, title, listId]);
export const addWeekTodo = (
  db: PGlite,
  userId: Id,
  words: Id,
  day: number | null = null,
  pairedAt: Id = null,
  id: Id = randomUUID(),
) => callGoals(db, userId, 'select public.add_week_todo($1, $2, $3, $4) as result', [id, words, day, pairedAt]);
export const saveTodo = (
  db: PGlite,
  userId: Id,
  id: Id,
  words: Id,
  day: number | null = null,
  goalId: Id = null,
) => callGoals(db, userId, 'select public.save_todo($1, $2, $3, $4) as result', [id, words, day, goalId]);
export const suggestWeekTodo = (
  db: PGlite,
  userId: Id,
  words: Id,
  day: number | null = null,
  pairedAt: Id = null,
  id: Id = randomUUID(),
) => callGoals(db, userId, 'select public.suggest_week_todo($1, $2, $3, $4) as result', [id, words, day, pairedAt]);

export const getMemories = (db: PGlite, userId: Id, zone: Id = 'UTC', before: Id = null) =>
  call<MemoriesResult>(db, userId, 'select public.get_memories($1, $2) as result', [zone, before]);
export const deleteMemory = (db: PGlite, userId: Id, kind: DeletableKind, id: Id, zone: Id = 'UTC') =>
  call<DeleteMemoryResult>(db, userId, 'select public.delete_memory($1, $2, $3) as result', [kind, id, zone]);

/** One page of memories from a call that must have worked. */
export async function memoriesOf(
  db: PGlite,
  userId: string,
  zone: Id = 'UTC',
  before: Id = null,
): Promise<MemoriesPage> {
  const result = await getMemories(db, userId, zone, before);
  if (!result.ok) throw new Error(`Expected success, got ${result.error}`);
  return result.data;
}

/** What supabase-js does with `remove(paths)`. Returns the names that were removed. */
export async function removeFiles(db: PGlite, userId: string, paths: string[]): Promise<string[]> {
  const rows = await runAsStorage<{ name: string }>(
    db,
    'authenticated',
    userId,
    'storage.object.delete_many',
    "delete from storage.objects where bucket_id = 'pictures' and name = any($1) returning name",
    [paths],
  );
  return rows.map(({ name }) => name).sort();
}

export const saveTimeZone = (db: PGlite, userId: Id, zone: Id) =>
  call(db, userId, 'select public.save_time_zone($1) as result', [zone]);
export const savePlace = (
  db: PGlite,
  userId: Id,
  latitude: number | string | null,
  longitude: number | string | null,
  pairedAt: Id,
) => call(db, userId, 'select public.save_place($1, $2, $3) as result', [latitude, longitude, pairedAt]);
export const removePlace = (db: PGlite, userId: Id) =>
  call(db, userId, 'select public.remove_place() as result');
export const saveCountdown = (
  db: PGlite,
  userId: Id,
  words: Id,
  day: Id,
  { seen = null as Id, pairedAt = null as Id } = {},
) => call(db, userId, 'select public.save_countdown($1, $2, $3, $4) as result', [words, day, seen, pairedAt]);
export const removeCountdown = (db: PGlite, userId: Id, seen: Id) =>
  call(db, userId, 'select public.remove_countdown($1) as result', [seen]);

export const sendNudge = (db: PGlite, userId: Id, kind: Id, pairedAt: Id, id: Id = randomUUID()) =>
  call(db, userId, 'select public.send_nudge($1, $2, $3) as result', [id, kind, pairedAt]);
export const seeNudges = (db: PGlite, userId: Id, until: Id) =>
  call(db, userId, 'select public.see_nudges($1) as result', [until]);
/** `runAs` knows no sign-in, so this sets the one the phone is saved with. */
export async function savePhone(db: PGlite, userId: Id, sessionId: Id, token: Id): Promise<PairingResult> {
  const rows = await runAs<{ result: PairingResult }>(
    db,
    'authenticated',
    userId,
    `select public.save_phone($1) as result from (select set_config('request.jwt.claims',
       (coalesce(nullif(current_setting('request.jwt.claims'), ''), '{}')::jsonb || jsonb_build_object('session_id', $2::text))::text, false)) s`,
    [token, sessionId],
  );
  return rows[0]!.result;
}
export const removePhone = (db: PGlite, userId: Id, token: Id) =>
  call(db, userId, 'select public.remove_phone($1) as result', [token]);

/** Anything public, with these in the token next to the person, as Supabase Auth puts them there. */
export async function callWith<T>(db: PGlite, userId: string, claims: object, sql: string): Promise<T> {
  const rows = await runAs<{ result: T }>(
    db,
    'authenticated',
    userId,
    `select ${sql} as result from (select set_config('request.jwt.claims',
       (current_setting('request.jwt.claims')::jsonb || $1::text::jsonb)::text, false)) s`,
    [JSON.stringify(claims)],
  );
  return rows[0]!.result;
}
/** With the password typed this many minutes ago. */
export const deleteAccount = (db: PGlite, userId: string, minutesAgo = 0, claims: object = {}) =>
  callWith<DeleteAccountResult>(
    db,
    userId,
    { amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) - minutesAgo * 60 }], ...claims },
    'public.delete_account()',
  );

const callNotes = (db: PGlite, userId: Id, sql: string, params: unknown[] = []) =>
  call<NotesResult>(db, userId, sql, params);
export const getNotes = (db: PGlite, userId: Id, after: Id = null) =>
  callNotes(db, userId, 'select public.get_notes($1) as result', [after]);
export const addNote = (
  db: PGlite,
  userId: Id,
  words: Id,
  {
    id = randomUUID() as Id,
    quote = false as boolean | null,
    saidBy = null as Id,
    opensOn = null as Id,
    pairedAt = null as Id,
  } = {},
) =>
  callNotes(db, userId, 'select public.add_note($1, $2, $3, $4, $5, $6) as result', [
    id,
    words,
    quote,
    saidBy,
    opensOn,
    pairedAt,
  ]);
export const sealNote = (
  db: PGlite,
  userId: Id,
  words: Id,
  opensAt: Id,
  {
    id = randomUUID() as Id,
    quote = false as boolean | null,
    saidBy = null as Id,
    pairedAt = null as Id,
  } = {},
) =>
  callNotes(db, userId, 'select public.seal_note($1, $2, $3, $4, $5, $6) as result', [
    id,
    words,
    quote,
    saidBy,
    opensAt,
    pairedAt,
  ]);
export const openNote = (db: PGlite, userId: Id, id: Id) =>
  callNotes(db, userId, 'select public.open_note($1) as result', [id]);
export const deleteNote = (db: PGlite, userId: Id, id: Id) =>
  callNotes(db, userId, 'select public.delete_note($1) as result', [id]);

/** The page from a call that must have worked. */
export function notesOf(result: NotesResult): NotesPage {
  if (!result.ok) throw new Error(`Expected success, got ${result.error}`);
  return result.data;
}

const goalsIn = ({ mine, theirs }: Goals): Goal[] =>
  [mine, theirs].flatMap((side) => (side ? [...side.goals, ...side.reached] : []));

/** The goals from a call that must have worked. */
export function goalsOf(result: GoalsResult): Goals {
  if (!result.ok) throw new Error(`Expected success, got ${result.error}`);
  return result.data;
}

/** A goal on either side, reached or not. */
export function findGoal(goals: Goals, id: string): Goal | undefined {
  return goalsIn(goals).find((goal) => goal.id === id);
}

/** A to-do on either side, in any goal or in none. */
export function findTodo(goals: Goals, id: string): Todo | undefined {
  return [...goalsIn(goals), goals.mine.loose, ...(goals.theirs ? [goals.theirs.loose] : [])]
    .flatMap(({ todos }) => todos)
    .find((todo) => todo.id === id);
}

/** When the current pair started, exactly as the app gets it. */
export async function pairedAt(db: PGlite, userId: string): Promise<string> {
  const { pair } = dataOf(await getMyStatus(db, userId));
  if (pair === null) throw new Error('Expected a pair');
  return pair.paired_at;
}

/** `runAs`, with the operation Supabase Storage sets for each kind of request. */
export async function runAsStorage<T>(
  db: PGlite,
  role: Role,
  userId: string | null,
  operation: string,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const setOperation = "select set_config('storage.operation', $1, false)";
  await db.query(setOperation, [operation]);
  try {
    return await runAs<T>(db, role, userId, sql, params);
  } finally {
    await db.query(setOperation, ['']);
  }
}

/** What supabase-js does with `upsert: true`, as far as the database can see. */
export const upload = (
  db: PGlite,
  userId: string,
  path: string,
  metadata: unknown = { size: 1000, mimetype: 'image/jpeg' },
  { operation = 'storage.object.upload', userMetadata = null as string | null } = {},
) =>
  runAsStorage(
    db,
    'authenticated',
    userId,
    operation,
    `insert into storage.objects (bucket_id, name, owner_id, metadata, user_metadata)
     values ('pictures', $1, $2, $3::text::jsonb, $4::text::jsonb)
     on conflict (bucket_id, name) do update
       set metadata = excluded.metadata, user_metadata = excluded.user_metadata
     returning name`,
    [path, userId, JSON.stringify(metadata), userMetadata],
  );

/** The path from a start that must have worked. */
export async function startPath(db: PGlite, userId: string): Promise<string> {
  const result = await startPicture(db, userId);
  if (!result.ok) throw new Error(`Expected success, got ${result.error}`);
  return result.data.path;
}

/** Starts, uploads and finishes a picture. Returns its path. */
export async function sendPicture(db: PGlite, userId: string, caption: string | null = null): Promise<string> {
  const path = await startPath(db, userId);
  await upload(db, userId, path);
  dataOf(await finishPicture(db, userId, path, caption));
  return path;
}

/** The status from a call that must have worked. */
export function dataOf(result: PairingResult): PairingStatus {
  if (!result.ok) throw new Error(`Expected success, got ${result.error}`);
  return result.data;
}

export async function newCode(db: PGlite, userId: string): Promise<string> {
  const { invite } = dataOf(await createInvite(db, userId));
  if (invite === null) throw new Error('Expected an invite');
  return invite.code;
}

export async function pairUp(db: PGlite, creator: string, redeemer: string): Promise<void> {
  dataOf(await redeemInvite(db, redeemer, await newCode(db, creator)));
}

export async function count(db: PGlite, sql: string, params: unknown[] = []): Promise<number> {
  const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from ${sql}`, params);
  return rows[0]!.n;
}
