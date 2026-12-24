-- Run this whole file at once. If any part fails, none of it is kept.
-- docs/goals.md explains the rules.

-- pair_id is the pair a thing is shown to. It has no foreign key on purpose, as in public.moods.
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

alter table public.goals enable row level security;
alter table public.todos enable row level security;
alter table public.suggestions enable row level security;
alter table public.proofs enable row level security;
alter table public.proof_uploads enable row level security;

revoke all on public.goals, public.todos, public.suggestions, public.proofs, public.proof_uploads
  from public, anon, authenticated;
revoke all on sequence public.goals_seq_seq, public.todos_seq_seq from public, anon, authenticated;

-- Reading -------------------------------------------------------------------

-- Monday 12:00 UTC, when Sunday is over everywhere.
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
      'goals_version', private.goals_of(p_user) ->> 'version'
    )
  );
$$;

-- Helpers -------------------------------------------------------------------

-- A goal's title or a to-do's words, cleaned, or what is wrong with them.
create function private.goal_text(p text, out words text, out error text)
language plpgsql immutable set search_path = '' as $$
begin
  -- Checked before cleaning too, so that nobody can send megabytes to clean.
  if octet_length(p) > 4000 then
    error := 'text_too_long';
    return;
  end if;
  words := private.clean_text(p);
  if words is null then
    error := 'text_missing';
  elsif char_length(words) > 60 then
    error := 'text_too_long';
  end if;
end;
$$;

create function private.day_of(p integer) returns smallint
language sql immutable set search_path = '' as $$
  select case when p between 1 and 7 then p::smallint end;
$$;

-- Why this person cannot add another to-do to this goal, or null if they can.
create function private.todo_limit(p_user uuid, p_goal uuid) returns text
language sql stable set search_path = '' as $$
  select case
    when (select count(*) from public.todos where goal_id = p_goal and done_at is null) >= 10
      then 'too_many_todos'
    when (select count(*) from public.todos t join public.goals g on g.id = t.goal_id
      where g.user_id = p_user and t.created_at > now() - interval '24 hours') >= 50
      then 'daily_limit'
  end;
$$;

-- Why this person cannot start another picture or proof, or null if they can. Both kinds count
-- together, with the files left behind.
create function private.picture_limit(p_user uuid) returns text
language sql stable set search_path = '' as $$
  with used as (
    select size_bytes, created_at from public.pictures where user_id = p_user
    union all
    select size_bytes, created_at from public.proofs where user_id = p_user
    union all
    select 1048576, created_at from public.forgotten_uploads where user_id = p_user
  )
  select case
    when count(*) filter (where created_at > now() - interval '24 hours') >= 30 then 'daily_limit'
    -- 250 MB each, leaving room for one more of the largest size.
    when coalesce(sum(size_bytes), 0) + 1048576 > 262144000 then 'storage_full'
  end
  from used;
$$;

-- Pictures ------------------------------------------------------------------

create or replace function public.start_picture() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_pair_id uuid;
  v_picture_id uuid;
  v_error text;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  select pair_id into v_pair_id from public.pair_members where user_id = v_me;

  -- One started in a pair that has ended is given up, or its file could reach the next person.
  with ended as (
    delete from public.picture_uploads
      where user_id = v_me and pair_id is not null and pair_id is distinct from v_pair_id
      returning picture_id, user_id
  )
  insert into public.forgotten_uploads (picture_id, user_id)
  select picture_id, user_id from ended;

  v_error := private.picture_limit(v_me);
  if v_error is not null then
    return private.fail(v_error);
  end if;

  -- Any other unfinished picture keeps its name, so the next upload overwrites its file.
  insert into public.picture_uploads (user_id, pair_id)
  values (v_me, v_pair_id)
  on conflict (user_id) do update set pair_id = excluded.pair_id
  returning picture_id into v_picture_id;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object('path', v_picture_id || '.jpg'));
end;
$$;

-- Your own pictures and proofs, the picture the other person is showing right now, and the proofs
-- of their to-dos you can see.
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
    or exists (
      select 1
      from public.pair_members mine
      join public.pair_members theirs on theirs.pair_id = mine.pair_id and theirs.user_id <> v_me
      join public.pictures shown on shown.pair_id = mine.pair_id
        and shown.seq = (select max(seq) from public.pictures where user_id = theirs.user_id)
      where mine.user_id = v_me and shown.id = v_picture_id
    )
    or exists (
      select 1
      from public.proofs p
      join public.pair_members mine on mine.user_id = v_me and mine.pair_id = p.pair_id
      join public.pair_members theirs on theirs.pair_id = mine.pair_id and theirs.user_id = p.user_id
      cross join lateral private.shown_todos(v_me, p.user_id, mine.pair_id) shown
      where p.picture_id = v_picture_id and shown.id = p.todo_id
        and shown.state in ('waiting', 'done')
    );
end;
$$;

-- Only the picture or proof you started and have not finished.
create or replace function private.can_write_picture(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (
    select 1 from public.picture_uploads
    where user_id = auth.uid() and picture_id = private.picture_id(p_name)
  ) or exists (
    select 1 from public.proof_uploads
    where user_id = auth.uid() and picture_id = private.picture_id(p_name)
  );
end;
$$;

-- Functions the app calls ---------------------------------------------------
-- Each locks the caller's profile, then the goal, then the to-do or suggestion, always in that
-- order, and reads them again after the wait. While the caller's profile is locked their pair can
-- end, but no new one can start. Expected failures are returned, never raised.

create function public.get_goals() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  if not exists (select 1 from public.profiles where id = v_me) then
    return private.fail('not_signed_in');
  end if;
  return private.goals_result(v_me);
end;
$$;

create function public.add_goal(p_id uuid, p_title text, p_paired_at timestamptz) returns jsonb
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
  if exists (select 1 from public.goals where id = p_id) then
    return private.fail('gone');
  end if;

  select words, error into v_title, v_error from private.goal_text(p_title);
  if v_error is not null then
    return private.fail(v_error);
  end if;

  if (select count(*) from public.goals where user_id = v_me and finished_at is null) >= 5 then
    return private.fail('too_many_goals');
  end if;
  if (select count(*) from public.goals
      where user_id = v_me and created_at > now() - interval '24 hours') >= 20 then
    return private.fail('daily_limit');
  end if;

  -- Shared only with the person the owner saw on the screen.
  insert into public.goals (id, user_id, pair_id, title)
  values (
    coalesce(p_id, gen_random_uuid()),
    v_me,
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

create function public.edit_goal(p_id uuid, p_title text) returns jsonb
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

  perform 1 from public.goals
    where id = p_id and user_id = v_me and finished_at is null
    for no key update;
  if not found then
    return private.fail('gone');
  end if;

  select words, error into v_title, v_error from private.goal_text(p_title);
  if v_error is not null then
    return private.fail(v_error);
  end if;

  update public.goals set title = v_title where id = p_id;

  return private.goals_result(v_me);
end;
$$;

create function public.change_goal(p_id uuid, p_action text, p_paired_at timestamptz) returns jsonb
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

  -- A finished goal is kept, so a phone that has not heard of it cannot remove it.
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
    where goal_id = p_id and from_pair_id is null
      and (done_at is null or (pair_id is null and checked_by = v_me));
  update public.goals set pair_id = v_pair_id where id = p_id;

  return private.goals_result(v_me);
end;
$$;

create function public.add_todo(p_id uuid, p_goal_id uuid, p_words text, p_day integer) returns jsonb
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
  if exists (select 1 from public.todos t join public.goals g on g.id = t.goal_id
      where t.id = p_id and g.user_id = v_me) then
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

  insert into public.todos (id, goal_id, pair_id, words, day)
  select
    coalesce(p_id, gen_random_uuid()),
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

-- Locks a to-do and its goal, then says how this person sees it. No row: they do not see it, or its
-- goal is finished.
create function private.lock_todo(p_viewer uuid, p_id uuid)
returns table (goal_id uuid, owner_id uuid, pair_id uuid, said_at timestamptz, checked_by uuid,
  is_shared boolean, state text)
language plpgsql volatile set search_path = '' as $$
declare
  v_goal_id uuid;
begin
  select t.goal_id into v_goal_id from public.todos t where t.id = p_id;
  perform 1 from public.goals g where g.id = v_goal_id for no key update;
  perform 1 from public.todos t where t.id = p_id for no key update;
  return query
    select g.id, g.user_id, m.pair_id, s.said_at, s.checked_by, s.is_shared, s.state
    from public.goals g
    left join public.pair_members m on m.user_id = p_viewer
    cross join lateral private.shown_todos(p_viewer, g.user_id, m.pair_id) s
    where g.id = v_goal_id and s.id = p_id and s.goal_is_active;
end;
$$;

create function public.edit_todo(p_id uuid, p_words text, p_day integer) returns jsonb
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

  update public.todos set words = v_words, day = private.day_of(p_day) where id = p_id;

  return private.goals_result(v_me);
end;
$$;

create function public.remove_todo(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_goal_id uuid;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  select g.id into v_goal_id
    from public.todos t
    join public.goals g on g.id = t.goal_id
    where t.id = p_id and g.user_id = v_me;
  perform 1 from public.goals where id = v_goal_id for no key update;
  delete from public.todos where id = p_id and goal_id = v_goal_id;

  return private.goals_result(v_me);
end;
$$;

create function public.suggest_todo(p_id uuid, p_goal_id uuid, p_words text, p_day integer)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_pair_id uuid;
  v_words text;
  v_error text;
  v_day smallint := private.day_of(p_day);
  v_goal_id uuid;
  v_suggestion public.suggestions;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  select pair_id into v_pair_id from public.pair_members where user_id = v_me;

  -- One already sent. The same again is a retry, and other words or another day replace the old
  -- ones until it is answered. It never counts as another one.
  select goal_id into v_goal_id from public.suggestions where id = p_id and from_user = v_me;
  if found then
    perform 1 from public.goals where id = v_goal_id for key share;
    perform 1 from public.suggestions where id = p_id for no key update;
    select * into v_suggestion
      from public.suggestions
      where id = p_id and from_user = v_me and goal_id = p_goal_id;
    if not found then
      return private.fail('gone');
    end if;

    select words, error into v_words, v_error from private.goal_text(p_words);
    if v_error is not null then
      return private.fail(v_error);
    end if;
    if v_suggestion.words = v_words and v_suggestion.day is not distinct from v_day then
      return private.goals_result(v_me);
    end if;

    if v_suggestion.answered_at is not null or not exists (
        select 1 from public.goals
        where id = p_goal_id and finished_at is null
          and pair_id = v_pair_id and v_suggestion.pair_id = v_pair_id) then
      return private.fail('gone');
    end if;
    update public.suggestions set words = v_words, day = v_day where id = p_id;
    return private.goals_result(v_me);
  end if;

  if exists (select 1 from public.suggestions where id = p_id)
      or exists (select 1 from public.todos where id = p_id) then
    return private.fail('gone');
  end if;

  perform 1 from public.goals
    where id = p_goal_id and user_id <> v_me and pair_id = v_pair_id and finished_at is null
    for key share;
  if not found then
    return private.fail('gone');
  end if;

  select words, error into v_words, v_error from private.goal_text(p_words);
  if v_error is not null then
    return private.fail(v_error);
  end if;

  delete from public.suggestions
    where from_user = v_me
      and (pair_id <> v_pair_id or answered_at < now() - interval '24 hours');

  -- One on a finished goal can never be answered, so it does not count as waiting.
  if (select count(*) from public.suggestions s join public.goals g on g.id = s.goal_id
      where s.from_user = v_me and s.answered_at is null and g.finished_at is null) >= 3 then
    return private.fail('too_many_suggestions');
  end if;
  if (select count(*) from public.suggestions
      where from_user = v_me and created_at > now() - interval '24 hours') >= 10 then
    return private.fail('daily_limit');
  end if;

  insert into public.suggestions (id, goal_id, from_user, pair_id, words, day)
  values (
    coalesce(p_id, gen_random_uuid()), p_goal_id, v_me, v_pair_id, v_words, v_day)
  on conflict (id) do nothing;
  if not found then
    return private.fail('gone');
  end if;

  return private.goals_result(v_me);
end;
$$;

create function public.answer_suggestion(p_id uuid, p_add boolean) returns jsonb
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
    join public.goals g on g.id = s.goal_id
    join public.pair_members m on m.user_id = v_me
    where s.id = p_id and g.user_id = v_me and g.finished_at is null
      and s.pair_id = m.pair_id and g.pair_id = m.pair_id;
  if not found or p_add is null then
    return private.fail('gone');
  end if;

  -- Only the same answer again is a retry.
  if v_suggestion.answered_at is not null then
    if p_add = exists (select 1 from public.todos where id = p_id and goal_id = v_goal_id) then
      return private.goals_result(v_me);
    end if;
    return private.fail('gone');
  end if;

  if p_add then
    v_error := private.todo_limit(v_me, v_goal_id);
    if v_error is not null then
      return private.fail(v_error);
    end if;
    insert into public.todos (id, goal_id, pair_id, from_pair_id, words, day)
    values (
      p_id, v_goal_id, v_suggestion.pair_id, v_suggestion.pair_id, v_suggestion.words,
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

create function public.start_proof(p_todo_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_todo record;
  v_picture_id uuid;
  v_error text;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  select * into v_todo from private.lock_todo(v_me, p_todo_id);
  if not found or v_todo.owner_id <> v_me then
    return private.fail('gone');
  end if;
  if v_todo.state <> 'open' or not v_todo.is_shared then
    return private.fail('changed');
  end if;

  -- One started in a pair that has ended is given up, or its file could reach the next person.
  with ended as (
    delete from public.proof_uploads
      where user_id = v_me and pair_id <> v_todo.pair_id
      returning picture_id, user_id
  )
  insert into public.forgotten_uploads (picture_id, user_id)
  select picture_id, user_id from ended;

  v_error := private.picture_limit(v_me);
  if v_error is not null then
    return private.fail(v_error);
  end if;

  -- Any other unfinished proof keeps its name, so the next upload overwrites its file.
  insert into public.proof_uploads (user_id, pair_id)
  values (v_me, v_todo.pair_id)
  on conflict (user_id) do update set pair_id = excluded.pair_id
  returning picture_id into v_picture_id;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object('path', v_picture_id || '.jpg'));
end;
$$;

create function public.move_todo(p_id uuid, p_action text, p_seen timestamptz, p_proof_path text)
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
    if (select count(*) from public.todos
        where goal_id = v_todo.goal_id and done_at is null) >= 10 then
      return private.fail('too_many_todos');
    end if;
    update public.todos set done_at = null, checked_by = null where id = p_id;

  else
    return private.fail('changed');
  end if;

  return private.goals_result(v_me);
end;
$$;

-- Who can run what ----------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated;

-- The storage policies run as the person asking. Without usage on the schema, a direct call fails.
grant execute on function private.can_read_picture(text), private.can_write_picture(text)
  to authenticated;

revoke all on function public.get_goals(), public.add_goal(uuid, text, timestamptz),
  public.edit_goal(uuid, text), public.change_goal(uuid, text, timestamptz),
  public.add_todo(uuid, uuid, text, integer), public.edit_todo(uuid, text, integer),
  public.remove_todo(uuid), public.suggest_todo(uuid, uuid, text, integer),
  public.answer_suggestion(uuid, boolean), public.start_proof(uuid),
  public.move_todo(uuid, text, timestamptz, text) from public, anon, authenticated;

grant execute on function public.get_goals(), public.add_goal(uuid, text, timestamptz),
  public.edit_goal(uuid, text), public.change_goal(uuid, text, timestamptz),
  public.add_todo(uuid, uuid, text, integer), public.edit_todo(uuid, text, integer),
  public.remove_todo(uuid), public.suggest_todo(uuid, uuid, text, integer),
  public.answer_suggestion(uuid, boolean), public.start_proof(uuid),
  public.move_todo(uuid, text, timestamptz, text) to authenticated;
