// TypeScript 6 no longer loads these by itself, and tsconfig.json does not list them.
/// <reference types="node" />
/// <reference types="jest" />

import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PGlite } from '@electric-sql/pglite';

import type { PairingResult, PairingStatus } from '../../src/types/pairing';
import type { StartPictureResult } from '../../src/types/sharing';

const MIGRATIONS = join(__dirname, '..', 'migrations');

export type Role = 'anon' | 'authenticated';

export async function openDb(): Promise<PGlite> {
  const db = await PGlite.create();
  for (const stub of ['auth-stub.sql', 'storage-stub.sql']) {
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
