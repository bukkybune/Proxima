-- Run this whole file at once. If any part fails, none of it is kept.
-- docs/moods-and-pictures.md explains the rules.

-- pair_id is the pair a thing was made in, and only that pair may ever see it. It has no foreign
-- key on purpose: losing it when an account is deleted would show old things to the next person.
create table public.moods (
  seq bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  client_id uuid not null,
  pair_id uuid,
  emoji text not null check (char_length(emoji) between 1 and 32),
  words text check (words = btrim(words) and char_length(words) between 1 and 40),
  created_at timestamptz not null default now(),
  unique (user_id, client_id)
);
create index moods_user_id_seq_idx on public.moods (user_id, seq desc);

create table public.pictures (
  seq bigint generated always as identity primary key,
  id uuid not null unique,
  user_id uuid not null references public.profiles (id) on delete cascade,
  pair_id uuid,
  caption text check (caption = btrim(caption) and char_length(caption) between 1 and 40),
  size_bytes bigint not null,
  created_at timestamptz not null default now()
);
create index pictures_user_id_seq_idx on public.pictures (user_id, seq desc);

-- The one picture each person may be uploading right now.
create table public.picture_uploads (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  picture_id uuid not null unique default gen_random_uuid(),
  pair_id uuid
);

-- File names given up unfinished because their pair ended. The files may still be there, so they
-- count towards the owner's limits.
create table public.forgotten_uploads (
  picture_id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index forgotten_uploads_user_id_idx on public.forgotten_uploads (user_id);

alter table public.moods enable row level security;
alter table public.pictures enable row level security;
alter table public.picture_uploads enable row level security;
alter table public.forgotten_uploads enable row level security;

revoke all on public.moods, public.pictures, public.picture_uploads, public.forgotten_uploads
  from public, anon, authenticated;
revoke all on sequence public.moods_seq_seq, public.pictures_seq_seq
  from public, anon, authenticated;

-- Sharing what someone already had when a pair starts -------------------------

-- redeem_invite holds both profile locks here, so neither person can be adding anything.
create function private.share_current() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
begin
  foreach v_user in array array[new.user_a, new.user_b] loop
    update public.moods set pair_id = new.id
      where seq = (select max(seq) from public.moods where user_id = v_user)
        and pair_id is null;
    update public.pictures set pair_id = new.id
      where seq = (select max(seq) from public.pictures where user_id = v_user)
        and pair_id is null;
  end loop;
  return new;
end;
$$;

create trigger on_pair_created
  after insert on public.pairs
  for each row execute function private.share_current();

-- Helpers -------------------------------------------------------------------

-- Keep in step with src/types/emoji.ts. Tags only follow the black flag, as in England's flag.
create function private.is_emoji(p text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(char_length(p) <= 32 and p ~ (
    '^(?:[\U0001F1E6-\U0001F1FF]{2}|[0-9#*]\uFE0F?\u20E3|'
    || part.source || '(?:\u200D' || part.source || '){0,3})$'), false)
  from (select
    '(?:\U0001F3F4[\U000E0020-\U000E007E]{1,6}\U000E007F|'
    '[\u00A9\u00AE\u203C\u2049\u2122\u2139\u2194-\u2199\u21A9\u21AA\u231A-\u23FF\u24C2'
    '\u25AA-\u25FE\u2600-\u27BF\u2934\u2935\u2B05-\u2B55\u3030\u303D\u3297\u3299'
    '\U0001F004\U0001F0CF\U0001F170-\U0001F19A\U0001F201-\U0001F3FA\U0001F400-\U0001FAFF]'
    '(?:\uFE0F|[\U0001F3FB-\U0001F3FF])?)' as source) part;
$$;

-- Makes text fit for one line, with nothing hidden in it. Does not cut long text.
create function private.clean_text(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v_text text;
begin
  -- The extra ranges are Unicode spaces that \s can miss, depending on the database locale.
  v_text := regexp_replace(
    p, '[\s\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+', ' ', 'g');
  -- Control, zero-width, direction-changing, filler and private-use characters.
  v_text := regexp_replace(
    v_text,
    '[\u0001-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u200b\u200e\u200f'
    '\u202a-\u202e\u2060-\u206f\u2800\u3164\ue000-\uf8ff\ufeff\uffa0\ufff0-\ufffb'
    '\U0001bca0-\U0001bca3\U0001d159\U0001d173-\U0001d17a\U000f0000-\U0010ffff]+', '', 'g');
  -- Emoji tags, except in a flag such as England's.
  v_text := regexp_replace(
    v_text,
    '(\U0001f3f4[\U000e0020-\U000e007e]{1,6}\U000e007f)'
    '|[\U000e0000-\U000e00ff\U000e01f0-\U000e0fff]+', '\1', 'g');
  -- Joiners and variation selectors stay, because emoji and scripts such as Persian and Hindi
  -- need them. But never more than one selector and one joiner in a row,
  v_text := regexp_replace(
    v_text,
    '([\u180b-\u180f\ufe00-\ufe0f\U000e0100-\U000e01ef])'
    '[\u180b-\u180f\ufe00-\ufe0f\U000e0100-\U000e01ef]+', '\1', 'g');
  v_text := regexp_replace(
    v_text,
    '([\u200c\u200d])[\u180b-\u180f\u200c\u200d\ufe00-\ufe0f\U000e0100-\U000e01ef]+', '\1', 'g');
  -- and none with no character before them.
  v_text := regexp_replace(
    v_text,
    '(^| )[ \u180b-\u180f\u200c\u200d\ufe00-\ufe0f\U000e0100-\U000e01ef]+', '\1', 'g');
  return nullif(btrim(regexp_replace(v_text, ' +', ' ', 'g')), '');
end;
$$;

-- Names get the same cleaning from now on. Names already saved are not touched.
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(
    btrim(left(private.clean_text(left(new.raw_user_meta_data ->> 'display_name', 4000)), 40)),
    'Friend'));
  return new;
end;
$$;

-- The id in a file name like "{id}.jpg", or null for any other text.
create function private.picture_id(p_name text) returns uuid
language sql immutable set search_path = '' as $$
  select case
    when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
    then left(p_name, 36)::uuid
  end;
$$;

-- Someone's newest mood. With a pair given, only if it was made in that pair; never an older one.
create function private.mood_of(p_user uuid, p_pair uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('emoji', newest.emoji, 'words', newest.words, 'set_at', newest.created_at)
  from (select * from public.moods where user_id = p_user order by seq desc limit 1) newest
  where p_pair is null or newest.pair_id = p_pair;
$$;

create function private.picture_of(p_user uuid, p_pair uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'path', newest.id || '.jpg', 'caption', newest.caption, 'sent_at', newest.created_at)
  from (select * from public.pictures where user_id = p_user order by seq desc limit 1) newest
  where p_pair is null or newest.pair_id = p_pair;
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
      )
    )
  );
$$;

-- Functions the app calls ---------------------------------------------------
-- Each locks the caller's profile first. redeem_invite locks the same rows, so nothing is added
-- halfway through pairing. Expected failures are returned, never raised.

create function public.set_mood(p_client_id uuid, p_emoji text, p_words text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_words text;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  -- A retry of one that worked.
  if exists (select 1 from public.moods where user_id = v_me and client_id = p_client_id) then
    return private.status_of(v_me);
  end if;

  if not private.is_emoji(p_emoji) then
    return private.fail('emoji_invalid');
  end if;

  -- Checked before cleaning too, so that nobody can send megabytes to clean.
  if octet_length(p_words) > 4000 then
    return private.fail('words_too_long');
  end if;
  v_words := private.clean_text(p_words);
  if char_length(v_words) > 40 then
    return private.fail('words_too_long');
  end if;

  if (select count(*) from public.moods
      where user_id = v_me and created_at > now() - interval '24 hours') >= 200 then
    return private.fail('daily_limit');
  end if;

  insert into public.moods (user_id, client_id, pair_id, emoji, words)
  values (
    v_me,
    coalesce(p_client_id, gen_random_uuid()),
    (select pair_id from public.pair_members where user_id = v_me),
    p_emoji,
    v_words);

  return private.status_of(v_me);
end;
$$;

create function public.start_picture() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_pair_id uuid;
  v_picture_id uuid;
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

  if (select count(*) from public.pictures
      where user_id = v_me and created_at > now() - interval '24 hours')
    + (select count(*) from public.forgotten_uploads
      where user_id = v_me and created_at > now() - interval '24 hours') >= 30 then
    return private.fail('daily_limit');
  end if;

  -- 250 MB each, leaving room for one more of the largest size.
  if (select coalesce(sum(size_bytes), 0) from public.pictures where user_id = v_me)
    + (select count(*) from public.forgotten_uploads where user_id = v_me) * 1048576
    + 1048576 > 262144000 then
    return private.fail('storage_full');
  end if;

  -- Any other unfinished picture keeps its name, so the next upload overwrites its file.
  insert into public.picture_uploads (user_id, pair_id)
  values (v_me, v_pair_id)
  on conflict (user_id) do update set pair_id = excluded.pair_id
  returning picture_id into v_picture_id;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object('path', v_picture_id || '.jpg'));
end;
$$;

create function public.finish_picture(p_path text, p_caption text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_picture_id uuid := private.picture_id(p_path);
  v_caption text;
  v_pair_id uuid;
  v_size text;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;

  -- A retry of one that worked.
  if exists (select 1 from public.pictures where user_id = v_me and id = v_picture_id) then
    return private.status_of(v_me);
  end if;

  if octet_length(p_caption) > 4000 then
    return private.fail('words_too_long');
  end if;
  v_caption := private.clean_text(p_caption);
  if char_length(v_caption) > 40 then
    return private.fail('words_too_long');
  end if;

  select pair_id into v_pair_id
    from public.picture_uploads
    where user_id = v_me and picture_id = v_picture_id;
  if not found then
    return private.fail('picture_not_uploaded');
  end if;

  select metadata ->> 'size' into v_size
    from storage.objects
    where bucket_id = 'pictures' and name = p_path;
  if not found then
    return private.fail('picture_not_uploaded');
  end if;

  -- The pair it was started in comes first, so it never reaches the next person.
  insert into public.pictures (id, user_id, pair_id, caption, size_bytes)
  values (
    v_picture_id,
    v_me,
    coalesce(v_pair_id, (select pair_id from public.pair_members where user_id = v_me)),
    v_caption,
    case when v_size ~ '^[0-9]{1,18}$' then v_size::bigint else 1048576 end);

  delete from public.picture_uploads where user_id = v_me;

  return private.status_of(v_me);
end;
$$;

-- Picture files ---------------------------------------------------------------
-- Storage belongs to Supabase: only a bucket and policies are added there.

-- Your own pictures, and the one the other person is showing right now.
create function private.can_read_picture(p_name text) returns boolean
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
    or exists (
      select 1
      from public.pair_members mine
      join public.pair_members theirs on theirs.pair_id = mine.pair_id and theirs.user_id <> v_me
      join public.pictures shown on shown.pair_id = mine.pair_id
        and shown.seq = (select max(seq) from public.pictures where user_id = theirs.user_id)
      where mine.user_id = v_me and shown.id = v_picture_id
    );
end;
$$;

-- Only the picture you started and have not finished.
create function private.can_write_picture(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (
    select 1 from public.picture_uploads
    where user_id = auth.uid() and picture_id = private.picture_id(p_name)
  );
end;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pictures', 'pictures', false, 1048576, array['image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy "Read own pictures and the one being shown" on storage.objects
  for select to authenticated
  using (bucket_id = 'pictures' and private.can_read_picture(name));
-- Only the plain upload the app uses. Signed upload links, resumable uploads, S3, copy and move
-- check the policies early or in other ways, so a file could change after it was finished.
create policy "Upload the picture you started" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'pictures'
    and storage.allow_only_operation('storage.object.upload')
    and coalesce(octet_length(user_metadata::text), 0) <= 100
    and private.can_write_picture(name));
create policy "Replace the picture you started" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'pictures'
    and storage.allow_only_operation('storage.object.upload')
    and private.can_write_picture(name))
  with check (
    bucket_id = 'pictures'
    and storage.allow_only_operation('storage.object.upload')
    and coalesce(octet_length(user_metadata::text), 0) <= 100
    and private.can_write_picture(name));

-- Who can run what ----------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated;

-- The policies run as the person asking. Without usage on the schema, a direct call still fails.
grant execute on function private.can_read_picture(text), private.can_write_picture(text)
  to authenticated;

revoke all on function public.set_mood(uuid, text, text), public.start_picture(),
  public.finish_picture(text, text) from public, anon, authenticated;

grant execute on function public.set_mood(uuid, text, text), public.start_picture(),
  public.finish_picture(text, text) to authenticated;
