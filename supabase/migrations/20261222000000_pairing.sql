create schema private;
revoke all on schema private from public, anon, authenticated;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (display_name = btrim(display_name) and char_length(display_name) between 1 and 40),
  created_at timestamptz not null default now()
);

create table public.pairs (
  id uuid primary key default gen_random_uuid(),
  user_a uuid not null references public.profiles (id) on delete cascade,
  user_b uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  check (user_a < user_b)
);
create index pairs_user_a_idx on public.pairs (user_a);
create index pairs_user_b_idx on public.pairs (user_b);

-- One row per person who is in an active pair right now. Kept in step by a trigger on pairs.
create table public.pair_members (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  pair_id uuid not null references public.pairs (id) on delete cascade
);
create index pair_members_pair_id_idx on public.pair_members (pair_id);

create table public.invite_codes (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  code text not null unique check (code ~ '^[2-9FHKLMRWXY]{8}$'),
  expires_at timestamptz not null
);

create table public.redeem_attempts (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  wrong_count integer not null default 0,
  window_started_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.pairs enable row level security;
alter table public.pair_members enable row level security;
alter table public.invite_codes enable row level security;
alter table public.redeem_attempts enable row level security;

revoke all on public.profiles, public.pairs, public.pair_members,
  public.invite_codes, public.redeem_attempts from public, anon, authenticated;

-- Triggers ------------------------------------------------------------------

create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  -- The extra ranges are Unicode spaces that \s can miss, depending on the database locale.
  v_name := regexp_replace(
    new.raw_user_meta_data ->> 'display_name',
    '[\s\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+', ' ', 'g');
  -- Control, zero-width, direction-changing and filler characters.
  v_name := regexp_replace(
    v_name,
    '[\u0001-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u200b\u200e\u200f'
    '\u202a-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff0-\ufffb'
    '\U0001bca0-\U0001bca3\U0001d173-\U0001d17a]+', '', 'g');
  -- Joiners, variation selectors and emoji tags stay, because emoji and scripts such as Persian
  -- and Hindi need them. They mean nothing with no character before them, so a name cannot start
  -- with one. That also empties a name made only of them.
  v_name := regexp_replace(
    v_name, '^[ \u180b-\u180f\u200c\u200d\ufe00-\ufe0f\U000e0000-\U000e0fff]+', '');
  v_name := btrim(left(regexp_replace(v_name, ' +', ' ', 'g'), 40));
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(nullif(v_name, ''), 'Friend'));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

create function private.sync_pair_members() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.pair_members where pair_id = new.id;
  if new.ended_at is null then
    insert into public.pair_members (user_id, pair_id)
    values (new.user_a, new.id), (new.user_b, new.id);
  end if;
  return new;
end;
$$;

create trigger on_pair_changed
  after insert or update on public.pairs
  for each row execute function private.sync_pair_members();

-- Helpers -------------------------------------------------------------------

create function private.fail(p_error text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('ok', false, 'error', p_error);
$$;

create function private.status_of(p_user uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'me', (
        select jsonb_build_object('display_name', me.display_name)
        from public.profiles me
        where me.id = p_user
      ),
      'pair', (
        select jsonb_build_object(
          'paired_at', p.created_at,
          'partner', jsonb_build_object('display_name', partner.display_name))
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
      )
    )
  );
$$;

-- Bytes 6 and 8 of a v4 uuid hold fixed bits, so they are skipped.
create function private.new_code() returns text
language plpgsql volatile set search_path = '' as $$
declare
  v_bytes bytea := uuid_send(gen_random_uuid());
  v_code text := '';
  v_index integer;
begin
  foreach v_index in array array[0, 1, 2, 3, 4, 5, 7, 9] loop
    v_code := v_code || substr('23456789FHKLMRWXY', get_byte(v_bytes, v_index) % 17 + 1, 1);
  end loop;
  return v_code;
end;
$$;

-- Functions the app calls ---------------------------------------------------
-- Expected failures are returned, never raised: raising would roll back the wrong-code count.

create function public.get_my_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  if not exists (select 1 from public.profiles where id = v_me) then
    return private.fail('not_signed_in');
  end if;
  return private.status_of(v_me);
end;
$$;

create function public.create_invite() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  if exists (select 1 from public.pair_members where user_id = v_me) then
    return private.fail('already_paired');
  end if;

  loop
    begin
      insert into public.invite_codes (user_id, code, expires_at)
      values (v_me, private.new_code(), now() + interval '24 hours')
      on conflict (user_id) do update
        set code = excluded.code, expires_at = excluded.expires_at;
      exit;
    exception when unique_violation then
      -- Someone else has this code. Try another.
    end;
  end loop;

  return private.status_of(v_me);
end;
$$;

-- Step numbers match docs/contract.md. The order matters.
create function public.redeem_invite(p_code text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_code text;
  v_wrong_count integer;
  v_window_started_at timestamptz;
  v_creator uuid;
  v_expires_at timestamptz;
begin
  -- 1
  if not exists (select 1 from public.profiles where id = v_me) then
    return private.fail('not_signed_in');
  end if;

  -- 2. Phones can swap in long dashes and non-breaking spaces, so those go too.
  v_code := upper(regexp_replace(
    p_code, '[-\s\u00a0\u2000-\u200a\u202f\u2010-\u2015\u2212]+', '', 'g'));
  if v_code is null or v_code !~ '^[2-9FHKLMRWXY]{8}$' then
    return private.fail('invalid_code_format');
  end if;

  -- 3. One person's calls run one at a time.
  insert into public.redeem_attempts (user_id) values (v_me) on conflict do nothing;
  select wrong_count, window_started_at
    into v_wrong_count, v_window_started_at
    from public.redeem_attempts
    where user_id = v_me
    for update;

  -- 4
  if v_window_started_at <= now() - interval '15 minutes' then
    v_wrong_count := 0;
  end if;
  if v_wrong_count >= 5 then
    return private.fail('too_many_attempts');
  end if;

  -- 5
  select user_id, expires_at
    into v_creator, v_expires_at
    from public.invite_codes
    where code = v_code;

  -- 6. After step 5, so two people redeeming each other's codes both learn they are paired.
  if exists (select 1 from public.pair_members where user_id = v_me) then
    return private.fail('already_paired');
  end if;

  -- 7
  if v_creator is null or v_expires_at <= now() then
    update public.redeem_attempts
      set wrong_count = v_wrong_count + 1,
          window_started_at = case when v_wrong_count = 0 then now() else window_started_at end
      where user_id = v_me;
    return private.fail(case when v_creator is null then 'code_not_found' else 'code_expired' end);
  end if;

  -- 8
  if v_creator = v_me then
    return private.fail('own_code');
  end if;

  -- 9. "for update" could deadlock against foreign key checks on the same rows.
  perform 1 from public.profiles
    where id in (v_me, v_creator)
    order by id
    for no key update;

  -- 10
  if exists (select 1 from public.pair_members where user_id = v_me) then
    return private.fail('already_paired');
  end if;

  -- 11
  delete from public.invite_codes where user_id = v_creator and code = v_code;
  if not found then
    return private.fail('code_not_found');
  end if;

  -- 12
  delete from public.invite_codes where user_id = v_me;

  -- 13
  insert into public.pairs (user_a, user_b)
  values (least(v_me, v_creator), greatest(v_me, v_creator));

  -- 14
  return private.status_of(v_me);
end;
$$;

create function public.unpair() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  if not exists (select 1 from public.profiles where id = v_me) then
    return private.fail('not_signed_in');
  end if;

  update public.pairs
    set ended_at = now()
    where ended_at is null and (user_a = v_me or user_b = v_me);
  if not found then
    return private.fail('not_paired');
  end if;

  return private.status_of(v_me);
end;
$$;

-- Who can run what ----------------------------------------------------------

-- Anything this role adds to public later starts closed, whatever the project's defaults were.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
-- Postgres lets PUBLIC run every new function. Only the form without a schema can undo that.
alter default privileges revoke execute on functions from public;

revoke all on all functions in schema private from public, anon, authenticated;

revoke all on function public.get_my_status(), public.create_invite(),
  public.redeem_invite(text), public.unpair() from public, anon, authenticated;

grant execute on function public.get_my_status(), public.create_invite(),
  public.redeem_invite(text), public.unpair() to authenticated;
