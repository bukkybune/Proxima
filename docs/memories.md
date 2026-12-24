# Contract: Memories

It builds on [contract.md](contract.md), [moods-and-pictures.md](moods-and-pictures.md) and [goals.md](goals.md). Types: `src/types/memories.ts`. If something here is wrong or missing, raise it with the architect.

**Not here, with no button or line in its place:** comments, likes, search, albums, sharing outside the app, notifications, small versions of pictures, deleting a goal's page (un-check the goal instead).

## 1. The rules

**One scrapbook** for both people, newest day first. It holds heart pictures with their captions, moods with their words, and a page for each reached goal. The day is the phone's own day, so two phones in different time zones may put the same picture under different days.

**Who sees what**
- Your own things: always, also from before pairing and from earlier pairs. Those are marked "only you see this" while paired.
- The other person's: only what has the current pair's `pair_id`, so nothing from before it or from another pair. The one thing from before pairing they see is the mood and picture that were in the heart when you paired, as before.
- After an unpair each person keeps what they made and neither sees the other's.

**Moods stay calm.** People tap many in a row. For each person and day the page shows the last mood, and the last one with each different words, **three at most**. The rest stay in the database. A day is the phone's own, so in two time zones the same taps can fall on different days, and each person may see different ones of them. That is accepted: every one of them was shared when it was set.

**A reached goal** has a page on the day it was checked off, with up to three of its proof pictures. The other person sees it only if the goal was shown to them. Its to-dos, proofs and weeks count only from the moment the goal was shown to this person. So the page never says that a goal is older than the pair, or was private at first. Un-checking the goal takes the page away. Proof pictures appear nowhere else in Memories.

**Deleting.** Only your own pictures, moods and proofs, after a question. It is gone for both people, and the file is removed. The other phone drops it at its next load or when its status changes, not on every poll. A deleted picture or mood also leaves the heart, which is then empty.

**A proof that is not on a to-do any more is deleted too,** whoever took it off. If the other person takes back their check and then says "Not yet", the proof comes off and its file is removed, although the to-do had been done. That is accepted: "Not yet" means it has to be shown again.

## 2. Data model

One migration, `supabase/migrations/20261226000000_memories.sql`, **run live: never edit it**, like the four before it. It is pasted whole into the SQL Editor and is all or nothing. It changes no existing value.

```sql
-- A deleted memory keeps its row, emptied. Without it the one before would become the newest again:
-- it would come back in the heart, or be shown to the next person when a pair starts.
alter table public.moods add column deleted_at timestamptz, alter column emoji drop not null;
alter table public.moods add check (emoji is not null or deleted_at is not null);
alter table public.pictures add column deleted_at timestamptz;
create index moods_user_id_created_at_idx on public.moods (user_id, created_at desc);
create index pictures_user_id_created_at_idx on public.pictures (user_id, created_at desc);
```

```sql
-- When a goal was shown to the pair it has now. The other person's page counts from here, so it says
-- nothing about the time before. A trigger keeps it, whichever function shows the goal.
alter table public.goals add column shown_at timestamptz;

-- Nobody wrote this down before. The first thing the other person did on a goal, or was asked to,
-- proves that it was shown by then. With nothing of the kind, it counts as shown now.
update public.goals g set shown_at = coalesce(
  least(
    (select min(least(t.said_at, case when t.checked_by <> g.user_id then t.done_at end))
      from public.todos t where t.goal_id = g.id and t.pair_id = g.pair_id),
    (select min(s.created_at) from public.suggestions s
      where s.goal_id = g.id and s.pair_id = g.pair_id)),
  now())
where g.pair_id is not null;

create function private.mark_shown() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.pair_id is not null and (tg_op = 'INSERT' or new.pair_id is distinct from old.pair_id) then
    -- The clock, not the start of the transaction: this may have waited while a to-do was done.
    new.shown_at := clock_timestamp();
  end if;
  return new;
end;
$$;
revoke all on function private.mark_shown() from public, anon, authenticated;

create trigger on_goal_shown
  before insert or update of pair_id on public.goals
  for each row execute function private.mark_shown();
```

`change_goal`, `add_list_goal` and the old `add_goal` stay as they are. **Goals that were already shared when this runs** get the first moment that proves it: the first "I did it", check by the other person or suggestion on that goal in that pair. All they took part in is counted, and nothing from before it. With no such moment, `shown_at` is the time of the migration, because everything done there so far was done alone.

**Never delete the row of a mood or picture.** The newest row decides what is in the heart, and what is shared when a pair starts. Without the emptied row, an older private one would become the newest and could reach the next person. This was tested.

### Private functions

| Function | Change |
| --- | --- |
| `database_level()` | Returns `5` |
| `mark_shown` | New. The trigger above. |
| `share_current` | Does not mark a deleted mood or picture for the new pair. It still never takes the one before it. |
| `mood_of`, `picture_of` | Null when the newest one is deleted. Never the one before it. |
| `picture_limit` | A dead file counts towards the 250 MB only while it is still in `storage.objects`. The 30 a day count everything sent, deleted or not. |
| `dead_files`, `files_to_remove` | New. The second is the first, only those still in storage, at most 100, as a JSON list of names. |
| `goal_steps`, `memory_moods` | New, below |
| `can_read_picture` | Changed, below |
| `can_delete_picture` | New. Execute granted to `authenticated`, for the policy, like the other two. |

```sql
-- Files of this person that nothing shows any more, whether or not they are still in storage.
create function private.dead_files(p_user uuid) returns table (picture_id uuid)
language sql stable set search_path = '' as $$
  select id from public.pictures where user_id = p_user and deleted_at is not null
  union all
  select picture_id from public.proofs where user_id = p_user and todo_id is null
  union all
  select picture_id from public.forgotten_uploads where user_id = p_user;
$$;
```
```sql
-- What this person did for a reached goal, as far as p_viewer may know. For the other person that is
-- only what was done after the goal was shown to them.
create function private.goal_steps(p_viewer uuid, p_goal public.goals, p_pair uuid)
returns table (todo_id uuid, done_at timestamptz, picture_id uuid)
language sql stable set search_path = '' as $$
  select t.id, t.done_at, p.picture_id
  from public.todos t
  left join public.proofs p on p.todo_id = t.id and (p_viewer = p_goal.user_id or p.pair_id = p_pair)
  where t.goal_id = p_goal.id and t.done_at is not null
    and (p_viewer = p_goal.user_id or (
      p_goal.pair_id = p_pair and t.pair_id = p_pair and t.done_at >= p_goal.shown_at
      and t.done_at >= (select created_at from public.pairs where id = p_pair)));
$$;
```

`can_read_picture` keeps what it allows now and changes in three places:

- the other person's picture: **any** of this pair that is not deleted, instead of only the newest
- the other person's proof: also one in `goal_steps` of a goal they reached
- the caller's own names in `forgotten_uploads`: Storage only deletes files the person can also read

### Moods

```sql
-- Moods, calmly: for each person and day the last one, and the last with each different words.
-- At most three. What one delete emptied keeps its place in the count, so nothing older comes up
-- instead. There is always a row: is_partial_before counts even when no mood is left to show.
create function private.memory_moods(
  p_users uuid[], p_viewer uuid, p_pair uuid, p_zone text, p_before timestamptz)
returns table (user_id uuid, client_id uuid, emoji text, words text, created_at timestamptz,
  pair_id uuid, day date, is_partial_before date)
language sql stable set search_path = '' as $$
  with raw as (
    select m.*, (m.created_at at time zone p_zone)::date as day
    from unnest(p_users) u(id)
    cross join lateral (
      select * from public.moods x
      where x.user_id = u.id and (u.id = p_viewer or x.pair_id = p_pair) and x.created_at < p_before
      order by x.created_at desc limit 1000) m
  ), cut as (
    -- A person's oldest day here may be missing its beginning, so it waits for the next page.
    select max(c.day) as day
    from (select case when count(*) = 1000 then min(r.day) end as day from raw r group by r.user_id) c
  ), ranked as (
    select r.*,
      row_number() over (
        partition by r.user_id, r.day, r.deleted_at, r.words order by r.seq desc) as in_words,
      row_number() over (partition by r.user_id, r.day order by r.seq desc) as in_day
    from raw r
  ), picked as (
    select k.*, row_number() over (partition by k.user_id, k.day order by k.seq desc) as place
    from ranked k
    where k.in_words = 1 and (k.words is not null or k.deleted_at is not null or k.in_day = 1)
  )
  select p.user_id, p.client_id, p.emoji, p.words, p.created_at, p.pair_id, p.day, cut.day
  from cut
  left join picked p on p.place <= 3 and p.deleted_at is null;
$$;
```

Deleted rows take part in choosing and are dropped at the very end. Otherwise deleting one would bring an older tap up in its place.

### Removing files

SQL cannot remove a file from Supabase Storage, so deleting has two steps, and the first alone is enough to hide it:

1. `delete_memory` empties the row. From that moment nobody can get a new link to the file except its owner.
2. The app calls `supabase.storage.from('pictures').remove(paths)` with the names in the answer.

If step 2 fails, or the app closes, the file is a **dead file**: invisible, still counted towards its owner's space, and named again the next time they open Memories. The same way clears proofs that were taken back and the names in `forgotten_uploads`, which until now stayed forever.

```sql
create function private.can_delete_picture(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (
    select 1 from private.dead_files(auth.uid()) where picture_id = private.picture_id(p_name));
end;
$$;

create policy "Remove your own files that nothing shows" on storage.objects
  for delete to authenticated
  using (bucket_id = 'pictures' and private.can_delete_picture(name));
```

This is the only new policy. It allows only dead files, so a changed app cannot remove a picture that is still shown. A link made earlier may still work until the file is gone: 60 seconds for our app's links, longer for one a changed app asked for.

**Keep object versioning off for the `pictures` bucket.** With it on, Supabase keeps old versions, so a deleted picture would still exist.

## 3. Functions

Set up like all others: `public`, `security definer`, `set search_path = ''`, caller only from `auth.uid()`, execute only for `authenticated`, failures returned. The only error of both is `not_signed_in`. No result holds a user id or a pair id.

### `get_memories(p_zone text, p_before date)`, stable

`p_zone` is the phone's time zone, such as `America/Chicago`. One the database does not know, null or a very long one counts as UTC (`private.known_zone`). `p_before` is null for the first page, then `next` from the last one.

```json
{ "ok": true, "data": {
  "entries": [
    { "kind": "goal", "id": "…", "at": "2026-12-24T18:00:00+00:00", "mine": false, "shared": true,
      "title": "Save money", "weeks": 5, "todos": 14, "pictures": ["….jpg"] },
    { "kind": "picture", "id": "….jpg", "at": "…", "mine": true, "shared": false, "caption": "stirring" },
    { "kind": "mood", "id": "…", "at": "…", "mine": true, "shared": true, "emoji": "🔥", "words": null } ],
  "next": "2026-12-20", "remove": [], "gone": [] } }
```

- **Whole days only,** newest first, until there are 30 entries or more. So a day never changes shape when the next page arrives.
- Per person read at most 1,000 moods and 200 pictures before `p_before`. If one of those limits is reached, the oldest day read may be incomplete: leave it out and let the next page start with it. The daily limits keep that far above one day.
- `next` is the oldest day on the page if anything is older, otherwise null.
- A mood's `id` is its `client_id`, a picture's is its file name.
- `gone`: on the first page, the names of the other person's deleted pictures and detached proofs of this pair, the latest 300: by when a picture was deleted, and by when a proof was sent. Otherwise empty. A copy that is not named goes with the 100 MB limit or when the pair changes.

### `delete_memory(p_kind text, p_id text, p_zone text)`, volatile

Locks the caller's profile first. Returns `{ "remove": [names] }`, everything from `files_to_remove`.

- `picture`: sets `deleted_at`, clears the caption.
- `proof`: detaches it, `todo_id = null`. The to-do stays done. Only from a done to-do: a waiting one uses `take_back`.
- `mood`: sets `deleted_at` and clears emoji and words, also on the caller's earlier moods of that day with the same words. It stood for those.
- Missing, already deleted, someone else's, or an unknown kind: success with nothing done.

## 4. App: data

- **Load** when Memories comes into view, also when the app returns to it, and what is there is over 30 seconds old; on pull, also when it is empty; and after a delete. When a heart or the goals changed: once, at once if Memories is in view, otherwise the next time it is. Also once when a status arrives whose heart is not the other person's newest thing on the page, because that may be deleted already. **Never on every poll.** The next page when the end comes near. One call at a time, and each reads where it starts when its turn comes.
- **Start over from the top**, dropping older pages, on pull, after the goals changed (a goal's page can be on any day) and in another time zone.
- Take everything named in `gone` out of all loaded days, not only the first page.
- Keep what is there while loading, and when a reload fails. Clear it when the signed-in user or the pair changes, and throw away an answer that was asked for before that.
- After a delete: take it off the screen, load the status and the goals again, since the heart or the to-dos may have changed, and call `remove`. An answer to a call sent before the delete is thrown away. If `delete_memory` got no reply, reload that day to see. If that is not possible either, it says that it failed.
- Call `remove` with `data.remove` also after each first page. Failures are silent. The names come back next time.

**Pictures on the phone.** No small versions: a picture is usually about 200 KB and each phone downloads it about once, so they would save little and need a second upload for each.

- Load only what is on or near the screen. Ask for links with `createSignedUrls(paths, 60)`, at most 8 at a time and **just before** downloading, because the links are short. One that is slow or fails does not hold up the others. Then the same download, limits and JPEG check as today.
- The same folder as today. A picture that leaves the heart is **kept** now, so Memories need not download it again.
- At most 100 MB. Over that, delete those not shown for the longest time, never one the status or goals name.
- Delete the names in `gone` at once, and never download them again, also when an older status still names them.
- The phone may clear the folder at any time, so look for the file before using its address. **When the pair changes, delete everything except what the new status and goals name. On sign-out, delete the folder.**
- Draw with React Native's `Image`, `resizeMethod="resize"`, in a list that drops what is far off the screen. Forty full pictures in memory would close the app on a small Android phone.

## 5. App: screens

The boards are `/home/claude/design/memories/MemoriesFun.dc.html` and `MemoriesPlus.dc.html`: colors, tape, paper, tilts, waves and doodles are exact there. The waves repeat down the page.

### `/memories`

**A day:** its label, then goal pages, then pictures and moods.

- **Label:** "today", "yesterday", "December 21", and with the year if it is not this one. Handwritten, slightly turned, left and right in turn.
- **Goal page:** as `MemoriesPlus`. "{partner} did it!" or "You did it!", then "{goal}, finished". Up to three pictures, tapped to see them large. Without pictures the page is that much shorter. The last line joins what there is: "5 weeks", "14 to-dos", and "1 very proud friend" if the other person sees it too. A 0 is left out, and 1 is "1 week", "1 to-do".
- **With moods:** the first picture is large, with up to two moods beside it, on the other side the next day. Any other moods go in one row under it. The other pictures go two by two, small.
- **Without moods:** one picture is large, more go two by two; an odd last one is large.
- **Only moods:** one row, up to four, then the next.
- **A mood:** the bubble, "you" or the name, and its words under that in at most two lines. **A picture:** its caption in at most two lines, or none.
- **Private,** while paired and own: "only you see this", small, in the second text color, under the caption, the words or the goal's last line. When a whole day is private, once under its label instead.
- **Doodles** have places of their own: beside the title, beside a label, on a row's empty side and after the last day. They never touch words, at any size.
- "today" moves on at midnight and when the app returns.
- Papers are ready about five screens ahead, pictures only a few rows ahead, so a quick scroll shows paper and not nothing.
- Without a pair, nothing that is not theirs is drawn.
- Tilts and sides follow from the entry's `id` and the day, so nothing jumps after a reload.

| State | What shows |
| --- | --- |
| First load | the page with its title and background, and nothing else for the first second, then "Loading" |
| First load failed | the message and "Try again" |
| A pull failed | the message under the title, and what was there |
| The next page failed | the message and "Try again" at the end |
| A picture still on its way | its white paper with a pink inside, in the final size |
| A refused file | the same, without trying again |
| Empty | an empty taped paper with a drawn heart, "Your pictures and moods will gather here.", "Add a picture" to `/new-picture` |
| Guest | the same drawing, "Sign in to keep your memories.", "Sign in", and the link "Create an account" |

On narrow phones everything scales with the board, as elsewhere. With large text, beside becomes under.

A screen reader reads the label as a heading, a picture as "{who}'s picture, {caption}", a mood as "{who}, {emoji}, {words}", a goal page as its lines.

### `/memory`

Over the tabs, solo and paired. For a picture, a proof or a mood, by `kind` and `id` from what is loaded; if it is not there any more, go back. On the Memories background:

- The picture large and whole on taped paper, in its own shape from the start (one still on its way fits into a paper that keeps its size), or the emoji large in its bubble with the words under it.
- The caption, and "You, December 21" or "{partner}, December 21". For a proof the goal's title takes the caption's place.
- Own ones, at the bottom: the quiet cut-out button "Delete". It asks "Delete this picture?" or "Delete this mood?", then "It goes away for both of you." while it is shared, otherwise nothing more, with "Cancel" and "Delete". Then go back.

### Elsewhere

- The unpair question becomes "Unpair from {partner}? This happens right away for both of you. You each keep the memories you made. To pair again, you'll need a new code." Notes changes the middle part: see notes.md, section 5.
- `/new-picture` opened from Memories goes back there when done.

## 6. The installed app and the new database

**Migration first, then the app.** The installed app keeps working and shows no difference. The new app needs level 5 and says so if the SQL is missing, as in goals.md, section 4.

`src/types/pairing.ts` still says 4. **The backend builder changes `NEEDED_DATABASE_LEVEL` to 5 in the same commit as the migration,** the one line outside `supabase/` they touch, because a database test compares the two.

Pictures sent in the current pair before this slice also appear, for both people, also ones that were replaced after a minute.

## 7. Tests

**Backend** (`supabase/tests/memories.test.ts`; `db.ts` may grow, but `openDb`, `runAs` and `runAsStorage` stay as they are):
- the migration on a database in use: no value changed, the functions of the installed app answer the same, a failure keeps nothing
- who sees what, for entries and files: solo, paired, unpaired, a new person, the same person again, the old account deleted, a third person
- **deleting everything newer, then pairing with someone new: they see nothing older.** The same for moods.
- the heart, for both people, after deleting its picture or mood; `set_mood` and `finish_picture` sent again after a delete bring nothing back
- choosing moods: same words, no words, over three, deleted ones, a day's edge in two time zones, a change to summer time, an unknown zone
- goal pages: private, shown, shown late (weeks, to-dos and proofs from before it stay unknown), un-checked and checked again, with proofs and to-dos from an earlier pair, more than three proofs, a deleted proof
- paging: every entry once, whole days, a day with over 30, the 1,000 and 200 limits, `next` null at the end, `gone` at most 300
- files: only dead ones can be deleted, only by their owner, not by `anon`; the space count before and after; `remove` naming what is left; nobody else reads a dead file
- the changed counts in `schema.test.ts`: 28 public functions, three that `authenticated` can run in `private`, four storage policies

**App:** when it loads and when not; late answers after an unpair or another person; both pages of a list; each layout; each state above; a delete that works, fails, and gets no reply; `remove` failing and coming back; links asked for in small groups; what is kept and deleted on the phone at 100 MB, on `gone`, an unpair and a sign-out; private marks; guest and solo; large text and a narrow phone; screen reader names; reduce motion. One integration test against the real migration: pictures and moods from both, a reached goal, a delete, an unpair. `TestServer` needs `remove` (`runAsStorage` with `storage.object.delete_many`) and several links at once.

## 8. Order of work

The backend builder commits the migration first; only the app's integration tests need it. No new packages.

**After running it live:** `select policyname, cmd from pg_policies where schemaname = 'storage';` shows four. Then delete one test picture in the app and check that its file is gone in the dashboard's Storage page. If the picture disappears but the file stays, tell the architect.

**Versioning must be off:** `select id, to_jsonb(b) ->> 'versioning_status' as versioning from storage.buckets b where id = 'pictures';` shows `DISABLED`, or nothing in an older project. Anything else: tell the architect, and do not turn it on in the dashboard.
