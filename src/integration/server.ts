/// <reference types="node" />
import { randomUUID } from 'node:crypto';

import type { PGlite } from '@electric-sql/pglite';

import { openDb, runAs, runAsStorage } from '../../supabase/tests/db';

type User = {
  id: string;
  email: string;
  password: string;
  isConfirmed: boolean;
  /** Of each kind the last one works, once. */
  codes: { confirm?: string; password?: string };
};
/** `typedAt` is when the password was typed, in seconds. Null when they came with a code. */
type SignIn = { userId: string; sessionId: string; typedAt: number | null };
type Token = SignIn & { expiresAt: number };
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
  /** The emails with a code. */
  emails: { to: string; kind: 'confirm' | 'password'; code: string }[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private users: User[] = [];
  private access = new Map<string, Token>();
  private refresh = new Map<string, SignIn>();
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
      if (!kept || !(await this.isOpen(kept))) return authError(400, 'refresh_token_not_found');
      this.refresh.delete(body.refresh_token);
      return json(200, await this.session(kept));
    }
    if (path.startsWith('/auth/v1/logout')) {
      const token = this.tokenOf(init);
      const isEverywhere = path.includes('scope=global');
      await this.alone(() =>
        this.db.query(`delete from auth.sessions where ${isEverywhere ? 'user_id' : 'id'} = $1`, [
          isEverywhere ? token?.userId : token?.sessionId,
        ])
      );
      return new Response(null, { status: 204 });
    }
    if (path.startsWith('/auth/v1/verify')) return this.verify(body);
    if (path.startsWith('/auth/v1/resend')) return this.sendCode('confirm', body.email);
    if (path.startsWith('/auth/v1/recover')) return this.sendCode('password', body.email);
    if (path.startsWith('/auth/v1/user')) return this.setPassword(body.password, init);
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

  /** With confirmation on, a taken address gets the same answer as a new one. */
  private async signUp(body: { email: string; password: string; data: unknown }) {
    const email = body.email.toLowerCase();
    const known = await this.userOf(email);
    if (known && !this.confirmEmail) return authError(422, 'user_already_exists');
    if (known) {
      if (!known.isConfirmed) this.send(known, 'confirm');
      return json(200, { id: randomUUID(), email });
    }
    const { password } = body;
    const user = { id: randomUUID(), email, password, isConfirmed: !this.confirmEmail, codes: {} };
    await this.alone(() =>
      this.db.query(
        'insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3::text::jsonb)',
        [user.id, user.email, JSON.stringify(body.data)]
      )
    );
    this.users.push(user);
    if (this.confirmEmail) {
      this.send(user, 'confirm');
      return json(200, { id: user.id, email });
    }
    return json(200, await this.session(await this.byPassword(user.id)));
  }

  private async signIn(body: { email: string; password: string }) {
    const user = await this.userOf(body.email);
    if (user?.password !== body.password) return authError(400, 'invalid_credentials');
    // A new project setting does not ask those from before.
    if (!user.isConfirmed) return authError(400, 'email_not_confirmed');
    return json(200, await this.session(await this.byPassword(user.id)));
  }

  /** Undefined also once the account was deleted in the database. */
  private async userOf(email: string): Promise<User | undefined> {
    const user = this.users.find((one) => one.email === email.toLowerCase());
    if (!user) return undefined;
    const { rows } = await this.alone(() =>
      this.db.query('select 1 from auth.users where id = $1', [user.id])
    );
    if (rows.length > 0) return user;
    this.users = this.users.filter((one) => one !== user);
    return undefined;
  }

  private send(user: User, kind: 'confirm' | 'password') {
    const code = String(10_000_000 + this.emails.length * 7_919);
    user.codes[kind] = code;
    this.emails.push({ to: user.email, kind, code });
  }

  private async sendCode(kind: 'confirm' | 'password', email: string) {
    const user = await this.userOf(email);
    if (user && (kind === 'password' || !user.isConfirmed)) this.send(user, kind);
    return json(200, {});
  }

  private async verify(body: { email: string; token: string; type: 'email' | 'recovery' }) {
    const user = await this.userOf(body.email);
    const kind = body.type === 'email' ? 'confirm' : 'password';
    if (!user || user.codes[kind] !== body.token) return authError(403, 'otp_expired');
    delete user.codes[kind];
    user.isConfirmed = true;
    return json(
      200,
      await this.session({ userId: user.id, sessionId: randomUUID(), typedAt: null })
    );
  }

  /** Every other sign-in of theirs ends, as on the real server. */
  private async setPassword(password: string, init: RequestInit) {
    const token = this.tokenOf(init);
    const user = this.users.find(({ id }) => id === token?.userId);
    if (!token || !user || !(await this.isOpen(token))) return authError(403, 'session_not_found');
    if (user.password === password) return authError(422, 'same_password');
    user.password = password;
    await this.alone(() =>
      this.db.query('delete from auth.sessions where user_id = $1 and id <> $2', [
        user.id,
        token.sessionId,
      ])
    );
    return json(200, { id: user.id, email: user.email });
  }

  private async isOpen({ sessionId }: SignIn): Promise<boolean> {
    const { rows } = await this.alone(() =>
      this.db.query('select 1 from auth.sessions where id = $1', [sessionId])
    );
    return rows.length > 0;
  }

  private async byPassword(userId: string): Promise<SignIn> {
    // By the clock of the database, which is the one that compares.
    const { rows } = await this.alone(() =>
      this.db.query<{ at: number }>('select floor(extract(epoch from now()))::int as at')
    );
    return { userId, sessionId: randomUUID(), typedAt: rows[0]!.at };
  }

  private async session(signIn: SignIn) {
    const { userId, sessionId } = signIn;
    await this.alone(() =>
      this.db.query('insert into auth.sessions (id, user_id) values ($1, $2) on conflict do nothing', [
        sessionId,
        userId,
      ])
    );
    const token = randomUUID();
    const refreshToken = randomUUID();
    const expiresAt = Math.floor(this.now() / 1000) + TOKEN_SECONDS;
    this.access.set(token, { ...signIn, expiresAt });
    this.refresh.set(refreshToken, signIn);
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
    // What `runAs` does not say about the sign-in.
    const claims = token && {
      session_id: token.sessionId,
      amr: [{ method: token.typedAt ? 'password' : 'otp', timestamp: token.typedAt ?? 0 }],
    };
    const from = claims
      ? ` from (select set_config('request.jwt.claims', (current_setting('request.jwt.claims')::jsonb
            || '${JSON.stringify(claims)}')::text, false)) signed_in`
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
