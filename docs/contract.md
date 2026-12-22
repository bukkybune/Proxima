# Contract: sign up and pairing

Source of truth for the first slice. The backend and mobile builders work from this file and `src/types/pairing.ts`. If something here is wrong or missing, raise it with the architect instead of working around it.

**In this slice:** sign up, sign in, sign out, create an invite code, enter a code, see both people, unpair.
**Not in this slice:** password reset, changing a name, deleting an account, cancelling a code without replacing it, push notifications, any styling.

## 1. Who owns which files

| Owner | Files |
| --- | --- |
| Backend | everything under `supabase/` |
| Mobile | everything under `src/`, except `src/types/` |
| Architect | everything else: `src/types/`, `docs/`, `CLAUDE.md`, `README.md`, `package.json`, `package-lock.json`, `app.json`, `assets/`, `.env.example`, `.gitignore`, and the TypeScript, ESLint and Jest configs |

All packages both sides need are installed. Ask before adding one.

```
supabase/
  migrations/20261222000000_pairing.sql   the whole slice: tables, triggers, functions, grants
  tests/auth-stub.sql                     stand-in for Supabase roles and the auth schema
  tests/db.ts                             test helper: new PGlite, load stub then migrations, act as a user
  tests/*.test.ts
src/
  types/pairing.ts                        shared types and all error messages (architect)
  lib/supabase.ts                         the client
  lib/pairing.ts                          one wrapper per database function
  lib/errors.ts                           maps Auth and request errors to ErrorCode
  lib/invite-code.ts                      formats and cleans codes
  state/session.tsx                       SessionProvider, useSession
  state/pairing-status.tsx                PairingStatusProvider, usePairingStatus
  app/                                    routes only, see section 7
```

`src/app/_layout.tsx` and `src/app/index.tsx` are placeholders for mobile to replace.

## 2. Data model

The migration starts with exactly this:

```sql
create schema private;
revoke all on schema private from public, anon, authenticated;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (display_name = btrim(display_name) and char_length(display_name) between 1 and 40),
  created_at timestamptz not null default now()
);

create table public.pairs (
  id uuid primary key default gen_random_uuid(),
  user_a uuid not null references public.profiles (id) on delete cascade,
  user_b uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  check (user_a < user_b)
);
create index pairs_user_a_idx on public.pairs (user_a);
create index pairs_user_b_idx on public.pairs (user_b);

-- One row per person who is in an active pair right now. Kept in step by a trigger on pairs.
create table public.pair_members (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  pair_id uuid not null references public.pairs (id) on delete cascade
);
create index pair_members_pair_id_idx on public.pair_members (pair_id);

create table public.invite_codes (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  code text not null unique check (code ~ '^[2-9FHKLMRWXY]{8}$'),
  expires_at timestamptz not null
);

create table public.redeem_attempts (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  wrong_count integer not null default 0,
  window_started_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.pairs enable row level security;
alter table public.pair_members enable row level security;
alter table public.invite_codes enable row level security;
alter table public.redeem_attempts enable row level security;

revoke all on public.profiles, public.pairs, public.pair_members,
  public.invite_codes, public.redeem_attempts from public, anon, authenticated;
```

How the rules are enforced:

- **Exactly two people:** `user_a` and `user_b` are both required and must differ. The smaller id is always `user_a`.
- **At most one active pair:** `pair_members.user_id` is the primary key. The trigger below fills that table from `pairs`, so even a direct insert into `pairs` fails with a unique violation if either person is already paired.
- **One live code each:** `invite_codes.user_id` is the primary key. A new code overwrites the old one.
- **Single use:** redeeming deletes the row.

**Old pairs.** Unpairing sets `pairs.ended_at` and removes both `pair_members` rows. The `pairs` row is kept, and nobody can read it through the app. Pairing again, even with the same person, makes a new row.

**Deleted accounts.** Deleting an auth user deletes their profile and every pair they were in, which leaves the other person unpaired.

### Triggers (in schema `private`)

Both are `plpgsql`, `security definer`, `set search_path = ''`.

1. `private.handle_new_user()`, after insert on `auth.users`, for each row. Creates the profile from `raw_user_meta_data ->> 'display_name'`: collapse whitespace runs to one space, trim, cut to 40 characters, trim again. Before that, remove control, zero-width, direction-changing and filler characters (such as U+200B, U+202E, U+3164), but keep the joiners inside emoji. If nothing visible is left, use `Friend`. It must never make sign up fail.
2. `private.sync_pair_members()`, after insert or update on `public.pairs`, for each row. Deletes `pair_members` rows for `new.id`. If `new.ended_at` is null, inserts one row each for `new.user_a` and `new.user_b`.

## 3. Who can read and write

RLS is on for every table, with **no policies**, and all grants to `anon` and `authenticated` are revoked. The app reads and writes only through the four functions in section 4. Do not use `force row level security`: the functions run as the table owner.

| Table | App can read directly | App can write directly | What a function reveals |
| --- | --- | --- | --- |
| `profiles` | nobody | nobody | your own display name, and your current partner's |
| `pairs` | nobody | nobody | when your active pair started |
| `pair_members` | nobody | nobody | nothing |
| `invite_codes` | nobody | nobody | your own live code and its expiry |
| `redeem_attempts` | nobody | nobody | nothing |

No function returns an email or a user id. Emails exist only in `auth.users`.

## 4. Functions

All four are in `public`, `security definer`, `set search_path = ''`, and identify the caller only with `auth.uid()`. Execute is revoked from `public`, `anon` and `authenticated`, then granted to `authenticated`. Execute on everything in `private` is revoked from all three.

| Function | Volatility | Possible errors |
| --- | --- | --- |
| `get_my_status()` | stable | `not_signed_in` |
| `create_invite()` | volatile | `not_signed_in`, `already_paired` |
| `redeem_invite(p_code text)` | volatile | `not_signed_in`, `already_paired`, `invalid_code_format`, `code_not_found`, `code_expired`, `own_code`, `too_many_attempts` |
| `unpair()` | volatile | `not_signed_in`, `not_paired` |

Each returns `jsonb` in one shape, `PairingResult`. On success `data` is the caller's full, fresh status:

```json
{ "ok": true,
  "data": {
    "me": { "display_name": "Ada" },
    "pair": { "paired_at": "2026-12-22T16:00:00+00:00", "partner": { "display_name": "Tolu" } },
    "invite": null } }
```
```json
{ "ok": false, "error": "code_not_found" }
```

`pair` and `invite` are always present and may be null. `invite` is null once `expires_at <= now()`. `paired_at` is `pairs.created_at`. The code is stored and returned without a dash.

**Expected failures are returned, never raised.** Raising rolls back the transaction, which would erase the wrong-code count and break the guess limit.

`not_signed_in` means `auth.uid()` is null or has no profile (for example, a deleted account whose token still works).

### `create_invite()`

1. Lock the caller's profile row with `for no key update`. No row: `not_signed_in`.
2. In `pair_members`: `already_paired`.
3. Upsert `invite_codes` on `user_id` with a new code and `now() + interval '24 hours'`. If the code hits the unique constraint on `code`, retry with another.
4. Return the status.

### `redeem_invite(p_code)`

Follow this order. Each step is its own statement, so it sees what other calls have just committed.

1. No profile: `not_signed_in`.
2. Remove whitespace and dashes, then uppercase. If it does not match `^[2-9FHKLMRWXY]{8}$` (null included): `invalid_code_format`. Not counted.
3. Insert the caller's `redeem_attempts` row if missing (`on conflict do nothing`), then select it `for update`. This makes one person's calls run one at a time.
4. If `window_started_at` is 15 minutes old or more, treat the count as 0. If the count is 5 or more: `too_many_attempts`.
5. Look up the code.
6. Caller in `pair_members`: `already_paired`. This must come after step 5, so that two people redeeming each other's codes at once both learn they are paired.
7. No such code: count it, `code_not_found`. Expired: count it, `code_expired`. Counting adds 1, and sets `window_started_at = now()` when the count was 0.
8. It is the caller's own: `own_code`. Not counted.
9. Lock both profiles in one statement: `order by id for no key update`.
10. Check again whether the caller is in `pair_members`: `already_paired`.
11. Delete the invite row matching both the creator and the code. Nothing deleted means someone else got there first or it was replaced: `code_not_found`, not counted.
12. Delete the caller's own invite row, if any.
13. Insert into `pairs` with `least` and `greatest` of the two ids.
14. Return the status.

Use `for no key update`, not `for update`, on profiles. Foreign key checks take a light lock on the same rows, and `for update` can deadlock against it.

A successful redeem does **not** reset the wrong count. Otherwise someone could reset it using a second account.

### `unpair()`

1. No profile: `not_signed_in`.
2. Set `ended_at = now()` on the caller's active pair, `where ended_at is null`. No row updated: `not_paired`.
3. Return the status.

One transaction ends it for both people. If both tap at once, one gets success and the other `not_paired`.

## 5. Invite codes and guessing

- 8 characters from `23456789FHKLMRWXY`. It leaves out 0, 1, I and O, and most letters that sound alike. Shown as `K7M4-2RXH`; case, spaces and dashes are ignored on entry.
- 17^8 is about 7 billion codes. With 1,000 live codes, one guess has about a 1 in 7 million chance.
- **5 wrong codes in 15 minutes per account**, then blocked until 15 minutes after the first wrong one.
- The limit is per account, so many accounts means more guesses. Supabase's sign-up limits and email confirmation are what slow that down.
- Generate codes from secure randomness with no extension: take `uuid_send(gen_random_uuid())`, use bytes 0, 1, 2, 3, 4, 5, 7 and 9 (6 and 8 hold fixed bits), and pick character `byte % 17` for each. Never use `random()`.

## 6. Errors

`ERROR_MESSAGES` in `src/types/pairing.ts` is the only place messages are written. Show them exactly.

| Code | Message |
| --- | --- |
| `not_signed_in` | Please sign in again. |
| `already_paired` | You're already paired with someone. |
| `not_paired` | You're not paired with anyone. |
| `invalid_code_format` | A code has 8 letters and numbers. Check it and try again. |
| `code_not_found` | That code doesn't work. Check it, or ask for a new one. |
| `code_expired` | That code has expired. Ask for a new one. |
| `own_code` | That's your own code. Enter the one the other person sent you. |
| `too_many_attempts` | Too many wrong codes. Wait 15 minutes and try again. |
| `invalid_credentials` | Wrong email or password. |
| `email_not_confirmed` | Confirm your email first. Open the link we sent you, then sign in. |
| `email_taken` | That email already has an account. Sign in instead. |
| `email_invalid` | Enter a valid email address. |
| `email_not_allowed` | We can't send email to that address. Use a different one. |
| `weak_password` | Choose a stronger password with at least 8 characters. |
| `name_invalid` | Enter a name up to 40 characters long. |
| `rate_limited` | Too many tries. Wait a few minutes and try again. |
| `network` | Can't connect. Check your internet and try again. |
| `unexpected` | Something went wrong. Please try again. |

The first eight come from the database. The app produces the rest:

| Source | Becomes |
| --- | --- |
| Auth `invalid_credentials` | `invalid_credentials` |
| Auth `email_not_confirmed` | `email_not_confirmed` |
| Auth `user_already_exists`, `email_exists` | `email_taken` |
| Auth `email_address_invalid`, `validation_failed`; or the form's email has no `@` | `email_invalid` |
| Auth `email_address_not_authorized` | `email_not_allowed` |
| Auth `weak_password`; or a sign-up password under 8 characters | `weak_password` |
| Name with no visible character, or over 40 characters after trimming | `name_invalid` |
| Auth `over_request_rate_limit`, `over_email_send_rate_limit` | `rate_limited` |
| Auth or function call with status 0 (request never got through) | `network` |
| Function call with HTTP status 401 | refresh the session and retry once. Still 401: `not_signed_in`. The refresh itself could not get through: `network` |
| Anything else, including a function result in an unknown shape | `unexpected` |

What the app does beyond showing the message:

- `already_paired` or `not_paired`: refresh the status, which moves the user to the right screen. This also covers a request that worked but whose reply was lost.
- `not_signed_in` from a function: sign out on this device, and show the message on `/sign-in`.
- `network` after a create, redeem or unpair: refresh the status, because the request may have worked.

## 7. App

### Client (`src/lib/supabase.ts`)

`createClient` with AsyncStorage, `persistSession: true`, `autoRefreshToken: true`, `detectSessionInUrl: false`. Call `startAutoRefresh` when the app is in the foreground and `stopAutoRefresh` when it is not. Also export `isConfigured`: false if either `EXPO_PUBLIC_` value is missing. In that case give `createClient` dummy values so it does not throw, and have the root layout show only "Add your Supabase details to .env, then restart."

### Wrappers (`src/lib/pairing.ts`)

`getMyStatus()`, `createInvite()`, `redeemInvite(code: string)`, `unpair()`. Each calls `supabase.rpc(...)` and returns `Promise<{ ok: true; data: PairingStatus } | { ok: false; error: ErrorCode }>`. They never throw. `redeemInvite` sends `{ p_code: code }`.

### Navigation states

| State | When | Routes allowed | Lands on |
| --- | --- | --- | --- |
| Not configured | `isConfigured` is false | none | setup message |
| Loading | saved session not read yet, or signed in with no status yet | none | "Loading" |
| Load failed | signed in, first status call failed | none | message, Try again, Sign out |
| Signed out | no session | `/sign-in`, `/sign-up`, `/check-email` | `/sign-in` |
| Unpaired | session, `pair` is null | `/pair`, `/enter-code` | `/pair` |
| Paired | session, `pair` is set | `/home` | `/home` |

The root layout draws the first three itself. For the rest it uses a `Stack` with `Stack.Protected` guards, plus an unguarded `index.tsx` that redirects to the "Lands on" route. When the state changes, the user moves without tapping anything. After the first load, a failed refresh keeps the last status on screen. Clear the status whenever the signed-in user changes.

### Screens

Plain React Native components. Disable a button while its request runs. Show errors as text on the screen. Labels in quotes are exact.

| Route | Contents |
| --- | --- |
| `/sign-in` | Email, password, "Sign in", link "Create an account". Takes an optional `email` param to prefill. Under the `email_not_confirmed` message, a "Send it again" button. |
| `/sign-up` | "Your name", email, "Password (at least 8 characters)", "Create account", link "I already have an account". |
| `/check-email` | "We sent a link to {email}. Open it, then come back and sign in." Buttons "Sign in" (to `/sign-in` with the email) and "Send it again". After resending: "Sent." Also: "Already have an account? Sign in instead." |
| `/pair` | "Hi {me}". "Create a code and send it to one person, or enter the code they sent you." With no code: "Create a code". With one: the code as `XXXX-XXXX`, "Works until {local date and time}", "Share" (system share sheet, text: "Pair with me on Proxima, an app for two people to stay close. Sign up, tap \"I have a code\" and enter XXXX-XXXX. It stops working in {n} hours." Hours left are worked out when sharing, rounded down; under one, "in less than an hour". An install link goes in once there is one), "Make a new code", which first asks "Make a new code? The old one will stop working." with "Cancel" and "Make new code". Show and announce "Your code is ready." after creating, and "Your code expired. Create a new one." when it runs out on screen. Always: "I have a code" and "Sign out". |
| `/enter-code` | One field, "Pair", and back. No autocorrect; capitals on. Pasting a whole invite message works: use the `XXXX-XXXX` code found in it. |
| `/home` | "You're paired with {partner}.", announced on arrival, "Paired since {local date}", "Unpair", "Sign out". Unpair first asks "Unpair from {partner}? This happens right away for both of you. To pair again, you'll need a new code." with "Cancel" and "Unpair". |

### Auth and email confirmation

- **Sign up:** trim the name and email, then `signUp({ email, password, options: { data: { display_name } } })`.
- **Confirmation off:** `signUp` returns a session, and the user goes straight to `/pair`.
- **Confirmation on:** there is no session. Go to `/check-email`. The link opens in a browser and confirms the account; the user returns and signs in. There is no deep link back in this slice. "Send it again" calls `resend({ type: 'signup', email })`.
- With confirmation on, signing up with an email that already has an account looks like a success. Supabase does this so nobody can test who has an account. Do not work around it.
- **Sign out:** `signOut({ scope: 'local' })`, so it works offline and leaves other devices signed in. If it returns an error, the session is already gone: ignore it.

Supabase settings: for private testing, turn off "Confirm email". Before anyone else uses the app, turn it on with your own email sender, because Supabase's built-in one is only for testing. Also set the Site URL to a real page, since that is where the link lands.

### Learning that the partner redeemed the code: polling

The app calls `get_my_status()`:

- every **3 seconds** on `/pair` and `/enter-code` while the user has a live code
- every **15 seconds** on `/home`, to notice an unpair
- once whenever the app returns to the foreground

Never in the background, and never while another status call is running. If a create, redeem or unpair starts after a poll was sent, throw that poll's answer away. Every request, including reading the reply body, gives up after 15 seconds. A queued action must never run for a different signed-in user than the one who started it.

Why not realtime: the wait is short, polling recovers by itself after a dropped connection, it needs no readable tables, and it can be tested without a live Supabase. Look at realtime again when moods arrive.

An unpair takes effect on the server at once. The partner's open screen catches up within 15 seconds.

## 8. Tests

`npm test` runs both projects, with no Docker, network or Supabase. Test code is TypeScript and must pass typecheck and lint.

**Database** (`supabase/tests`, PGlite). `auth-stub.sql` creates roles `anon` and `authenticated`, schema `auth`, `auth.users (id, email, raw_user_meta_data)`, and `auth.uid()` reading `sub` from the `request.jwt.claims` setting. It must also copy Supabase's habit of granting everything in `public` to both roles by default, or missing revokes will go unnoticed:

```sql
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
```

Act as a user with `set role authenticated` and `set_config('request.jwt.claims', ...)`. To test expiry and the 15-minute window, change the timestamps as the owner.

Must cover:
- every error code from every function that can return it, and the exact success shape
- a code works once; a new code cancels the old; expiry; messy input such as ` k7m4 2rxh`
- the 5th wrong code is counted, the 6th try is blocked even with a correct code, and it lifts after 15 minutes
- both people see the pair; after an unpair neither does, the old row stays, and both can pair again
- a direct owner insert into `pairs` is refused for someone already paired, for a self-pair, and for a missing person
- `anon` and `authenticated` cannot select, insert, update or delete on any table; `anon` cannot run any function; neither can run anything in `private`
- no result contains an email
- odd names at sign up: missing, blank, too long

PGlite has one connection, so it cannot run two redeems at the same moment. Check that by hand against a real Postgres (`/usr/lib/postgresql/*/bin` in the build environment, run as the `postgres` user) and report the result. Two people on one code: exactly one succeeds. Two people on each other's codes: both end up in one pair, with no deadlock.

**App** (`src/**/*.test.ts(x)`, `jest-expo`, never inside `src/app`). Mock `@/lib/supabase`. Must cover each row of the navigation table, each error mapping, sign up with and without a session, polling start and stop, a stale poll being ignored, and code formatting. Import `renderRouter` from `expo-router/testing-library`; `render` and `renderRouter` are async.

## 9. Room for later slices

Nothing here is built yet. It only explains why the data has this shape.

- Anything shared (moods, pictures, goals, to-dos, nudges, notes, quotes, distance) gets a `pair_id` and the id of the person it belongs to.
- New tables, views and functions start closed: the first migration revokes default privileges. Views use `security_invoker`.
- Its RLS policy calls a `private` security-definer function that checks `pair_members` for the caller and that `pair_id` (the app has no grant on `pair_members`, so a plain policy would fail), so access ends the moment a pair does and pairs never see each other's data.
- Personal settings such as quiet hours hang off `profiles`.
- Before pictures: decide who owns shared items when someone leaves or deletes their account, clean up stored files, use private storage buckets, and move the saved session to encrypted storage.
- Old `pairs` rows stay so later slices can decide what happens to shared memories after an unpair.
