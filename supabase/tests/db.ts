// TypeScript 6 no longer loads these by itself, and tsconfig.json does not list them.
/// <reference types="node" />
/// <reference types="jest" />

import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PGlite } from '@electric-sql/pglite';

import type { PairingResult, PairingStatus } from '../../src/types/pairing';

const MIGRATIONS = join(__dirname, '..', 'migrations');

export type Role = 'anon' | 'authenticated';

export async function openDb(): Promise<PGlite> {
  const db = await PGlite.create();
  await db.exec(readFileSync(join(__dirname, 'auth-stub.sql'), 'utf8'));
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

async function call(db: PGlite, userId: string | null, sql: string, params: unknown[] = []) {
  const rows = await runAs<{ result: PairingResult }>(db, 'authenticated', userId, sql, params);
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
