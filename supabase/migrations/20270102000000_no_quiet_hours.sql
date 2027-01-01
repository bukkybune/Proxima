-- Notifications at any hour. Phones have a do not disturb of their own.
-- Run this whole file at once. If any part fails, none of it is kept.
-- docs/nudges.md explains the rules.

create or replace function private.database_level() returns integer
language sql immutable set search_path = '' as 'select 11';

-- As before, but nobody's night is looked at. What is waiting for a morning goes with the next run.
create or replace function private.send_pushes() returns void
language plpgsql volatile set search_path = '' as $$
declare
  v_person record;
  v_ids bigint[];
  v_message jsonb;
  v_tokens text[];
  v_request bigint;
begin
  -- Never two at a time.
  if not pg_try_advisory_xact_lock(hashtextextended('proxima pushes', 0)) then
    return;
  end if;

  -- Each step on its own: what fails in one must not undo what another has sent.
  begin
    perform private.read_push_answers();
  exception when others then
    perform private.push_problem('reading_' || sqlstate);
  end;

  -- A phone goes with its sign-in, also when that was ended somewhere else.
  delete from public.phones p
    where not exists (select 1 from auth.sessions s where s.id = p.session_id and s.user_id = p.user_id);
  delete from public.pushes p
    where p.due_at < now() - interval '24 hours'
      or not exists (select 1 from public.pair_members m
        where m.user_id = p.user_id and m.pair_id = p.pair_id);
  delete from public.push_times where pushed_at < now() - interval '1 hour';
  delete from public.push_tickets where sent_at < now() - interval '24 hours';
  delete from public.nudges where id in (
    select id from public.nudges where created_at < now() - interval '2 days' for update skip locked);

  for v_person in
    select p.user_id
      from public.pushes p
      join public.pair_members m on m.user_id = p.user_id and m.pair_id = p.pair_id
      where p.due_at <= now() and p.request_id is null
      group by p.user_id
      -- A nudge goes at once and takes the rest along. The rest is at most one an hour, also when
      -- the nudge was looked at already.
      having bool_or(p.kind = 'nudge' and exists (
          select 1 from public.nudges n where n.id = p.item_id and n.seen_at is null))
        or not exists (select 1 from public.push_times t where t.user_id = p.user_id)
      order by min(p.due_at)
      limit 200
  loop
    begin
      v_ids := array(select id from public.pushes
        where user_id = v_person.user_id and due_at <= now() and request_id is null
        for update skip locked);
      v_tokens := array(select token from public.phones where user_id = v_person.user_id order by token);
      v_message := private.push_words(v_person.user_id, v_ids);
      if cardinality(v_tokens) = 0 or v_message is null then
        delete from public.pushes where id = any (v_ids);
        continue;
      end if;
      -- A phone that is off for longer does not get it any more.
      v_message := v_message || jsonb_build_object('priority', 'high', 'sound', 'default', 'ttl', 86400);
      -- One request for each person, so that a false token can only spoil its owner's.
      v_request := private.ask_expo('send',
        (select jsonb_agg(v_message || jsonb_build_object('to', t.token) order by t.number)
          from unnest(v_tokens) with ordinality t (token, number)));
      update public.pushes set request_id = v_request, tries = tries + 1 where id = any (v_ids);
      insert into public.push_requests (id, is_receipts, user_id, items)
      values (v_request, false, v_person.user_id, v_tokens);
      insert into public.push_times (user_id, pushed_at) values (v_person.user_id, now())
      on conflict (user_id) do update set pushed_at = excluded.pushed_at;
    exception when others then
      perform private.push_problem('sending_' || sqlstate);
    end;
  end loop;

  -- Whether Google or Apple took it is known only later.
  for v_person in
    select t.user_id, (array_agg(t.id order by t.sent_at))[1:100] as ids
      from public.push_tickets t
      where t.sent_at < now() - interval '15 minutes'
        and (t.asked_at is null or t.asked_at < now() - interval '1 hour')
      group by t.user_id
      limit 200
  loop
    begin
      v_request := private.ask_expo('getReceipts', jsonb_build_object('ids', to_jsonb(v_person.ids)));
      update public.push_tickets set asked_at = now() where id = any (v_person.ids);
      insert into public.push_requests (id, is_receipts, user_id, items)
      values (v_request, true, v_person.user_id, v_person.ids);
    exception when others then
      perform private.push_problem('receipts_' || sqlstate);
    end;
  end loop;

  if extract(minute from now()) = 0 then
    begin
      delete from cron.job_run_details where end_time < now() - interval '1 day';
    exception when others then
      perform private.push_problem('cleaning_' || sqlstate);
    end;
  end if;
end;
$$;

-- Only the sender used it. The time zones stay: "You're both up" needs them.
drop function private.is_quiet(text);

select * from private.push_check();
