# Contract: Notes

It builds on [contract.md](contract.md) and [moods-and-pictures.md](moods-and-pictures.md). Types: `src/types/notes.ts`. If something here is wrong or missing, raise it with the architect.

**Not here, with no button or line in its place:** replies, reactions, comments, search, pictures or voice, read receipts, notifications, editing, a page for quotes, ready-made quotes.

## 1. The rules

**Three things:** a note, a quote (a note with "it's a quote" chosen, and who said it if they like), and a sealed note, which opens at a day and time the writer picks. Text only, up to 160 characters, emojis too. A sealed note can be a quote.

**One page** for both people, newest first.

**A sealed note**
- **Until it opens, the other person gets two things from the database: that it exists, and when it opens.** Not the words, their length, whether it is a quote, or when it was sealed. The app cannot leak what it never got.
- The writer always reads their own.
- **The writer picks the day and the time, in their own phone's time, from today on.** It is one moment for both: each phone shows it in its own time. The database clock decides. A phone set to another time changes nothing.
- Up to a year ahead. At most 3 waiting from each person.
- **Its place:** before its day, where it was sealed. When it opens, on top of the page until the other person taps it. From then on, among the notes of its opening day.
- **Whether it was opened is kept only for the one who got it.** The writer is never told: that would be a read receipt.

**Deleting.** Your own, after a question, gone for both. A sealed one too, before or after it opens: the envelope is simply gone from the other person's page, without a line about it.

**Privacy**
- A note belongs to the pair it was written in. After an unpair each keeps only what they wrote. A new person sees nothing from before, and neither does the same person paired again.
- **An envelope that is still closed at an unpair never opens for anyone.** The writer keeps the words as an ordinary note of their own.
- **Notes can only be written while paired.** So there is never a note to nobody that a later person could find.

## 2. Data model

`supabase/migrations/20261227000000_notes.sql`, database level 6, and `20261228000000_sealed_times.sql`, level 7. **Both have been run live: never edit them**, like those before. Pasted whole, all or nothing. It changes no existing value.

```sql
-- pair_id is the pair a note was written in. No foreign key on purpose, as in public.moods. Notes
-- are only written while paired. A deleted note keeps its row, emptied, so that sending it again
-- brings nothing back and the daily limit still counts it.
create table public.notes (
  id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  pair_id uuid not null,
  words text check (words = btrim(words) and char_length(words) between 1 and 160),
  is_quote boolean not null default false,
  said_by text check (said_by = btrim(said_by) and char_length(said_by) between 1 and 40),
  created_at timestamptz not null default clock_timestamp(),
  changed_at timestamptz not null default clock_timestamp(),
  opens_at timestamptz,
  opened_at timestamptz,
  deleted_at timestamptz,
  check ((words is null) = (deleted_at is not null)),
  check (said_by is null or is_quote)
);
create index notes_user_id_created_at_idx on public.notes (user_id, created_at desc);
create index notes_pair_id_created_at_idx on public.notes (pair_id, created_at desc);
create index notes_pair_id_changed_at_idx on public.notes (pair_id, changed_at desc);
create index notes_pair_id_opens_at_idx on public.notes (pair_id, opens_at) where opens_at is not null;

alter table public.notes enable row level security;
revoke all on public.notes from public, anon, authenticated;

-- The newest note of the other person this one has been given. The row goes when the pair ends.
alter table public.pair_members add column notes_seen_at timestamptz;
```

### Reading

`shown_notes` is the only place that decides who sees what. **Never select from `notes` for an answer anywhere else.**

```sql
-- Every note this person may know of, in the order of the page. The only place that decides what a
-- sealed note gives away: is_envelope means nothing but its id and opens_at may leave the database.
create function private.shown_notes(p_user uuid)
returns table (id uuid, place timestamptz, is_mine boolean, is_shared boolean, is_envelope boolean,
  is_ready boolean, is_waiting boolean, is_deleted boolean, words text, is_quote boolean,
  said_by text, created_at timestamptz, opens_at timestamptz)
language sql stable set search_path = '' as $$
  with known as (
    select n.*, n.user_id = p_user as is_mine, coalesce(n.pair_id = m.pair_id, false) as is_shared
    from (select p_user as id) me
    left join public.pair_members m on m.user_id = me.id
    join public.notes n on n.user_id = me.id or n.pair_id = m.pair_id
  ), judged as (
    select k.*,
      not k.is_mine and coalesce(k.opens_at > now(), false) as is_envelope,
      not k.is_mine and coalesce(k.opens_at <= now(), false) and k.opened_at is null as is_ready
    from known k
  )
  select j.id,
    -- On its day a sealed note moves up. One still to be opened is not in the list, but on top.
    case when j.is_shared and j.opens_at <= now() and not j.is_ready
      then j.opens_at else j.created_at end,
    j.is_mine, j.is_shared, j.is_envelope, j.is_ready,
    j.is_mine and j.is_shared and coalesce(j.opens_at > now(), false),
    j.deleted_at is not null,
    case when not j.is_envelope then j.words end,
    case when not j.is_envelope then j.is_quote end,
    case when not j.is_envelope then j.said_by end,
    case when not j.is_envelope then j.created_at end,
    case when j.is_shared then j.opens_at end
  from judged j;
$$;
```
```sql
-- Changes with everything on the page except opening an envelope: the writer has this too, and
-- must not learn that. The times are never the sealed words or anything about them.
create function private.notes_version(p_user uuid) returns text
language sql stable set search_path = '' as $$
  select md5(concat_ws(' ', m.pair_id,
    (select max(n.changed_at) from public.notes n where n.pair_id = m.pair_id),
    (select count(*) from public.notes n
      where n.pair_id = m.pair_id and n.opens_at <= now() and n.deleted_at is null)))
  from (select p_user as id) me
  left join public.pair_members m on m.user_id = me.id;
$$;

create function private.has_new_notes(p_user uuid) returns boolean
language sql stable set search_path = '' as $$
  -- This runs on every poll. Written so that each half reads a few rows of one index: a plain
  -- exists with a join made Postgres read every pair's notes.
  select coalesce((
    select (select n.created_at
        from public.notes n
        where n.pair_id = m.pair_id and n.user_id <> p_user and n.deleted_at is null
        order by n.created_at desc limit 1) > coalesce(m.notes_seen_at, '-infinity')
      or (select count(*)
        from public.notes n
        where n.pair_id = m.pair_id and n.opens_at <= now() and n.user_id <> p_user
          and n.deleted_at is null and n.opened_at is null) > 0
    from public.pair_members m
    where m.user_id = p_user), false);
$$;
```
```sql
-- The first page, and what it holds is not new any more. Marked first: a note that arrives between
-- the two is on the page and still counts as new, never the other way round.
create function private.first_notes(p_user uuid) returns jsonb
language plpgsql volatile set search_path = '' as $$
begin
  update public.pair_members m
    set notes_seen_at = newest.created_at
    from (
      select max(n.created_at) as created_at
      from public.pair_members mine
      join public.notes n on n.pair_id = mine.pair_id and n.user_id <> p_user
      where mine.user_id = p_user) newest
    where m.user_id = p_user and newest.created_at > coalesce(m.notes_seen_at, '-infinity');
  return private.notes_page(p_user, null);
end;
$$;
```

- `notes_page(p_user, p_after)` builds the answer from `shown_notes`: 30 at a time by `(place, id)`, both descending. `next` is the id of the last one if there are more. `p_after` is looked up in `shown_notes`, deleted ones included; one the caller may not know gives an empty page.
- For an envelope write out only `kind`, `id` and `opens_at`.
- `status_of` gets `notes_version` and `notes_new` (from `has_new_notes`). `database_level()` returns 6.

A full prototype, tested, is in `/tmp/p6/proto.sql` on the build machine.

## 3. Functions

Set up like all others: `public`, `security definer`, `set search_path = ''`, `volatile`, caller only from `auth.uid()`, execute only for `authenticated`, failures returned, no user or pair id in any answer. All return `NotesResult`, and all but the next pages of `get_notes` go through `first_notes`.

| Function | Possible errors besides `not_signed_in` |
| --- | --- |
| `get_notes(p_after uuid)` | |
| `add_note(p_id uuid, p_words text, p_is_quote boolean, p_said_by text, p_opens_on date, p_paired_at timestamptz)` | `gone`, `not_paired`, `changed`, `text_missing`, `note_too_long`, `words_too_long`, `day_invalid`, `too_many_sealed`, `daily_limit` |
| `seal_note(p_id uuid, p_words text, p_is_quote boolean, p_said_by text, p_opens_at timestamptz, p_paired_at timestamptz)` | the same, and `time_passed` |
| `open_note(p_id uuid)` | |
| `delete_note(p_id uuid)` | |

**`add_note`**, in this order:

1. Lock the caller's profile.
2. An own note with this id, also a deleted one: success, nothing changes. Someone else's: `gone`.
3. Not paired: `not_paired`. **Lock the row in `pairs`,** where it has not ended and `created_at` is `p_paired_at`, or `changed`. The lock puts both people's notes in one order, or a poll could miss one, and it waits for an unpair.
4. Clean the words: 4,000 bytes before, 160 characters after. `said_by` the same with 40, only for a quote; blank is null.
5. `p_opens_on` null is a plain note. Otherwise from today to 366 days ahead in UTC, and its 12:00 UTC still to come, or `day_invalid`. Compare the date before doing sums with it: `infinity` is a date too.
   `add_note` keeps this for the app that is already installed. The app now sends null here and seals with `seal_note`.
6. 3 of the caller's waiting in this pair: `too_many_sealed`. 50 written in 24 hours, deleted ones counted: `daily_limit`.

**`seal_note`** (in `20261228000000_sealed_times.sql`, level 7) is the same in the same order, except for step 5: `p_opens_at` is cut to the minute. Null, infinite or more than 367 days ahead: `day_invalid`. That is a day more than `add_note` allows, so that any time on the same day a year ahead fits, also after a 29 February. Not after now: `time_passed`. Both functions share one private function, so the rules stay in one place.

**`open_note`** sets `opened_at` once, only for the one who got it, in the current pair, on or after its moment. Anything else is a success with nothing done, so nobody can test ids. **It must not touch `changed_at`,** or the writer would see `notes_version` change.

**`delete_note`** locks the profile, then the pair, then empties the own note: words, quote, who said it. It stays as an empty row.

Tested on Postgres 16 with 16 connections: 4,468 mixed calls, no deadlock and no error. A note sent during an unpair gets `changed`.

## 4. App: data

- **No new polling.** Load the first page when `notes_version` in the status differs from the page's `version` while Notes is in view; once when it comes into view, if they differ or `notes_new` is true; and on pull. `notes_new` alone never loads it again: it stays true for as long as an envelope waits to be opened. **Never load the first page while Notes is not in view:** loading it is what marks things as seen.
- Every change answers with a fresh first page. Use it at once. One call at a time; throw away an answer asked for before a change. Clear everything when the signed-in user or the pair changes.
- Older pages are kept under the new first page. Notes can move up, so drop repeats by id. On pull start over.
- `kind`, `ready` and `waiting` decide what is sealed. **Never compare `opens_at` with the phone's clock for that.** The status poll brings an opened one within 15 seconds.
- **Opening:** the words of a `ready` note are already here, so show them on the tap and call `open_note` behind it. No message if it fails; the envelope is there again next time. Keep the opened note where it is until the person leaves the page.
- Make the id when the form opens. `network` on sending is unresolved, as for a mood. `not_paired` and `changed` also refresh the status.

## 5. App: screens

The board is `/home/claude/design/NotesFun.dc.html`: paper, lines, folds, tilts, envelope, waves and doodles are exact there. The waves repeat down the page.

### `/notes`

- **Header:** the title, "Seal one", and the round button "Write a note". Only while paired.
- **A note:** theirs on the left on light pink, own on the right on white, slightly turned. The paper grows with the words, its lines with it. Under them "Tolu, 9:10 AM"; from yesterday on "Tolu, yesterday", "Tolu, December 21", and the year if it is not this one. One that was sealed and is open: "Tolu, sealed December 21".
- **A quote:** a pair of large hand-drawn quotation marks in pink, one at the first word and one after the last, behind the text. If someone said it, their name under the words after a short pen line, to the right.
- **Own, waiting:** its paper, with a small heart seal where the fold is, and "sealed until February 14, 3:00 PM" in place of the time, or "sealed until 3:00 PM today".
- **Own, private,** while paired: "only you see this" under the time.
- **An envelope,** theirs: as the board, "sealed by Tolu until February 14, 3:00 PM" under it, or "until 3:00 PM today". A tap wiggles it, and the line reads "Nice try. It opens February 14 at 3:00 PM." for four seconds, or "It opens today at 3:00 PM." Dates and times from `opens_at`, in the phone's own time.
- **One that can be opened,** on top: the same envelope with a soft heartbeat, "from Tolu, you can open it now". A tap lifts the flap and the paper slides out in under a second. With reduce motion the paper is just there.
- **Deleting:** a tap on an own note shows the small cut-out button "Delete" under it; a tap elsewhere hides it. It asks "Delete this note?" and, while it is shared, "It goes away for both of you.", with "Cancel" and "Delete".
- Tilts follow from the id, so nothing jumps after a reload. Nothing scrolls by itself. Doodles never touch words.

| State | What shows |
| --- | --- |
| Paired, empty | the board's envelope, open, "Write Tolu something small.", "Write a note" |
| Solo | the same envelope, "Notes are for two.", "Invite" to `/pair`. Own notes from before, if any, under it. No way to write. |
| Guest | the same envelope, "Sign in to write notes.", "Sign in", and the link "Create an account" |
| First load, failures, more pages | as in memories.md, section 5 |

A screen reader says "Tolu wrote, {words}, 9:10 AM", for a quote "a quote, said by {name}", and "Sealed note from Tolu, opens February 14".

### `/write-note`, or `?seal=1`

Over the tabs, only while paired, in the paper look. "Write a note" or "Seal a note". The cursor is in the paper at once.

- The paper, labeled "to Tolu". From 20 characters before the limit a small number shows how many are left.
- The chip "it's a quote". Chosen, a line "who said it? (you can skip it)" opens on the same paper.
- **Seal:** "until which day?" and one month as a small drawn calendar: its name, a pen arrow on each side, the days in handwriting, the chosen one in a heart. Days that cannot be chosen are faint, and the arrows stop at the first and last month. No package for this. Today can be chosen, and the last day is the same day a year ahead.
- **The time,** once a day is chosen: "at what time?" and a small taped paper with the hour, the minutes and AM/PM in large handwriting. A pen arrow above and below the hour and the minutes; a tap on AM/PM changes it. Minutes go in fives, hours go around. No package, no system clock, no boxes. It starts at 9:00 AM; for today at the next five minutes that are at least five away. Choosing another day keeps a time the person set.
- Under it: "It opens February 14 at 3:00 PM, your time.", or "It opens today at 3:00 PM, your time." If it is not after now: "That time has passed. Pick a later one.", and no "Seal it". It is checked again as time goes by, and by the database.
- "Send", or "Seal it" with the heart, only once a day is chosen. Then back to Notes, at the top. If it fails, stay with everything kept. Leaving with words written asks "Throw this note away?", "Keep writing", "Throw away".

### The Notes tab

**A tiny pink heart at the icon's corner, no number,** when `notes_new` is true and Notes is not in view: something came that they have not had on the screen, or an envelope can be opened. It goes when Notes is opened; for an envelope, once it was opened. Still, no motion. A screen reader says "Notes, something new". The other person is never told that something was seen.

### Elsewhere

The unpair question: "You each keep the memories you made." becomes "You each keep what you made."

## 6. The installed app and the new database

**Migration first, then the app.** The installed app ignores the two new fields and goes on as before: its 693 tests pass against the prototype. The new app says so if the SQL is missing.

## 7. Who does what, and tests

| Owner | Files |
| --- | --- |
| Backend | everything under `supabase/`, and the one line `NEEDED_DATABASE_LEVEL = 6` in `src/types/pairing.ts`, **in the same commit as the migration** |
| Mobile | everything under `src/` except `src/types/` |
| Architect | `src/types/`, `docs/`, `jest/`, configs |

**Backend** (`supabase/tests/notes.test.ts`):
- **sealed:** put a word nobody else uses in the text and in who said it. Then, as the other person, look for it in the answer of **every** public function, before the moment. The envelope has exactly three fields. Two sealed notes of different length and kind look the same.
- the moment: just before and at it, for both people, in any session time zone; `open_note` before it, twice, by the writer, by a third person
- after `open_note` nothing the writer can get has changed, `notes_version` included
- who sees what: solo, paired, unpaired, a new person, the same person again, the old account deleted, a third person; waiting, ready and opened ones each time
- deleting: own, theirs, waiting, ready, opened, from an old pair; sending the same id again brings nothing back
- days: yesterday, today, tomorrow, 366 and 367 ahead, `infinity`, null, for `add_note`; for `seal_note` a minute ago, this minute, the next one, 367 days ahead and just over it, `infinity`, null, a retry after its time has passed; the 4th waiting, and after deleting one; 50 in a day with deleted ones
- order and paging: every note once, envelopes that open between two pages, equal moments, someone else's id
- `notes_new`: a note, an envelope, one that opens, one deleted before it was seen, own ones, a new pair; next pages do not mark
- the migration on a database in use; the changed shapes and counts: 32 public functions, still three in `private`
- by hand on a real Postgres: both people writing, deleting and opening at once, and writing against an unpair

**App:** each row and state above; both papers with one word, 160 characters and only emojis, large text, a narrow phone; the calendar's edges, a leap day, a year change, today late in the evening; the time: 11 to 12 with AM and PM, the last five minutes of a day, a time that passes while the form is open, clocks going forward and back, Chicago and Lagos; an envelope tapped early, on its day before the moment, and when it can be opened; a phone clock set a year ahead opens nothing; reduce motion; `open_note` failing; the page loading only in view; the heart on the tab; late answers after an unpair or another person; a lost reply sending only once; the question when leaving; guest and solo cannot write; screen reader names. One integration test against the real migration: a note, a quote and a sealed one, nothing leaked in any reply, its day comes, opened, deleted, unpaired.

## 8. Order of work

The backend builder commits the migration first; only the app's integration tests need it. No new packages. After running it live: write a note from one phone and see it on the other, and seal one for tomorrow.
