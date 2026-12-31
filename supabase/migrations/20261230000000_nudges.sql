-- Nudges, and notifications for a phone that is not open.
-- Run this whole file at once. If any part fails, none of it is kept.
-- docs/nudges.md explains the rules.

-- pg_net sends, pg_cron wakes the sender once a minute. Both are free and part of Supabase.
do $$
begin
  if to_regnamespace('net') is null then
    create extension pg_net with schema extensions;
  end if;
  if to_regnamespace('cron') is null then
    create extension pg_cron with schema pg_catalog;
  end if;
end;
$$;

create or replace function private.database_level() returns integer
language sql immutable set search_path = '' as 'select 9';

-- pair_id has no foreign key on purpose, as in public.moods. Rows go after two days.
create table public.nudges (
  id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  pair_id uuid not null,
  kind text not null check (kind in ('thinking', 'did_it')),
  created_at timestamptz not null default clock_timestamp(),
  seen_at timestamptz
);
create index nudges_pair_id_created_at_idx on public.nudges (pair_id, created_at desc);
create index nudges_user_id_created_at_idx on public.nudges (user_id, created_at);

-- Where to send. Whoever has a token can send to that phone, so it never leaves the database except
-- to Expo. A phone belongs to the account and the sign-in it was saved with, and to one only.
create table public.phones (
  token text primary key check (token ~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,100}\]$'),
  user_id uuid not null references public.profiles (id) on delete cascade,
  session_id uuid not null,
  saved_at timestamptz not null default clock_timestamp()
);
create index phones_user_id_idx on public.phones (user_id);

-- Things the other person may get a notification about. Only which thing, never what is in it: the
-- words are made when it is sent, from what is still true then. No foreign keys in these four, so
-- that the sender never waits for a person's own changes, nor they for it.
create table public.pushes (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  pair_id uuid not null,
  kind text not null check (kind in ('nudge', 'note', 'envelope', 'suggestion', 'check', 'picture')),
  item_id uuid not null,
  due_at timestamptz not null,
  request_id bigint,
  tries smallint not null default 0,
  unique (user_id, kind, item_id)
);
create index pushes_due_at_idx on public.pushes (due_at);

create table public.push_times (
  user_id uuid primary key,
  pushed_at timestamptz not null
);

-- What was asked of Expo and not answered yet: tokens for messages, ticket ids for receipts.
create table public.push_requests (
  id bigint primary key,
  is_receipts boolean not null,
  user_id uuid not null,
  items text[] not null,
  sent_at timestamptz not null default now()
);

create table public.push_tickets (
  id text primary key,
  user_id uuid not null,
  token text not null,
  sent_at timestamptz not null default now(),
  asked_at timestamptz
);

-- The last time each thing went wrong, for private.push_check(). Codes only.
create table public.push_problems (
  code text primary key,
  at timestamptz not null
);

alter table public.nudges enable row level security;
alter table public.phones enable row level security;
alter table public.pushes enable row level security;
alter table public.push_times enable row level security;
alter table public.push_requests enable row level security;
alter table public.push_tickets enable row level security;
alter table public.push_problems enable row level security;
revoke all on public.nudges, public.phones, public.pushes, public.push_times, public.push_requests,
  public.push_tickets, public.push_problems from public, anon, authenticated;
revoke all on sequence public.pushes_id_seq from public, anon, authenticated;

-- Nudges in the status -------------------------------------------------------

-- sent: when the caller sent each one, until it can be sent again. got: what they have not looked at.
create function private.nudges_of(p_user uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'sent', jsonb_build_object(
      'thinking', max(n.created_at) filter (where n.user_id = p_user and n.kind = 'thinking'
        and n.created_at > now() - interval '1 minute'),
      'did_it', max(n.created_at) filter (where n.user_id = p_user and n.kind = 'did_it'
        and n.created_at > now() - interval '1 minute')),
    'got', coalesce((
      select jsonb_agg(jsonb_build_object('kind', g.kind, 'sent_at', g.sent_at) order by g.sent_at desc)
      from (
        select t.kind, max(t.created_at) as sent_at
        from public.nudges t
        where t.pair_id = (select pair_id from public.pair_members where user_id = p_user)
          and t.user_id <> p_user and t.seen_at is null
          and t.created_at > now() - interval '24 hours'
        group by t.kind) g), '[]'))
  from public.nudges n
  where n.pair_id = (select pair_id from public.pair_members where user_id = p_user);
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
          'home', private.home_of(p_user),
          'nudges', private.nudges_of(p_user))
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

-- What gets a notification ---------------------------------------------------

-- A failure here must never undo what the person did, and waiting for the sender must not hold them
-- up: after a fifth of a second there is just no notification.
create function private.add_push(p_from uuid, p_pair uuid, p_kind text, p_item uuid, p_due timestamptz)
returns void
language plpgsql volatile set search_path = '' set lock_timeout = '200ms' as $$
begin
  insert into public.pushes (user_id, pair_id, kind, item_id, due_at)
  select m.user_id, m.pair_id, p_kind, p_item, p_due
    from public.pair_members m
    where m.pair_id = p_pair and m.user_id <> p_from
  on conflict (user_id, kind, item_id) do update
    set due_at = excluded.due_at, request_id = null, tries = 0;
exception when others then
  raise warning 'no notification: %', sqlstate;
end;
$$;

create function private.push_new() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'nudges' then
    perform private.add_push(new.user_id, new.pair_id, 'nudge', new.id, now());
  elsif tg_table_name = 'notes' then
    perform private.add_push(new.user_id, new.pair_id,
      case when new.opens_at is null then 'note' else 'envelope' end, new.id,
      coalesce(new.opens_at, now()));
  elsif tg_table_name = 'suggestions' then
    perform private.add_push(new.from_user, new.pair_id, 'suggestion', new.id, now());
  elsif tg_table_name = 'todos' then
    perform private.add_push(new.user_id, new.pair_id, 'check', new.id, now());
  elsif tg_table_name = 'pictures' then
    perform private.add_push(new.user_id, new.pair_id, 'picture', new.id, now());
  end if;
  return null;
end;
$$;
create trigger on_nudge after insert on public.nudges
  for each row execute function private.push_new();
create trigger on_note after insert on public.notes
  for each row execute function private.push_new();
create trigger on_suggestion after insert on public.suggestions
  for each row execute function private.push_new();
create trigger on_said after update of said_at on public.todos
  for each row when (old.said_at is null and new.said_at is not null) execute function private.push_new();
create trigger on_picture after insert on public.pictures
  for each row when (new.pair_id is not null) execute function private.push_new();

-- Notes that are sealed already.
insert into public.pushes (user_id, pair_id, kind, item_id, due_at)
select m.user_id, m.pair_id, 'envelope', n.id, n.opens_at
from public.notes n
join public.pair_members m on m.pair_id = n.pair_id and m.user_id <> n.user_id
where n.opens_at > now() and n.deleted_at is null;

-- Sending --------------------------------------------------------------------

-- 10 PM to 8 AM where this person's phone was last.
create function private.is_quiet(p_zone text) returns boolean
language sql stable set search_path = '' as $$
  select extract(hour from now() at time zone coalesce(p_zone, 'UTC')) not between 8 and 21;
$$;

-- The one place that decides what a notification says: a name and fixed words, never anything
-- somebody typed. Null when nothing of it is news any more.
create function private.push_words(p_user uuid, p_ids bigint[]) returns jsonb
language sql stable set search_path = '' as $$
  with me as (
    select m.pair_id, m.notes_seen_at, them.id as them, them.display_name
    from public.pair_members m
    join public.pair_members t on t.pair_id = m.pair_id and t.user_id <> m.user_id
    join public.profiles them on them.id = t.user_id
    where m.user_id = p_user
  ), waiting as (
    select p.kind, p.item_id
    from public.pushes p join me on me.pair_id = p.pair_id
    where p.id = any (p_ids) and p.user_id = p_user
  ), counted as (
    select
      (select array_agg(distinct n.kind) from waiting w join public.nudges n on n.id = w.item_id
        where w.kind = 'nudge' and n.seen_at is null) as nudges,
      (select count(*) from waiting w join public.notes n on n.id = w.item_id, me
        where w.kind = 'note' and n.deleted_at is null
          and n.created_at > coalesce(me.notes_seen_at, '-infinity')) as notes,
      (select count(*) from waiting w join public.notes n on n.id = w.item_id
        where w.kind = 'envelope' and n.deleted_at is null and n.opened_at is null
          and n.opens_at <= now()) as envelopes,
      (select count(*) from waiting w join public.suggestions s on s.id = w.item_id
        left join public.goals g on g.id = s.goal_id
        where w.kind = 'suggestion' and s.answered_at is null and g.finished_at is null) as ideas,
      (select count(*) from waiting w, me,
          lateral private.shown_todos(p_user, me.them, me.pair_id) t
        where w.kind = 'check' and t.id = w.item_id and t.state = 'waiting') as checks,
      -- Only the newest is in the heart, so several are one.
      (select count(*) from me where private.picture_of(me.them, me.pair_id) is not null and exists (
        select 1 from waiting w join public.pictures x on x.id = w.item_id
        where w.kind = 'picture' and x.deleted_at is null)) as pictures
  ), parts as (
    select v.place, v.words, v.page
    from counted c, lateral (values
      (1, case when 'thinking' = any (c.nudges) then '💭 Thinking of you' end, 'them'),
      (2, case when 'did_it' = any (c.nudges) then '👀 Did you do it?' end, 'them'),
      (3, case when c.envelopes = 1 then 'An envelope to open'
        when c.envelopes > 1 then c.envelopes || ' envelopes to open' end, 'notes'),
      (4, case when c.notes = 1 then 'A new note' when c.notes > 1 then c.notes || ' new notes' end,
        'notes'),
      (5, case when c.pictures > 0 then 'A new picture' end, 'them'),
      (6, case when c.checks = 1 then 'A to-do to check off'
        when c.checks > 1 then c.checks || ' to-dos to check off' end, 'goals'),
      (7, case when c.ideas = 1 then 'A to-do for you?'
        when c.ideas > 1 then c.ideas || ' to-dos for you?' end, 'goals')
    ) v (place, words, page)
    where v.words is not null
  )
  select jsonb_build_object(
    'title', me.display_name,
    'body', string_agg(p.words, ' · ' order by p.place),
    'channelId', case when min(p.place) <= 2 then 'nudges' else 'news' end,
    'data', jsonb_build_object('to', case when count(distinct p.page) = 1 then min(p.page) else 'home' end))
  from parts p, me
  group by me.display_name;
$$;

-- Hands a request to pg_net, which sends it after this transaction, on its own time.
create function private.ask_expo(p_what text, p_body jsonb) returns bigint
language sql volatile set search_path = '' as $$
  select net.http_post(
    url := 'https://exp.host/--/api/v2/push/' || p_what,
    body := p_body,
    headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb,
    timeout_milliseconds := 15000);
$$;

create function private.push_problem(p_code text) returns void
language sql volatile set search_path = '' as $$
  insert into public.push_problems (code, at) values (left(coalesce(p_code, 'unknown'), 60), now())
  on conflict (code) do update set at = excluded.at;
$$;

create function private.read_push_answers() returns void
language plpgsql volatile set search_path = '' as $$
declare
  v_request public.push_requests;
  v_answer record;
  v_data jsonb;
  v_one jsonb;
  v_item text;
  v_error text;
  v_number integer;
begin
  for v_request in select * from public.push_requests order by id limit 500 loop
    select r.status_code, r.content, r.timed_out, r.error_msg into v_answer
      from net._http_response r where r.id = v_request.id;
    if not found then
      -- Lost in a restart. Better one notification missed than one twice.
      if v_request.sent_at < now() - interval '10 minutes' then
        perform private.push_problem('no_answer');
        delete from public.pushes where request_id = v_request.id;
        delete from public.push_requests where id = v_request.id;
      end if;
      continue;
    end if;

    begin
      if v_answer.status_code = 200 then
        v_data := v_answer.content::jsonb -> 'data';
        v_number := 0;
        foreach v_item in array v_request.items loop
          v_one := case when v_request.is_receipts then v_data -> v_item else v_data -> v_number end;
          v_number := v_number + 1;
          v_error := null;
          if v_one ->> 'status' = 'error' then
            v_error := coalesce(v_one -> 'details' ->> 'error', 'unknown');
            -- The app was removed, or its notifications were given up.
            if v_error = 'DeviceNotRegistered' then
              -- Unless it was saved again after the message was sent.
              if v_request.is_receipts then
                delete from public.phones p using public.push_tickets t
                  where t.id = v_item and p.token = t.token and p.saved_at < t.sent_at;
              else
                delete from public.phones where token = v_item and saved_at < v_request.sent_at;
              end if;
            else
              perform private.push_problem(v_error);
            end if;
          elsif v_one is null and not v_request.is_receipts then
            perform private.push_problem('no_ticket');
          end if;
          if v_request.is_receipts then
            delete from public.push_tickets where id = v_item and v_one is not null;
          elsif v_one ->> 'status' = 'ok' and v_one ->> 'id' is not null then
            insert into public.push_tickets (id, user_id, token, sent_at)
            values (v_one ->> 'id', v_request.user_id, v_item, v_request.sent_at)
            on conflict do nothing;
          end if;
        end loop;
      else
        perform private.push_problem(coalesce('http_' || v_answer.status_code,
          case when v_answer.timed_out then 'timed_out' else 'no_connection' end));
      end if;
    exception when others then
      perform private.push_problem('unreadable');
    end;

    -- Expo said it took nothing: once more, twice at most. Anything else is over.
    if not v_request.is_receipts and (v_answer.status_code = 429 or v_answer.status_code >= 500) then
      update public.pushes set request_id = null where request_id = v_request.id and tries < 3;
      delete from public.push_times where user_id = v_request.user_id;
    end if;
    delete from public.pushes where request_id = v_request.id;
    delete from public.push_requests where id = v_request.id;
  end loop;
end;
$$;

-- Once a minute, from pg_cron.
create function private.send_pushes() returns void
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
    select p.user_id, max(m.time_zone) as time_zone
      from public.pushes p
      join public.pair_members m on m.user_id = p.user_id and m.pair_id = p.pair_id
      where p.due_at <= now() and p.request_id is null and not private.is_quiet(m.time_zone)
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
      -- Undelivered by 10 PM, it is dropped: a phone that comes back at night stays quiet.
      v_message := v_message || jsonb_build_object('priority', 'high', 'sound', 'default', 'ttl',
        greatest(60, extract(epoch from (date_trunc('day', now() at time zone coalesce(v_person.time_zone, 'UTC'))
          + interval '22 hours') - now() at time zone coalesce(v_person.time_zone, 'UTC'))::integer));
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

-- For the SQL editor: select * from private.push_check();
create function private.push_check() returns table (what text, answer text)
language sql stable set search_path = '' as $$
  select 'Database level', private.database_level()::text
  union all select 'Wakes up every minute',
    case when exists (select 1 from cron.job where jobname = 'proxima-pushes') then 'yes' else 'NO' end
  -- The line above says it is planned. This one says that it really happens, and what went wrong.
  union all select 'Last woke up', coalesce((
    select to_char(d.start_time at time zone 'UTC', 'Mon DD HH24:MI "UTC"')
        || case when d.status = 'failed' then ', FAILED: ' || left(d.return_message, 200) else '' end
      from cron.job_run_details d
      join cron.job j on j.jobid = d.jobid
      where j.jobname = 'proxima-pushes' and d.start_time is not null
      order by d.runid desc limit 1), 'not yet, look again in two minutes')
  union all select 'Phones with notifications on', count(*)::text from public.phones
  union all select 'Waiting to be sent now', count(*)::text from public.pushes where due_at <= now()
  union all select 'Problem: ' || code, to_char(at at time zone 'UTC', 'Mon DD HH24:MI "UTC"')
    from public.push_problems;
$$;

-- Functions the app calls ----------------------------------------------------

create function public.send_nudge(p_id uuid, p_kind text, p_paired_at timestamptz) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_pair_id uuid;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;
  -- A retry of one that worked.
  if exists (select 1 from public.nudges where id = p_id and user_id = v_me) then
    return private.status_of(v_me);
  end if;

  select pair_id into v_pair_id from public.pair_members where user_id = v_me;
  if not found then
    return private.fail('not_paired');
  end if;
  perform 1 from public.pairs
    where id = v_pair_id and ended_at is null and created_at = p_paired_at
    for no key update;
  if not found or p_id is null or (p_kind in ('thinking', 'did_it')) is not true then
    return private.fail('changed');
  end if;
  -- By time only. Whether the last one was seen is not for the sender to know.
  -- The hundred is against a broken or changed app, and counts what went to someone before, too.
  if exists (select 1 from public.nudges
      where pair_id = v_pair_id and user_id = v_me and kind = p_kind
        and created_at > now() - interval '1 minute')
    or (select count(*) from public.nudges
      where user_id = v_me and created_at > now() - interval '24 hours') >= 100 then
    return private.fail('nudge_limit');
  end if;

  insert into public.nudges (id, user_id, pair_id, kind) values (p_id, v_me, v_pair_id, p_kind)
  on conflict (id) do nothing;
  if not found then
    return private.fail('changed');
  end if;
  return private.status_of(v_me);
end;
$$;

-- p_until is the newest sent_at that was on the screen, so one that arrives meanwhile still shows.
create function public.see_nudges(p_until timestamptz) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  if not exists (select 1 from public.profiles where id = v_me) then
    return private.fail('not_signed_in');
  end if;
  update public.nudges set seen_at = now()
    where pair_id = (select pair_id from public.pair_members where user_id = v_me)
      and user_id <> v_me and seen_at is null and created_at <= p_until;
  return private.status_of(v_me);
end;
$$;

create function public.save_phone(p_token text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_session uuid;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;
  select s.id into v_session from auth.sessions s
    where s.user_id = v_me
      and s.id::text = nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id';
  if v_session is null
      or (p_token ~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,100}\]$') is not true then
    return private.fail('phone_not_saved');
  end if;
  -- From now on it is this account's only.
  insert into public.phones (token, user_id, session_id) values (p_token, v_me, v_session)
  on conflict (token) do update
    set user_id = excluded.user_id, session_id = excluded.session_id, saved_at = excluded.saved_at;
  delete from public.phones where token in (
    select token from public.phones where user_id = v_me order by saved_at desc, token offset 5);
  return private.status_of(v_me);
end;
$$;

create function public.remove_phone(p_token text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  if not exists (select 1 from public.profiles where id = v_me) then
    return private.fail('not_signed_in');
  end if;
  delete from public.phones where token = p_token and user_id = v_me;
  return private.status_of(v_me);
end;
$$;

-- Who can run what -----------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated;

-- The storage policies run as the person asking. Without usage on the schema, a direct call fails.
grant execute on function private.can_read_picture(text), private.can_write_picture(text),
  private.can_delete_picture(text) to authenticated;

revoke all on function public.send_nudge(uuid, text, timestamptz), public.see_nudges(timestamptz),
  public.save_phone(text), public.remove_phone(text) from public, anon, authenticated;

grant execute on function public.send_nudge(uuid, text, timestamptz), public.see_nudges(timestamptz),
  public.save_phone(text), public.remove_phone(text) to authenticated;

-- Runs everything once, so that a missing right stops this file here and not silently every minute.
-- With nothing to send it never gets to pg_net, so that is tried apart, and taken back.
do $$
begin
  perform 1 from net._http_response limit 1;
  perform private.ask_expo('getReceipts', '{"ids": []}');
  raise exception using errcode = 'PX001';
exception when sqlstate 'PX001' then
  null;
end;
$$;
select private.send_pushes();
select cron.schedule('proxima-pushes', '* * * * *', 'select private.send_pushes()');
select * from private.push_check();
