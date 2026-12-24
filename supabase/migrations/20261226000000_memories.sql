-- Run this whole file at once. If any part fails, none of it is kept.
-- docs/memories.md explains the rules.

-- A deleted memory keeps its row, emptied. Without it the one before would become the newest again:
-- it would come back in the heart, or be shown to the next person when a pair starts.
alter table public.moods add column deleted_at timestamptz, alter column emoji drop not null;
alter table public.moods add check (emoji is not null or deleted_at is not null);
alter table public.pictures add column deleted_at timestamptz;
create index moods_user_id_created_at_idx on public.moods (user_id, created_at desc);
create index pictures_user_id_created_at_idx on public.pictures (user_id, created_at desc);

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

-- As before, but what was already deleted is not marked for the new pair.
create or replace function private.share_current() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
begin
  foreach v_user in array array[new.user_a, new.user_b] loop
    update public.moods set pair_id = new.id
      where seq = (select max(seq) from public.moods where user_id = v_user)
        and pair_id is null and deleted_at is null;
    update public.pictures set pair_id = new.id
      where seq = (select max(seq) from public.pictures where user_id = v_user)
        and pair_id is null and deleted_at is null;
  end loop;
  return new;
end;
$$;

create or replace function private.database_level() returns integer
language sql immutable set search_path = '' as 'select 5';

create or replace function private.mood_of(p_user uuid, p_pair uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('emoji', newest.emoji, 'words', newest.words, 'set_at', newest.created_at)
  from (select * from public.moods where user_id = p_user order by seq desc limit 1) newest
  where newest.deleted_at is null and (p_pair is null or newest.pair_id = p_pair);
$$;

create or replace function private.picture_of(p_user uuid, p_pair uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'path', newest.id || '.jpg', 'caption', newest.caption, 'sent_at', newest.created_at)
  from (select * from public.pictures where user_id = p_user order by seq desc limit 1) newest
  where newest.deleted_at is null and (p_pair is null or newest.pair_id = p_pair);
$$;

-- Files of this person that nothing shows any more, whether or not they are still in storage.
create function private.dead_files(p_user uuid) returns table (picture_id uuid)
language sql stable set search_path = '' as $$
  select id from public.pictures where user_id = p_user and deleted_at is not null
  union all
  select picture_id from public.proofs where user_id = p_user and todo_id is null
  union all
  select picture_id from public.forgotten_uploads where user_id = p_user;
$$;

-- Names of dead files that are still in storage. The app removes them.
create function private.files_to_remove(p_user uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(name), '[]') from (
    select o.name
    from private.dead_files(p_user) d
    join storage.objects o on o.bucket_id = 'pictures' and o.name = d.picture_id || '.jpg'
    limit 100) files;
$$;

-- The day limit counts everything sent. The space counts only files that are really there.
create or replace function private.picture_limit(p_user uuid) returns text
language sql stable set search_path = '' as $$
  with used as (
    select id, size_bytes, created_at, deleted_at is not null as is_dead
      from public.pictures where user_id = p_user
    union all
    select picture_id, size_bytes, created_at, todo_id is null from public.proofs where user_id = p_user
    union all
    select picture_id, 1048576, created_at, true from public.forgotten_uploads where user_id = p_user
  )
  select case
    when count(*) filter (where created_at > now() - interval '24 hours') >= 30 then 'daily_limit'
    -- 250 MB each, leaving room for one more of the largest size.
    when coalesce(sum(size_bytes) filter (where not is_dead or exists (
        select 1 from storage.objects o
        where o.bucket_id = 'pictures' and o.name = used.id || '.jpg')), 0) + 1048576 > 262144000
      then 'storage_full'
  end
  from used;
$$;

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

-- Your own files, and what the other person made for this pair and still shows.
create or replace function private.can_read_picture(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_picture_id uuid := private.picture_id(p_name);
begin
  if v_me is null or v_picture_id is null then
    return false;
  end if;
  return exists (select 1 from public.pictures where id = v_picture_id and user_id = v_me)
    or exists (select 1 from public.picture_uploads where picture_id = v_picture_id and user_id = v_me)
    or exists (select 1 from public.proofs where picture_id = v_picture_id and user_id = v_me)
    or exists (select 1 from public.proof_uploads where picture_id = v_picture_id and user_id = v_me)
    or exists (select 1 from public.forgotten_uploads where picture_id = v_picture_id and user_id = v_me)
    -- Every picture the other person sent in this pair and has not deleted.
    or exists (
      select 1
      from public.pictures p
      join public.pair_members mine on mine.user_id = v_me and mine.pair_id = p.pair_id
      join public.pair_members theirs on theirs.pair_id = mine.pair_id and theirs.user_id = p.user_id
      where p.id = v_picture_id and p.deleted_at is null)
    -- Their proofs: on a to-do you can see, or on the page of a goal they reached.
    or exists (
      select 1
      from public.proofs p
      join public.pair_members mine on mine.user_id = v_me and mine.pair_id = p.pair_id
      join public.pair_members theirs on theirs.pair_id = mine.pair_id and theirs.user_id = p.user_id
      cross join lateral private.shown_todos(v_me, p.user_id, mine.pair_id) shown
      where p.picture_id = v_picture_id and shown.id = p.todo_id
        and shown.state in ('waiting', 'done'))
    or exists (
      select 1
      from public.proofs p
      join public.pair_members mine on mine.user_id = v_me and mine.pair_id = p.pair_id
      join public.pair_members theirs on theirs.pair_id = mine.pair_id and theirs.user_id = p.user_id
      join public.todos t on t.id = p.todo_id
      join public.goals g on g.id = t.goal_id and g.finished_at is not null
      cross join lateral private.goal_steps(v_me, g, mine.pair_id) step
      where p.picture_id = v_picture_id and step.picture_id = p.picture_id);
end;
$$;

-- Only your own files that nothing shows. A dead file never comes back to life.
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

-- The time zone a phone names, or UTC if this database does not know it.
create function private.known_zone(p_zone text) returns text
language plpgsql stable set search_path = '' as $$
begin
  if p_zone is null or octet_length(p_zone) > 100 then
    return 'UTC';
  end if;
  perform now() at time zone p_zone;
  return p_zone;
exception when data_exception then
  return 'UTC';
end;
$$;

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

-- One page of the scrapbook: whole days, newest first, until there are 30 things or more.
create function public.get_memories(p_zone text, p_before date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_pair uuid;
  v_paired_at timestamptz;
  v_them uuid;
  v_zone text := private.known_zone(p_zone);
  v_before_day date;
  v_before timestamptz;
  v_result jsonb;
begin
  if not exists (select 1 from public.profiles where id = v_me) then
    return private.fail('not_signed_in');
  end if;
  -- least and greatest skip a null, so the first page starts in the year 9999. Dates beyond these
  -- would be an error in the next line.
  v_before_day := greatest(least(p_before, date '9999-01-01'), date '0001-01-02');
  v_before := v_before_day::timestamp at time zone v_zone;

  select mine.pair_id, p.created_at, theirs.user_id into v_pair, v_paired_at, v_them
    from public.pair_members mine
    join public.pairs p on p.id = mine.pair_id
    join public.pair_members theirs on theirs.pair_id = mine.pair_id and theirs.user_id <> v_me
    where mine.user_id = v_me;

  with moods as materialized (
    select * from private.memory_moods(
      array_remove(array[v_me, v_them], null), v_me, v_pair, v_zone, v_before)
  ), pictures_raw as materialized (
    -- Read like the moods: the last 200 for each person, and their oldest day waits.
    select p.*, (p.created_at at time zone v_zone)::date as day
    from unnest(array_remove(array[v_me, v_them], null)) u(id)
    cross join lateral (
      select * from public.pictures x
      where x.user_id = u.id and (u.id = v_me or x.pair_id = v_pair) and x.deleted_at is null
        and x.created_at < v_before
      order by x.created_at desc limit 200) p
  ), pictures_cut as (
    select max(day) as day from (
      select case when count(*) = 200 then min(day) end as day from pictures_raw group by user_id) c
  ), cut as (
    select greatest((select day from pictures_cut), (select max(is_partial_before) from moods)) as day
  ), entries as materialized (
    select m.day, m.created_at as at, m.client_id::text as id, jsonb_build_object(
        'kind', 'mood', 'id', m.client_id, 'at', m.created_at, 'mine', m.user_id = v_me,
        'shared', coalesce(m.pair_id = v_pair, false), 'emoji', m.emoji, 'words', m.words) as entry
    from moods m
    where m.client_id is not null
    union all
    select p.day, p.created_at, p.id::text, jsonb_build_object(
        'kind', 'picture', 'id', p.id || '.jpg', 'at', p.created_at, 'mine', p.user_id = v_me,
        'shared', coalesce(p.pair_id = v_pair, false), 'caption', p.caption)
    from pictures_raw p
    union all
    select (g.finished_at at time zone v_zone)::date, g.finished_at, g.id::text, jsonb_build_object(
        'kind', 'goal', 'id', g.id, 'at', g.finished_at, 'mine', g.user_id = v_me,
        'shared', coalesce(g.pair_id = v_pair, false), 'title', g.title,
        -- The other person never learns that a goal is older than the pair, or was private at first.
        'weeks', greatest(0, extract(epoch from g.finished_at - case when g.user_id = v_me
          then g.created_at else greatest(g.created_at, g.shown_at, v_paired_at) end)::bigint / 604800),
        'todos', (select count(*) from private.goal_steps(v_me, g, v_pair)),
        'pictures', (select coalesce(jsonb_agg(s.picture_id || '.jpg' order by s.done_at, s.todo_id), '[]')
          from (select * from private.goal_steps(v_me, g, v_pair) where picture_id is not null
            order by done_at desc, todo_id desc limit 3) s))
    from public.goals g
    where g.finished_at < v_before and (g.user_id = v_me or (g.user_id = v_them and g.pair_id = v_pair))
  ), days as (
    select e.day, sum(count(*)) over (order by e.day desc) - count(*) as before_it
    from entries e, cut c
    -- Where clocks go back at midnight the start of a day comes twice, so v_before is not enough.
    where (c.day is null or e.day > c.day) and e.day < v_before_day
    group by e.day
  ), page as (
    -- Whole days, until there are 30 things or more.
    select min(day) as oldest from days where before_it < 30
  )
  select jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'entries', coalesce((select jsonb_agg(e.entry order by e.at desc, e.id)
      from entries e, page
      where e.day >= page.oldest and e.day < v_before_day), '[]'),
    'next', case when exists (select 1 from entries e, page where e.day < page.oldest)
        or (select day from cut) is not null
      then coalesce((select oldest from page), (select day + 1 from cut)) end,
    'remove', private.files_to_remove(v_me),
    -- The latest 300: by when a picture was deleted, and by when a proof was sent.
    'gone', case when p_before is null then coalesce((
      select jsonb_agg(d.id || '.jpg' order by d.at desc, d.id) from (
        select * from (
          select p.id, p.deleted_at as at from public.pictures p
            where p.user_id = v_them and p.pair_id = v_pair and p.deleted_at is not null
          union all
          select p.picture_id, p.created_at from public.proofs p
            where p.user_id = v_them and p.pair_id = v_pair and p.todo_id is null) x
        order by x.at desc, x.id limit 300) d), '[]')
      else '[]' end)) into v_result;
  return v_result;
end;
$$;

-- Hides it from both people at once. The app then removes the files named in the answer.
create function public.delete_memory(p_kind text, p_id text, p_zone text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_mood public.moods;
  v_zone text := private.known_zone(p_zone);
  v_now timestamptz;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  -- The clock after the wait, so each call has its own time and none is from before a pair started.
  v_now := clock_timestamp();

  if p_kind = 'picture' then
    update public.pictures set deleted_at = v_now, caption = null
      where id = private.picture_id(p_id) and user_id = v_me and deleted_at is null;
  elsif p_kind = 'proof' then
    -- One that still waits for an answer is taken back with move_todo, not here.
    update public.proofs p set todo_id = null
      where p.picture_id = private.picture_id(p_id) and p.user_id = v_me
        and exists (select 1 from public.todos t where t.id = p.todo_id and t.done_at is not null);
  elsif p_kind = 'mood' then
    select * into v_mood from public.moods
      where user_id = v_me and client_id::text = p_id and deleted_at is null;
    if found then
      -- With the taps before it that day that say the same, which it stood for. The day is compared
      -- as a day: where clocks change at midnight, its first moment is not certain.
      update public.moods set deleted_at = v_now, emoji = null, words = null
        where user_id = v_me and seq <= v_mood.seq and words is not distinct from v_mood.words
          and deleted_at is null
          and created_at >= v_mood.created_at - interval '2 days'
          and (created_at at time zone v_zone)::date = (v_mood.created_at at time zone v_zone)::date;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'remove', private.files_to_remove(v_me)));
end;
$$;

-- Who can run what ----------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated;

-- The storage policies run as the person asking. Without usage on the schema, a direct call fails.
grant execute on function private.can_read_picture(text), private.can_write_picture(text),
  private.can_delete_picture(text) to authenticated;

revoke all on function public.get_memories(text, date), public.delete_memory(text, text, text)
  from public, anon, authenticated;

grant execute on function public.get_memories(text, date), public.delete_memory(text, text, text)
  to authenticated;
