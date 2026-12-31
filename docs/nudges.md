# Contract: nudges, notifications and the installed app

It builds on [contract.md](contract.md), [notes.md](notes.md), [goals.md](goals.md) and [home-extras.md](home-extras.md). Types: `src/types/nudges.ts`. If something here is wrong or missing, raise it with the architect.

**Not here, with no button or line in its place:** typed nudges, a list of old nudges, "seen" or "delivered", a notification for a mood, a weekly reminder, the widget, an iPhone build.

## 1. Nudges

- Two, as on the board: 💭 "Thinking of you" and 👀 "Did you do it?". Only while paired.
- One tap sends. **Each can be sent again after a minute** (Bukky: they know and like each other, so no real limit). The minute lets "Sent" be seen and stops a double tap. Behind it, never mentioned, at most 100 in 24 hours from one person, both kinds together, against a broken or changed app. What is sent in the other's night still arrives as one.
- The limit goes by time only. It must never depend on whether the last one was seen, or the button would tell.
- The sender sees "Sent", and that is true: it is in the other person's app. **Never say delivered, seen, held or asleep.**
- The other person has a small sign on Home until they look, for up to 24 hours. Rows are deleted after two days. An unpair hides them at once.

## 2. Notifications

| What happened | Words, under the sender's name | A tap opens |
| --- | --- | --- |
| a nudge | 💭 Thinking of you, 👀 Did you do it? | their picture |
| a note | A new note | Notes |
| an envelope reached its time | An envelope to open | Notes |
| "I did it" on a shown to-do | A to-do to check off | Goals |
| a suggested to-do | A to-do for you? | Goals |
| a new picture | A new picture | their picture |

- **Several at once are one:** "2 new notes · A new picture · A to-do for you?", which opens Home.
- **A picture yes, a mood no.** A picture is made for the other person. A mood is one tap, changes all day, and is on Home anyway.
- **A nudge goes out within about a minute** and takes everything waiting along. **Everything else comes at most once an hour.**
- **The words are fixed. Never a note's words, a title, a caption, a to-do, a place or a countdown.** Only `private.push_words` makes them.
- They are made when it is sent, from what is still true then. Read, answered, deleted or taken back meanwhile: no notification.
- **Quiet from 10 PM to 8 AM** in the receiver's own time zone. What came in the night is one notification after 8. One a phone could not get by 10 PM is dropped, and the thing itself waits in the app. A zone the database does not know counts as UTC.
- While the app is open nothing pops up. It asks for the status instead.
- Someone solo gets none.

**Weekly reminder of open to-dos: later.** It needs a day, an hour, words for "nothing open" and its own switch. The sender here can carry it when it is wanted.

## 3. How it is sent

| | From the database | An Edge Function |
| --- | --- | --- |
| Setup for Bukky | the one SQL file | the function too, deployed by CLI or by hand |
| Secrets | none | a service role key |
| Quiet hours, grouping | one timer, `pg_cron` | needs the same timer anyway |
| Cost | free | free |

**From the database.** `pg_net` posts to Expo's push service, `pg_cron` wakes the sender once a minute.

1. A trigger writes one row into `pushes`: who, what sort, which id. Never content. An error there is caught, so it **cannot undo what the person did.**
2. Each minute `private.send_pushes()` picks who is due and not in quiet hours, makes the words, and hands the request to `pg_net`. That sends it after the transaction. Nobody's tap ever waits for Expo.
3. The next minute it reads Expo's answer. Refused with 429 or 5xx: again, three times at most. No answer: dropped, because one missed is better than one twice.
4. After 15 minutes it asks for receipts. `DeviceNotRegistered`, in either answer: the phone is deleted, unless it was saved again since.
5. Other errors go to `push_problems` as a code. In the SQL editor `select * from private.push_check();` shows the state in plain words.

**One request for each person,** never a batch: tokens of two Expo projects in one request make Expo refuse all of it, so one false token could stop everybody's.

## 4. Data model

One new migration, `supabase/migrations/20261230000000_nudges.sql`, database level 9. All before it **have been run live: never edit them.** Pasted whole, all or nothing.

**The whole file, tested, is `/tmp/p8/proto.sql` on the build machine.** Take it over as it is, and raise what looks wrong.

| Table | For |
| --- | --- |
| `nudges` | id, sender, `pair_id` (no foreign key, as `moods`), kind, times |
| `phones` | token (primary key), account, sign-in (`session_id`) |
| `pushes` | what waits. No foreign keys, so the sender and people never wait for each other in a circle |
| `push_times`, `push_requests`, `push_tickets`, `push_problems` | the sender's own notes |

All with RLS on and nothing granted. New triggers: insert on `nudges`, `notes`, `suggestions`, `pictures` (with a pair), and `todos.said_at` from null. Pairing updates `pictures` and so sends nothing. Notes that are sealed already are written into `pushes` by the migration.

`status_of` gets `'nudges', private.nudges_of(p_user)` inside `pair`. Two `null`s and an empty list for someone who has none.

**The end of the file runs the sender once,** then the timer starts. If the database lacks a right it needs, such as reading `auth.sessions`, the paste fails there and leaves nothing behind, instead of failing silently every minute.

**The seam for tests:** the file creates `pg_net` and `pg_cron` only if the schemas `net` and `cron` do not exist. Tests make both first, with `net.http_post` writing to a table, from `/tmp/p8/stub.sql` (to `supabase/tests/push-stub.sql`, loaded in `openDb` after the other two). It has `auth.sessions` too.

## 5. Functions

Set up like all others. All return `PairingResult`, with the fresh status.

| Function | Possible errors besides `not_signed_in` |
| --- | --- |
| `send_nudge(p_id uuid, p_kind text, p_paired_at timestamptz)` | `not_paired`, `changed`, `nudge_limit` |
| `see_nudges(p_until timestamptz)` | |
| `save_phone(p_token text)` | `phone_not_saved` |
| `remove_phone(p_token text)` | |

- **`send_nudge`:** the same `p_id` again is a success, so a retry is safe.
- **`see_nudges`:** `p_until` is the newest `sent_at` that was on the screen, sent back unchanged. A later one still shows.
- **`save_phone`:** the token now belongs to this account and this sign-in only, whoever had it before. Five phones a person, the oldest goes. Only a sign-in that still exists in `auth.sessions` can save.

## 6. When a phone gets nothing more

| | How |
| --- | --- |
| Sign out | The app calls `remove_phone` first, for 3 seconds at most. Then the sign-in ends, and the sender deletes every phone whose sign-in is gone. |
| Signed out elsewhere, or by Supabase | The same: the sign-in is gone. |
| Sign out without internet | The app calls `setAutoServerRegistrationEnabledAsync(false)` and `unregisterForNotificationsAsync()`, and tries again each time it opens or comes back online, until that worked. Remember on the phone that it is owed. Until then one can still arrive. |
| Someone else signs in on this phone | Off for them until they turn it on. Then the token is theirs. |
| Unpair | What waits is thrown away within a minute, and is never sent for another pair. |
| Account deleted | Phones, nudges and waiting ones go with it. |
| App removed | Expo says `DeviceNotRegistered`, and the phone is deleted. |

`setAutoServerRegistrationEnabledAsync(false)` matters: Expo ties a token to the installation, so without it a signed-out phone quietly renews the old token.

## 7. Threats

| Threat | What stops it |
| --- | --- |
| Sending as someone else | The sender is `auth.uid()`, the receiver the current pair, the name comes from `profiles`. The app can send no text at all. |
| Flooding | One nudge of a kind a minute and 100 a day, everything else once an hour, five phones, and the limits each thing already has. |
| Stolen token | A token alone is enough to send to that phone, so none is ever in an answer, a log or an error. Worst case: a false notification, no data. |
| Saving someone else's token | It would need the token. Then theirs moves to the thief, and their phone turns it back on at the next launch. |
| Content on a lock screen | Fixed words and a name only. Expo and Google see the same: names, what sort, when. |
| After an unpair or sign-out | Section 6. The pair is checked again when sending. |
| A tap that opens something else | `data.to` is looked up in `NOTIFICATION_PAGES`. Never treat it as a link. |
| Secrets in the public repo | There are none to leak. `google-services.json` is public by design. The Firebase service account key goes only to expo.dev. `.gitignore` refuses its usual names. |

**Not protected:** whoever runs the database sees nudges and tokens. `pg_net` keeps requests and answers for about 6 hours in the schema `net`, so **never add `net` or `cron` to the exposed schemas** in Supabase. Do not turn on "enhanced security for push" on expo.dev: sending would stop until the database had a secret.

## 8. App

**Data**
- All four go through the same queue as moods.
- Everything with `expo-notifications` is in one file and loaded with `await import()`, **never when `isRunningInExpoGo()`**, without `extra.eas.projectId`, or on the web. There it is "not available": no switch, no question, no warning.
- **On or off is kept on this phone, for each account.** On: at each launch, and when the token changes, get the token and send it, also if it is the same. If the phone's permission was taken away, call `remove_phone` and show it as off.
- Never ask the phone's question without a tap.
- **Two channels,** made before the question: `CHANNELS` in `src/types/nudges.ts`, `nudges` with importance high, `news` with default, light color onion. So Android's own settings can switch pictures and notes off alone. No second switch in the app.
- Opening the app clears its notifications from the tray.
- A tap opens the page once, also when it started the app, after the status is there, and only if signed in and paired. Otherwise Home.

**Their picture,** as `PictureFun`: "Nudge {name}", the two buttons, then "Send a picture back".
- A tap: the emoji rises once, as drawn. "💭 Sent" when the answer is ok, and it stays that way while `sent` has a time. With reduce motion only the words.
- Got one: above "Nudge {name}" the line "{name}: 💭 Thinking of you, 5 min ago". It stays while the page is open. Showing it calls `see_nudges`.
- **The question,** once for each person on this phone, under the buttons, after the first nudge was sent or seen: "Get a notification when {name} nudges you?" with "Turn on" and "Not now". Gone after either.

**Home.** Nothing moves and **no nudge button is added:** every place on the board is taken, and their heart already leads there. Only the sign: a white blob, 44, with the newest nudge's emoji, on the lower right edge of their heart at left 322, top 420 of the board. It pops when it comes. A tap opens their picture. Screen reader: "Tolu is thinking of you" or "Tolu asks, did you do it?". If it touches anything on a small phone or with large text, raise it.

**Settings:** one switch, "Notifications", only where they are available. Under it: "Nudges, notes, pictures and to-dos. Quiet from 10 PM to 8 AM." Refused for good: `notifications_not_allowed` and "Open settings".

## 9. The widget comes next

`expo-widgets` draws on Android from SDK 58, needs a new build, and is drawn from what the app last gave it. So: keep the pair's status in one place, keep the two pictures as files on the phone (signed links die after 60 seconds), and clear both on sign-out and unpair. A silent message to `phones` could refresh it later. Nothing here stands in its way.

## 10. The build

- **`eas.json`,** one profile, `phone`: an APK by link, the variables of `preview`, update channel `phone`. Expo counts the version code up by itself.
- **Free plan:** 15 Android builds a month, in the slow queue. So `scripts/check-build.js` runs first on Expo's machine and stops with plain words if `google-services.json`, the project ID, the update address or a Supabase value is missing. The same here: `npm run check-build`.
- **To connect it,** once Bukky has the file and the ID, one commit: `google-services.json` next to `app.json`, and in `app.json` `android.googleServicesFile` `"./google-services.json"`, `extra.eas.projectId`, and `updates.url` `"https://u.expo.dev/<ID>"`. The first is left out until then, because a missing file breaks other commands.
- `google-services.json` holds a Google API key, and GitHub may send a warning about it. Expo and Firebase both call the file public.
- **Changes without reinstalling:** `npx eas-cli@latest update --channel phone --environment preview --message "..."`. Phones get it at the next launch and use it at the one after. The version is a fingerprint of everything native, so an update that does not fit a build is never offered. New native packages, permissions, icons or `app.json` changes need a build. Run a new SQL file first.
- **Expo Go** goes on working, without notifications.

### Setup for Bukky

1. **Supabase**, SQL Editor: paste all of `20261230000000_nudges.sql` and run it. The last table should say level 9 and "Wakes up every minute: yes".
2. **expo.dev**: make a free account and a project called `proxima`. Copy its project ID.
3. **console.firebase.google.com**: make a free project, without Analytics. Add an Android app with the package name `com.bukkybune.proxima`. Download `google-services.json` and skip the rest.
4. Send us the project ID and `google-services.json`. Neither is a secret. Wait until we say they are in.
5. Firebase, Project settings, Service accounts: "Generate new private key". **This file is a secret.** Do not send it to anyone, us included, or put it in the project folder.
6. expo.dev, your project, Project settings, Credentials, Android: add `com.bukkybune.proxima`, then under "FCM V1 service account key" upload that file and save. Then delete it from your computer.
7. expo.dev, Project settings, Environment variables: add `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`, with the values from your `.env`. Environment `preview`, visibility plain text.
8. On your computer, in the project folder, get the newest code and run these one at a time. Say yes when it offers to make a keystore.
   ```
   npm install
   npx eas-cli@latest login
   npx eas-cli@latest build --platform android --profile phone
   ```
   It can wait in line for more than an hour. You can close the window.
9. Open the link it gives on your phone and install. Android asks if your browser may install apps: allow it. Send your friend the same link.
10. Both of you: sign in, open Settings, turn on Notifications. Lock one phone and nudge it from the other. It should arrive within about a minute, unless it is between 10 PM and 8 AM there.

Nothing arrives? Run `select * from private.push_check();` in the SQL Editor and send us what it says.

## 11. Who does what, and tests

| Owner | Files |
| --- | --- |
| Backend | everything under `supabase/`, and the one line `NEEDED_DATABASE_LEVEL = 9` in `src/types/pairing.ts`, **in the same commit as the migration** |
| Mobile | everything under `src/` except `src/types/` and `src/data/` |
| Architect | `src/types/`, `src/data/`, `docs/`, `jest/`, `scripts/`, `eas.json`, configs |

**Backend** (`supabase/tests/nudges.test.ts`):
- the limits at a minute, each kind apart, and at 100 in 24 hours, not changed by being seen; many of one kind waiting are one line in one notification; a retry, a stale pair, solo, both at once
- **nobody learns anything:** no answer of any function has a token, whether a nudge was seen, or that a notification waits
- every sort: words, page, channel; no typed word in any request, with secrets planted in every field
- read, opened, answered, deleted, taken back or reached before sending: nothing sent
- quiet at 7:59, 8:00, 21:59 and 22:00, in Chicago and Lagos, when the clocks change; `ttl` ends at 10 PM
- once an hour, a nudge in between, a whole evening counted
- sign-out, a sign-in ended elsewhere, a token that changes hands, a sixth phone, unpair while waiting, a new pair, deletion
- answers: ok, each error, 429, 500, 400, nonsense, none, too few; receipts, also missing ones; a phone saved again meanwhile
- a broken `pushes` table and a failing `http_post` break no nudge, note, picture or to-do
- the migration on a database in use, with a sealed note waiting; 42 public functions, still three in `private` that people can run

**App:** no phone question without a tap; Expo Go, no project ID; refused, refused for good, turned off later; switch per account; sign-out online and offline; token changing; each page and an unknown one, from a closed app, signed out and solo; "Sent" only after ok; the sign coming and going; the question once; reduce motion, small phone, large text. One integration test against the real migration.

**What these tests cannot show:** that Expo and Google accept and deliver, how late a sleeping phone gets it, how icon, color and channels look, that Supabase allows both extensions and `auth.sessions`, that a build succeeds. Step 1 shows the Supabase part, step 10 the rest.

Prototype, on Postgres 16 with 16 connections, sending, seeing, pairing, unpairing and the sender all at once: 11,540 rounds, no error, no deadlock.

## 12. Order of work

The backend builder commits the migration first. Then mobile. Bukky's steps 2 to 7 can start any time.
