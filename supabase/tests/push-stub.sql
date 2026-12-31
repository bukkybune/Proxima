-- Stand-in for pg_net, pg_cron and Supabase's sessions. Tests only. Nothing is ever sent.

create table auth.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade
);

create schema net;
create table net.http_request_queue (
  id bigint generated always as identity primary key, url text, headers jsonb, body jsonb,
  timeout_milliseconds integer
);
create table net._http_response (
  id bigint, status_code integer, content_type text, headers jsonb, content text,
  timed_out boolean, error_msg text, created timestamptz not null default now()
);
-- The same names, order and defaults as the real one.
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}',
  headers jsonb default '{"Content-Type": "application/json"}', timeout_milliseconds integer default 5000)
returns bigint
language sql volatile as $$
  insert into net.http_request_queue (url, headers, body, timeout_milliseconds)
  values (url, headers, body, timeout_milliseconds) returning id;
$$;

create schema cron;
create table cron.job (jobid bigint generated always as identity primary key, jobname text unique,
  schedule text, command text);
create table cron.job_run_details (jobid bigint, runid bigint generated always as identity primary key,
  status text, return_message text, start_time timestamptz, end_time timestamptz);
create function cron.schedule(job_name text, schedule text, command text) returns bigint
language sql volatile as $$
  insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
  returning jobid;
$$;
