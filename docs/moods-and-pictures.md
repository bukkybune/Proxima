# Contract: look, moods and pictures

Second slice. It builds on [contract.md](contract.md), which still covers accounts, pairing, errors, navigation, screens and polling. Types: `src/types/sharing.ts` and `src/types/emoji.ts`. If something here is wrong or missing, raise it with the architect.

**Not in this slice, with nothing fake in its place:** distance, goals, to-dos, nudges, countdowns, the "both up" sign, widget, notifications, a list of memories, deleting a mood or picture, changing a name.

## 1. Data model

One new migration, `supabase/migrations/20261223000000_moods_and_pictures.sql`. Never edit the first one: it has been run. The new file must work when pasted whole into the Supabase SQL Editor, so no `begin`/`commit`, no `psql` commands and no extensions.

```sql
create table public.moods (
  seq bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  client_id uuid not null,
  pair_id uuid,
  emoji text not null check (char_length(emoji) between 1 and 32),
  words text check (words = btrim(words) and char_length(words) between 1 and 40),
  created_at timestamptz not null default now(),
  unique (user_id, client_id)
);
create index moods_user_id_seq_idx on public.moods (user_id, seq desc);

create table public.pictures (
  seq bigint generated always as identity primary key,
  id uuid not null unique,
  user_id uuid not null references public.profiles (id) on delete cascade,
  pair_id uuid,
  caption text check (caption = btrim(caption) and char_length(caption) between 1 and 40),
  size_bytes bigint not null,
  created_at timestamptz not null default now()
);
create index pictures_user_id_seq_idx on public.pictures (user_id, seq desc);

-- The one picture each person may be uploading right now.
create table public.picture_uploads (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  picture_id uuid not null unique default gen_random_uuid(),
  pair_id uuid
);
```

RLS on, no policies, all grants revoked from `public`, `anon` and `authenticated`, as for every other table.

**`pair_id` is the whole privacy rule.** It holds the pair the thing was made in. Null means made while solo and never shown to anyone.

- It has **no foreign key, on purpose**. Deleting an account deletes its pairs. `on delete set null` would make the survivor's old things look solo, and show them to the next person. `cascade` would delete the survivor's own things.
- **When a pair starts**, each person's newest mood and newest picture get the new `pair_id`, if it is still null. A trigger does this: `private.share_current()`, after insert on `public.pairs`, for each row. Older solo ones stay null for good.
- So the other person may see one thing only: the newest row, if its `pair_id` is the current pair. No dates are compared. Pairing again, even with the same person, starts clean.
- "Newest" is always the highest `seq`, never `created_at`.

After an unpair, each person sees their own newest mood and picture again, whichever pair they were made in. In a new pair, a heart starts empty for both people unless something was made since the last pair ended.

### Private helpers

All `set search_path = ''`, with execute revoked from `public`, `anon` and `authenticated` except where noted.

| Function | Does |
| --- | --- |
| `is_emoji(p text)` | The rule in `src/types/emoji.ts`, below. Null gives false. |
| `clean_text(p text)` | The same cleaning as names in `private.handle_new_user()`. Blank or null gives null. It does **not** cut long text. |
| `share_current()` | The trigger above. `security definer`. |
| `can_read_picture(p_name text)` | For the storage policy. `stable security definer`. Execute granted to `authenticated`. |
| `can_write_picture(p_name text)` | Same. |
| `status_of(p_user uuid)` | Replaced with `create or replace` to add the fields in section 2. |

`authenticated` gets execute on the two policy functions but still no usage on schema `private`. That is enough for a policy to run them, and a direct call still fails. Tested in PGlite.

### One emoji

This regular expression accepted 2,109 of the 2,114 standard emoji and combinations tried. The five refused are bare skin-tone swatches, on purpose. Keep it in step with `src/types/emoji.ts`.

```sql
create function private.is_emoji(p text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(char_length(p) <= 32 and p ~ (
    '^(?:[\U0001F1E6-\U0001F1FF]{2}|[0-9#*]\uFE0F?\u20E3|'
    || part.source || '(?:\u200D' || part.source || '){0,3})$'), false)
  from (select
    '[\u00A9\u00AE\u203C\u2049\u2122\u2139\u2194-\u2199\u21A9\u21AA\u231A-\u23FF\u24C2'
    '\u25AA-\u25FE\u2600-\u27BF\u2934\u2935\u2B05-\u2B55\u3030\u303D\u3297\u3299'
    '\U0001F004\U0001F0CF\U0001F170-\U0001F19A\U0001F201-\U0001F3FA\U0001F400-\U0001FAFF]'
    '(?:\uFE0F|[\U0001F3FB-\U0001F3FF])?'
    '(?:[\U000E0020-\U000E007E]{1,6}\U000E007F)?' as source) part;
$$;
```

## 2. Functions

Three new ones, set up exactly like the first four: in `public`, `security definer`, `set search_path = ''`, `volatile`, caller only from `auth.uid()`, execute only for `authenticated`. Expected failures are returned, never raised.

| Function | Returns | Possible errors |
| --- | --- | --- |
| `set_mood(p_client_id uuid, p_emoji text, p_words text)` | `PairingResult` | `not_signed_in`, `emoji_invalid`, `words_too_long`, `daily_limit` |
| `start_picture()` | `StartPictureResult` | `not_signed_in`, `daily_limit`, `storage_full` |
| `finish_picture(p_path text, p_caption text)` | `PairingResult` | `not_signed_in`, `words_too_long`, `picture_not_uploaded` |

Every function that returns the status, old and new, now returns this:

```json
{ "ok": true,
  "data": {
    "me": {
      "display_name": "Ada",
      "mood": { "emoji": "🔥", "words": "job hunting", "set_at": "2026-12-23T16:00:00+00:00" },
      "picture": null,
      "has_history": true },
    "pair": {
      "paired_at": "2026-12-22T16:00:00+00:00",
      "partner": {
        "display_name": "Tolu",
        "mood": { "emoji": "😴", "words": null, "set_at": "2026-12-23T15:10:00+00:00" },
        "picture": { "path": "3f0c….jpg", "caption": "second coffee", "sent_at": "2026-12-23T15:12:00+00:00" } } },
    "invite": null } }
```
```json
{ "ok": true, "data": { "path": "3f0c….jpg" } }
```

- `mood`, `picture`, `words` and `caption` are always present and may be null.
- `me.mood` and `me.picture`: while paired, the newest one **only if it belongs to this pair**, so people always see what the other person sees. While solo, the newest one of all.
- `partner.mood` and `partner.picture`: the newest one, only if it belongs to this pair.
- `has_history`: true if the account has any row in `moods` or `pictures`.
- `path` is `{picture id}.jpg`. Still no email or user id anywhere.

The app from slice 1 ignores the extra fields, so **run the migration before updating the app**. The new app does not work without it.

### `set_mood`

1. Lock the caller's profile `for no key update`. No row: `not_signed_in`.
2. A row with this caller and `p_client_id` exists: return the status. This makes a retry safe.
3. Not `is_emoji`: `emoji_invalid`.
4. Clean the words. More than 40 characters left: `words_too_long`.
5. 200 or more moods in the last 24 hours: `daily_limit`.
6. Insert, with the caller's current `pair_id` or null. A null `p_client_id` gets a random one.
7. Return the status.

### `start_picture`

1. Lock the profile as above. No row: `not_signed_in`.
2. 30 or more rows in `pictures` in the last 24 hours: `daily_limit`.
3. The caller's `size_bytes` added up, plus 1,048,576, is over 250 MB (262,144,000): `storage_full`.
4. Upsert `picture_uploads` on `user_id`. **Keep the existing `picture_id`** if there is a row, and set `pair_id` to the current pair or null.
5. Return the path.

Each person has one upload slot, and an unfinished file is overwritten by the next picture. So abandoned uploads never pile up: one file of at most 1 MB per person.

### `finish_picture`

1. Lock the profile as above. No row: `not_signed_in`.
2. A row in `pictures` with this path and this caller: return the status. This makes a retry safe.
3. Clean the caption. More than 40 characters left: `words_too_long`.
4. The path is not the caller's upload slot, or `storage.objects` has no such file in bucket `pictures`: `picture_not_uploaded`. A null or odd path must end here too, not raise.
5. Insert into `pictures`. `pair_id` is the slot's, or if that is null, the current pair's. So a picture started for one person never reaches the next one. `size_bytes` is `metadata ->> 'size'` of the stored file, or 1,048,576 if missing.
6. Delete the slot and return the status.

The profile lock keeps these three in order with each other and with pairing, which locks the same rows.

## 3. Picture storage

Bucket `pictures`: private, `file_size_limit` 1048576, `allowed_mime_types` `{image/jpeg}`. Create it with `insert into storage.buckets … on conflict (id) do update`, setting `public = false` and both limits. Files sit at the top level, with no folders.

```sql
create policy "Read own pictures and the one being shown" on storage.objects
  for select to authenticated
  using (bucket_id = 'pictures' and private.can_read_picture(name));
create policy "Upload the picture you started" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'pictures' and private.can_write_picture(name));
create policy "Replace the picture you started" on storage.objects
  for update to authenticated
  using (bucket_id = 'pictures' and private.can_write_picture(name))
  with check (bucket_id = 'pictures' and private.can_write_picture(name));
```

- `can_write_picture`: the name is the caller's slot in `picture_uploads`. Once a picture is finished, nobody can change it.
- `can_read_picture`: the caller's own finished or started picture, or the one picture the other person is showing right now. Check the name's shape before casting to uuid, so an odd name gives false, not an error.
- There is no delete policy. Every picture is kept.
- `storage` belongs to Supabase. Only insert the bucket and create policies: no `alter table`, triggers, indexes, functions or deletes there.

**Reading uses signed URLs that last 60 seconds.** Do not use `download()` or the `/authenticated/` address: Supabase's cache can go on answering those until the person's token expires, up to an hour after an unpair.

What an unpair cuts off, and when:

| | After an unpair |
| --- | --- |
| New signed URLs | refused at once |
| A signed URL already made by our app | works for up to 60 seconds |
| The copy on the other phone | deleted when that phone hears of the unpair: within 15 seconds if open, otherwise when next opened, before anything is shown |

Someone who changes the app could save a picture, or sign a longer URL, while they are allowed to see it. That cannot be prevented, and it only reaches pictures they had already been shown.

Deleting an account in the Supabase dashboard leaves its files behind, unreadable by anyone. Remove them by hand in the Storage page for now.

## 4. Picture pipeline (app)

1. **Pick.** `launchCameraAsync` after `requestCameraPermissionsAsync`; refused gives `camera_not_allowed`. `launchImageLibraryAsync` needs no permission. Both with `mediaTypes: ['images']`, `quality: 1`, `exif: false`, no editing. Cancelled: nothing happens.
2. **Shrink.** `expo-image-manipulator`: longest side at most 1080 (never enlarge), JPEG at 0.7. Over 1,048,576 bytes: again at 1080 and 0.5, then 720 and 0.5. Any failure here: `picture_unreadable`.
3. **Strip.** Read the bytes and drop every APP1 and APP3 to APP15 segment and every comment, which covers EXIF, location and XMP. Keep APP0 and APP2 (the color profile). The manipulator turns the picture upright and drops the location already; this step proves it and is tested. Bytes that are not a JPEG: `picture_unreadable`.
4. **Upload.** `start_picture`, then `supabase.storage.from('pictures').upload(path, bytes, { contentType: 'image/jpeg', upsert: true, cacheControl: '0' })`. Pass the `Uint8Array`: `Blob` and `FormData` do not work in React Native. `/storage/v1/` requests get 60 seconds, not 15.
5. **Finish.** `finish_picture(path, caption)`. Only this step shows the picture to anyone. If the person left the screen before it, do not call it.
6. **Tidy.** Delete the picker's and the manipulator's temporary files, whatever happened. The picker's copy still has the location in it.

A failed upload maps to `network` if it never got through, otherwise `unexpected`.

**Showing.** For each `path` in the status not yet on the phone: `createSignedUrl(path, 60)`, then `File.downloadFileAsync` to a temporary name in `Paths.cache`, then move it to `pictures/{user id}/{path}`. A path never changes content, so a file is downloaded once. If any step fails, show the heart without a picture and try again at the next status. After **every** status, delete each file there that the status does not name. On sign-out, delete the folder. After sending, put the uploaded bytes there under the new path, so it need not be downloaded.

Files are drawn from `file://` in `react-native-svg`: `<Image preserveAspectRatio="xMidYMid slice" clipPath="url(#…)">`. Give each `ClipPath` its own id.

## 5. Before an account, and moving into one

A guest's things live only on the phone: one AsyncStorage entry, `proxima.guest.v1`, and one JPEG in `Paths.document/guest/`. Pictures go through steps 1 to 3 first.

```ts
{ owner: string | null,
  mood: { clientId: string; emoji: string; words: string | null; setAt: string } | null,
  picture: { file: string; caption: string | null; takenAt: string; uploadedPath: string | null } | null }
```

`file` is only a file name: iPhones move the app's folder when it updates. An entry that cannot be read counts as empty.

When someone is signed in and the first status has arrived:

1. Nothing saved: done.
2. `owner` is null: if `me.has_history`, **the account wins**: delete everything saved, both mood and picture. Otherwise save `owner` as this user id, before sending anything.
3. `owner` is someone else: delete everything saved.
4. `owner` is this person: send the mood with its `clientId`, then clear it.
5. Then the picture. If `uploadedPath` is set, call `finish_picture` first. Otherwise, or after `picture_not_uploaded`: start, upload, save `uploadedPath`, finish. Then clear it and delete the file.

So the question "does the account already have something" is asked once, and an interrupted move continues where it stopped, even after the app is closed.

- **Until something is sent**, the person's own heart shows it from the phone, with no message.
- **`network`:** try again every 30 seconds while the app is open, and on return to the foreground. **Any other failure:** try again at the next launch. **`emoji_invalid`, `words_too_long`, or a missing file:** drop that item.
- **Choosing something new** drops the unsent item of the same kind first, so an old one never lands on top. Check that the item is still the same just before `finish_picture`.
- **Email confirmation on:** there is no session yet, so everything waits, unowned, until the person signs in.
- **Any sign-out**, chosen or not, deletes everything saved here. The guest Home after it is empty.

## 6. Moods (app)

- A tap on a quick mood keeps the current words and changes the emoji. Tapping the current one does nothing.
- It shows at once. If it fails, put the last status back and show the error.
- Moods wait their turn in the same queue as create, redeem and unpair. If several are waiting, send only the last.
- Compare emoji with `\uFE0F` removed, since keyboards differ.
- The emoji field on `/mood` keeps only the last emoji in whatever was typed or pasted: match all with `EMOJI_SOURCE` and flags `gu`. With none, keep what was there.
- Count words with `[...text].length`. Do not use `maxLength`: it counts an emoji as two or more. Too long: `words_too_long` on saving.

## 7. The look

The approved boards are `/home/claude/design/*.dc.html`: coordinates, colors, SVG paths and animations are exact there. Follow `HomeFun` and `PictureFun`. `OnionSolo` gives only the idea and words of the empty heart.

| Token | Value | For |
| --- | --- | --- |
| onion | `#9C5575` | main background |
| patchLight, patchDark | `#A55D7D`, `#904C6B` | background shapes |
| ink | `#4A1F36` | text, main button |
| inkSoft | `#74465C` | second line of text |
| pink | `#F6C9D6` | pen lines, soft button, chosen tab |
| page | `#FDF1F4` | light background |

`MemoriesFun` also uses `#F6CFDA` and `#FBE3EA` for its page. No other colors. One look in light and dark mode: `app.json` now says `light`.

**Fonts** are in the app: `PatrickHand_400Regular` for titles and personal words, `Figtree_400Regular`, `500Medium`, `600SemiBold` and `700Bold` for the rest. Import each weight from its own path (`@expo-google-fonts/figtree/600SemiBold`), or every weight is bundled. Choose the weight by family name, never `fontWeight`. Keep the splash screen until fonts are ready; if they fail to load, carry on without them.

**Fitting real phones.** Boards are 390 wide. Scale the drawn part by `width / 390` and move it down by the top inset. If a screen is too short, it scrolls behind a fixed bottom bar. Nothing you can tap is under 44 by 44. Text placed by coordinates uses `maxFontSizeMultiplier` 1.3; all other text grows freely. Long names shrink, then end in "…".

**React Native differences.** `border-radius: a / b` does not exist: draw those blobs as SVG. Give emoji text a `lineHeight` of at least 1.2 times its size, or Android cuts it off.

### Home

As `HomeFun`, with these changes:

- **Left out:** `2.4 mi`, the to-do row and the goals row. The dashed line stays.
- **The light panel** keeps its wave and holds one row, in the to-do row's place and style: "How are you?" / "Any emoji and a few words", button "Write", to `/mood`. Errors from a quick mood show under it.
- **Own heart with no picture:** white frame, pink inside, "Add a picture" in Patrick Hand. **The other person's:** the same, saying "No picture yet".
- **No mood:** no badge. **No words:** just the name. The person's own words take up to 3 lines, the other person's 4.
- **Not paired:** the second heart is dashed (white, 2.6 wide, dash 7 7, white fill at 0.1), at the design's place and tilt, with a white "Invite" button inside, 92 by 46. Below: "Your person" / "whenever you like". The title is "Hi {name}", or "Hi there" for a guest. A guest has no gear.

### Motion

| What | How |
| --- | --- |
| Hearts, on Home and Picture | `beat`: 4 s, forever. The second starts 0.5 s later. |
| Dashed line | `flow`: the dash moves 34 every 2.6 s, evenly. |
| A mood badge that changes, either person's | `pop`: 0.4 s |
| Own mood tapped while paired | `fly`: 1.1 s along `M44 116C170 60 372 150 356 300`, worked out with the cubic curve formula. Hidden from screen readers. |
| A tab pressed | `wig` on its icon: 0.5 s |
| A button pressed | scale 0.92 |

With reduce motion on, all of it is still, and the badge just changes. Read the setting with `AccessibilityInfo` and follow `reduceMotionChanged`: Reanimated's `useReducedMotion` only reads it once at launch. Stop the endless ones when the screen is not showing.

### Everything else

- **Goals, Memories, Notes:** the approved background, title and underline, then one line: "Goals aren't here yet.", "Memories aren't here yet.", "Notes aren't here yet." No plus button, tabs or cards.
- **Picture:** as `PictureFun`, without the nudges.
- **Screens with no board** (sign up, sign in, check email, invite, enter code, mood, settings): the `GoalsFun` header with a back button and the title, on the page color. Main button as "Send a picture back", second button as the pink ones, links underlined. Fields: white, 1.5 wide onion border, label above.

## 8. Encrypted session (app)

Supabase's session is too long for SecureStore on some iPhones, so only a key goes there.

- `src/lib/secure-session.ts` is the `storage` option of `createClient`: `getItem`, `setItem`, `removeItem`.
- The key: one AES-256 key from `AESEncryptionKey.generate()`, in SecureStore as `proxima.session-key` (base64) with `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`. Make it once, even if two calls ask together.
- The session: `v1.` + the base64 of the AES-GCM result, in AsyncStorage under the name Supabase already uses.
- **Nobody is signed out by the update.** A saved value starting with `{` is an old plain one: return it, and save it back encrypted. If saving fails, still return it.
- **SecureStore throws:** let it throw, so the app shows "Try again" and does not sign the person out.
- **The key is gone, or the value will not open:** remove the value and return null, which signs the person out.
- Never log a session or a key.

## 9. Tests

`jest/setup-app.js` gives every app test working stand-ins: files in memory, SecureStore, real AES, a picker that returns one picture, and a manipulator whose JPEG **still has EXIF in it**. `jest/resolver.js` makes Reanimated load. Change what a mock returns inside a test; ask the architect to change the shared ones.

### Database

`supabase/tests/storage-stub.sql` stands in for Supabase Storage. `openDb()` loads `auth-stub.sql`, `storage-stub.sql`, then the migrations. The app's integration tests use `openDb` and `runAs`, so keep those two as they are.

```sql
create schema storage;
create table storage.buckets (
  id text primary key, name text not null unique, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id), name text,
  owner_id text, metadata jsonb, created_at timestamptz default now(),
  unique (bucket_id, name)
);
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated;
grant all on storage.buckets, storage.objects to anon, authenticated;
```

Test the policies by acting as a user and running `select`, `insert … on conflict (bucket_id, name) do update`, `update` and `delete` on `storage.objects`. An upload with `upsert` needs all three policies, and the `on conflict` form checks that.

Must cover:
- every error from every new function, the exact success shapes, and that no result has an email or user id
- every case in `src/types/emoji-cases.ts` against `private.is_emoji`
- words and captions: cleaned, blank becomes null, 40 passes, 41 fails, an emoji counts as Postgres counts it
- a repeated `set_mood` and `finish_picture` change nothing
- both limits and the space limit, by changing rows as the owner
- `start_picture` twice gives the same path; after a finish, a new one
- **who sees what**, for moods, pictures and files: solo, paired, after an unpair, paired with someone new, paired again with the same person, and a third person throughout
- the newest solo one is shown on pairing, an older solo one never is
- things from an old pair stay hidden after **the old partner's account is deleted** and a new pair starts
- a picture started in one pair and finished in the next stays hidden from the new person
- files: no overwriting after finish, no name but the slot, no delete, nothing for `anon`, odd names give no error
- the bucket is private with both limits, and running its insert twice works
- the new tables join the privacy checks in `schema.test.ts`; there are now seven public functions; exactly two private functions can be executed by `authenticated`, and calling them directly still fails

### App

Must cover:
- each row of the navigation table, that no code is asked for first, and that back from `/pair` is Home
- section 5: a new account, an account that wins, a failure at each step then a restart, a lost reply, a new choice in the middle, another person signing in, sign-out
- the pipeline: resizing choices, too large, EXIF gone from the uploaded bytes with the picture data unchanged, not a JPEG, camera refused, cancelled, leaving before finish, temporary files deleted
- the files on the phone: one download per path, deleted after an unpair and a sign-out
- moods: shown at once, put back on failure, only the last waiting one sent, any emoji on `/mood`
- the session: encrypted in AsyncStorage, an old plain one kept, SecureStore throwing, a lost key
- reduce motion on, off, and changed while open
- the three pages show their line and no made-up content
- one integration test against the real migration: a guest sets a mood and picture, signs up, pairs, both see each other's, unpairs, neither does. `TestServer` needs storage upload, sign and download that go through `runAs` on `storage.objects`.

### Only a live project can show

The owner's Supabase runs the migration as a less powerful role than PGlite does. After running it there, check:

1. `select id, public, file_size_limit, allowed_mime_types from storage.buckets;` shows `pictures`, `false`, `1048576`, `{image/jpeg}`.
2. `select policyname from pg_policies where schemaname = 'storage';` lists the three.
3. Send a picture from one phone and see it on another. If sending always ends in `picture_not_uploaded`, the function cannot see `storage.objects`: tell the architect.
4. On a real iPhone and Android, download a sent picture from the dashboard and check that it has no location.

## 10. Order of work

The two sides can start together. Only the app's integration test needs the migration, so the backend builder should commit that first. Known limit: if Android closes the app while the camera is open, the picture is lost and has to be taken again.
