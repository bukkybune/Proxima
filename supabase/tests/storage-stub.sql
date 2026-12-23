-- Stand-in for the parts of Supabase Storage the migrations rely on. Tests only.

create schema storage;

create table storage.buckets (
  id text primary key, name text not null unique, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]
);

create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id), name text,
  owner_id text, metadata jsonb, user_metadata jsonb, created_at timestamptz default now(),
  unique (bucket_id, name)
);

-- These two are as in Supabase's own migrations. Storage sets the operation for each request.
create function storage.operation() returns text
language plpgsql stable as $$
begin
  return current_setting('storage.operation', true);
end;
$$;

create function storage.allow_only_operation(expected_operation text) returns boolean
language sql stable as $$
  with current_operation as (
    select storage.operation() as raw_operation
  ),
  normalized as (
    select
      case when raw_operation like 'storage.%' then substr(raw_operation, 9)
        else raw_operation end as current_operation,
      case when expected_operation like 'storage.%' then substr(expected_operation, 9)
        else expected_operation end as requested_operation
    from current_operation
  )
  select case
    when requested_operation is null or requested_operation = '' then false
    else coalesce(current_operation = requested_operation, false)
  end
  from normalized;
$$;

alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;

grant usage on schema storage to anon, authenticated;
grant all on storage.buckets, storage.objects to anon, authenticated;
