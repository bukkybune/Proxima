# Contract

Source of truth. The backend and mobile builders work from this file, [moods-and-pictures.md](moods-and-pictures.md), [goals.md](goals.md) and `src/types/`. If something is wrong or missing, raise it with the architect instead of working around it.

- **This file:** accounts, pairing, errors, navigation, screens, polling, file ownership.
- **[moods-and-pictures.md](moods-and-pictures.md):** the look, moods, pictures, storage, using the app before signing up, the encrypted session, and the tests for all of it.
- **[goals.md](goals.md):** lists, goals, to-dos, suggestions and proof pictures, and what happens when the app is newer than the database.
- **[memories.md](memories.md):** the scrapbook, deleting memories and their files.
- **[notes.md](notes.md):** notes, quotes and sealed notes.
- **[home-extras.md](home-extras.md):** the distance, the countdown and "you're both up".
- **[nudges.md](nudges.md):** nudges, notifications and the installed app.
- **[widget.md](widget.md):** the home screen widget.
- **[join.md](join.md):** email codes, deleting an account, the invite link, opening without internet.
- **[more.md](more.md):** the question of the day, the days together, doodles in notes.

**Built (slice 1, live):** sign up, sign in, sign out, create an invite code, enter a code, see both people, unpair.
**Built (slice 2, live):** the approved look, using the app as a guest, moods, pictures, the bottom bar, settings, the encrypted session.
**Built (slice 3, live):** goals and weekly to-dos.
**Built (slice 4, live):** lists of goals, to-dos without a goal, checking off goals, the paper look for forms.
**Built (slice 5, live):** Memories.
**Built (slice 6, live):** Notes.
**Now (slice 7):** the small things on Home.
**Not yet:** changing a name or an email address, cancelling a code without replacing it, and everything listed as left out in moods-and-pictures.md.

## 1. Who owns which files

| Owner | Files |
| --- | --- |
| Backend | everything under `supabase/` |
| Mobile | everything under `src/`, except `src/types/` |
| Architect | everything else: `src/types/`, `jest/`, `docs/`, `CLAUDE.md`, `README.md`, `package.json`, `package-lock.json`, `app.json`, `assets/`, `.env.example`, `.gitignore`, and the TypeScript, ESLint and Jest configs |

All packages both sides need are installed. Ask before adding one.

```
supabase/
  migrations/20261222000000_pairing.sql              slice 1. Already run: never edit it
  migrations/20261223000000_moods_and_pictures.sql   slice 2. Already run: never edit it
  migrations/20261224000000_goals.sql                slice 3. Already run: never edit it
  migrations/20261225000000_lists.sql                slice 4. Already run: never edit it
  migrations/20261226000000_memories.sql             slice 5. Already run: never edit it
  migrations/20261227000000_notes.sql                slice 6. Already run: never edit it
  migrations/20261228000000_sealed_times.sql         slice 6. Already run: never edit it
  migrations/20261229000000_home_extras.sql          slice 7
  migrations/20261230000000_nudges.sql               slice 8
  migrations/20270101000000_join.sql                 slice 10
  migrations/20270102000000_no_quiet_hours.sql      notifications at any hour
  migrations/20270103000000_more.sql                 slice 11
  tests/auth-stub.sql, tests/storage-stub.sql        stand-ins for Supabase
  tests/db.ts                                        test helper: openDb, runAs, and one call per function
  tests/*.test.ts
src/
  types/pairing.ts        status, results and all error messages (architect)
  types/sharing.ts        moods, pictures and limits (architect)
  types/goals.ts          goals, to-dos and suggestions (architect)
  types/memories.ts       the scrapbook's entries (architect)
  types/notes.ts          notes and envelopes (architect)
  types/home.ts           distance, countdown, both up (architect)
  data/cities.ts          the city list (architect)
  types/emoji.ts          the emoji rule and the six quick moods (architect)
  lib/supabase.ts         the client
  lib/secure-session.ts   encrypted storage for the session
  lib/pairing.ts          one wrapper per database function
  lib/errors.ts           maps Auth, storage and request errors to ErrorCode
  state/                  session, status, guest things, reduce motion
  components/             the look
  app/                    routes only, see section 7
```

The builders never edit the same file. The app's integration tests read `supabase/tests/db.ts` but do not change it. Mobile may add files in `src/` as needed.

## 2. Data model

This is slice 1. The tables for moods and pictures are in moods-and-pictures.md. The first migration starts with exactly this:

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

1. `private.handle_new_user()`, after insert on `auth.users`, for each row. Creates the profile from `raw_user_meta_data ->> 'display_name'`. Slice 2 replaces its body: take the first 4,000 characters, clean them with `private.clean_text` (see moods-and-pictures.md, section 1), cut to 40 characters and trim. If nothing visible is left, use `Friend`. It must never make sign up fail. Names saved before slice 2 keep the older, looser cleaning.
2. `private.sync_pair_members()`, after insert or update on `public.pairs`, for each row. Deletes `pair_members` rows for `new.id`. If `new.ended_at` is null, inserts one row each for `new.user_a` and `new.user_b`.

## 3. Who can read and write

RLS is on for every table, with **no policies**, and all grants to `anon` and `authenticated` are revoked. The app reads and writes only through the functions in section 4 and in moods-and-pictures.md, plus the files storage policies allow. Do not use `force row level security`: the functions run as the table owner.

| Table | App can read directly | App can write directly | What a function reveals |
| --- | --- | --- | --- |
| `profiles` | nobody | nobody | your own display name, and your current partner's |
| `pairs` | nobody | nobody | when your active pair started |
| `pair_members` | nobody | nobody | nothing |
| `invite_codes` | nobody | nobody | your own live code and its expiry |
| `redeem_attempts` | nobody | nobody | nothing |

No function returns an email or a user id. Emails exist only in `auth.users`.

## 4. Functions

The four pairing functions are in `public`, `security definer`, `set search_path = ''`, and identify the caller only with `auth.uid()`. Execute is revoked from `public`, `anon` and `authenticated`, then granted to `authenticated`. Execute on everything in `private` is revoked from all three.

| Function | Volatility | Possible errors |
| --- | --- | --- |
| `get_my_status()` | stable | `not_signed_in` |
| `create_invite()` | volatile | `not_signed_in`, `already_paired` |
| `redeem_invite(p_code text)` | volatile | `not_signed_in`, `already_paired`, `invalid_code_format`, `code_not_found`, `code_expired`, `own_code`, `too_many_attempts` |
| `unpair()` | volatile | `not_signed_in`, `not_paired` |

Each returns `jsonb` in one shape, `PairingResult`. On success `data` is the caller's full, fresh status. Slice 2 adds `mood` and `picture` to both people and `has_history` to `me`: see moods-and-pictures.md. The rest is:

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
| `emoji_invalid` | Pick one emoji. |
| `words_too_long` | Use up to 40 characters. |
| `daily_limit` | That's a lot for one day. Try again later. |
| `storage_full` | You've used all your space for pictures. |
| `picture_not_uploaded` | The picture didn't send. Try again. |
| `gone` | That isn't here any more. |
| `changed` | That just changed. Take another look. |
| `text_missing` | Write a few words first. |
| `text_too_long` | Use up to 60 characters. |
| `too_many_lists` | You can have 10 lists. |
| `list_not_empty` | Move or remove its goals first. |
| `too_many_goals` | A list can hold 10 goals. |
| `too_many_todos` | That's enough to-dos for now. Finish or remove one first. |
| `too_many_suggestions` | Wait for an answer to your other ideas first. |
| `note_too_long` | Use up to 160 characters. |
| `day_invalid` | Pick a day from today, up to a year ahead. |
| `time_passed` | That time has passed. Pick a later one. |
| `too_many_sealed` | You have 3 sealed notes waiting. Let one open first. |
| `place_invalid` | That place can't be used. Pick another one. |
| `place_limit` | Your place changed a lot today. Try again tomorrow. |
| `countdown_too_long` | Use up to 24 characters. |
| `nudge_limit` | You just sent one. Try again in a bit. |
| `phone_not_saved` | Couldn't turn on notifications. Try again. |
| `password_needed` | Type your password again. |
| `answer_too_long` | Use up to 80 characters. |
| `question_over` | There is a new question now. |
| `day_not_past` | Pick a day up to today. |
| `doodle_invalid` | That doodle didn't work. Try a simpler one. |
| `invalid_credentials` | Wrong email or password. |
| `email_not_confirmed` | Confirm your email first, with the code we sent you. |
| `email_taken` | That email already has an account. Sign in instead. |
| `email_invalid` | Enter a valid email address. |
| `email_not_allowed` | We can't send email to that address. Use a different one. |
| `weak_password` | Choose a stronger password with at least 8 characters. |
| `name_invalid` | Enter a name up to 40 characters long. |
| `rate_limited` | Too many tries. Wait a few minutes and try again. |
| `camera_not_allowed` | Proxima can't use the camera. Turn it on in your phone's settings. |
| `picture_unreadable` | That picture can't be opened. Choose a different one. |
| `location_not_allowed` | Proxima can't use your location. Turn it on in your phone's settings, or pick a city. |
| `location_unavailable` | Can't find where you are right now. Try again, or pick a city. |
| `notifications_not_allowed` | Notifications are off in your phone's settings. |
| `notifications_unavailable` | Notifications only work in the installed app. |
| `email_code_wrong` | That code doesn't work. Check it, or get a new one. |
| `password_wrong` | That's not your password. |
| `update_database` | The app is newer than the database. Run the latest SQL file in Supabase. |
| `not_ready` | Proxima is being updated. Try again in a little while. |
| `network` | Can't connect. Check your internet and try again. |
| `unexpected` | Something went wrong. Please try again. |

The first 36 come from the database. The app produces the rest:

| Source | Becomes |
| --- | --- |
| Auth `invalid_credentials` | `invalid_credentials` |
| Auth `email_not_confirmed` | `email_not_confirmed` |
| Auth `user_already_exists`, `email_exists` | `email_taken` |
| Auth `email_address_invalid`, `validation_failed`; or the form's email has no `@` | `email_invalid` |
| Auth `email_address_not_authorized` | `email_not_allowed` |
| Auth `weak_password`; or a sign-up password under 8 characters | `weak_password` |
| Name with no visible character (the list in moods-and-pictures.md, section 6), or over 40 characters after trimming | `name_invalid` |
| Auth `over_request_rate_limit`, `over_email_send_rate_limit` | `rate_limited` |
| Camera permission refused | `camera_not_allowed` |
| A picture that cannot be read or shrunk | `picture_unreadable` |
| Location refused after a tap | `location_not_allowed` |
| Location allowed, but none found in 15 seconds | `location_unavailable` |
| Picture upload: never got through | `network` |
| Picture upload: refused because the token expired | refresh the session and retry once |
| Auth or function call with status 0 (request never got through) | `network` |
| Function call with HTTP status 401 | refresh the session and retry once. Still 401: `not_signed_in`. The refresh itself could not get through: `network` |
| A status whose `level` is missing or too low, a function that does not exist (HTTP 404), or an `ok: true` answer in the wrong shape | `update_database` in development, otherwise `not_ready`. See goals.md, section 4. |
| Anything else, including an unknown error code | `unexpected` |

What the app does beyond showing the message:

- `already_paired` or `not_paired`: refresh the status, which puts the user in the right state. This also covers a request that worked but whose reply was lost.
- `not_signed_in` from a function: sign out on this device, go to `/sign-in` and show the message there. A sign-out someone chose goes to `/sign-in` too, without a message.
- `gone` or `changed`: load the goals again.
- `network` after a create, redeem, unpair, mood, finished picture or goal change: refresh the status, because the request may have worked.

## 7. App

### Client (`src/lib/supabase.ts`)

`createClient` with the storage in `src/lib/secure-session.ts`, `persistSession: true`, `autoRefreshToken: true`, `detectSessionInUrl: false`. Call `startAutoRefresh` when the app is in the foreground and `stopAutoRefresh` when it is not. Also export `isConfigured`: false if either `EXPO_PUBLIC_` value is missing. In that case give `createClient` dummy values so it does not throw, and have the root layout show only "Add your Supabase details to .env, then restart."

### Wrappers (`src/lib/pairing.ts`)

`getMyStatus()`, `createInvite()`, `redeemInvite(code: string)`, `unpair()`, `setMood(clientId, emoji, words)`, `startPicture()`, `finishPicture(path, caption)`. Each calls `supabase.rpc(...)` and returns `Promise<{ ok: true; data: PairingStatus } | { ok: false; error: ErrorCode }>`, or `{ path }` as `data` for `startPicture`. The status's `level` is checked first. They never throw. `redeemInvite` sends `{ p_code: code }`.

### Navigation states

A guest starts on Sign in, with no way back from it: Android's Back closes the app. "Continue as guest" goes to Home. Nobody is stopped at a pairing screen: signed in, everyone lives on Home. Bukky decided this on December 23, 2026.

| State | When | Routes allowed | Lands on |
| --- | --- | --- | --- |
| Not configured | `isConfigured` is false | none | setup message |
| Loading | fonts or saved session not read yet, or signed in with no status yet | none | the splash screen; "Loading" only after it is gone |
| Load failed | the same as below, and nothing is kept on the phone: see join.md, section 5 | none | message, Try again, Sign out |
| Guest | no session | everyone's, `/sign-up`, `/sign-in`, `/check-email`, `/forgot-password` | `/sign-in`, on top of `/home` |
| Solo | session, `pair` is null | everyone's, `/settings`, the goal screens, `/memory`, `/pair`, `/enter-code` | `/home` |
| Paired | session, `pair` is set | everyone's, `/settings`, the goal screens, `/memory`, `/write-note`, `/distance`, `/countdown`, `/picture/them` | `/home` |

**The splash screen** stays up at launch until fonts are ready and the first answer is in: no session (and Sign in is showing), the first status, or a failure. It never stays longer than 5 seconds. "Loading" is for a wait past that, and for signing in later.

**Everyone's:** the tabs `/home`, `/goals`, `/memories` and `/notes`, plus `/picture/me`, `/mood` and `/new-picture`. The tabs are a route group with a custom bottom bar; the other routes sit on top of them and have no bar.

**The goal screens:** `/goals/list`, `/goals/goal`, `/edit-list`, `/edit-goal`, `/edit-todo`, `/did-it` and `/todo`. See goals.md.

Keep the `Stack.Protected` guards and the unguarded `index.tsx`. A route that stops being allowed goes to `/home`, with these exceptions:

| Change | Goes to |
| --- | --- |
| Guest signs up or in, and turns out solo | `/home`. Only after tapping Invite: `/pair`. Only after "I have a code": `/enter-code`. Back from either is `/home`. |
| Guest signs up or in, and turns out paired | `/home` |
| Signed out by the server | First close every open screen, down to `/home`. Then open `/sign-in` with the message. Nothing of the last person is behind it. |

What they tapped is remembered in memory only, and tapping "Sign in" on Home forgets it. Opening the app with a saved session always lands on `/home`, never on `/pair`.

After the first load, a failed refresh keeps the last status on screen. Clear the status whenever the signed-in user changes. When someone becomes paired, announce "You're paired with {partner}."

### Screens

The look is in moods-and-pictures.md, section 7. Disable a button while its request runs. Show errors as text on the screen. Labels in quotes are exact.

| Route | Contents |
| --- | --- |
| `/home` | See moods-and-pictures.md, and goals.md for the light panel. Hearts open `/picture/me` and `/picture/them`; an own heart with no picture opens `/new-picture` instead. A person's own name, words and mood badge open `/mood`. "Invite" goes to `/pair`, or `/sign-up` for a guest. A guest has "Sign in" where the gear is. The gear ("Settings") goes to `/settings`. |
| `/goals` and the goal screens | See goals.md, section 6. |
| `/memories`, `/memory` | See memories.md, section 5. |
| `/notes`, `/write-note` | See notes.md, section 5. |
| `/distance`, `/countdown` | See home-extras.md, section 7. Settings has a button to each while paired. |
| `/mood` | "How are you?". "Any emoji", the six quick ones, "A few words", "Save", then back. |
| `/picture/me` | Own picture, caption, "You, {time ago}", button "New picture". |
| `/picture/them` | Their picture, mood and caption, "{partner}, {time ago}", button "Send a picture back". With no picture: "No picture yet" and "Send a picture". The buttons go to `/new-picture`. |
| `/new-picture` | An empty dashed heart, "Take a picture" and "Choose a picture". Then the picture in the heart, "Add a few words", and "Send" when paired or "Save" when not. The first two stay, to pick again. While it goes: "Sending". When done, `/home`. If it fails, stay here with everything kept. |
| `/settings` | "Settings". Paired: both names, "Paired since {local date}", "Unpair", "Sign out". Solo: own name, "Sign out". Unpair first asks "Unpair from {partner}? This happens right away for both of you. You each keep what you made. To pair again, you'll need a new code." with "Cancel" and "Unpair". |
| `/sign-up` | "Create an account". "Your name", "Email", "Password (at least 8 characters)", "Create account", links "I already have an account" and "I have a code". Reached from Invite, it first says "Create an account to invite someone." Tapping the last one shows "Create your account first, then enter the code." and remembers it. |
| `/sign-in` | "Sign in". Email, password, "Sign in", link "Create an account". When the app starts or after a sign-out it has no back button, and a link "Continue as guest" to `/home`. Opened from Home, it has a back button and not that link. Takes an optional `email` param to prefill. Under the `email_not_confirmed` message, a "Send it again" button. |
| `/check-email`, `/forgot-password`, `/delete-account` | See join.md, sections 1 and 2. |
| `/pair` | "Invite". With no code: "Create a code and send it to one person, or enter the code they sent you." and "Create a code". With one: "Send this code to one person.", the code as `XXXX-XXXX`, "Works until {local date and time}", "Share" (system share sheet, text: "Pair with me on Proxima, an app for two people to stay close. Create an account, tap Invite, then \"I have a code\", and enter XXXX-XXXX. It stops working in {n} hours." Hours left are worked out when sharing, rounded down; under one, "in less than an hour". An install link goes in once there is one), "Make a new code", which first asks "Make a new code? The old one will stop working." with "Cancel" and "Make new code". Show and announce "Your code is ready." after creating, and "Your code expired. Create a new one." when it runs out on screen. Always: "I have a code". Sign out is in settings now. |
| `/enter-code` | "Enter a code". One field, "Pair", and back. No autocorrect; capitals on. Pasting a whole invite message works: use the `XXXX-XXXX` code found in it. |

The shared invite text works from the first screen. Codes in the old wording still work.

Time ago: "just now" under a minute or in the future, "{n} min ago", "{n} hr ago" under a day, then the local date. A screen reader hears a heart as "Your picture" or "{partner}'s picture", with the mood and words after it.

### Auth and email confirmation

- **Sign up:** trim the name and email, then `signUp({ email, password, options: { data: { display_name } } })`.
- **Confirmation off:** `signUp` returns a session, and the user goes on as in the table above.
- **Confirmation on:** there is no session. Go to `/check-email`, where they type the code from the email. See join.md, section 1.
- With confirmation on, signing up with an email that already has an account looks like a success. Supabase does this so nobody can test who has an account. Do not work around it.
- **Sign out:** `signOut({ scope: 'local' })`, so it works offline and leaves other devices signed in. It **always ends the session on this phone**. If it returns an error or throws, also when secure storage throws, remove the saved session from AsyncStorage directly, drop it from memory. Every open screen closes down to Home, with `/sign-in` on top. The person must not be signed in again at the next launch.

Supabase settings: for private testing, turn off "Confirm email". Before anyone else uses the app, turn it on with your own email sender, because Supabase's built-in one is only for testing. Also set the Site URL to a real page, since that is where the link lands.

### Learning that the partner redeemed the code: polling

The app calls `get_my_status()`:

| State | How often |
| --- | --- |
| Paired, any screen | every **15 seconds** |
| Solo with a live code, on `/pair` or `/enter-code` | every **3 seconds** |
| Solo with a live code, any other screen | every **15 seconds** |
| Signed in, with something unresolved | every **15 seconds**, also when solo |
| Solo with no code and nothing unresolved, or guest | no polling |

**Unresolved** means one of these, and the extra polling stops as soon as none is left:

- the first load failed
- a save got no reply, so it may or may not have worked
- the person's own picture is in the status but not on the phone. One that failed the JPEG check does not count: it is not tried again until a restart.
- something made before signing up is still waiting to be sent after `network`
- a reload of the goals failed

Also once whenever the app returns to the foreground, or Home or Goals gets focus. One timer near the root does this, not one per screen. New moods and pictures arrive the same way. For goals and notes the status only says that they changed: see goals.md, section 5, and notes.md, section 4.

Never in the background, and never while another status call is running. If a create, redeem, unpair, mood or `finish_picture` starts after a poll was sent, throw that poll's answer away. `start_picture` and the upload do not block polling. Every request, including reading the reply body, gives up after 15 seconds, or 60 for storage, downloads included. A queued action must never run for a different signed-in user than the one who started it.

Why not realtime: the wait is short, polling recovers by itself after a dropped connection, it needs no readable tables, and it can be tested without a live Supabase. A mood that arrives within 15 seconds is soon enough while the app is open. Notifications cover the time when it is closed.

An unpair takes effect on the server at once. The other person's open screen catches up within 15 seconds.

## 8. Tests

These are for accounts and pairing. The rest are in moods-and-pictures.md, section 9.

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

**App** (`src/**/*.test.ts(x)`, `jest-expo`, never inside `src/app`). Mock `@/lib/supabase`, which `src/test/fake-supabase.ts` stands in for. Must cover each row of the navigation table, each error mapping, sign up with and without a session, polling start and stop, a stale poll being ignored, and code formatting. Import `renderRouter` from `expo-router/testing-library`; `render` and `renderRouter` are async.

## 9. Room for later slices

Nothing here is built yet. It only explains why the data has this shape.

- Anything shared gets a `pair_id` and the id of the person it belongs to. Follow `moods`: no foreign key on `pair_id`, or deleting an account can expose or delete the wrong things.
- New tables, views and functions start closed: the first migration revokes default privileges. Views use `security_invoker`.
- The app reaches shared data through functions that check `pair_members`, so access ends the moment a pair does.
- Old `pairs` rows stay so later slices can decide what happens to shared memories after an unpair.
