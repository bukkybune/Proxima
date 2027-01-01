# Contract: goals, lists and to-dos

It builds on [contract.md](contract.md) and [moods-and-pictures.md](moods-and-pictures.md). Types: `src/types/goals.ts`. If something here is wrong or missing, raise it with the architect.

- **Live (slice 3):** goals, weekly to-dos, suggestions, proof pictures. Migration `20261224000000_goals.sql`, already run: **never edit it**.
- **Live (slice 4):** lists of goals, to-dos without a goal, goals that can be checked off and un-checked, and the paper look for every form. Migration `20261225000000_lists.sql`, already run: **never edit it**.
- **What people see is simpler than the data (Bukky, December 24):** a goal is only something to check off, and there is one list of to-dos. The database still keeps a to-do under a goal. Section 6 is what counts for the screens.

This file describes how everything works **after slice 4**. "New" marks what slice 4 adds or changes in the database.

**Not here yet, with no button or line in its place:** check-in times, repeating to-dos, hiding a goal again, showing a private loose to-do, sharing a list as a whole, reordering.

## 1. The rules

**What there is.** A person has lists, and a list holds goals. Every goal is in exactly one list. A person also has to-dos, all in one place. A to-do may say which goal it is for. In the data it then belongs to that goal; without one it is a **loose** to-do.

**Who checks off a to-do.** If the other person can see it, they check it off, after its owner says "I did it". If nobody else can see it, its owner does. That covers solo, paired, in a goal and loose.

**Who checks off a goal.** Always its owner, and they can take it back. A reached goal stays in its list with a filled heart. It is the same thing as slice 3's "finished": the column is still `finished_at`, and goals finished before slice 4 come back as reached. While a goal is reached its open to-dos are put away, not deleted. They return if it is un-checked, and one that was waiting is waiting again.

**The week** turns over at **Monday 12:00 UTC**, for everyone at the same moment. By then Sunday is over everywhere. In Nashville that is early Monday morning, in Lagos Monday at 13:00. Phones never work out the week. A to-do that is not done has no week, so it is simply still there. A done one shows during the week it was checked off, and is kept after that.

**Counts** are the hearts the person looking can see, over goals, reached goals and loose to-dos together.

**Days** are a weekday, not a date. "by Friday" moves on with the to-do, and nothing is ever late.

**Privacy**
- Goals and to-dos carry a `pair_id`. The other person sees a to-do only if its `pair_id` is the current pair, and its goal's too when it has one. No foreign key, for the same reason as `moods`: deleting an account must never expose or delete the survivor's things.
- A goal or loose to-do made while paired is shared from the start, unless its owner chooses **"Only you see this"** before saving. Then it is saved with a null `p_paired_at`, like one made alone: a private goal can be shown later, a private loose to-do can't. What was shown can't be hidden.
- **When a pair starts, nothing is shared.** A goal stays private until its owner taps "Show" and confirms. A loose to-do made alone, or in an earlier pair, stays private, marked "only you see this". The one way out is its owner: an open to-do in a private goal is shown together with that goal.
- Showing a goal shares its title, its list's name, and the to-dos its owner wrote: the open ones, and those they checked off alone. Never what was done in an earlier pair, a proof from one, or a to-do that an earlier person suggested.
- **A list has no privacy of its own.** The other person sees its name once it holds a goal they can see, and only those goals in it. The heart count they see leaves the others out.
- **Moving a to-do never reveals it.** After a move the other person sees it only if they saw it before **and** they see the new place. Otherwise it is private.
- After an unpair nothing is deleted and nothing has to run: an old `pair_id` is just no longer current.

## 2. Data model

`20261225000000_lists.sql` is pasted whole into the live SQL Editor and is all or nothing: no `begin`/`commit`, no `psql` commands, nothing in `storage`. It starts with exactly this. It was run on a database with goals, finished goals, waiting to-dos and suggestions in it: every row was kept, and people without goals got no list.

```sql
create table public.lists (
  seq bigint generated always as identity primary key,
  id uuid not null unique,
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 40),
  created_at timestamptz not null default now()
);
create index lists_user_id_idx on public.lists (user_id);
alter table public.lists enable row level security;
revoke all on public.lists from public, anon, authenticated;
revoke all on sequence public.lists_seq_seq from public, anon, authenticated;

-- Every goal is in one list. The ones there are now go into one called "My goals" for each person.
alter table public.goals add column list_id uuid;
insert into public.lists (id, user_id, name)
select gen_random_uuid(), user_id, 'My goals' from public.goals group by user_id;
update public.goals g set list_id = l.id from public.lists l where l.user_id = g.user_id;
alter table public.goals
  alter column list_id set not null,
  add foreign key (list_id) references public.lists (id);
create index goals_list_id_idx on public.goals (list_id);

-- A to-do without a goal is one for "just this week", so its owner is written down.
alter table public.todos add column user_id uuid;
update public.todos t set user_id = g.user_id from public.goals g where g.id = t.goal_id;
alter table public.todos
  alter column user_id set not null,
  alter column goal_id drop not null,
  add foreign key (user_id) references public.profiles (id) on delete cascade;
create index todos_user_id_idx on public.todos (user_id);

alter table public.suggestions add column to_user uuid;
update public.suggestions s set to_user = g.user_id from public.goals g where g.id = s.goal_id;
alter table public.suggestions
  alter column to_user set not null,
  alter column goal_id drop not null,
  add foreign key (to_user) references public.profiles (id) on delete cascade;
create index suggestions_to_user_idx on public.suggestions (to_user);
```

`lists.id` has no `on delete` rule on purpose: a list with goals cannot be deleted by mistake. Deleting an account still removes everything (tested).

### Reading

`shown_todos` is the only place that decides who sees which to-do. Everything else asks it.

```sql
-- Room for this many more to-dos that are not done: 10 in a goal, 20 without one, 100 in all.
create function private.has_todo_room(p_user uuid, p_goal uuid, p_more integer) returns boolean
language sql stable set search_path = '' as $$
  select count(*) filter (where t.goal_id is not distinct from p_goal) + p_more
      <= case when p_goal is null then 20 else 10 end
    and count(*) filter (where g.finished_at is null) + p_more <= 100
  from public.todos t
  left join public.goals g on g.id = t.goal_id
  where t.user_id = p_user and t.done_at is null;
$$;

create or replace function private.shown_todos(p_viewer uuid, p_owner uuid, p_pair uuid)
returns table (seq bigint, id uuid, goal_id uuid, goal_is_active boolean, words text, day smallint,
  said_at timestamptz, done_at timestamptz, checked_by uuid, is_shared boolean, state text)
language sql stable set search_path = '' as $$
  select t.seq, t.id, t.goal_id, g.finished_at is null, t.words, t.day, t.said_at, t.done_at,
    t.checked_by, s.is_shared,
    case when t.done_at is not null then 'done'
      when t.said_at is not null and s.is_shared then 'waiting'
      else 'open' end
  from public.todos t
  left join public.goals g on g.id = t.goal_id
  cross join lateral (
    select coalesce(t.pair_id = p_pair and (t.goal_id is null or g.pair_id = p_pair), false)
      as is_shared) s
  where t.user_id = p_owner
    and (p_viewer = p_owner or s.is_shared)
    and case when t.done_at is null then g.finished_at is null
      else t.done_at >= (select private.week_start()) end;
$$;

create or replace function private.goals_side(p_viewer uuid, p_owner uuid, p_pair uuid) returns jsonb
language sql stable set search_path = '' as $$
  with shown as materialized (
    select * from private.shown_todos(p_viewer, p_owner, p_pair)
  ), places as (
    select s.goal_id,
      count(*) filter (where s.state = 'done') as done,
      count(*) as total,
      jsonb_agg(jsonb_build_object(
        'id', s.id, 'words', s.words, 'day', s.day, 'state', s.state, 'shared', s.is_shared,
        'said_at', case when s.state = 'waiting' then s.said_at end,
        'checked_by', case when s.checked_by = p_viewer then 'me'
          when s.checked_by in (select user_id from public.pair_members where pair_id = p_pair)
          then 'them' end,
        'proof', case when s.state <> 'open' then (
          select p.picture_id || '.jpg' from public.proofs p where p.todo_id = s.id) end)
        order by case s.state when 'done' then 1 when 'waiting' then 2 else 3 end,
          s.done_at, case when s.state = 'waiting' then s.said_at end, s.seq) as todos
    from shown s
    group by s.goal_id
  ), ideas as (
    select x.goal_id,
      jsonb_agg(jsonb_build_object('id', x.id, 'words', x.words, 'day', x.day)
        order by x.created_at, x.id) as suggestions
    from public.suggestions x
    where x.to_user = p_owner and p_viewer = p_owner and x.pair_id = p_pair
      and x.answered_at is null
    group by x.goal_id
  ), seen as (
    select g.seq, g.list_id, g.finished_at is not null as is_reached,
      jsonb_build_object(
        'id', g.id, 'list_id', g.list_id, 'title', g.title,
        'shared', coalesce(g.pair_id = p_pair, false),
        'done', coalesce(p.done, 0), 'total', coalesce(p.total, 0),
        'todos', coalesce(p.todos, '[]'),
        'suggestions', case when g.pair_id = p_pair and g.finished_at is null
          then coalesce(i.suggestions, '[]') else '[]' end) as goal
    from public.goals g
    left join places p on p.goal_id = g.id
    left join ideas i on i.goal_id = g.id
    where g.user_id = p_owner and (p_viewer = p_owner or g.pair_id = p_pair)
  )
  select jsonb_build_object(
    'done', (select count(*) from shown where state = 'done'),
    'total', (select count(*) from shown),
    'lists', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name) order by l.seq)
      from public.lists l
      where l.user_id = p_owner
        and (p_viewer = p_owner or l.id in (select list_id from seen))), '[]'),
    'goals', coalesce((select jsonb_agg(goal order by seq) from seen where not is_reached), '[]'),
    'reached', coalesce((select jsonb_agg(goal order by seq) from seen where is_reached), '[]'),
    'loose', jsonb_build_object(
      'todos', coalesce((select todos from places where goal_id is null), '[]'),
      'suggestions', coalesce((select suggestions from ideas where goal_id is null), '[]')));
$$;

create or replace function private.goals_of(p_user uuid) returns jsonb
language sql stable set search_path = '' as $$
  with both_sides as materialized (
    select jsonb_build_object(
      'mine', private.goals_side(p_user, p_user, mine.pair_id),
      'theirs', case when theirs.user_id is not null
        then private.goals_side(p_user, theirs.user_id, mine.pair_id) end) as goals
    from (select p_user as id) me
    left join public.pair_members mine on mine.user_id = me.id
    left join public.pair_members theirs
      on theirs.pair_id = mine.pair_id and theirs.user_id <> me.id
  )
  select goals || jsonb_build_object('version', md5(goals::text)) from both_sides;
$$;
```

`goals_of` must work out both sides **once**, hence `materialized`. Without it Postgres does all the work twice. The week start is a subquery for the same reason: it would otherwise run for every to-do ever done.

### Other private functions

| Function | Change |
| --- | --- |
| `database_level()` | New. Returns `4`. **Every later migration replaces it with the next number.** |
| `status_of` | `data` gets `level`: `private.database_level()` |
| `todo_limit` | `has_todo_room` for one more, then 50 made in 24 hours, counted by `todos.user_id` |
| `lock_todo` | Finds the owner in `todos.user_id`, and works without a goal. Below. |

```sql
create or replace function private.lock_todo(p_viewer uuid, p_id uuid)
returns table (goal_id uuid, owner_id uuid, pair_id uuid, said_at timestamptz, checked_by uuid,
  is_shared boolean, state text)
language plpgsql volatile set search_path = '' as $$
declare
  v_goal_id uuid;
  v_owner_id uuid;
begin
  select t.goal_id into v_goal_id from public.todos t where t.id = p_id;
  perform 1 from public.goals g where g.id = v_goal_id for no key update;
  select t.user_id into v_owner_id from public.todos t where t.id = p_id for no key update;
  return query
    select s.goal_id, v_owner_id, m.pair_id, s.said_at, s.checked_by, s.is_shared, s.state
    from (select p_viewer as id) viewer
    left join public.pair_members m on m.user_id = viewer.id
    cross join lateral private.shown_todos(p_viewer, v_owner_id, m.pair_id) s
    where s.id = p_id and s.goal_is_active;
end;
$$;
```

A trap in `plpgsql`: put a `case … end` inside an `if` in parentheses, or its `then` ends the condition.

## 3. Functions

All in `public`, `security definer`, `set search_path = ''`, `volatile` (`get_goals` is `stable`), caller only from `auth.uid()`, execute only for `authenticated`. Expected failures are returned, never raised. No argument has a default: the app always sends all of them. `start_proof` returns `StartProofResult`, all others `GoalsResult` with the caller's full, fresh goals. No result holds a user id, a pair id or an email.

| Function | Possible errors besides `not_signed_in` |
| --- | --- |
| `get_goals()` | |
| **New** `add_list(p_id uuid, p_name text)` | `gone`, `text_missing`, `words_too_long`, `too_many_lists` |
| **New** `edit_list(p_id uuid, p_name text)` | `gone`, `text_missing`, `words_too_long` |
| **New** `remove_list(p_id uuid)` | `list_not_empty` |
| **New** `add_list_goal(p_id uuid, p_list_id uuid, p_title text, p_paired_at timestamptz)` | `gone`, `text_missing`, `text_too_long`, `too_many_goals`, `daily_limit` |
| **New** `save_goal(p_id uuid, p_title text, p_list_id uuid)` | `gone`, `text_missing`, `text_too_long`, `too_many_goals` |
| `change_goal(p_id uuid, p_action text, p_paired_at timestamptz)` | `gone`, `changed`, `too_many_todos` (`reopen` only) |
| `add_todo(p_id uuid, p_goal_id uuid, p_words text, p_day integer)` | `gone`, `text_missing`, `text_too_long`, `too_many_todos`, `daily_limit` |
| **New** `add_week_todo(p_id uuid, p_words text, p_day integer, p_paired_at timestamptz)` | the same |
| **New** `save_todo(p_id uuid, p_words text, p_day integer, p_goal_id uuid)` | `gone`, `changed`, `text_missing`, `text_too_long`, `too_many_todos` |
| `remove_todo(p_id uuid)` | |
| `suggest_todo(p_id uuid, p_goal_id uuid, p_words text, p_day integer)` | `gone`, `text_missing`, `text_too_long`, `too_many_suggestions`, `daily_limit` |
| **New** `suggest_week_todo(p_id uuid, p_words text, p_day integer, p_paired_at timestamptz)` | the same, and `changed` |
| `answer_suggestion(p_id uuid, p_add boolean)` | `gone`, `too_many_todos`, `daily_limit` |
| `start_proof(p_todo_id uuid)` | `gone`, `changed`, `daily_limit`, `storage_full` |
| `move_todo(p_id uuid, p_action text, p_seen timestamptz, p_proof_path text)` | `gone`, `changed`, `picture_not_uploaded`, `too_many_todos` (`undo` only) |

**Kept only for the app that is installed now:** `add_goal(p_id, p_title, p_paired_at)`, `edit_goal(p_id, p_title)` and `edit_todo(p_id, p_words, p_day)`. The new app never calls them. A later migration can drop them.

### In every function that changes something

1. Lock the caller's profile `for no key update`. No row: `not_signed_in`.
2. Lock the goal, to-do or suggestion, then read its state **after** the wait, in a new statement. Always in the order profile, goal, to-do.
3. **`gone`** means missing, someone else's, or not shown to the caller. For to-dos also: in a reached goal. All look the same, so nobody can test ids.
4. **A retry of something that worked** returns the goals and changes nothing. `p_id` is made on the phone; a null one gets a random id. An existing row with that id that belongs to the caller is a success; one that belongs to anyone else is `gone`, also when it appears at the same moment. A to-do and a suggestion never share an id, except a suggestion and the to-do it became.
5. Words go through `private.clean_text`, with the 4,000 byte check first. Empty: `text_missing`. Over 60 characters: `text_too_long`. A list's name: over 40, `words_too_long`. A day outside 1 to 7 is saved as null.
6. **`p_paired_at`** is the status's `pair.paired_at` exactly as the app got it, or null. It ties what is made to the person its owner saw on the screen.

### Lists

- **`edit_list`, `remove_list`:** own only. Removing a missing or someone else's list is a success with nothing done. **A list with any goal in it, reached or not, is `list_not_empty`.** So nobody loses goals by removing a list: they move or remove them first.

### Goals

- **`add_list_goal`:** into an own list. Shared only if `p_paired_at` equals the current pair's `created_at`, otherwise private.
- **`save_goal`:** title and list together, for a goal that is reached or not. Its `pair_id` never changes. 10 goals already in another list: `too_many_goals`.
- **`change_goal` `show`:** as built, but what the current person suggested is shown too. What someone in an earlier pair suggested never is. A reached goal: `gone`.
- **`finish`:** sets `finished_at`. **`reopen`** (new) clears it, unless its open to-dos would take the person over 100: `too_many_todos`. Either one twice is a success.
- **`remove`:** as built. A reached goal is `gone`, because it has a page in Memories: un-check it first.
- **`add_goal`** (old app): the same, into the person's oldest list named "My goals" with room, or a new one with that name. Never another list, whose name the old app would not warn about. The old limit of 5 goals is gone.

### To-dos

- **`add_todo`:** own goal that is not reached. `pair_id` is the current pair if the goal is shown to it, otherwise null. **`add_week_todo`:** loose, with `pair_id` from `p_paired_at`.
- Every insert into `todos` sets `user_id`, the owner, also in `answer_suggestion`.
- **`save_todo`:** own and open only, otherwise `changed`. Saves words, day and place together. `p_goal_id` null is for no goal; otherwise an own goal that is not reached, locked `for key share`. If the place is another one, check only the new place's own limit (10 or 20), then:

```sql
-- Seen after the move only by someone who saw it before, and only if they see its new place.
-- An old "I did it" and its picture were for someone else.
update public.proofs set todo_id = null where todo_id = p_id;
update public.todos set goal_id = p_goal_id, said_at = null,
  pair_id = case when v_todo.is_shared and (p_goal_id is null or exists (
    select 1 from public.goals where id = p_goal_id and pair_id = v_todo.pair_id))
    then v_todo.pair_id end
  where id = p_id;
```

- **`remove_todo`:** own, in any state and any place. Missing or someone else's: success, with nothing done.
- **`start_proof`:** own, shown to the other person and open, otherwise `changed`. As built, also for a loose one.

`move_todo` allows only these moves. Anything else is `changed`.

| Action | Who | From | To |
| --- | --- | --- | --- |
| `did_it` | owner, shared | open | waiting: `said_at` is now. With a path, the proof is attached. |
| `take_back` | owner, shared | waiting | open: `said_at` is null, proof detached |
| `check_off` | the other person | waiting, and `p_seen` equals `said_at` | done: `done_at` is now, `checked_by` is the caller |
| `check_off` | owner, not shared | open | the same |
| `not_yet` | the other person | waiting, and `p_seen` equals `said_at` | open, as `take_back` |
| `undo` | whoever checked it off | done, still showing | what it was. Refused with `too_many_todos` without room, for the **owner** of the to-do |

- **Already there:** a success if the to-do is already as asked. `check_off` only if they are the one who checked it. `did_it` only with the very proof that is attached, or with none if none is; otherwise `changed`.
- **`p_seen`** is the `said_at` on the screen, so nobody checks off a second "I did it" they never saw.
- **Proof:** the path must be the caller's in `proof_uploads`, for the current pair, with a file in the bucket. Otherwise `picture_not_uploaded`. A detached proof keeps its row with `todo_id` null. Only its owner can read it, and it still counts towards their space.

### Suggestions

- **`suggest_todo`:** on the other person's shown goal that is not reached, as built. It now also sets `to_user`, the goal's owner. **`suggest_week_todo`:** a loose one for the other person. `p_paired_at` must match the current pair, or `changed`.
- Both: the same id again, while unanswered and for the same place, updates the words and day. An answered one, another place or an ended pair is `gone`. Tidying up, 3 waiting and 10 a day count both kinds. **Use a left join to `goals` when counting,** or loose ones are missed.
- **`answer_suggestion`:** `to_user` is the caller, the pair is current, and its goal, if it has one, is shown and not reached. Yes adds a to-do in the same place **with the suggestion's id**, `pair_id` and `from_pair_id` set to the pair. Only the same answer again is a retry. The other person is not told about a No.

### Limits

| What | Limit | Error |
| --- | --- | --- |
| Lists | 10 a person | `too_many_lists` |
| Goals, reached ones too | 10 a list | `too_many_goals` |
| To-dos not done | 10 a goal, 20 loose, 100 a person | `too_many_todos` |
| New goals | 20 in 24 hours | `daily_limit` |
| New to-dos | 50 in 24 hours, a person | `daily_limit` |
| Suggestions waiting, not counting those on reached goals | 3 from one person | `too_many_suggestions` |
| Suggestions made | 10 in 24 hours | `daily_limit` |
| Pictures and proofs together, with forgotten files | 30 in 24 hours | `daily_limit` |
| Their size together | 250 MB a person | `storage_full` |

## 4. The installed app and the new database

**Order: migration first, then the app.** Between the two, the installed app keeps working. Its whole test suite passes against the new database, 552 tests. Three things look different until it is updated:

- New goals it makes go into the list "My goals".
- If the other person already has the new app, the week's numbers can include loose to-dos that the old app does not show.
- It allows more than 5 goals, while its own message still says 5.

**An app newer than its database** used to say only "Something went wrong". Now:

- The status has `level`. If it is missing or below `NEEDED_DATABASE_LEVEL` in `src/types/pairing.ts`, the wrapper returns `update_database` when `__DEV__` is true, otherwise `not_ready`.
- So do, for every function, HTTP status 404 (no such function) and an `ok: true` answer in the wrong shape.
- It shows on the page that already appears when the first status fails, with "Try again" and "Sign out". It counts as unresolved, so the app carries on by itself within 15 seconds of the SQL being run. Nobody is signed out.
- `level` is checked before the rest of the shape. A higher level than needed is fine.
- A database test compares `private.database_level()` with `NEEDED_DATABASE_LEVEL`, so nobody can forget one of them.

## 5. App: data

- **Polling:** as in contract.md. Someone solo with a goal or a loose to-do also polls every 15 seconds on Home and Goals, so a new week shows. When `goals_version` differs from the `version` in hand, call `get_goals()`, once at a time. Also after the first status. Refresh the status whenever Goals or Home gets focus.
- Every goal function answers with fresh goals. Use them at once.
- Goals have their own queue, one change at a time. If a change starts after a `get_goals` was sent, throw that answer away. Clear everything when the signed-in user changes, and drop `theirs` as soon as a status says the pair ended.
- **`gone` and `changed`:** show the message and load the goals. **`network`**, and a reload that failed, are unresolved: see contract.md.
- Make the id when the screen opens, not at each tap. **On a new suggestion, make a new id when another place is chosen.**
- **"Start a new list" while making a goal** is two calls: `add_list`, then `add_list_goal`. Keep both ids. If the second fails, saving again repeats both safely.
- If the first load of goals fails, Goals shows the message and "Try again". Home leaves its goal rows out.
- **Proof pictures** use the pipeline in moods-and-pictures.md, section 4, ending in `start_proof`, upload, `move_todo`. After a lost reply, call `move_todo` again with the same path; only after `picture_not_uploaded` start over. Leaving the screen before the last step stops it.
- **Proof files on the phone:** keep the status's pictures and every `proof` in `goals`, `reached` and `loose`, on both sides. Do not delete unnamed files until the first goals have arrived.
- A list's goals are `goals` then `reached` with its `list_id`. Its hearts on the note: reached ones first.

## 6. App: screens

Boards in `/home/claude/design/lists/`: `ListsNotes`, `ListOpen`, `GoalOpen`, `TodoEdit`, `GoalNew`. From `GoalsLists` only the plus menu. In `/home/claude/design/`: `GoalsPlus` for the proof picture on the trail, `HomePlus` for Home. Coordinates, colors and paths are exact there. The paper look for all forms is in moods-and-pictures.md, section 7.

`GoalOpen` is no longer a page: only its trail, now on `/goals`, is still used.

**Goals is a small stack inside its tab:** `/goals` and `/goals/list?id=&of=`, with `of` being `me` or `them`. The bottom bar stays, as on the boards. Pressing the Goals tab goes back to `/goals`. `/goals/goal` only leads old links to `/goals`.

### `/goals`

- **Header:** as `ListsNotes`. Paired: the "You" and "{partner}" buttons. Solo: without them, and that much shorter. The side starts over when the pair changes.
- **Plus,** own side only: opens the menu "A to-do", "A goal", "A list", to `/edit-todo`, `/edit-goal`, `/edit-list`. A tap anywhere else closes it, also on the Goals tab, and so does Android's Back.
- **The pink card**, when a suggestion waits, above everything: "{partner} suggested", with "for {goal}" if it has one / the words, and "by Friday" if it has a day. "Add", "No". One at a time: first those without a goal, then goal by goal, oldest first in each. The data has no time to compare between them. The buttons ignore taps in their first half second, so a second tap never answers the next one.

**"my to-dos"**, or "{partner}'s to-dos": every to-do of that side on one heart trail with the flag at its end. Loose ones, those of goals, and those done this week under reached goals. In order: done, waiting, open; within each, loose ones first, then goal by goal, as the server gives them. An own open one has the button "I did it", or "Done" when private; its heart does the same:

| Row | Heart | Second line | A tap on the heart |
| --- | --- | --- | --- |
| Own, open, shared | outline | "by Friday" and "for {goal}", whichever it has | to `/did-it` |
| Own, open, private | outline | the same, with "only you see this" before the goal while paired, also when only its goal is private | checks it off |
| Own, waiting | dashed | "waiting for {partner}" | to `/todo` |
| Theirs, open | outline | as own | nothing: not a button |
| Theirs, waiting | dashed | "{partner} says it's done", with the button "Check off" and the taped proof below | to `/todo` |
| Done | filled | "{partner} checked it", "you checked it" or "checked off", and "only you see this" if so | the person who checked it takes that back, any time this week, unless its goal is reached |

- The second line of an open one takes at most two lines, then ends in "…". The goal comes last, so that is what is cut.
- **Beside the flag**, from the side's own `done` and `total`. Own: "{n} to go and the week is yours", then "The week is yours". Theirs: "{partner} is getting started", "on the way" (also with none done but one waiting), "halfway there", "almost there", "did it all".
- **Over 5:** 4 show, so the lists stay in view, and under the flag the button "see all 14" opens the rest in place. Done ones are folded away before open ones. One that waits for the person looking always shows. What was on the screen stays when it is checked off, and a new one shows. The Goals tab, or changing sides, starts over.
- A tap on the words opens `/edit-todo` for an own open one, otherwise `/todo`, except someone else's open one. Empty, own side: "Something small to start with?" and the button "add a to-do". Empty, their side: "Nothing here yet."

**"my lists"**, or "{partner}'s lists": the taped notes two by two, white and light pink in turn. The name takes up to 2 lines, then ends in "…". Hearts in rows of 5, or "no goals yet". A screen reader hears "{name}, 1 of 3 goals reached". Last, on the own side and while there are under 10, the dashed note "+ new list".

- **No lists yet:** the line "A list holds your goals. Tap one to start.", three light taped notes with the names in `FIRST_LISTS` and a small "+" each, then the dashed "+ new list". A tap opens `/edit-list` with that name filled in. Nothing is created until they save.
- **Their side:** only their notes. None: "No goals from {partner} yet." At the end the pink card "Got an idea for {partner}?" / "Suggest a to-do" / "Suggest", to `/edit-todo`.
- **Guest:** the header, the empty trail drawing, "Sign in to set your goals.", "Sign in" and the link "Create an account".

### `/goals/list`

As `ListOpen`, without the counts. Under a goal only "you got there!" when reached ("{partner} got there!" on their side), and "only you see this" for an own one that is not shown while paired. Otherwise nothing.

- **An own heart** checks the goal off, or takes it back. The words strike through, the heart pops, and "You reached {goal}!" is announced. The other person's hearts are not buttons.
- **If the goal still has open or waiting to-dos, it asks first:** "You reached {goal}! Its 2 unfinished to-dos will be put away." with "Not yet" and "Yes". They would disappear from "my to-dos" without a word. Taking it back brings them back, without a question.
- A tap on an own goal opens `/edit-goal?id=`. Someone else's is not a button.
- Own side: "add a goal" at the end, to `/edit-goal` with this list chosen, and under it the small link "Rename or remove this list", to `/edit-list?id=`. Empty: "What do you want to get done?" on the paper.

### Forms

On top of the tabs, without the bottom bar. Solo and paired, not guests. New forms put the cursor in the first field.

| Route | Contents |
| --- | --- |
| `/edit-list`, or `?id=`, `?name=` | "New list" or "Edit list". On the paper: "a list called". "Save". An existing empty one: "Remove". One with goals: "To remove this list, move or remove its goals first." and no button. A new list opens after saving. |
| `/edit-goal?list=`, or `?id=` | As `GoalNew`. "New goal" or "Edit goal". On the paper: "I want to". "which list?" with a chip for each list, and "start a new list", which opens a second paper "a list called". With no lists, that paper is there from the start, with `FIRST_LISTS` as chips. New while paired: the switch "{partner} will see this" / "Only you see this", and while it is on, under it, "and the name of its list". It starts on every time. An existing shown goal, when another list is chosen: "{partner} will see this list's name." "Save". A private one while paired and not reached: "Only you see this goal." and "Show it to {partner}?", which asks "Show {goal} to {partner}? They'll also see its to-dos and the name of its list. You can't hide it again." with "Cancel" and "Show". An existing one that is not reached: "Remove". After saving a new or moved goal its list opens. |
| `/edit-todo`, or `?id=` | As `TodoEdit`. "New to-do" or "Edit to-do". On the paper: "one small thing". "by which day? (you can skip it)" with seven hearts, a second tap clears it. "is it for a goal? (you can skip it)" with "no", which a new one starts on, and a chip for each own goal that is not reached. Without such goals the question is left out. "Save". An existing one: "Remove". |
| The same, with `of=them` | "Suggest a to-do". The chips are "no" and their goals that are not reached. "Suggest". After it, say and announce "Suggested." |
| `/did-it?id=` | "I did it". The words on the paper, "Add a picture if you like", "Take a picture", "Choose a picture", the picked one taped, "Remove the picture", and "Tell {partner}". While it goes: "Sending". |
| `/todo?id=` | The words on the paper, and the proof large and whole, taped. Theirs, waiting: "{partner} says it's done", "Check off", "Not yet". Own, waiting: "waiting for {partner}", "It's not done yet". Own, done: "Remove". |

**Who will see a to-do.** Under the chips, for a new or edited own to-do while paired, and it changes with the chips. Under a goal the goal decides, so there it is only a line:

- New and loose: the switch "{partner} will see this" / "Only you see this". It starts on every time.
- New, in a shown goal: "{partner} will see this."
- New, in a goal that is not shown: "Only you see this."
- Existing and private, wherever it goes: "Only you see this."
- Existing and shown, to a goal that is not shown: "{partner} won't see this any more."

**A save after a lost reply** uses the same id, so an earlier try may already be there with the other choice. Then the last choice wins: a goal that should be seen is shown, and anything else is removed and added again with the same id. Nothing the owner chose to hide is left shown.

"Remove" asks "Remove {name}? This can't be undone.", for a goal with to-dos "Remove {goal}? Its 2 to-dos go with it. This can't be undone.", with "Cancel" and "Remove". After saving, answering or removing, go back, **but only if that form is still the open screen**. If what a screen is about disappears, go back to `/goals` and show the `gone` message. **If only the goal chosen for a to-do or suggestion disappears, the form stays with its words,** "no" is chosen, and the same message shows.

### Home

Two rows, as built. The first, "{partner} says it's done", now also finds loose to-dos. The second is "This week" and "You 3 of 5, {partner} 2 of 4", to `/goals`, loose ones counted. A side with none is left out; with neither: "Add a to-do".

## 7. Tests

**Backend.** Update `goals.test.ts`, `sharing.test.ts`, `pairing.test.ts` and `schema.test.ts` for the added fields, table and functions (26 public ones now). `openDb`, `runAs` and `runAsStorage` stay as they are. Add:

- **the migration on a database in use:** several people with goals, private, shown, finished, waiting to-dos, proofs, suggestions, an ended pair, and people without goals. Every row kept, one "My goals" each only where there were goals, each owner right, and the old fields of `get_goals` the same before and after. A failure in the middle keeps nothing.
- the three old functions, with their old arguments
- every error of every new function, exact shapes, retries and clashing ids
- **moving:** every from (loose, shown goal, private goal), to the same three, for a to-do that is shared, private, from an earlier pair, suggested by an earlier person, and with an old proof. After each, what the other person, a new person and a third person see.
- loose to-dos through every row of the `move_todo` table, solo, paired, unpaired and with a new person, with proof files
- lists: names seen only with a shown goal, also after moving, renaming, reaching and an unpair; not removed while holding a reached goal
- reaching and un-checking, twice, with waiting and open to-dos, with suggestions, at the limit
- all limits, also through moving, `undo` and `reopen`
- deleting an account with lists, goals and loose to-dos
- `database_level()` equal to `NEEDED_DATABASE_LEVEL`

On a real Postgres, by hand: `save_todo` against `check_off` on one to-do, adding to a list against removing it, `suggest_week_todo` against `unpair`. No deadlock and no raised error.

**App.** Each row and line above; the menu; first names filled in and nothing created; a new list with a goal when the second call fails; who-will-see lines; a heart in a list taken back; Back from a list to Goals; the order of the to-dos, "see all", and reaching a goal with to-dos left; the Goals tab; guest, solo, paired and their side; every form in the paper look with large text and with the keyboard open; screen reader names for day hearts and chips; `update_database` in development and `not_ready` otherwise, for a missing level, a low one, a 404 and a wrong shape, and going on by itself after. One integration test against the real migration: a list, a goal and a loose to-do made alone, pairing, nothing seen, Show, a loose to-do for both, "I did it", check off, moving, reaching, unpairing.

## 8. Order of work

The backend builder commits the migration first; only the app's integration tests need it. No new packages. After running it live, open the **old** app once and look at Goals, then update the app.
