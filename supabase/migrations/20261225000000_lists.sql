-- Run this whole file at once. If any part fails, none of it is kept.
-- docs/goals.md explains the rules.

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

-- Reading -------------------------------------------------------------------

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

-- What this database can do. Every later migration replaces it with the next number.
create function private.database_level() returns integer
language sql immutable set search_path = '' as 'select 4';

create or replace function private.status_of(p_user uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'me', (
        select jsonb_build_object(
          'display_name', me.display_name,
          'mood', private.mood_of(p_user, m.pair_id),
          'picture', private.picture_of(p_user, m.pair_id),
          'has_history', exists (select 1 from public.moods where user_id = p_user)
            or exists (select 1 from public.pictures where user_id = p_user))
        from public.profiles me
        left join public.pair_members m on m.user_id = me.id
        where me.id = p_user
      ),
      'pair', (
        select jsonb_build_object(
          'paired_at', p.created_at,
          'partner', jsonb_build_object(
            'display_name', partner.display_name,
            'mood', private.mood_of(partner.id, p.id),
            'picture', private.picture_of(partner.id, p.id)))
        from public.pair_members m
        join public.pairs p on p.id = m.pair_id
        join public.profiles partner
          on partner.id = case when p.user_a = p_user then p.user_b else p.user_a end
        where m.user_id = p_user
      ),
      'invite', (
        select jsonb_build_object('code', i.code, 'expires_at', i.expires_at)
        from public.invite_codes i
        where i.user_id = p_user and i.expires_at > now()
      ),
      'level', private.database_level(),
      'goals_version', private.goals_of(p_user) ->> 'version'
    )
  );
$$;

-- Helpers -------------------------------------------------------------------

-- A list's name, cleaned, or what is wrong with it.
create function private.list_name(p text, out words text, out error text)
language plpgsql immutable set search_path = '' as $$
begin
  -- Checked before cleaning too, so that nobody can send megabytes to clean.
  if octet_length(p) > 4000 then
    error := 'words_too_long';
    return;
  end if;
  words := private.clean_text(p);
  if words is null then
    error := 'text_missing';
  elsif char_length(words) > 40 then
    error := 'words_too_long';
  end if;
end;
$$;

-- Why this person cannot add another to-do here, or null if they can.
create or replace function private.todo_limit(p_user uuid, p_goal uuid) returns text
language sql stable set search_path = '' as $$
  select case
    when not private.has_todo_room(p_user, p_goal, 1) then 'too_many_todos'
    when (select count(*) from public.todos
      where user_id = p_user and created_at > now() - interval '24 hours') >= 50
      then 'daily_limit'
  end;
$$;

-- Locks a to-do and its goal, then says how this person sees it. No row: they do not see it, or its
-- goal is reached. If its owner moves it while this waits, only the to-do and the goal it came from
-- are locked: also locking the new goal, after the to-do, could deadlock.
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

-- Lists ---------------------------------------------------------------------
-- Only their owner changes lists and what is in them, and the lock on the owner's profile makes
-- those calls run one at a time. So a list needs no lock of its own.

create function public.add_list(p_id uuid, p_name text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_name text;
  v_error text;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  -- A retry of one that worked.
  if exists (select 1 from public.lists where id = p_id and user_id = v_me) then
    return private.goals_result(v_me);
  end if;
  if exists (select 1 from public.lists where id = p_id) then
    return private.fail('gone');
  end if;

  select words, error into v_name, v_error from private.list_name(p_name);
  if v_error is not null then
    return private.fail(v_error);
  end if;

  if (select count(*) from public.lists where user_id = v_me) >= 10 then
    return private.fail('too_many_lists');
  end if;

  insert into public.lists (id, user_id, name)
  values (coalesce(p_id, gen_random_uuid()), v_me, v_name)
  on conflict (id) do nothing;
  if not found then
    return private.fail('gone');
  end if;

  return private.goals_result(v_me);
end;
$$;

create function public.edit_list(p_id uuid, p_name text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_name text;
  v_error text;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  if not exists (select 1 from public.lists where id = p_id and user_id = v_me) then
    return private.fail('gone');
  end if;

  select words, error into v_name, v_error from private.list_name(p_name);
  if v_error is not null then
    return private.fail(v_error);
  end if;

  update public.lists set name = v_name where id = p_id;

  return private.goals_result(v_me);
end;
$$;

create function public.remove_list(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  -- Someone else's looks the same as one already removed.
  if exists (
      select 1
      from public.lists l
      join public.goals g on g.list_id = l.id
      where l.id = p_id and l.user_id = v_me) then
    return private.fail('list_not_empty');
  end if;
  delete from public.lists where id = p_id and user_id = v_me;

  return private.goals_result(v_me);
end;
$$;

-- Goals ---------------------------------------------------------------------

create function public.add_list_goal(p_id uuid, p_list_id uuid, p_title text, p_paired_at timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_title text;
  v_error text;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  -- A retry of one that worked.
  if exists (select 1 from public.goals where id = p_id and user_id = v_me) then
    return private.goals_result(v_me);
  end if;
  if exists (select 1 from public.goals where id = p_id)
      or not exists (select 1 from public.lists where id = p_list_id and user_id = v_me) then
    return private.fail('gone');
  end if;

  select words, error into v_title, v_error from private.goal_text(p_title);
  if v_error is not null then
    return private.fail(v_error);
  end if;

  if (select count(*) from public.goals where list_id = p_list_id) >= 10 then
    return private.fail('too_many_goals');
  end if;
  if (select count(*) from public.goals
      where user_id = v_me and created_at > now() - interval '24 hours') >= 20 then
    return private.fail('daily_limit');
  end if;

  -- Shared only with the person the owner saw on the screen.
  insert into public.goals (id, user_id, list_id, pair_id, title)
  values (
    coalesce(p_id, gen_random_uuid()),
    v_me,
    p_list_id,
    (select p.id
      from public.pair_members m
      join public.pairs p on p.id = m.pair_id
      where m.user_id = v_me and p.created_at = p_paired_at),
    v_title)
  on conflict (id) do nothing;
  if not found then
    return private.fail('gone');
  end if;

  return private.goals_result(v_me);
end;
$$;

create function public.save_goal(p_id uuid, p_title text, p_list_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_list_id uuid;
  v_title text;
  v_error text;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  select list_id into v_list_id
    from public.goals
    where id = p_id and user_id = v_me
    for no key update;
  if not found
      or not exists (select 1 from public.lists where id = p_list_id and user_id = v_me) then
    return private.fail('gone');
  end if;

  select words, error into v_title, v_error from private.goal_text(p_title);
  if v_error is not null then
    return private.fail(v_error);
  end if;

  if p_list_id <> v_list_id
      and (select count(*) from public.goals where list_id = p_list_id) >= 10 then
    return private.fail('too_many_goals');
  end if;

  update public.goals set title = v_title, list_id = p_list_id where id = p_id;

  return private.goals_result(v_me);
end;
$$;

-- For the app from before lists. It cannot ask which list, so it never picks one whose name the
-- other person might not know about.
create or replace function public.add_goal(p_id uuid, p_title text, p_paired_at timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_title text;
  v_error text;
  v_list_id uuid;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  -- A retry of one that worked.
  if exists (select 1 from public.goals where id = p_id and user_id = v_me) then
    return private.goals_result(v_me);
  end if;
  if exists (select 1 from public.goals where id = p_id) then
    return private.fail('gone');
  end if;

  select words, error into v_title, v_error from private.goal_text(p_title);
  if v_error is not null then
    return private.fail(v_error);
  end if;

  if (select count(*) from public.goals
      where user_id = v_me and created_at > now() - interval '24 hours') >= 20 then
    return private.fail('daily_limit');
  end if;

  select l.id into v_list_id from public.lists l
    where l.user_id = v_me and l.name = 'My goals'
      and (select count(*) from public.goals g where g.list_id = l.id) < 10
    order by l.seq limit 1;
  if not found then
    if (select count(*) from public.lists where user_id = v_me) >= 10 then
      return private.fail('too_many_goals');
    end if;
    v_list_id := gen_random_uuid();
    insert into public.lists (id, user_id, name) values (v_list_id, v_me, 'My goals');
  end if;

  -- Shared only with the person the owner saw on the screen.
  insert into public.goals (id, user_id, list_id, pair_id, title)
  values (
    coalesce(p_id, gen_random_uuid()),
    v_me,
    v_list_id,
    (select p.id
      from public.pair_members m
      join public.pairs p on p.id = m.pair_id
      where m.user_id = v_me and p.created_at = p_paired_at),
    v_title)
  on conflict (id) do nothing;
  if not found then
    return private.fail('gone');
  end if;

  return private.goals_result(v_me);
end;
$$;

create or replace function public.change_goal(p_id uuid, p_action text, p_paired_at timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_pair_id uuid;
  v_goal public.goals;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  select * into v_goal from public.goals where id = p_id and user_id = v_me for update;
  if not found then
    -- Someone else's looks the same as one already removed.
    return case when p_action = 'remove'
      then private.goals_result(v_me) else private.fail('gone') end;
  end if;

  if p_action = 'finish' then
    update public.goals set finished_at = now() where id = p_id and finished_at is null;
    return private.goals_result(v_me);
  end if;

  if p_action = 'reopen' then
    -- Its open to-dos come back with it, so they count towards the 100 again.
    if v_goal.finished_at is not null and (
        select count(*)
        from public.todos t
        left join public.goals g on g.id = t.goal_id
        where t.user_id = v_me and t.done_at is null
          and (t.goal_id = p_id or g.finished_at is null)) > 100 then
      return private.fail('too_many_todos');
    end if;
    update public.goals set finished_at = null where id = p_id;
    return private.goals_result(v_me);
  end if;

  -- A reached goal is kept, so a phone that has not heard of it cannot remove it.
  if v_goal.finished_at is not null then
    return private.fail('gone');
  end if;

  if p_action = 'remove' then
    delete from public.goals where id = p_id;
    return private.goals_result(v_me);
  end if;

  if p_action is distinct from 'show' then
    return private.fail('changed');
  end if;

  -- Shown only to the person the owner saw on the screen.
  select p.id into v_pair_id
    from public.pair_members m
    join public.pairs p on p.id = m.pair_id
    where m.user_id = v_me and p.created_at = p_paired_at;
  if not found then
    return private.fail('changed');
  end if;
  if v_goal.pair_id = v_pair_id then
    return private.goals_result(v_me);
  end if;

  -- Never a proof from an earlier pair, what was done in one, or what someone in one suggested.
  update public.proofs set todo_id = null
    where todo_id in (select id from public.todos where goal_id = p_id and done_at is null);
  update public.todos set pair_id = v_pair_id, said_at = null
    where goal_id = p_id and (from_pair_id is null or from_pair_id = v_pair_id)
      and (done_at is null or (pair_id is null and checked_by = v_me));
  update public.goals set pair_id = v_pair_id where id = p_id;

  return private.goals_result(v_me);
end;
$$;

-- To-dos --------------------------------------------------------------------

create or replace function public.add_todo(p_id uuid, p_goal_id uuid, p_words text, p_day integer)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_words text;
  v_error text;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  -- A retry of one that worked.
  if exists (select 1 from public.todos where id = p_id and user_id = v_me) then
    return private.goals_result(v_me);
  end if;
  -- A suggestion becomes a to-do with the same id, so its id is taken too.
  if exists (select 1 from public.todos where id = p_id)
      or exists (select 1 from public.suggestions where id = p_id) then
    return private.fail('gone');
  end if;

  perform 1 from public.goals
    where id = p_goal_id and user_id = v_me and finished_at is null
    for key share;
  if not found then
    return private.fail('gone');
  end if;

  select words, error into v_words, v_error from private.goal_text(p_words);
  if v_error is not null then
    return private.fail(v_error);
  end if;

  v_error := private.todo_limit(v_me, p_goal_id);
  if v_error is not null then
    return private.fail(v_error);
  end if;

  insert into public.todos (id, user_id, goal_id, pair_id, words, day)
  select
    coalesce(p_id, gen_random_uuid()),
    v_me,
    g.id,
    (select pair_id from public.pair_members where user_id = v_me and pair_id = g.pair_id),
    v_words,
    private.day_of(p_day)
  from public.goals g
  where g.id = p_goal_id
  on conflict (id) do nothing;
  if not found then
    return private.fail('gone');
  end if;

  return private.goals_result(v_me);
end;
$$;

create function public.add_week_todo(p_id uuid, p_words text, p_day integer, p_paired_at timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_words text;
  v_error text;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  -- A retry of one that worked.
  if exists (select 1 from public.todos where id = p_id and user_id = v_me) then
    return private.goals_result(v_me);
  end if;
  -- A suggestion becomes a to-do with the same id, so its id is taken too.
  if exists (select 1 from public.todos where id = p_id)
      or exists (select 1 from public.suggestions where id = p_id) then
    return private.fail('gone');
  end if;

  select words, error into v_words, v_error from private.goal_text(p_words);
  if v_error is not null then
    return private.fail(v_error);
  end if;

  v_error := private.todo_limit(v_me, null);
  if v_error is not null then
    return private.fail(v_error);
  end if;

  -- Shared only with the person the owner saw on the screen.
  insert into public.todos (id, user_id, pair_id, words, day)
  values (
    coalesce(p_id, gen_random_uuid()),
    v_me,
    (select p.id
      from public.pair_members m
      join public.pairs p on p.id = m.pair_id
      where m.user_id = v_me and p.created_at = p_paired_at),
    v_words,
    private.day_of(p_day))
  on conflict (id) do nothing;
  if not found then
    return private.fail('gone');
  end if;

  return private.goals_result(v_me);
end;
$$;

-- Saves the words and day, and moves the to-do if its goal is another one. Null is "just this week".
create function public.save_todo(p_id uuid, p_words text, p_day integer, p_goal_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_todo record;
  v_words text;
  v_error text;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  select * into v_todo from private.lock_todo(v_me, p_id);
  if not found or v_todo.owner_id <> v_me then
    return private.fail('gone');
  end if;
  if v_todo.state <> 'open' then
    return private.fail('changed');
  end if;

  select words, error into v_words, v_error from private.goal_text(p_words);
  if v_error is not null then
    return private.fail(v_error);
  end if;

  if p_goal_id is distinct from v_todo.goal_id then
    if p_goal_id is not null then
      perform 1 from public.goals
        where id = p_goal_id and user_id = v_me and finished_at is null
        for key share;
      if not found then
        return private.fail('gone');
      end if;
    end if;
    -- It is not one more to-do in all, only one more in its new place.
    if (select count(*) from public.todos
        where user_id = v_me and goal_id is not distinct from p_goal_id and done_at is null)
        >= (case when p_goal_id is null then 20 else 10 end) then
      return private.fail('too_many_todos');
    end if;

    -- Seen after the move only by someone who saw it before, and only if they see its new place.
    -- An old "I did it" and its picture were for someone else.
    update public.proofs set todo_id = null where todo_id = p_id;
    update public.todos set goal_id = p_goal_id, said_at = null,
      pair_id = case when v_todo.is_shared and (p_goal_id is null or exists (
        select 1 from public.goals where id = p_goal_id and pair_id = v_todo.pair_id))
        then v_todo.pair_id end
      where id = p_id;
  end if;
  update public.todos set words = v_words, day = private.day_of(p_day) where id = p_id;

  return private.goals_result(v_me);
end;
$$;

create or replace function public.remove_todo(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  perform 1 from public.goals
    where id = (select goal_id from public.todos where id = p_id and user_id = v_me)
    for no key update;
  delete from public.todos where id = p_id and user_id = v_me;

  return private.goals_result(v_me);
end;
$$;

create or replace function public.move_todo(p_id uuid, p_action text, p_seen timestamptz, p_proof_path text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_todo record;
  v_is_mine boolean;
  v_picture_id uuid := private.picture_id(p_proof_path);
  v_size text;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  select * into v_todo from private.lock_todo(v_me, p_id);
  if not found then
    return private.fail('gone');
  end if;
  v_is_mine := v_todo.owner_id = v_me;

  -- Already as asked, such as a retry of one that worked. For "I did it" that means with the same
  -- picture, or still without one: a picture taken off the screen must not stay behind unnoticed.
  if (p_action = 'did_it' and v_is_mine and v_todo.state = 'waiting' and case
        when p_proof_path is null then not exists (select 1 from public.proofs where todo_id = p_id)
        else exists (select 1 from public.proofs where picture_id = v_picture_id and todo_id = p_id)
      end)
      or (p_action = 'take_back' and v_is_mine and v_todo.state = 'open')
      or (p_action = 'not_yet' and not v_is_mine and v_todo.state = 'open')
      or (p_action = 'check_off' and v_todo.state = 'done' and v_todo.checked_by = v_me)
      or (p_action = 'undo' and v_todo.state = case when v_is_mine then 'open' else 'waiting' end)
  then
    return private.goals_result(v_me);
  end if;

  if p_action = 'did_it' and v_is_mine and v_todo.is_shared and v_todo.state = 'open' then
    if p_proof_path is not null then
      perform 1 from public.proof_uploads
        where user_id = v_me and picture_id = v_picture_id and pair_id = v_todo.pair_id;
      if not found then
        return private.fail('picture_not_uploaded');
      end if;
      select metadata ->> 'size' into v_size
        from storage.objects
        where bucket_id = 'pictures' and name = p_proof_path;
      if not found then
        return private.fail('picture_not_uploaded');
      end if;
      insert into public.proofs (picture_id, user_id, todo_id, pair_id, size_bytes)
      values (
        v_picture_id, v_me, p_id, v_todo.pair_id,
        case when v_size ~ '^[0-9]{1,18}$' then v_size::bigint else 1048576 end);
      delete from public.proof_uploads where user_id = v_me;
    end if;
    -- The clock, not the start of the transaction: each "I did it" needs its own time for p_seen.
    update public.todos set said_at = clock_timestamp() where id = p_id;

  elsif v_todo.state = 'waiting' and (
      (p_action = 'take_back' and v_is_mine)
      or (p_action = 'not_yet' and not v_is_mine and p_seen = v_todo.said_at)) then
    update public.proofs set todo_id = null where todo_id = p_id;
    update public.todos set said_at = null where id = p_id;

  elsif p_action = 'check_off' and (
      (not v_is_mine and v_todo.state = 'waiting' and p_seen = v_todo.said_at)
      or (v_is_mine and not v_todo.is_shared and v_todo.state = 'open')) then
    update public.todos set done_at = now(), checked_by = v_me where id = p_id;

  elsif p_action = 'undo' and v_todo.state = 'done' and v_todo.checked_by = v_me then
    -- Otherwise checking off, adding and undoing again could pile up any number of them.
    if not private.has_todo_room(v_todo.owner_id, v_todo.goal_id, 1) then
      return private.fail('too_many_todos');
    end if;
    update public.todos set done_at = null, checked_by = null where id = p_id;

  else
    return private.fail('changed');
  end if;

  return private.goals_result(v_me);
end;
$$;

-- Suggestions ---------------------------------------------------------------

-- Suggests a to-do for a goal of the other person, or for "just this week" when there is no goal.
create function private.suggest(
  p_me uuid, p_id uuid, p_goal_id uuid, p_words text, p_day integer, p_paired_at timestamptz)
returns jsonb
language plpgsql volatile set search_path = '' as $$
declare
  v_pair_id uuid;
  v_paired_at timestamptz;
  v_to_user uuid;
  v_goal_id uuid;
  v_suggestion public.suggestions;
  v_words text;
  v_error text;
  v_day smallint := private.day_of(p_day);
begin
  select p.id, p.created_at, theirs.user_id into v_pair_id, v_paired_at, v_to_user
    from public.pair_members mine
    join public.pairs p on p.id = mine.pair_id
    join public.pair_members theirs on theirs.pair_id = p.id and theirs.user_id <> p_me
    where mine.user_id = p_me;

  -- One already sent. The same again is a retry, and other words or another day replace the old
  -- ones until it is answered. It never counts as another one.
  select goal_id into v_goal_id from public.suggestions where id = p_id and from_user = p_me;
  if found then
    perform 1 from public.goals where id = v_goal_id for key share;
    perform 1 from public.suggestions where id = p_id for no key update;
    select * into v_suggestion
      from public.suggestions
      where id = p_id and from_user = p_me and goal_id is not distinct from p_goal_id;
    if not found then
      return private.fail('gone');
    end if;

    select words, error into v_words, v_error from private.goal_text(p_words);
    if v_error is not null then
      return private.fail(v_error);
    end if;
    if v_suggestion.words = v_words and v_suggestion.day is not distinct from v_day then
      return private.goals_result(p_me);
    end if;

    if v_suggestion.answered_at is not null
        or v_suggestion.pair_id is distinct from v_pair_id
        or (p_goal_id is not null and not exists (
          select 1 from public.goals
          where id = p_goal_id and finished_at is null and pair_id = v_pair_id)) then
      return private.fail('gone');
    end if;
    update public.suggestions set words = v_words, day = v_day where id = p_id;
    return private.goals_result(p_me);
  end if;

  if exists (select 1 from public.suggestions where id = p_id)
      or exists (select 1 from public.todos where id = p_id) then
    return private.fail('gone');
  end if;

  if p_goal_id is null and p_paired_at is distinct from v_paired_at then
    return private.fail('changed');
  end if;
  -- Before the goal, so that this and deleting their account wait for each other in one order.
  perform 1 from public.profiles where id = v_to_user for key share;
  if not found then
    return private.fail(case when p_goal_id is null then 'changed' else 'gone' end);
  end if;
  if p_goal_id is not null then
    perform 1 from public.goals
      where id = p_goal_id and user_id = v_to_user and pair_id = v_pair_id and finished_at is null
      for key share;
    if not found then
      return private.fail('gone');
    end if;
  end if;

  select words, error into v_words, v_error from private.goal_text(p_words);
  if v_error is not null then
    return private.fail(v_error);
  end if;

  delete from public.suggestions
    where from_user = p_me
      and (pair_id <> v_pair_id or answered_at < now() - interval '24 hours');

  -- One on a reached goal cannot be answered, so it does not count as waiting.
  if (select count(*) from public.suggestions s left join public.goals g on g.id = s.goal_id
      where s.from_user = p_me and s.answered_at is null and g.finished_at is null) >= 3 then
    return private.fail('too_many_suggestions');
  end if;
  if (select count(*) from public.suggestions
      where from_user = p_me and created_at > now() - interval '24 hours') >= 10 then
    return private.fail('daily_limit');
  end if;

  insert into public.suggestions (id, goal_id, to_user, from_user, pair_id, words, day)
  values (
    coalesce(p_id, gen_random_uuid()), p_goal_id, v_to_user, p_me, v_pair_id, v_words, v_day)
  on conflict (id) do nothing;
  if not found then
    return private.fail('gone');
  end if;

  return private.goals_result(p_me);
end;
$$;

create or replace function public.suggest_todo(p_id uuid, p_goal_id uuid, p_words text, p_day integer)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;
  -- Without a goal it would be one for "just this week", which has its own function.
  if p_goal_id is null then
    return private.fail('gone');
  end if;
  return private.suggest(v_me, p_id, p_goal_id, p_words, p_day, null);
end;
$$;

create function public.suggest_week_todo(p_id uuid, p_words text, p_day integer, p_paired_at timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;
  return private.suggest(v_me, p_id, null, p_words, p_day, p_paired_at);
end;
$$;

create or replace function public.answer_suggestion(p_id uuid, p_add boolean) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_goal_id uuid;
  v_suggestion public.suggestions;
  v_error text;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  select goal_id into v_goal_id from public.suggestions where id = p_id;
  perform 1 from public.goals where id = v_goal_id for no key update;
  perform 1 from public.suggestions where id = p_id for no key update;
  select s.* into v_suggestion
    from public.suggestions s
    left join public.goals g on g.id = s.goal_id
    join public.pair_members m on m.user_id = v_me
    where s.id = p_id and s.to_user = v_me and s.pair_id = m.pair_id
      and (s.goal_id is null or (g.finished_at is null and g.pair_id = m.pair_id));
  if not found or p_add is null then
    return private.fail('gone');
  end if;

  -- Only the same answer again is a retry.
  if v_suggestion.answered_at is not null then
    if p_add = exists (select 1 from public.todos where id = p_id and user_id = v_me) then
      return private.goals_result(v_me);
    end if;
    return private.fail('gone');
  end if;

  if p_add then
    v_error := private.todo_limit(v_me, v_goal_id);
    if v_error is not null then
      return private.fail(v_error);
    end if;
    insert into public.todos (id, user_id, goal_id, pair_id, from_pair_id, words, day)
    values (
      p_id, v_me, v_goal_id, v_suggestion.pair_id, v_suggestion.pair_id, v_suggestion.words,
      v_suggestion.day)
    on conflict (id) do nothing;
    if not found then
      return private.fail('gone');
    end if;
  end if;
  update public.suggestions set answered_at = now() where id = p_id;

  return private.goals_result(v_me);
end;
$$;

-- Who can run what ----------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated;

-- The storage policies run as the person asking. Without usage on the schema, a direct call fails.
grant execute on function private.can_read_picture(text), private.can_write_picture(text)
  to authenticated;

revoke all on function public.add_list(uuid, text), public.edit_list(uuid, text),
  public.remove_list(uuid),
  public.add_list_goal(uuid, uuid, text, timestamptz), public.save_goal(uuid, text, uuid),
  public.add_week_todo(uuid, text, integer, timestamptz), public.save_todo(uuid, text, integer, uuid),
  public.suggest_week_todo(uuid, text, integer, timestamptz) from public, anon, authenticated;

grant execute on function public.add_list(uuid, text), public.edit_list(uuid, text),
  public.remove_list(uuid),
  public.add_list_goal(uuid, uuid, text, timestamptz), public.save_goal(uuid, text, uuid),
  public.add_week_todo(uuid, text, integer, timestamptz), public.save_todo(uuid, text, integer, uuid),
  public.suggest_week_todo(uuid, text, integer, timestamptz) to authenticated;
