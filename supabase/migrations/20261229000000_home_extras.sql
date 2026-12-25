-- Run this whole file at once. If any part fails, none of it is kept.
-- docs/home-extras.md explains the rules.

create or replace function private.database_level() returns integer
language sql immutable set search_path = '' as 'select 8';

-- What each person's phone tells about itself, for this pair only. The row, and all of this with it,
-- goes when the pair ends or the account is deleted. North and east are whole steps of 0.05 degrees,
-- at most about 5.5 km, so nothing more exact can be stored.
alter table public.pair_members
  add column time_zone text check (octet_length(time_zone) <= 64),
  add column north smallint check (north between -1800 and 1800),
  add column east smallint check (east between -3600 and 3600),
  add column place_changes smallint not null default 0,
  add column place_changes_since timestamptz not null default now(),
  add check ((north is null) = (east is null));

-- The one thing a pair counts the days to. It belongs to the pair, so it goes with it.
create table public.countdowns (
  pair_id uuid primary key references public.pairs (id) on delete cascade,
  words text not null check (words = btrim(words) and char_length(words) between 1 and 24),
  day date not null,
  changed_at timestamptz not null default clock_timestamp()
);
alter table public.countdowns enable row level security;
revoke all on public.countdowns from public, anon, authenticated;

create function private.remove_ended_countdown() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.countdowns where pair_id = new.id;
  return new;
end;
$$;
create trigger on_pair_ended
  after update of ended_at on public.pairs
  for each row when (new.ended_at is not null) execute function private.remove_ended_countdown();

-- Kilometers between two places, in steps that get wider with the distance. 0 is under 6 km. This is
-- the only thing about a place that ever leaves the database. Strict, so that a missing place
-- gives null: least() ignores a null and would make it half the earth.
create function private.rough_distance(p_north1 smallint, p_east1 smallint, p_north2 smallint,
  p_east2 smallint)
returns integer
language sql immutable strict set search_path = '' as $$
  select case
    when d.km < 6 then 0
    when d.km < 30 then round(d.km)
    when d.km < 100 then round(d.km / 5) * 5
    else round(d.km / 10) * 10 end::integer
  from (select 2 * 6371 * asin(least(1, sqrt(
    power(sin(radians((p_north2 - p_north1) / 20.0) / 2), 2)
    + cos(radians(p_north1 / 20.0)) * cos(radians(p_north2 / 20.0))
      * power(sin(radians((p_east2 - p_east1) / 20.0) / 2), 2)))) as km) d;
$$;

-- A guess from the clock: day where this person's phone was last, and no sleeping mood from today.
create function private.seems_up(p_member public.pair_members) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(
    extract(hour from now() at time zone p_member.time_zone) between 7 and 21
      and not coalesce((
        select translate(m.emoji, U&'\FE0F', '') = '😴' and m.deleted_at is null
          and m.pair_id = p_member.pair_id
          and (m.created_at at time zone p_member.time_zone)::date
            = (now() at time zone p_member.time_zone)::date
        from public.moods m
        where m.user_id = p_member.user_id
        order by m.seq desc limit 1), false),
    false);
$$;

-- What Home shows of a pair, besides the hearts.
create function private.home_of(p_user uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'time_zone', mine.time_zone,
    'has_place', mine.north is not null,
    'distance_km', private.rough_distance(mine.north, mine.east, theirs.north, theirs.east),
    'both_up', private.seems_up(mine) and private.seems_up(theirs),
    'countdown', (
      select jsonb_build_object('words', c.words, 'day', c.day, 'changed_at', c.changed_at)
      from public.countdowns c
      -- Until that day is over everywhere. Each phone stops showing it by its own day.
      where c.pair_id = mine.pair_id and c.day >= (now() at time zone 'utc' - interval '12 hours')::date))
  from public.pair_members mine
  join public.pair_members theirs on theirs.pair_id = mine.pair_id and theirs.user_id <> mine.user_id
  where mine.user_id = p_user;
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
            'picture', private.picture_of(partner.id, p.id)),
          'home', private.home_of(p_user))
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

create function public.save_time_zone(p_zone text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  if not exists (select 1 from public.profiles where id = v_me) then
    return private.fail('not_signed_in');
  end if;
  -- One this database does not know becomes none, which never counts as up.
  update public.pair_members
    set time_zone = case when octet_length(p_zone) <= 64 and p_zone ~ '^[A-Za-z][A-Za-z0-9_+/-]*$'
      and private.known_zone(p_zone) = p_zone then p_zone end
    where user_id = v_me;
  return private.status_of(v_me);
end;
$$;

create function public.save_place(p_latitude double precision, p_longitude double precision,
  p_paired_at timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_member public.pair_members;
  v_north smallint;
  v_east smallint;
  v_is_new_day boolean;
begin
  if not exists (select 1 from public.profiles where id = v_me) then
    return private.fail('not_signed_in');
  end if;
  -- Also refuses null, NaN and infinity.
  if (p_latitude between -90 and 90 and p_longitude between -180 and 180) is not true then
    return private.fail('place_invalid');
  end if;
  v_north := round(p_latitude * 20);
  v_east := round(p_longitude * 20);

  select m.* into v_member
    from public.pair_members m
    where m.user_id = v_me
      and exists (select 1 from public.pairs p where p.id = m.pair_id and p.created_at = p_paired_at)
    for no key update of m;
  if not found then
    return private.fail(case when exists (select 1 from public.pair_members where user_id = v_me)
      then 'changed' else 'not_paired' end);
  end if;
  if v_member.north = v_north and v_member.east = v_east then
    return private.status_of(v_me);
  end if;

  -- Slows down trying one place after another to find the other person. What really protects them is
  -- that a place is never kept more exactly than about 5 km.
  v_is_new_day := v_member.place_changes_since <= now() - interval '24 hours';
  if v_member.place_changes >= 12 and not v_is_new_day then
    return private.fail('place_limit');
  end if;
  update public.pair_members
    set north = v_north, east = v_east,
      place_changes = case when v_is_new_day then 1 else place_changes + 1 end,
      place_changes_since = case when v_is_new_day then now() else place_changes_since end
    where user_id = v_me;
  return private.status_of(v_me);
end;
$$;

-- The count of changes stays, or removing would be a way around the limit.
create function public.remove_place() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  if not exists (select 1 from public.profiles where id = v_me) then
    return private.fail('not_signed_in');
  end if;
  update public.pair_members set north = null, east = null where user_id = v_me;
  return private.status_of(v_me);
end;
$$;

-- p_seen is the changed_at that was on the form, or null if there was none. So nobody writes over
-- something the other person changed meanwhile without having seen it.
create function public.save_countdown(p_words text, p_day date, p_seen timestamptz,
  p_paired_at timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_pair_id uuid;
  v_words text;
  v_now public.countdowns;
  v_first date := (now() at time zone 'utc' - interval '12 hours')::date;
begin
  if not exists (select 1 from public.profiles where id = v_me) then
    return private.fail('not_signed_in');
  end if;
  select pair_id into v_pair_id from public.pair_members where user_id = v_me;
  if not found then
    return private.fail('not_paired');
  end if;
  -- Both people's changes in turn, and none after an unpair.
  perform 1 from public.pairs
    where id = v_pair_id and ended_at is null and created_at = p_paired_at
    for no key update;
  if not found then
    return private.fail('changed');
  end if;

  if octet_length(p_words) > 4000 then
    return private.fail('countdown_too_long');
  end if;
  v_words := private.clean_text(p_words);
  if v_words is null then
    return private.fail('text_missing');
  end if;
  if char_length(v_words) > 24 then
    return private.fail('countdown_too_long');
  end if;
  if (p_day between v_first and v_first + 368) is not true then
    return private.fail('day_invalid');
  end if;

  select * into v_now from public.countdowns where pair_id = v_pair_id and day >= v_first;
  -- A retry of one that worked, or the same thing from both.
  if v_now.words = v_words and v_now.day = p_day then
    return private.status_of(v_me);
  end if;
  if v_now.changed_at is distinct from p_seen then
    return private.fail('changed');
  end if;
  insert into public.countdowns (pair_id, words, day) values (v_pair_id, v_words, p_day)
  on conflict (pair_id) do update
    set words = excluded.words, day = excluded.day, changed_at = excluded.changed_at;
  return private.status_of(v_me);
end;
$$;

create function public.remove_countdown(p_seen timestamptz) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_pair_id uuid;
begin
  if not exists (select 1 from public.profiles where id = v_me) then
    return private.fail('not_signed_in');
  end if;
  select pair_id into v_pair_id from public.pair_members where user_id = v_me;
  perform 1 from public.pairs where id = v_pair_id for no key update;
  delete from public.countdowns where pair_id = v_pair_id and changed_at = p_seen;
  -- One whose day is over everywhere is gone already, though its row is still there.
  if not found and exists (
      select 1 from public.countdowns
      where pair_id = v_pair_id and day >= (now() at time zone 'utc' - interval '12 hours')::date) then
    return private.fail('changed');
  end if;
  return private.status_of(v_me);
end;
$$;

-- Who can run what ----------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated;

-- The storage policies run as the person asking. Without usage on the schema, a direct call fails.
grant execute on function private.can_read_picture(text), private.can_write_picture(text),
  private.can_delete_picture(text) to authenticated;

revoke all on function public.save_time_zone(text),
  public.save_place(double precision, double precision, timestamptz), public.remove_place(),
  public.save_countdown(text, date, timestamptz, timestamptz), public.remove_countdown(timestamptz)
  from public, anon, authenticated;

grant execute on function public.save_time_zone(text),
  public.save_place(double precision, double precision, timestamptz), public.remove_place(),
  public.save_countdown(text, date, timestamptz, timestamptz), public.remove_countdown(timestamptz)
  to authenticated;
