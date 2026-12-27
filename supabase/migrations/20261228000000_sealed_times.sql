-- Run this whole file at once. If any part fails, none of it is kept.
-- docs/notes.md explains the rules.

create or replace function private.database_level() returns integer
language sql immutable set search_path = '' as 'select 7';

-- Writes a note, sealed if p_opens_at is given. p_time_error is what the caller found wrong with
-- the time. It is only answered in its turn, after everything that comes before it.
create function private.write_note(p_id uuid, p_words text, p_is_quote boolean, p_said_by text,
  p_opens_at timestamptz, p_time_error text, p_paired_at timestamptz)
returns jsonb
language plpgsql volatile set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_pair_id uuid;
  v_words text;
  v_said_by text;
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

  if p_time_error is not null then
    return private.fail(p_time_error);
  end if;
  if p_opens_at is not null and (select count(*) from public.notes
      where pair_id = v_pair_id and user_id = v_me and opens_at > now()
        and deleted_at is null) >= 3 then
    return private.fail('too_many_sealed');
  end if;

  if (select count(*) from public.notes
      where user_id = v_me and created_at > now() - interval '24 hours') >= 50 then
    return private.fail('daily_limit');
  end if;

  insert into public.notes (id, user_id, pair_id, words, is_quote, said_by, opens_at)
  values (coalesce(p_id, gen_random_uuid()), v_me, v_pair_id, v_words,
    coalesce(p_is_quote, false), v_said_by, p_opens_at)
  on conflict (id) do nothing;
  if not found then
    return private.fail('gone');
  end if;

  return private.first_notes(v_me);
end;
$$;

-- For the app from before a time could be picked: a sealed note opens at 12:00 UTC on its day.
create or replace function public.add_note(p_id uuid, p_words text, p_is_quote boolean, p_said_by text,
  p_opens_on date, p_paired_at timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'utc')::date;
  v_opens_at timestamptz;
  v_error text;
begin
  if p_opens_on not between v_today and v_today + 366 then
    v_error := 'day_invalid';
  else
    -- Null for a note that is not sealed.
    v_opens_at := (p_opens_on + time '12:00') at time zone 'utc';
    if v_opens_at <= now() then
      v_error := 'day_invalid';
    end if;
  end if;
  return private.write_note(
    p_id, p_words, p_is_quote, p_said_by, v_opens_at, v_error, p_paired_at);
end;
$$;

create function public.seal_note(p_id uuid, p_words text, p_is_quote boolean, p_said_by text,
  p_opens_at timestamptz, p_paired_at timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_opens_at timestamptz := date_trunc('minute', p_opens_at, 'UTC');
  v_error text;
begin
  -- 367 days, so that any time on the same day a year ahead fits, also after a 29 February. In
  -- hours, because a day is not always 24 of them in the time zone of the session.
  if v_opens_at is null or not isfinite(v_opens_at) or v_opens_at > now() + interval '8808 hours' then
    v_error := 'day_invalid';
  elsif v_opens_at <= now() then
    v_error := 'time_passed';
  end if;
  return private.write_note(
    p_id, p_words, p_is_quote, p_said_by, v_opens_at, v_error, p_paired_at);
end;
$$;

-- Who can run what ----------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated;

-- The storage policies run as the person asking. Without usage on the schema, a direct call fails.
grant execute on function private.can_read_picture(text), private.can_write_picture(text),
  private.can_delete_picture(text) to authenticated;

revoke all on function public.add_note(uuid, text, boolean, text, date, timestamptz),
  public.seal_note(uuid, text, boolean, text, timestamptz, timestamptz)
  from public, anon, authenticated;

grant execute on function public.add_note(uuid, text, boolean, text, date, timestamptz),
  public.seal_note(uuid, text, boolean, text, timestamptz, timestamptz)
  to authenticated;
