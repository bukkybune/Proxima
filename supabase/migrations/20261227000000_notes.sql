-- Run this whole file at once. If any part fails, none of it is kept.
-- docs/notes.md explains the rules.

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

-- One page of 30, as the app gets it. An envelope is only its id and the day it opens.
create function private.notes_page(p_user uuid, p_after uuid) returns jsonb
language sql stable set search_path = '' as $$
  with shown as materialized (
    select * from private.shown_notes(p_user)
  ), start as (
    select place, id from shown where id = p_after
  ), page as materialized (
    select s.*, row_number() over (order by s.place desc, s.id desc) as number
    from shown s
    where not s.is_deleted and not s.is_ready
      and (p_after is null or (s.place, s.id) < (select place, id from start))
    order by s.place desc, s.id desc
    limit 31
  )
  select jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'version', private.notes_version(p_user),
    'ready', case when p_after is null then coalesce((
      select jsonb_agg(jsonb_build_object('kind', 'note', 'id', s.id, 'mine', false,
          'shared', true, 'at', s.created_at, 'words', s.words, 'quote', s.is_quote,
          'said_by', s.said_by, 'opens_at', s.opens_at, 'waiting', false)
        order by s.opens_at desc, s.id desc)
      from shown s
      where s.is_ready and not s.is_deleted), '[]') else '[]' end,
    'notes', coalesce((
      select jsonb_agg(case when p.is_envelope
          then jsonb_build_object('kind', 'envelope', 'id', p.id, 'opens_at', p.opens_at)
          else jsonb_build_object('kind', 'note', 'id', p.id, 'mine', p.is_mine,
            'shared', p.is_shared, 'at', p.created_at, 'words', p.words, 'quote', p.is_quote,
            'said_by', p.said_by, 'opens_at', p.opens_at, 'waiting', p.is_waiting) end
        order by p.number)
      from page p
      where p.number <= 30), '[]'),
    'next', (select p.id from page p where p.number = 30 and exists (
      select 1 from page where number = 31))));
$$;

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

create or replace function private.database_level() returns integer
language sql immutable set search_path = '' as 'select 6';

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
      'goals_version', private.goals_of(p_user) ->> 'version',
      'notes_version', private.notes_version(p_user),
      'notes_new', private.has_new_notes(p_user)
    )
  );
$$;
-- Functions the app calls ---------------------------------------------------

create function public.get_notes(p_after uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  if not exists (select 1 from public.profiles where id = v_me) then
    return private.fail('not_signed_in');
  end if;
  if p_after is null then
    return private.first_notes(v_me);
  end if;
  return private.notes_page(v_me, p_after);
end;
$$;

create function public.add_note(p_id uuid, p_words text, p_is_quote boolean, p_said_by text,
  p_opens_on date, p_paired_at timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_pair_id uuid;
  v_words text;
  v_said_by text;
  v_opens_at timestamptz;
  v_today date := (now() at time zone 'utc')::date;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  -- A retry of one that worked, also when it was deleted since.
  if exists (select 1 from public.notes where id = p_id and user_id = v_me) then
    return private.first_notes(v_me);
  end if;
  if exists (select 1 from public.notes where id = p_id) then
    return private.fail('gone');
  end if;

  -- Only for the person the writer saw on the screen. The lock lets the two people's notes in one
  -- at a time, so their times are in the order they appear, and it waits for an unpair.
  select m.pair_id into v_pair_id from public.pair_members m where m.user_id = v_me;
  if not found then
    return private.fail('not_paired');
  end if;
  perform 1 from public.pairs
    where id = v_pair_id and ended_at is null and created_at = p_paired_at
    for no key update;
  if not found then
    return private.fail('changed');
  end if;

  if octet_length(p_words) > 4000 then
    return private.fail('note_too_long');
  end if;
  v_words := private.clean_text(p_words);
  if v_words is null then
    return private.fail('text_missing');
  end if;
  if char_length(v_words) > 160 then
    return private.fail('note_too_long');
  end if;
  if p_is_quote then
    if octet_length(p_said_by) > 4000 then
      return private.fail('words_too_long');
    end if;
    v_said_by := private.clean_text(p_said_by);
    if char_length(v_said_by) > 40 then
      return private.fail('words_too_long');
    end if;
  end if;

  if p_opens_on is not null then
    if p_opens_on not between v_today and v_today + 366 then
      return private.fail('day_invalid');
    end if;
    -- 12:00 UTC, when that day has begun for everyone.
    v_opens_at := (p_opens_on + time '12:00') at time zone 'utc';
    if v_opens_at <= now() then
      return private.fail('day_invalid');
    end if;
    if (select count(*) from public.notes
        where pair_id = v_pair_id and user_id = v_me and opens_at > now()
          and deleted_at is null) >= 3 then
      return private.fail('too_many_sealed');
    end if;
  end if;

  if (select count(*) from public.notes
      where user_id = v_me and created_at > now() - interval '24 hours') >= 50 then
    return private.fail('daily_limit');
  end if;

  insert into public.notes (id, user_id, pair_id, words, is_quote, said_by, opens_at)
  values (coalesce(p_id, gen_random_uuid()), v_me, v_pair_id, v_words,
    coalesce(p_is_quote, false), v_said_by, v_opens_at)
  on conflict (id) do nothing;
  if not found then
    return private.fail('gone');
  end if;

  return private.first_notes(v_me);
end;
$$;

-- The first tap on an envelope whose day has come. Only the one who got it can do this, and the
-- writer is never told.
create function public.open_note(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_pair_id uuid;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  -- This row before the note: deleting the writer's account locks them in that order too.
  select pair_id into v_pair_id from public.pair_members where user_id = v_me for no key update;
  update public.notes set opened_at = now()
    where id = p_id and pair_id = v_pair_id and user_id <> v_me
      and opens_at <= now() and opened_at is null and deleted_at is null;

  return private.first_notes(v_me);
end;
$$;

create function public.delete_note(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  -- In turn with add_note, so that changed_at only ever grows.
  perform 1 from public.pairs
    where id = (select pair_id from public.notes where id = p_id and user_id = v_me)
    for no key update;
  update public.notes
    set words = null, is_quote = false, said_by = null,
      deleted_at = clock_timestamp(), changed_at = clock_timestamp()
    where id = p_id and user_id = v_me and deleted_at is null;

  return private.first_notes(v_me);
end;
$$;

-- Who can run what ----------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated;

-- The storage policies run as the person asking. Without usage on the schema, a direct call fails.
grant execute on function private.can_read_picture(text), private.can_write_picture(text),
  private.can_delete_picture(text) to authenticated;

revoke all on function public.get_notes(uuid), public.open_note(uuid), public.delete_note(uuid),
  public.add_note(uuid, text, boolean, text, date, timestamptz) from public, anon, authenticated;

grant execute on function public.get_notes(uuid), public.open_note(uuid), public.delete_note(uuid),
  public.add_note(uuid, text, boolean, text, date, timestamptz) to authenticated;
