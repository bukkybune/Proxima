-- Leaving for good, and a phone that was signed out from elsewhere.
-- Run this whole file at once. If any part fails, none of it is kept.
-- docs/join.md explains the rules.

-- Without these rights every phone would be signed out, or the button would never work. Nothing has
-- changed yet when this stops.
do $$
begin
  if not has_table_privilege('auth.sessions', 'select') or row_security_active('auth.sessions') then
    raise exception 'This role may not see who is signed in. Run this in the SQL Editor, as the role postgres.';
  end if;
  if not has_table_privilege('auth.users', 'select') or not has_table_privilege('auth.users', 'delete')
      or row_security_active('auth.users') then
    raise exception 'This role may not delete accounts. Run this in the SQL Editor, as the role postgres.';
  end if;
end;
$$;

create or replace function private.database_level() returns integer
language sql immutable set search_path = '' as 'select 10';

-- False once the sign-in this request came with was ended elsewhere, such as by a new password. Its
-- token still works for up to an hour, and nothing else would tell the phone.
create function private.is_signed_in() returns boolean
language sql stable set search_path = '' as $$
  select claims.session_id is null
    or exists (select 1 from auth.sessions s
      where s.user_id = auth.uid() and s.id::text = claims.session_id)
  from (select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id'
    as session_id) claims;
$$;

-- As before, but not for a sign-in that is over. Every open app and every widget asks this.
create or replace function public.get_my_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  if not exists (select 1 from public.profiles where id = v_me) or not private.is_signed_in() then
    return private.fail('not_signed_in');
  end if;
  return private.status_of(v_me);
end;
$$;

-- True if this sign-in was made with the password in the last ten minutes. So a phone someone left
-- open is not enough.
create function private.has_just_typed_password() returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1
    from jsonb_path_query(
      coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'),
      'lax $.amr[*] ? (@.method == "password").timestamp ? (@.type() == "number")') as at
    where to_timestamp(at::text::double precision) > now() - interval '10 minutes');
$$;

-- Ends everything at the first call, and gives the files that are still in storage, at most 100. The
-- app removes them and calls again. Once there are none, the account itself goes. Cut off halfway,
-- nothing of it is visible to anyone, and the same button goes on.
create function public.delete_account() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_other uuid;
  v_files jsonb;
begin
  if v_me is null then
    return private.fail('not_signed_in');
  end if;
  if not exists (select 1 from public.profiles where id = v_me) then
    -- A retry of the last call, whose answer was lost.
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('remove', '[]'::jsonb));
  end if;
  -- Someone with a stolen token must not get to do this after the owner ended that sign-in.
  if not private.is_signed_in() then
    return private.fail('not_signed_in');
  end if;
  if not private.has_just_typed_password() then
    return private.fail('password_needed');
  end if;

  -- Not while notifications are sent: an answer that is read then would write this person's token down
  -- again. The sender takes a moment, and never waits for this.
  perform pg_advisory_xact_lock(hashtextextended('proxima pushes', 0));

  -- The same locks as redeem_invite, in its order: this row, so that none of theirs is halfway, then
  -- both people. What follows also touches the other person's rows.
  begin
    insert into public.redeem_attempts (user_id) values (v_me) on conflict do nothing;
  exception when foreign_key_violation then
    -- Another call was faster, and the account is gone.
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('remove', '[]'::jsonb));
  end;
  perform 1 from public.redeem_attempts where user_id = v_me for update;
  select case when user_a = v_me then user_b else user_a end into v_other
    from public.pairs where ended_at is null and v_me in (user_a, user_b);
  perform 1 from public.profiles where id in (v_me, v_other) order by id for no key update;
  if not exists (select 1 from public.profiles where id = v_me) then
    -- The same, if it was gone only once this call got its turn.
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('remove', '[]'::jsonb));
  end if;
  if v_other is distinct from (select case when user_a = v_me then user_b else user_a end
      from public.pairs where ended_at is null and v_me in (user_a, user_b)) then
    return private.fail('changed');
  end if;

  update public.pairs set ended_at = now() where ended_at is null and v_me in (user_a, user_b);

  -- From here their files are ones that nothing shows, which their owner may read and remove.
  insert into public.forgotten_uploads (picture_id, user_id)
  select id, v_me from public.pictures where user_id = v_me
  union select picture_id, v_me from public.proofs where user_id = v_me
  union select picture_id, v_me from public.picture_uploads where user_id = v_me
  union select picture_id, v_me from public.proof_uploads where user_id = v_me
  on conflict do nothing;

  -- Tokens are in three of these.
  delete from public.phones where user_id = v_me;
  delete from public.push_tickets where user_id = v_me;
  delete from public.push_requests where user_id = v_me;
  delete from public.push_times where user_id = v_me;
  delete from public.pushes where user_id = v_me;
  delete from public.nudges where user_id = v_me;
  delete from public.notes where user_id = v_me;
  delete from public.suggestions where v_me in (from_user, to_user);
  delete from public.proofs where user_id = v_me;
  delete from public.proof_uploads where user_id = v_me;
  delete from public.picture_uploads where user_id = v_me;
  delete from public.todos where user_id = v_me;
  delete from public.goals where user_id = v_me;
  delete from public.lists where user_id = v_me;
  -- All at once, so no older one becomes the newest.
  delete from public.pictures where user_id = v_me;
  delete from public.moods where user_id = v_me;
  delete from public.invite_codes where user_id = v_me;

  v_files := private.files_to_remove(v_me);
  if v_files = '[]' then
    delete from auth.users where id = v_me;
    -- Never say it is gone when it is not. This also takes back what this call did.
    if not found then
      raise exception 'The account could not be deleted.';
    end if;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('remove', v_files));
end;
$$;

-- Who can run what -----------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated;

-- The storage policies run as the person asking. Without usage on the schema, a direct call fails.
grant execute on function private.can_read_picture(text), private.can_write_picture(text),
  private.can_delete_picture(text) to authenticated;

revoke all on function public.delete_account(), public.get_my_status() from public, anon, authenticated;
grant execute on function public.delete_account(), public.get_my_status() to authenticated;

-- Tried with someone who is really signed in, because a mistake here would sign everybody out.
do $$
declare
  v_session record;
begin
  select id, user_id into v_session from auth.sessions limit 1;
  if found then
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_session.user_id, 'session_id', v_session.id)::text, true);
    if not private.is_signed_in() then
      raise exception 'Someone who is signed in would be signed out.';
    end if;
    perform set_config('request.jwt.claims', '', true);
  elsif exists (select 1 from public.profiles) then
    raise exception 'Nobody seems to be signed in. Open Proxima on a phone, sign in, and run this again.';
  end if;
end;
$$;
select 'Database level ' || private.database_level() as done;
