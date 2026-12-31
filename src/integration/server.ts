/// <reference types="node" />
import { randomUUID } from 'node:crypto';

import type { PGlite } from '@electric-sql/pglite';

import { openDb, runAs, runAsStorage } from '../../supabase/tests/db';

type User = { id: string; email: string; password: string };
type Token = { userId: string; sessionId: string; expiresAt: number };
type Handler = (path: string, init: RequestInit) => Promise<Response | null> | Response | null;

const TOKEN_SECONDS = 3600;

/**
 * Stands in for a Supabase project at the HTTP level, so the app runs the real supabase-js.
 * Function calls run in the real migration. Auth and Storage are small imitations, and every file
 * goes through the real policies.
 */
export class TestServer {
  db!: PGlite;
  online = true;
  confirmEmail = false;
  /** Server clock minus phone clock. */
  clockAheadMs = 0;
  /** Lets a test delay, drop or replace a reply. Return null to carry on as normal. */
  intercept: Handler | null = null;
  log: string[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private users: User[] = [];
  private access = new Map<string, Token>();
  private refresh = new Map<string, Pick<Token, 'userId' | 'sessionId'>>();
  private files = new Map<string, Uint8Array>();
  private signed = new Map<string, { name: string; expiresAt: number }>();

  async start() {
    // jest-expo defines `window`, which makes PGlite think it is in a browser.
    const { window } = globalThis;
    Reflect.deleteProperty(globalThis, 'window');
    try {
      this.db = await openDb();
    } finally {
      globalThis.window = window;
    }
  }

  now() {
    return Date.now() + this.clockAheadMs;
  }

  revokeEverything() {
    this.access.clear();
    this.refresh.clear();
  }

  /** The reply as the server would send it, even while `online` is false or `intercept` is set. */
  async answer(path: string, init: RequestInit): Promise<Response> {
    if (path.startsWith('/storage/v1/object/pictures/')) return this.upload(path.slice(28), init);
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (path === '/storage/v1/object/pictures') return this.remove(body, init);
    if (path === '/storage/v1/object/sign/pictures') return this.signSeveral(body, init);
    if (path.startsWith('/storage/v1/object/sign/pictures/')) {
      return init.method === 'POST' ? this.sign(path.slice(33), body, init) : this.download(path);
    }
    if (path.startsWith('/auth/v1/signup')) return this.signUp(body);
    if (path.startsWith('/auth/v1/token?grant_type=password')) return this.signIn(body);
    if (path.startsWith('/auth/v1/token?grant_type=refresh_token')) {
      const kept = this.refresh.get(body.refresh_token);
      if (!kept) return authError(400, 'refresh_token_not_found');
      this.refresh.delete(body.refresh_token);
      return json(200, await this.session(kept.userId, kept.sessionId));
    }
    if (path.startsWith('/auth/v1/logout')) {
      const sessionId = this.tokenOf(init)?.sessionId;
      await this.alone(() => this.db.query('delete from auth.sessions where id = $1', [sessionId]));
      return new Response(null, { status: 204 });
    }
    if (path.startsWith('/rest/v1/rpc/')) return this.rpc(path.slice(13), body, init);
    throw new Error(`Unexpected request: ${path}`);
  }

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const path = url.pathname + url.search;
    this.log.push(path);
    if (!this.online) throw new TypeError('Network request failed');
    return (await this.intercept?.(path, init)) ?? this.answer(path, init);
  };

  private async signUp(body: { email: string; password: string; data: unknown }) {
    if (this.users.some((user) => user.email === body.email)) {
      return authError(422, 'user_already_exists');
    }
    const user = { id: randomUUID(), email: body.email, password: body.password };
    await this.db.query(
      'insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3::text::jsonb)',
      [user.id, user.email, JSON.stringify(body.data)]
    );
    this.users.push(user);
    return json(200, this.confirmEmail ? { id: user.id, email: user.email } : await this.session(user.id));
  }

  private async signIn(body: { email: string; password: string }) {
    const user = this.users.find(
      ({ email, password }) => email === body.email && password === body.password
    );
    return user ? json(200, await this.session(user.id)) : authError(400, 'invalid_credentials');
  }

  private async session(userId: string, sessionId: string = randomUUID()) {
    await this.alone(() =>
      this.db.query('insert into auth.sessions (id, user_id) values ($1, $2) on conflict do nothing', [
        sessionId,
        userId,
      ])
    );
    const token = randomUUID();
    const refreshToken = randomUUID();
    const expiresAt = Math.floor(this.now() / 1000) + TOKEN_SECONDS;
    this.access.set(token, { userId, sessionId, expiresAt });
    this.refresh.set(refreshToken, { userId, sessionId });
    return {
      access_token: token,
      refresh_token: refreshToken,
      token_type: 'bearer',
      expires_in: TOKEN_SECONDS,
      expires_at: expiresAt,
      user: { id: userId, email: this.users.find((user) => user.id === userId)?.email },
    };
  }

  private tokenOf(init: RequestInit): Token | undefined {
    const bearer = new Headers(init.headers).get('Authorization')?.replace('Bearer ', '') ?? '';
    return this.access.get(bearer);
  }

  /** PGlite has one connection, so two callers would overwrite each other's role. */
  private alone<Result>(work: () => Promise<Result>): Promise<Result> {
    const call = this.queue.then(work);
    this.queue = call.catch(() => {});
    return call;
  }

  private query<Row>(token: Token | undefined, sql: string, args: unknown[], operation?: string) {
    const role = token ? 'authenticated' : 'anon';
    const userId = token?.userId ?? null;
    return this.alone(() =>
      operation
        ? runAsStorage<Row>(this.db, role, userId, operation, sql, args)
        : runAs<Row>(this.db, role, userId, sql, args)
    );
  }

  private async upload(name: string, init: RequestInit) {
    const bytes = init.body as Uint8Array;
    const headers = new Headers(init.headers);
    const metadata = { size: bytes.length, mimetype: headers.get('content-type') };
    try {
      await this.query(
        this.tokenOf(init),
        `insert into storage.objects (bucket_id, name, metadata)
          values ('pictures', $1, $2::text::jsonb)
          on conflict (bucket_id, name) do update set metadata = excluded.metadata`,
        [name, JSON.stringify(metadata)],
        'storage.object.upload'
      );
    } catch (error) {
      return json(400, { statusCode: '403', message: (error as Error).message });
    }
    this.files.set(name, new Uint8Array(bytes));
    return json(200, { Key: `pictures/${name}`, Id: randomUUID() });
  }

  private async sign(name: string, { expiresIn }: { expiresIn: number }, init: RequestInit) {
    const rows = await this.query(
      this.tokenOf(init),
      "select name from storage.objects where bucket_id = 'pictures' and name = $1",
      [name]
    );
    if (rows.length === 0) return json(400, { statusCode: '404', message: 'Object not found' });
    const address = `/object/sign/pictures/${name}?token=${randomUUID()}`;
    this.signed.set(address, { name, expiresAt: this.now() + expiresIn * 1000 });
    return json(200, { signedURL: address });
  }

  private async signSeveral(
    { expiresIn, paths }: { expiresIn: number; paths: string[] },
    init: RequestInit
  ) {
    const links = [];
    for (const path of paths) {
      const reply = await this.sign(path, { expiresIn }, init);
      const { signedURL = null, message = null } = await reply.json();
      links.push({ path, signedURL, error: message });
    }
    return json(200, links);
  }

  /** Answers with the files that really went. The others are left out, without an error. */
  private async remove({ prefixes }: { prefixes: string[] }, init: RequestInit) {
    const gone = await this.query<{ name: string }>(
      this.tokenOf(init),
      "delete from storage.objects where bucket_id = 'pictures' and name = any($1) returning name",
      [prefixes],
      'storage.object.delete_many'
    );
    for (const { name } of gone) this.files.delete(name);
    return json(200, gone);
  }

  /** What is still in the bucket. */
  get fileNames(): string[] {
    return [...this.files.keys()];
  }

  private download(path: string) {
    const signed = this.signed.get(path.replace('/storage/v1', ''));
    if (!signed || signed.expiresAt <= this.now()) return json(400, { message: 'expired' });
    return new Response(new Uint8Array(this.files.get(signed.name)!));
  }

  /** Finds the function by its exact argument names, as PostgREST does. */
  private async rpc(name: string, args: Record<string, unknown>, init: RequestInit) {
    const token = this.tokenOf(init);
    if (token && token.expiresAt * 1000 <= this.now()) {
      return json(401, { code: 'PGRST303', message: 'JWT expired' });
    }
    const names = Object.keys(args);
    // Only this one asks which sign-in is calling, which `runAs` does not say.
    const from =
      token && name === 'save_phone'
        ? ` from (select set_config('request.jwt.claims', (current_setting('request.jwt.claims')::jsonb
            || '{"session_id": "${token.sessionId}"}')::text, false)) signed_in`
        : '';
    const sql = `select public.${name}(${names.map((arg, i) => `${arg} => $${i + 1}`).join(', ')}) as result${from}`;
    try {
      const rows = await this.query<{ result: unknown }>(token, sql, Object.values(args));
      return json(200, rows[0]!.result);
    } catch (error) {
      const { code, message } = error as { code: string; message: string };
      if (code === '42501') return json(token ? 403 : 401, { code, message });
      return json(code === '42883' ? 404 : 500, { code, message });
    }
  }
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const authError = (status: number, code: string) => json(status, { error_code: code, msg: code });
