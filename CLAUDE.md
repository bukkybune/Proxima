# Proxima

Mobile app (Android and iPhone) for exactly two people per pair. Expo, Expo Router, TypeScript strict, Supabase.
`docs/contract.md`, `docs/moods-and-pictures.md`, `docs/goals.md`, `docs/memories.md`, `docs/notes.md`, `docs/home-extras.md`, `docs/nudges.md`, `docs/widget.md`, `docs/join.md` and `docs/more.md` are the source of truth. If code and contract disagree, stop and raise it.

## Commands
- `npm install`
- `npm start` runs the app (needs `.env`, see `.env.example`)
- `npm run typecheck`
- `npm run check-build` says what an installed app still needs
- `npm run lint`
- `npm test`, or `npm run test:db` / `npm run test:app`. No Docker or live Supabase needed.

## Rules
- Data changes only through the Postgres functions. The app never reads or writes tables directly.
- Only a person and their current partner may see a mood or picture. Never add a foreign key to `pair_id` on shared tables: see moods-and-pictures.md, section 1.
- Who sees which to-do is decided only in `private.shown_todos`. A goal is private until its owner shows it to the current person.
- Before a sealed note opens, the other person gets only its id and when it opens. That is decided only in `private.shown_notes`, by the database clock. The writer never learns that it was opened.
- The other person's answer to a question comes only after one's own. That is decided only in `private.question_of`. Never change or delete a question that was asked.
- A doodle is strokes of checked numbers, never SVG, and is checked again before it is drawn.
- Location: rounded to 0.05 degrees on the phone before it is sent, asked for only after a tap, never in the background, never logged. The other person gets a rounded distance only, and never learns that someone stopped sharing. Do not make the squares smaller: see home-extras.md, section 1.
- Never use when someone opened the app to tell the other person anything.
- Notifications say a name and fixed words, never anything typed. Only `private.push_words` makes them. A phone's token never leaves the database except to Expo, and is never logged. See nudges.md.
- Nothing about sending notifications may undo or slow down what a person did.
- The widget shows only what Home shows, and is emptied at the tap on "Sign out", before any request. Its code runs without screens or stores. See widget.md.
- Never delete a row from `moods` or `pictures`: an older private one would become the newest and be shared. See memories.md, section 2. Only `delete_account` does, all at once.
- Every migration raises `private.database_level()`, and `NEEDED_DATABASE_LEVEL` in `src/types/pairing.ts` with it when the app relies on it.
- The app on people's phones must keep working after a migration: add fields and functions, do not change or remove them.
- The week turns over at Monday 12:00 UTC, in the database only.
- Pictures: shrink them and strip location before upload, and read them through 60-second signed URLs, never `download()`. Check that a downloaded file is a JPEG of at most 1080 before saving or drawing it.
- `storage` and `auth` belong to Supabase. Migrations only add the bucket and its policies there.
- Every table has RLS on and its grants to `anon` and `authenticated` revoked. A partner never sees an email.
- Expected failures are returned as `{ ok: false, error }`, never raised: raising would roll back the wrong-code count.
- Never edit a migration that has been run. Add a new one. Run on the live project: `20261222000000`, `20261223000000`, `20261224000000`, `20261225000000`, `20261226000000`, `20261227000000`, `20261228000000`, `20261229000000`, `20261230000000`, `20270101000000`, `20270102000000`.
- Never say whether an email address has an account. Emails hold a code, never a link.
- An invite link only fills in the code. "Enter a code" never opens by itself otherwise.
- What is kept for opening without internet is encrypted, in the folder of that person's pictures. Nothing is sent because of an old status. See join.md, section 5.
- `site/` is the public invite page: no scripts or fonts from elsewhere, and the code only after the #.
- Error codes and messages live only in `src/types/pairing.ts`.
- The look is approved: follow moods-and-pictures.md, section 7. No new colors, characters, scenery or patterns. Everything is still when reduce motion is on.
- Nothing fake on screen: what is not built yet is left out or says it is not here yet.
- Only packages that run in Expo Go, or do nothing there without a warning, as `expo-notifications` and `react-native-android-widget` do. Shared test stand-ins for native modules are in `jest/`.
- App tests go next to the code but never inside `src/app`, where every file is a route.
- Add Expo packages with `npx expo install`, not `npm install`.
- The repo is public. Never commit `.env`, a Supabase service role key or a Firebase service account key. `google-services.json` is fine. Only the anon/publishable key goes in the app.
- Copy is short and plain, with no em dashes. It does not explain how the app works inside. Say "the other person" or their name, never "partner".
- Build only the current slice.
