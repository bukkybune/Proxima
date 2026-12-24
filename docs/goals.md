# Contract: goals and weekly to-dos

Third slice. It builds on [contract.md](contract.md) and [moods-and-pictures.md](moods-and-pictures.md). Types: `src/types/goals.ts`. If something here is wrong or missing, raise it with the architect.

**Not in this slice, with no button or line in its place:** nudges, notifications, countdowns, the "both up" sign, check-in times, repeating to-dos, the Memories page, reopening a finished goal, hiding a goal again after showing it.

## 1. The rules

**Who checks off.** A to-do the other person can see is checked off by the other person, after its owner says "I did it". A to-do nobody else can see is checked off by its owner. That one rule covers solo, paired and everything between.

**The week** turns over at **Monday 12:00 UTC**, for everyone at the same moment. By then Sunday is over everywhere, so nobody's Sunday evening counts for the wrong week. In Nashville that is early Monday morning, in Lagos Monday at 13:00. Phones never work out the week.

**Rolling over needs no job.** A to-do that is not done has no week, so it is simply still there. A done one shows during the week it was **checked off**, and is kept after that.

**Counts** are the hearts the person looking can see: done ones, out of done, waiting and open. For a goal that was always shared, both phones show the same number. They can differ only after showing a goal to someone new, because each person sees only what they may see.

**Days** are a weekday, not a date. "by Friday" moves to the next Friday together with the to-do, and nothing is ever late.

**Privacy**
- A goal and each to-do carry a `pair_id`, as moods do. The other person sees a to-do only if both its own and its goal's `pair_id` are the current pair. No foreign key, for the same reason as `moods`.
- A goal made while paired is shared from the start, and the screen says so before saving.
- **When a pair starts, nothing is shared.** Each goal stays private until its owner taps "Show" and confirms. It cannot be hidden again, only removed.
- Showing a goal shares its title and the to-dos its owner wrote: the open ones, and those they checked off alone. It never shares what was done in an earlier pair, a proof from one, or a to-do that an earlier person suggested, even though the owner added it. Those stay on the owner's page, marked "only you see this".
- After an unpair nothing is deleted and nothing has to run: an old `pair_id` is just no longer current. "I did it" that was waiting counts as open again. Waiting suggestions disappear.

## 2. Data model

One new migration, `supabase/migrations/20261224000000_goals.sql`. The first two **have been run on the live project: never edit them**. The new file is pasted whole into the SQL Editor and must be all or nothing: no `begin`/`commit`, no `psql` commands. It changes no existing row and touches nothing in `storage`.

```sql
create table public.goals (
  seq bigint generated always as identity primary key,
  id uuid not null unique,
  user_id uuid not null references public.profiles (id) on delete cascade,
  pair_id uuid,
  title text not null check (title = btrim(title) and char_length(title) between 1 and 60),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index goals_user_id_idx on public.goals (user_id);

create table public.todos (
  seq bigint generated always as identity primary key,
  id uuid not null unique,
  goal_id uuid not null references public.goals (id) on delete cascade,
  pair_id uuid,
  from_pair_id uuid,
  words text not null check (words = btrim(words) and char_length(words) between 1 and 60),
  day smallint check (day between 1 and 7),
  created_at timestamptz not null default now(),
  said_at timestamptz,
  done_at timestamptz,
  checked_by uuid references public.profiles (id) on delete set null
);
create index todos_goal_id_idx on public.todos (goal_id);
create index todos_checked_by_idx on public.todos (checked_by);

create table public.suggestions (
  id uuid primary key,
  goal_id uuid not null references public.goals (id) on delete cascade,
  from_user uuid not null references public.profiles (id) on delete cascade,
  pair_id uuid not null,
  words text not null check (words = btrim(words) and char_length(words) between 1 and 60),
  day smallint check (day between 1 and 7),
  created_at timestamptz not null default now(),
  answered_at timestamptz
);
create index suggestions_goal_id_idx on public.suggestions (goal_id);
create index suggestions_from_user_idx on public.suggestions (from_user);

create table public.proofs (
  picture_id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  todo_id uuid unique references public.todos (id) on delete set null,
  pair_id uuid not null,
  size_bytes bigint not null,
  created_at timestamptz not null default now()
);
create index proofs_user_id_idx on public.proofs (user_id);

-- The one proof each person may be uploading right now. Apart from picture_uploads, so that a proof
-- can never end up in a heart.
create table public.proof_uploads (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  picture_id uuid not null unique default gen_random_uuid(),
  pair_id uuid not null
);
```

`from_pair_id` is set on a to-do that was a suggestion: the pair it came from. RLS on, no policies, all grants on the tables and their sequences revoked, as always.

### Reading

These were run in PGlite and Postgres 16 through solo, pairing, showing, unpairing, a new pair and a deleted account. `shown_todos` is the only place that decides who sees which to-do. Everything else asks it.

```sql
create function private.week_start() returns timestamptz
language sql stable set search_path = '' as $$
  select (date_trunc('week', now() at time zone 'utc' - interval '12 hours') + interval '12 hours')
    at time zone 'utc';
$$;

create function private.shown_todos(p_viewer uuid, p_owner uuid, p_pair uuid)
returns table (seq bigint, id uuid, goal_id uuid, goal_is_active boolean, words text, day smallint,
  said_at timestamptz, done_at timestamptz, checked_by uuid, is_shared boolean, state text)
language sql stable set search_path = '' as $$
  select t.seq, t.id, t.goal_id, g.finished_at is null, t.words, t.day, t.said_at, t.done_at,
    t.checked_by, s.is_shared,
    case when t.done_at is not null then 'done'
      when t.said_at is not null and s.is_shared then 'waiting'
      else 'open' end
  from public.goals g
  join public.todos t on t.goal_id = g.id
  cross join lateral (
    select coalesce(t.pair_id = p_pair and g.pair_id = p_pair, false) as is_shared) s
  where g.user_id = p_owner
    and (p_viewer = p_owner or s.is_shared)
    and case when t.done_at is null then g.finished_at is null
      else t.done_at >= private.week_start() end;
$$;

create function private.goals_side(p_viewer uuid, p_owner uuid, p_pair uuid) returns jsonb
language sql stable set search_path = '' as $$
  with shown as (select * from private.shown_todos(p_viewer, p_owner, p_pair))
  select jsonb_build_object(
    'done', (select count(*) from shown where state = 'done'),
    'total', (select count(*) from shown),
    'goals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'title', g.title,
        'shared', coalesce(g.pair_id = p_pair, false),
        'done', (select count(*) from shown s where s.goal_id = g.id and s.state = 'done'),
        'total', (select count(*) from shown s where s.goal_id = g.id),
        'todos', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', s.id, 'words', s.words, 'day', s.day, 'state', s.state, 'shared', s.is_shared,
            'said_at', case when s.state = 'waiting' then s.said_at end,
            'checked_by', case when s.checked_by = p_viewer then 'me'
              when s.checked_by in (select user_id from public.pair_members where pair_id = p_pair)
              then 'them' end,
            'proof', case when s.state <> 'open' then (
              select p.picture_id || '.jpg' from public.proofs p where p.todo_id = s.id) end)
            order by case s.state when 'done' then 1 when 'waiting' then 2 else 3 end,
              s.done_at, case when s.state = 'waiting' then s.said_at end, s.seq)
          from shown s where s.goal_id = g.id), '[]'),
        'suggestions', coalesce((
          select jsonb_agg(jsonb_build_object('id', x.id, 'words', x.words, 'day', x.day)
            order by x.created_at, x.id)
          from public.suggestions x
          where x.goal_id = g.id and x.pair_id = p_pair and g.pair_id = p_pair
            and x.answered_at is null and p_viewer = p_owner), '[]'))
        order by g.seq)
      from public.goals g
      where g.user_id = p_owner and g.finished_at is null
        and (p_viewer = p_owner or g.pair_id = p_pair)), '[]'));
$$;

create function private.goals_of(p_user uuid) returns jsonb
language sql stable set search_path = '' as $$
  select all_of.goals || jsonb_build_object('version', md5(all_of.goals::text))
  from (
    select jsonb_build_object(
      'mine', private.goals_side(p_user, p_user, mine.pair_id),
      'theirs', case when theirs.user_id is not null
        then private.goals_side(p_user, theirs.user_id, mine.pair_id) end) as goals
    from (select p_user as id) me
    left join public.pair_members mine on mine.user_id = me.id
    left join public.pair_members theirs
      on theirs.pair_id = mine.pair_id and theirs.user_id <> me.id) all_of;
$$;

create function private.goals_result(p_user uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('ok', true, 'data', private.goals_of(p_user));
$$;
```

### Replaced functions

With `create or replace`, keeping the arguments. Everything not named here stays as it is.

| Function | Change |
| --- | --- |
| `private.status_of` | `data` gets `goals_version`: `private.goals_of(p_user) ->> 'version'` |
| `private.can_read_picture` | Also true for the caller's own proof or started proof, and for a proof whose to-do `shown_todos` gives the caller as `waiting` or `done`, if the proof's `pair_id` is the current pair |
| `private.can_write_picture` | Also true for the caller's name in `proof_uploads` |
| `public.start_picture` | Its two limits move to a private helper that also counts `proofs`, shared with `start_proof` |

The storage policies call the first two by name, so **no policy changes**, and the live check for `storage.allow_only_operation` still covers proofs.

## 3. Functions

All in `public`, `security definer`, `set search_path = ''`, `volatile` (`get_goals` is `stable`), caller only from `auth.uid()`, execute only for `authenticated`. Expected failures are returned, never raised. No argument has a default: the app always sends all of them.

| Function | Possible errors besides `not_signed_in` |
| --- | --- |
| `get_goals()` | |
| `add_goal(p_id uuid, p_title text, p_paired_at timestamptz)` | `gone`, `text_missing`, `text_too_long`, `too_many_goals`, `daily_limit` |
| `edit_goal(p_id uuid, p_title text)` | `gone`, `text_missing`, `text_too_long` |
| `change_goal(p_id uuid, p_action text, p_paired_at timestamptz)` | `gone`, `changed` |
| `add_todo(p_id uuid, p_goal_id uuid, p_words text, p_day integer)` | `gone`, `text_missing`, `text_too_long`, `too_many_todos`, `daily_limit` |
| `edit_todo(p_id uuid, p_words text, p_day integer)` | `gone`, `changed`, `text_missing`, `text_too_long` |
| `remove_todo(p_id uuid)` | |
| `suggest_todo(p_id uuid, p_goal_id uuid, p_words text, p_day integer)` | `gone`, `text_missing`, `text_too_long`, `too_many_suggestions`, `daily_limit` |
| `answer_suggestion(p_id uuid, p_add boolean)` | `gone`, `too_many_todos`, `daily_limit` |
| `start_proof(p_todo_id uuid)` | `gone`, `changed`, `daily_limit`, `storage_full` |
| `move_todo(p_id uuid, p_action text, p_seen timestamptz, p_proof_path text)` | `gone`, `changed`, `picture_not_uploaded`, `too_many_todos` (undo only) |

`start_proof` returns `StartProofResult`. All others return `GoalsResult`, with the caller's full, fresh goals. No result holds a user id, a pair id or an email.

### In every function that changes something

1. Lock the caller's profile `for no key update`. No row: `not_signed_in`.
2. Lock the goal, to-do or suggestion, then read its state **after** the wait, in a new statement. Always in the order profile, goal, to-do.
3. **`gone`** means missing, someone else's, finished, or not shown to the caller. All look the same, so nobody can test ids.
4. **A retry of something that worked** returns the goals and changes nothing. `p_id` is made on the phone; a null one gets a random id. An existing row with that id that belongs to the caller is a success; one that belongs to anyone else is `gone`, also when it appears at the same moment. A to-do and a suggestion never share an id, except a suggestion and the to-do it became: any other clash is `gone`. The one exception is `suggest_todo`, below.
5. Words go through `private.clean_text`, with the 4,000 byte check first. Empty: `text_missing`. Over 60 characters: `text_too_long`. A day outside 1 to 7 is saved as null.

### Goals

- **`add_goal`:** shared only if `p_paired_at` equals the current pair's `created_at`. The app sends `pair.paired_at` exactly as it got it, or null. If it does not match, the goal is private, so nothing can reach a person the owner did not know about.
- **`change_goal` `show`:** `p_paired_at` must match the current pair, or `changed`. Already shown: success. Otherwise, in one go: detach proofs of its to-dos that are not done; set the new `pair_id` and `said_at = null` on to-dos with `from_pair_id` null that are not done, or that have no `pair_id` and were checked by the owner; then set the goal's `pair_id`.
- **`finish`:** sets `finished_at`. Its open to-dos and suggestions stop showing. Done ones still count this week. All of it is kept for Memories. Finishing twice is a success.
- **`remove`:** deletes the goal, its to-dos and its suggestions. Already missing: success. A finished goal: `gone`, because it is kept for Memories.

### To-dos

- **`add_todo`:** own goal only. `pair_id` is the current pair if the goal is shown to it, otherwise null.
- **`edit_todo`:** own and open only. Waiting or done: `changed`.
- **`remove_todo`:** own, in any state. Missing or someone else's: success, with nothing done.
- **`start_proof`:** own, shown to the other person and open, otherwise `changed`. It works like `start_picture`, on `proof_uploads`: the same name until it is used, given up to `forgotten_uploads` if its pair has ended.

`move_todo` allows only these moves. Anything else is `changed`.

| Action | Who | From | To |
| --- | --- | --- | --- |
| `did_it` | owner, shared | open | waiting: `said_at` is now. With a path, the proof is attached. |
| `take_back` | owner, shared | waiting | open: `said_at` is null, proof detached |
| `check_off` | the other person | waiting, and `p_seen` equals `said_at` | done: `done_at` is now, `checked_by` is the caller |
| `check_off` | owner, not shared | open | the same |
| `not_yet` | the other person | waiting, and `p_seen` equals `said_at` | open, as `take_back` |
| `undo` | whoever checked it off | done, still showing | what it was: `done_at` and `checked_by` null. Refused with `too_many_todos` when the goal already has 10 not done |

- **Already there:** the caller gets a success if the to-do is already as asked. `check_off` only if they are the one who checked it. `did_it` only with the very proof that is attached, or with none if none is. Without a proof, or with a different one, while one is attached: `changed`.
- **`p_seen`** is the `said_at` on the screen. Without it, someone could check off a second "I did it", with another picture, that they never saw.
- **Proof:** the path must be the caller's in `proof_uploads`, for the current pair, with a file in the bucket. Otherwise `picture_not_uploaded`. A null path means no proof. `size_bytes` as in `finish_picture`.
- A detached proof keeps its row with `todo_id` null. Only its owner can read it, and it still counts towards their space.

**Two people at once:** the row lock makes one wait for the other. The first tap wins, and the second gets `changed`. Tested on Postgres 16: 3,128 mixed calls from 16 connections, no deadlock.

### Suggestions

- **`suggest_todo`:** on the other person's shown, active goal. Lock that goal `for key share`, so that removing it at the same moment gives `gone` and not a raised error. Do the same in `add_todo`. First delete the caller's suggestions from other pairs, and those answered over 24 hours ago. The same id again, while unanswered, updates the words and day; with the same words and day that is simply a retry. Changing one that was already answered, is on a finished goal, or belongs to an ended pair gives `gone`, and so does the same id with another goal.
- **`answer_suggestion`:** own active goal and the current pair only. Yes adds a to-do **with the suggestion's id**, `pair_id` and `from_pair_id` set to the pair. Both answers set `answered_at`. Only the same answer again is a retry; the other one is `gone`. The other person is not told about a No.

### Limits

| What | Limit | Error |
| --- | --- | --- |
| Active goals | 5 a person | `too_many_goals` |
| To-dos not done | 10 a goal | `too_many_todos` |
| New goals | 20 in 24 hours | `daily_limit` |
| New to-dos | 50 in 24 hours, a person | `daily_limit` |
| Suggestions waiting, not counting those on finished goals | 3 from one person | `too_many_suggestions` |
| Suggestions made | 10 in 24 hours | `daily_limit` |
| Pictures and proofs together, with forgotten files | 30 in 24 hours | `daily_limit` |
| Their size together | 250 MB a person | `storage_full` |

Adding a suggestion counts as a new to-do for its owner.

## 4. App: data

- **Polling is the same as before, with one addition:** someone solo who has a goal polls every 15 seconds on Home and Goals, so a new week shows. The status now has `goals_version`. When it differs from the `version` in hand, call `get_goals()`, once at a time. So a poll stays small, and the goals are sent only after a change. They are usually up to about 20 KB. In an extreme week, with the most to-dos done every day, a side can reach about 140 KB, which is accepted. Also load them after the first status, and refresh the status whenever Goals or Home gets focus.
- Every goal function answers with fresh goals. Use them at once.
- Goals have their own queue, one change at a time, apart from moods and pairing. If a change starts after a `get_goals` was sent, throw that answer away. Clear everything when the signed-in user changes, and drop `theirs` as soon as a status says the pair ended.
- **`gone` and `changed`:** show the message and load the goals. **`network`:** the same as for a mood, so it counts as unresolved and polls every 15 seconds, also when solo. **A reload of the goals that failed** is unresolved too, until one works.
- Make the id when the screen opens, not at each tap, so trying again after a lost reply cannot add it twice.
- If the first load of goals fails, Goals shows the message and "Try again". Home leaves its two goal rows out.
- **Proof pictures** use the same pipeline as section 4 of moods-and-pictures.md: pick, shrink, strip, then `start_proof`, upload, `move_todo`. They take turns with other uploads. After a lost reply, call `move_todo` again with the same path; only after `picture_not_uploaded` start over. Leaving the screen before the last step stops it.
- **Proof files on the phone:** same folder, same JPEG check, same signed URLs. The files to keep are now the status's pictures **and** every `proof` in the goals. Do not delete unnamed files until the first goals have arrived, or every launch downloads them again.

## 5. App: screens

The boards are `/home/claude/design/GoalsFun.dc.html` (own side), `GoalsPlus.dc.html` (the other side, with proof) and `HomePlus.dc.html` (Home's two rows). Coordinates, colors and paths are exact there. Leave out both "Nudge" buttons. The look rules in moods-and-pictures.md, section 7 still hold.

### `/goals`

- **Paired:** the "You" and "{partner}" buttons with their small heart pictures, as drawn. **Solo:** without them, and the header is that much shorter.
- **The goal's title** has a small pen-drawn arrow after it and opens `/goal-list`. That is the only addition to the board. Beside it: "3 of 5 this week". The first goal shows until another is chosen; the choice is kept for each side while the app is open. When the pair changes, both the side and the chosen goal start over. A new goal opens right away after saving.
- **Plus**, on the own side only: "Add a to-do", to `/edit-todo`. With no goal yet it is "Add a goal", to `/edit-goal`.
- **The trail:** hearts take turns at x 42 and 82, 65 apart, more if a row grows. From one heart to the next the dashed line is `C x0∓18 y0+34, x1±18 y1-34, x1 y1`, bending outwards, as on the board. Filled with a tick: done. Dashed: waiting. Outline: open. The flag ends it.
- With reduce motion off, the dashed line drifts and a heart that becomes done pops. Nothing else is new.

| Row | Second line | Button |
| --- | --- | --- |
| Own, open, shared | "by Friday", or nothing | "I did it", to `/did-it` |
| Own, open, not shared | the same, and "only you see this" if the goal itself is shown | "Done", which checks it off at once |
| Own, waiting | "waiting for {partner}" | none, as drawn |
| Theirs, open | "by Friday", or nothing | none |
| Theirs, waiting | "{partner} says it's done" | "Check off". With a proof, the taped picture below, as drawn |
| Done | "{partner} checked it", "you checked it", or "checked off". Also "only you see this" if the goal is shown but this to-do is not | "Undo", only right after the person's own tap and until they leave the page |

Tapping a row opens `/edit-todo` for an own open one, otherwise `/todo`, except someone else's open one, which does nothing.

**Beside the flag,** with n still to go. Own: "Add a small to-do for this week" with none, which is a button to `/edit-todo`, "{n} to go and the week is yours", "The week is yours" at 0. Theirs: "{partner} is getting started" with none done and none waiting, "{partner} is on the way" under half, also with none done but something waiting, "{partner} is halfway there" at half, "{partner} is almost there" over half, "{partner} did it all" at the end. With no to-dos on their side: "Nothing here this week".

**The pink card** at the bottom, one at a time, first that fits:

| Side | When | Text | Buttons |
| --- | --- | --- | --- |
| Own | a suggestion waits on any own goal, oldest first | "{partner} suggested", with "for {goal}" if another goal is showing / the words, and "by Friday" if it has a day | "Add", "No" |
| Own | this goal is not shown while paired | "Only you see this goal" / "Show it to {partner}?" | "Show" |
| Theirs | always | "Got an idea for {partner}?" / "Suggest a to-do" | "Suggest", to `/edit-todo` |

"Show" first asks "Show {goal} to {partner}? They'll see its to-dos too, and you can't hide it again." with "Cancel" and "Show".

**Empty** pages show a dashed heart, the dashed line and the flag above the text. Own: "What do you want to get done?" and "Add a goal". Theirs: "No goals from {partner} yet.", with no card. **Guest:** the header, "Sign in to set your goals.", "Sign in" and the link "Create an account". After signing in they land on `/home`, as from Home.

### The other screens

All in the plain form look (`FormPage`), on top of the tabs. Allowed for solo and paired, not for a guest.

| Route | Contents |
| --- | --- |
| `/goal-list?of=me` or `them` | "Your goals" or "{partner}'s goals". Each goal with its count; a tap shows it on Goals. Own ones also have "Edit", and "only you see this" while paired and not shown. "New goal" comes first, on the own list. |
| `/edit-goal`, or `?id=` | "New goal" or "Edit goal". "What do you want to get done?", "Save". For a new one while paired: "{partner} will see this goal." For an existing one: "Mark as finished" and "Remove". |
| `/edit-todo?goal=`, or `?id=` | "New to-do", "Edit to-do", or "Suggest a to-do" on their goal. "One small thing", seven day buttons under "By a day, if you like" where a second tap clears it, then "Save" or "Suggest". For an existing one: "Remove". |
| `/did-it?id=` | "I did it". The words, "Add a picture if you like", "Take a picture", "Choose a picture", the picked one taped as on the board, "Remove the picture", and the main button "Tell {partner}". While it goes: "Sending". |
| `/todo?id=` | The words, and the proof large and whole, taped. Theirs, waiting: "{partner} says it's done", "Check off", "Not yet". Own, waiting: "waiting for {partner}", "It's not done yet". Own, done: "Remove". |

- "Mark as finished" asks "Finish {goal}? It leaves Goals. What you did still counts this week." with "Cancel" and "Finish". Then Goals opens, and shows and announces "You finished {goal}!". "Remove" asks "Remove {goal or to-do}? This can't be undone." with "Cancel" and "Remove".
- New forms put the cursor in the first field.
- After saving, answering or removing, go back, **but only if that form is still the open screen**. An answer that arrives after the person left must not close something else. After a suggestion, say and announce "Suggested." on Goals.
- If what a screen is about disappears while it is open, go back to Goals and show the `gone` message.
- "Not yet" says nothing more to either person. The to-do is simply open again.

### Home

Signed in, the light panel holds two rows, as `HomePlus`:

1. If something of theirs waits, the one that has waited longest: its words, "{partner} says it's done", "Check off". The words open `/todo`. After the tap it stays, struck through, with "You checked it off" and "Undo", until the person leaves Home. If nothing waits: the "How are you?" row, as now. The mood is always one tap away on the person's own name.
2. "This week's goals" and "You 3 of 5, {partner} 2 of 4", to `/goals`. Solo: "3 of 5". A side with no to-dos is left out; with neither, "Add a to-do" if they have a goal, otherwise "Add a goal".

A guest keeps the one row of today.

## 6. Tests

**Backend** (PGlite, `supabase/tests/goals.test.ts`). `openDb`, `runAs` and `runAsStorage` stay as they are. Must cover:
- every error from every function, the exact shapes, no ids of people or pairs in any result
- **who sees what**, for goals, to-dos, suggestions, proof rows and proof files: solo, paired and not shown, shown, unpaired, a new pair before and after showing, the same person again, the old partner's account deleted, and a third person throughout
- a goal added or shown with the wrong `p_paired_at`
- every row of the `move_todo` table, every move it leaves out, each retry, and an old `p_seen`
- the week: just before and at Monday 12:00 UTC, on both sides, done and not done
- counts, order, finished goals, removed goals; `goals_version` equal to `version` in `get_goals`, and different after every kind of change and a new week
- every limit; proofs counted in `start_picture`, and pictures in `start_proof`
- a proof can be uploaded, not replaced once attached, not read by the other person before "I did it" or after "not yet", and never finished as a picture with `finish_picture`
- **the migration on a database that already has people, pairs, moods and pictures**: nothing changes and the old functions still work
- the new tables and functions in `schema.test.ts`. Still only two private functions can be run by `authenticated`.

On a real Postgres, by hand: `take_back` against `check_off`, `suggest_todo` against removing the goal, `change_goal` `show` against `unpair`, and the same `p_id` sent twice at once. No deadlock and no raised error.

**App.** Must cover: goals loaded only when the version changes; late answers dropped; a new user and an unpair clearing them; each row of the tables above; Undo gone after leaving; a late answer that closes nothing; the side and goal starting over with a new pair; a lost reply on adding and on a proof; the two confirmations; proof files kept, checked and deleted; guest, solo and paired; reduce motion. One integration test against the real migration: a solo goal, pairing, nothing seen, Show, a suggestion added, "I did it" with a proof, check off, then unpair and nothing seen.

## 7. Order of work

Both sides can start together. Only the app's integration tests need the migration, so the backend builder commits it first. No new packages are needed.

**Live:** run the migration first, then update the app. The app from slice 2 ignores the new field. The new app does not work without it. After running it, check that a mood picture still sends, because `start_picture` and both file checks were replaced.
