# Contract: question of the day, days together, doodles

It builds on [notes.md](notes.md), [home-extras.md](home-extras.md), [memories.md](memories.md) and [nudges.md](nudges.md). Types: `src/types/more.ts`, `notes.ts`, `home.ts`, `memories.ts`. If something here is wrong or missing, raise it with the architect.

JavaScript and one SQL file: no package, no change to `app.json`, `package.json` or `.gitignore`. The Android fingerprint stays `922f51f0a5391644248fd1c065a3be0160abbf97`.

**Not here:** streaks, reminders to answer, choosing or writing a question, changing an answer, reactions, more pens, pictures in notes. **The widget shows none of this.**

**Migration:** `20270103000000_more.sql`, level 12. All before it **have been run live: never edit them.** The whole file, tested, is `/tmp/m1/proto.sql` on the build machine. 50 public functions.

## 1. Question of the day

- One a day, the same for both, only while paired. Up to 80 characters. The other person's words come **only after one's own, decided in `private.question_of`.** Before that the app may say "Tolu has answered", nothing else.
- **The day turns at 4 in the morning for each person,** by `time_zone`. So both have a whole day for each question, and a late night still counts. Lagos gets it some hours before Nashville.
- **Yesterday's stays open one more day,** and is on the page if anyone answered it. So nobody loses one overnight.
- Skipping costs nothing and is never mentioned.
- **"Take back"** empties an answer for both. It still counts as given, or someone could read, take back and answer again.
- **The questions** are in the table `questions`, 150 of our own. Each pair has its own order, and one comes back only after all were asked. **New ones need no update of the app:** in the SQL Editor `insert into public.questions (id, words) values (151, 'New question?');` with the next ids. They come next for every pair, two days later, so today's and yesterday's never change. Never change or delete an old one. They are for any two people: warm, nothing about love only, sex, money, or anything that hurts.
- **Notification:** "Answered the question of the day", never before that question is there for the other person. If it is not there yet, it goes out at 8 in the morning of that day, not at 4. Not if it was read or taken back.

| Function | Possible errors besides `not_signed_in`, `not_paired` |
| --- | --- |
| `get_questions()` | marks what is on it as read |
| `answer_question(p_id uuid, p_day date, p_words text, p_paired_at timestamptz)` | `changed`, `text_missing`, `answer_too_long`, `question_over` |
| `take_back_answer(p_id uuid)` | |
| `get_scrapbook(p_zone text, p_before date)` | as `get_memories`, with the questions |

**On Home:** nothing moves. It takes the place of the row "How are you?" in the light panel, with the same size, while `pair.question` is not null and no to-do waits. Title "Question of the day". Line: the question on one line, cut with "…", or "Tolu has answered". Button "Answer", or "See" for `read`. A tap opens `/question`. When there is nothing to do, "How are you?" is back. "Not today" on the page, or "Skip this one" at yesterday's, hides the row on this phone until the next question. After answering anyway, "See" still comes.

**`/question`:** "Question of the day". The question in handwriting on a paper, a field on ruled lines, "Send", and the quiet "Not today". Afterwards both answers under each other with names, or "{name} hasn't answered yet.", and "Take back" at one's own. "Taken back." where one was. Below it the same paper again with "Yesterday", if there is one. After `question_over` or `changed` load it again and keep what was typed.

**Memories:** once both have answered, a small white paper with the question and both answers, cheap enough because `get_scrapbook` only adds them to the same whole days. Use it instead of `get_memories`. A tap opens `/memory` with "Take back". After an unpair everyone keeps their own. Ask again when `pair.question` changes.

**Without internet:** no row on Home. Memories keep theirs.

## 2. Days together

- One date for the pair, up to today. Either person changes it. The paper says "since" by itself, so they type "we met". 24 characters.
- `save_since` and `remove_since`, like `save_countdown` and `remove_countdown`. Errors as there, with `day_not_past`. Gone after an unpair.
- "412 days" / "since we met", by each phone's own day. "1 day". On the day itself "today!".
- **One slip on Home:** the countdown in its last 30 days (`COUNTDOWN_FIRST_DAYS`), before that the days together. If there is only one, that one. A tap opens the one that shows. The whisper comes only if there is neither.
- **`/together`,** "Days together": the form of the countdown, with "since", "which day?", "Save" and "Remove". The same calendar, with arrows for a whole year above the month, and days after today off.
- **Settings:** the row "Days together" under "Countdown", with "412 days" or "none".
- Without internet it counts on.

## 3. Doodles

- A note is words, a doodle, or both. A quote needs words. `send_note(p_id, p_words, p_is_quote, p_said_by, p_opens_at, p_paired_at, p_doodle jsonb)` sends any note. `add_note` and `seal_note` stay for older apps. Errors as before, and `doodle_invalid`.
- **Strokes, never SVG:** `[[color, x, y, x, y, ...], ...]`, whole numbers on a sheet of 1000 by 600. At most 40 strokes and 1000 points. The database builds them again number by number, or refuses. **The app checks the same again before drawing** and leaves out what is odd.
- At most 20 doodles in 24 hours, then `daily_limit`.
- **Sealed:** an envelope tells nothing, not even that it is a doodle. That is still only `private.shown_notes`. The notification is the same as for any note.
- **Older apps** get a line instead: "(a doodle, update Proxima to see it)". So look at `has_words`, never draw `words` without it.

**On the paper** a doodle has its own place: under the words, above the date, as wide as the lines, 5 to 3. So it is the same on every phone and with any text size. On a doodle alone it starts at the top. No frame.

**Writing:** under the words the quiet button "Draw". The paper opens downwards with that place, ruled very faintly. One finger draws, and the page does not scroll under it. Two round pens, ink and onion, "Undo" and "Clear". A stroke is 9 wide on the sheet, round and smoothed. Points are thinned out when the finger lifts, 3 units. At the limit the pen stops: "That's as much as fits." "Throw this note away?" asks for a doodle too. Drawn with `react-native-svg`, the finger with `react-native-gesture-handler`. Both are in the build.

Screen reader: "with a doodle", or "a doodle". A doodle is kept for opening without internet like the words, except in envelopes that were not opened.

## 4. Who does what, and tests

Two builders who never edit the same file. `/question` is there, empty.

| | Files |
| --- | --- |
| **Question and days** | `supabase/`, the line `NEEDED_DATABASE_LEVEL = 12` **in the commit of the migration**; `_layout`, `home`, `question`, `together`, `countdown`, `settings`, `memory`, `memories`; `home-goals`, `home-extras`, `memory-pieces`, `month-calendar`; `src/lib/` `pairing`, `countdown`, `calendar`, `memories`, `memory-rows`, `text` and new ones; `src/state/` `pairing-status`, `home-extras`, `memories*`, `notifications` and new ones; `src/integration/` except notes |
| **Doodles** | `write-note`, `(tabs)/notes`; `note-paper`, `note-pieces`, `note-field`, `envelope`, and new ones for the doodle; `src/lib/` `notes`, `note-words` and a new `doodle`; `src/state/notes*`; `src/integration/notes` |
| **Architect** | `src/types/`, `src/test/`, `docs/` |

**Database:** before one's own answer, no function of any kind gives a word of the other's, also to a wrong day, a retry, after taking back, in Memories, in a notification; 3:59 and 4:00 in Chicago and Lagos, both clock changes, a zone that changes; yesterday answered late by either; 150 days without a repeat, new questions added in between and after a full round; both answering at once; unpair, a new pair, the same two again, deletion. Since: as the countdown, and tomorrow. Doodles: every odd shape, size and number, the limits at their edges, sealed from both sides, deleted, both old functions, an old `get_notes`. **Run `delete_account`, `answer_question` and `unpair` at once on a real Postgres:** the prototype was only tried one call at a time.
**App:** every state of the row and the page, the page open over 4 in the morning, offline, "Not today"; no movement on Home; the slip at 31, 30 and 0 days; a day years ago; doodles of nonsense, drawing at the limit, undo and clear, scrolling next to the paper, the same doodle on a narrow phone, with large text and in an envelope.

**Only a phone shows** how drawing feels, and whether the page stays still under the finger.

## 5. Order

Bukky runs the SQL file first, then the update goes out.
