-- The question of the day, the days together, and doodles in notes.
-- Run this whole file at once. If any part fails, none of it is kept.
-- docs/more.md explains the rules.

create or replace function private.database_level() returns integer
language sql immutable set search_path = '' as 'select 12';

-- Days together -------------------------------------------------------------

-- The one day a pair counts from. Like the countdown, it goes with the pair.
create table public.since_days (
  pair_id uuid primary key references public.pairs (id) on delete cascade,
  words text not null check (words = btrim(words) and char_length(words) between 1 and 24),
  day date not null,
  changed_at timestamptz not null default clock_timestamp()
);
alter table public.since_days enable row level security;
revoke all on public.since_days from public, anon, authenticated;

create or replace function private.remove_ended_countdown() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.countdowns where pair_id = new.id;
  delete from public.since_days where pair_id = new.id;
  return new;
end;
$$;

-- Question of the day -------------------------------------------------------

-- Ours, the same for everyone. Never change or delete one that was asked: answers and Memories point
-- at it. New ones go in with the next ids, in the SQL Editor:
--   insert into public.questions (id, words) values (151, 'New question?');
create table public.questions (
  id smallint primary key,
  added_on date not null default (now() at time zone 'utc')::date,
  words text not null check (words = btrim(words) and char_length(words) between 1 and 80)
);

-- day is the day of the question, not when it was answered. No foreign key to the pair on purpose, as
-- in public.moods. One that was taken back keeps its row, emptied: it was given, so it stays given.
create table public.answers (
  id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  pair_id uuid not null,
  day date not null,
  question_id smallint not null references public.questions (id),
  words text check (words = btrim(words) and char_length(words) between 1 and 80),
  created_at timestamptz not null default clock_timestamp(),
  -- When this person had the other answer on the screen.
  read_at timestamptz,
  unique (pair_id, day, user_id)
);
create index answers_user_id_idx on public.answers (user_id, created_at desc);

alter table public.questions enable row level security;
alter table public.answers enable row level security;
revoke all on public.questions, public.answers from public, anon, authenticated;

insert into public.questions (id, added_on, words)
select id, date '2000-01-01', words from (values
  (1, 'What made you smile today?'),
  (2, 'What did you eat today that you would eat again tomorrow?'),
  (3, 'If today had a title, what would it be?'),
  (4, 'What song fits today?'),
  (5, 'What is something small you are looking forward to?'),
  (6, 'Which smell takes you straight back to a good place?'),
  (7, 'What would you put on a pizza that nobody else would?'),
  (8, 'If you were a kitchen appliance, which one?'),
  (9, 'What is the best thing you bought for almost nothing?'),
  (10, 'Which word do you like the sound of?'),
  (11, 'What would your perfect slow morning look like?'),
  (12, 'Which animal would be the worst roommate?'),
  (13, 'What did you learn this week?'),
  (14, 'What is a hill you will happily die on?'),
  (15, 'Which food deserves more love?'),
  (16, 'If we had a free day together, what would we do first?'),
  (17, 'What is something I do that makes you laugh?'),
  (18, 'Which film could you watch again tonight?'),
  (19, 'What was your favorite game when you were small?'),
  (20, 'What would you call a boat?'),
  (21, 'Which season feels most like you?'),
  (22, 'What is the best compliment you ever got?'),
  (23, 'What is a tiny thing that makes a day better?'),
  (24, 'If we opened a shop, what would we sell?'),
  (25, 'Which sound do you find calming?'),
  (26, 'What are you quietly proud of?'),
  (27, 'What would be on your ideal breakfast table?'),
  (28, 'Which superpower would you use only for lazy things?'),
  (29, 'What is one thing we should do again?'),
  (30, 'What is a place you have never been but often think about?'),
  (31, 'Which snack should always be in the house?'),
  (32, 'What would your ten year old self love about your life now?'),
  (33, 'What is the silliest thing you believed as a child?'),
  (34, 'Which teacher do you still think of kindly?'),
  (35, 'If you could swap lives with an animal for a day, which one?'),
  (36, 'What is your most useless talent?'),
  (37, 'What is something you would like to learn one day?'),
  (38, 'Which emoji is most you?'),
  (39, 'What do you always forget to pack?'),
  (40, 'What is the best meal you ever shared with someone?'),
  (41, 'If your mood were weather, what is it like out there?'),
  (42, 'What is a smell you love that others find odd?'),
  (43, 'Which book or story stayed with you?'),
  (44, 'What would you do with one extra hour today?'),
  (45, 'What is something you are better at than last year?'),
  (46, 'Which three things would you take to a tiny island?'),
  (47, 'What is a tradition we should start?'),
  (48, 'What is your go to dance move?'),
  (49, 'Who or what made your week easier?'),
  (50, 'What would you name a star?'),
  (51, 'Which small kindness do you still remember?'),
  (52, 'What is the strangest thing in your bag or pockets right now?'),
  (53, 'If we had a secret handshake, how would it start?'),
  (54, 'What food could you eat every day for a month?'),
  (55, 'What does a good Sunday look like?'),
  (56, 'What is something you find beautiful that most people walk past?'),
  (57, 'Which cartoon character would you have over for dinner?'),
  (58, 'What would you like more of this month?'),
  (59, 'What is a question you would like to be asked?'),
  (60, 'What is your favorite thing about where you live?'),
  (61, 'Which song do you know every word of?'),
  (62, 'What is the best thing about getting older?'),
  (63, 'If you could have any view from your window, what would it be?'),
  (64, 'What would our team name be?'),
  (65, 'Which drink feels like a hug?'),
  (66, 'What made you laugh out loud lately?'),
  (67, 'What is something you changed your mind about?'),
  (68, 'Which chore do you secretly enjoy?'),
  (69, 'What would you put in a time capsule today?'),
  (70, 'What is your favorite way to do nothing?'),
  (71, 'Which language would you wake up speaking?'),
  (72, 'What is the best advice you ever got?'),
  (73, 'What would you ask a cat?'),
  (74, 'What is a memory of us you come back to?'),
  (75, 'Which outfit makes you feel most like yourself?'),
  (76, 'What is a small goal for this week?'),
  (77, 'If you wrote a cookbook, what would it be called?'),
  (78, 'What do you do when you can''t sleep?'),
  (79, 'Which place feels like home to you?'),
  (80, 'What is the funniest word you know?'),
  (81, 'What would you celebrate if it had its own holiday?'),
  (82, 'Which photo on your phone do you love most?'),
  (83, 'What is something you never get tired of?'),
  (84, 'Who would play you in a film?'),
  (85, 'What is a habit of yours you like?'),
  (86, 'What is the best surprise you ever had?'),
  (87, 'If you could be great at one sport overnight, which one?'),
  (88, 'What is something you would tell yourself on a hard day?'),
  (89, 'Which vegetable are you?'),
  (90, 'What would you plant in a garden?'),
  (91, 'What is something I taught you?'),
  (92, 'What was the last thing you looked up?'),
  (93, 'Which invention are you most thankful for?'),
  (94, 'What is your favorite time of day, and why?'),
  (95, 'If we had a podcast, what would it be about?'),
  (96, 'What is a little luxury you enjoy?'),
  (97, 'What is a thing everyone loves that you don''t get?'),
  (98, 'Which street or corner do you have a soft spot for?'),
  (99, 'What would you order if we were out right now?'),
  (100, 'What is something brave you did?'),
  (101, 'What is the best gift you ever gave?'),
  (102, 'Which fictional world would you visit for a weekend?'),
  (103, 'What is something you would like to thank someone for?'),
  (104, 'What did you want to be when you were seven?'),
  (105, 'What is your favorite kind of silence?'),
  (106, 'Which two foods should never touch?'),
  (107, 'What would you do on a day with no phones?'),
  (108, 'What is a sentence you say far too often?'),
  (109, 'What gives you energy when you have none?'),
  (110, 'Which job would we be hilariously bad at together?'),
  (111, 'What is something you hope never changes?'),
  (112, 'If your week were a color, which one?'),
  (113, 'What is the best seat you ever sat in?'),
  (114, 'What is a song that makes you move?'),
  (115, 'What do people often get wrong about you?'),
  (116, 'What are three good things about today?'),
  (117, 'Which ice cream flavor are you, and why?'),
  (118, 'What is something you made with your own hands?'),
  (119, 'What would you wear to a party on the moon?'),
  (120, 'Which word describes us best?'),
  (121, 'What is a smell that means holiday to you?'),
  (122, 'What is something you would do if nobody could see?'),
  (123, 'Which animal do you trust the least?'),
  (124, 'What is your favorite thing to do with a rainy day?'),
  (125, 'What is a dish you could teach me?'),
  (126, 'When did you last feel completely calm?'),
  (127, 'What would be a good name for a goat?'),
  (128, 'What is a dream you had that made no sense?'),
  (129, 'What is something you admire in a friend?'),
  (130, 'Which decade would you visit for one evening?'),
  (131, 'What is something you are curious about right now?'),
  (132, 'What did you do today that was just for you?'),
  (133, 'Which board game or card game brings out your worst side?'),
  (134, 'What is the nicest thing a stranger did for you?'),
  (135, 'If you could send me one thing right now, what would it be?'),
  (136, 'What is your favorite word in another language?'),
  (137, 'What is something you would like to do before the year ends?'),
  (138, 'Which superhero would be terrible at washing up?'),
  (139, 'What is a sound from your street you would miss?'),
  (140, 'What is one thing you would like me to ask you more often?'),
  (141, 'What is the best thing you ever found?'),
  (142, 'If you had a theme song, what would it be?'),
  (143, 'What is something simple you do really well?'),
  (144, 'Which mountain, sea or forest would you wake up next to?'),
  (145, 'What was the last thing that amazed you?'),
  (146, 'What is your favorite smell in a kitchen?'),
  (147, 'What is a promise you kept to yourself?'),
  (148, 'What would make tomorrow a good day?'),
  (149, 'Which of your habits would an alien find strangest?'),
  (150, 'What is something you like about us?')) q (id, words);

-- A person's day turns at 4 in the morning where their phone was last, so a late night still counts.
create function private.question_day(p_zone text) returns date
language sql stable set search_path = '' as $$
  select (now() at time zone coalesce(p_zone, 'UTC') - interval '4 hours')::date;
$$;

-- The same for both, in an order of their own for each pair, around and around. New ones are put in where
-- the pair is then, so they come next, and every other one still comes before any comes back. They count
-- from two days after they were added, which is tomorrow for nobody, so no question changes that somebody
-- may have seen.
create function private.question_for(p_pair uuid, p_day date) returns smallint
language plpgsql stable set search_path = '' as $$
declare
  v_order smallint[];
  v_added record;
  v_place integer := 0;
  v_since date;
begin
  -- What somebody has answered decides, whatever was changed since.
  select question_id into v_place from public.answers where pair_id = p_pair and day = p_day limit 1;
  if found then
    return v_place;
  end if;
  v_place := 0;
  -- Where it is still the day before, they begin with the last one.
  select (created_at at time zone 'UTC')::date into v_since from public.pairs where id = p_pair;
  select array_agg(id order by md5(p_pair::text || id)) into v_order
    from public.questions where added_on + 2 < v_since;
  for v_added in
    select added_on + 2 as day, array_agg(id order by md5(p_pair::text || id)) as ids
      from public.questions where added_on + 2 between v_since and p_day group by added_on order by 1
  loop
    v_place := mod(v_place + v_added.day - v_since, cardinality(v_order));
    v_since := v_added.day;
    v_order := v_order[:v_place] || v_added.ids || v_order[v_place + 1:];
  end loop;
  v_place := mod(mod(v_place + p_day - v_since, cardinality(v_order)) + cardinality(v_order), cardinality(v_order));
  return v_order[v_place + 1];
end;
$$;

-- One question as this person may know it. The only place that decides who sees an answer: the other
-- person's words only once there is one of their own.
create function private.question_of(p_user uuid, p_pair uuid, p_day date) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('day', p_day, 'words', q.words,
    'mine', case when mine.id is not null then jsonb_build_object('id', mine.id, 'words', mine.words) end,
    'they_answered', theirs.id is not null,
    'theirs', case when mine.id is not null and theirs.id is not null
      then jsonb_build_object('words', theirs.words) end)
  from public.questions q
  left join public.answers mine on mine.pair_id = p_pair and mine.day = p_day and mine.user_id = p_user
  left join public.answers theirs on theirs.pair_id = p_pair and theirs.day = p_day and theirs.user_id <> p_user
  where q.id = private.question_for(p_pair, p_day);
$$;

-- The page: today's, and yesterday's if anyone answered it, so that nobody loses one overnight.
create function private.questions_page(p_user uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'today', private.question_of(p_user, m.pair_id, d.day),
    'yesterday', case when exists (
        select 1 from public.answers a where a.pair_id = m.pair_id and a.day = d.day - 1)
      then private.question_of(p_user, m.pair_id, d.day - 1) end))
  from public.pair_members m, lateral (select private.question_day(m.time_zone) as day) d
  where m.user_id = p_user;
$$;

-- For Home. todo: answer, read, or null when there is nothing to do.
create function private.question_state(p_user uuid) returns jsonb
language sql stable set search_path = '' as $$
  with me as (
    select m.pair_id, private.question_day(m.time_zone) as day
    from public.pair_members m where m.user_id = p_user
  ), days as (
    select me.pair_id, me.day, d.day as of_day, mine.id is not null as i_did, theirs.id is not null as they_did,
      theirs.words is not null as is_there, mine.read_at is not null as is_read
    from me
    cross join lateral (values (me.day), (me.day - 1)) d (day)
    left join public.answers mine on mine.pair_id = me.pair_id and mine.day = d.day and mine.user_id = p_user
    left join public.answers theirs on theirs.pair_id = me.pair_id and theirs.day = d.day
      and theirs.user_id <> p_user
  ), picked as (
    select *, case when i_did then 'read' else 'answer' end as todo
    from days
    -- Nothing leads to an answer that was taken back.
    where (i_did and is_there and not is_read) or (not i_did and (is_there or of_day = day))
    -- Something to read first, then today's.
    order by i_did desc, of_day desc limit 1
  )
  select jsonb_build_object('day', p.of_day, 'words', q.words, 'they_answered', p.they_did, 'todo', p.todo)
  from picked p join public.questions q on q.id = private.question_for(p.pair_id, p.of_day);
$$;

-- What a notification may be about.
alter table public.pushes drop constraint pushes_kind_check;
alter table public.pushes add constraint pushes_kind_check check (kind in
  ('nudge', 'note', 'envelope', 'suggestion', 'check', 'picture', 'question'));

create or replace function private.push_new() returns trigger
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
  elsif tg_table_name = 'answers' then
    -- Not before that question is there for the other person, and then not at 4 in the morning.
    perform private.add_push(new.user_id, new.pair_id, 'question', new.id, (
      select case when new.day > private.question_day(m.time_zone)
        then (new.day + time '08:00') at time zone coalesce(m.time_zone, 'UTC') else now() end
      from public.pair_members m where m.pair_id = new.pair_id and m.user_id <> new.user_id));
  end if;
  return null;
end;
$$;
create trigger on_answer after insert on public.answers
  for each row execute function private.push_new();

create or replace function private.push_words(p_user uuid, p_ids bigint[]) returns jsonb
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
        where w.kind = 'picture' and x.deleted_at is null)) as pictures,
      -- Not when it was read already, or taken back.
      (select count(*) from waiting w join public.answers a on a.id = w.item_id
        left join public.answers mine on mine.pair_id = a.pair_id and mine.day = a.day
          and mine.user_id = p_user
        where w.kind = 'question' and a.words is not null and mine.read_at is null) as answers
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
        when c.ideas > 1 then c.ideas || ' to-dos for you?' end, 'goals'),
      (8, case when c.answers > 0 then 'Answered the question of the day' end, 'question')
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

-- Doodles -------------------------------------------------------------------

-- Strokes: [[color, x, y, x, y, ...], ...]. Color 0 or 1, x up to 1000, y up to 600, whole numbers. Only
-- what private.clean_doodle built gets in here.
alter table public.notes add column doodle jsonb check (octet_length(doodle::text) <= 16000);
do $$
declare
  v_name text;
begin
  -- The one that says: no words means deleted. Now a note can also be only a doodle.
  select conname into strict v_name from pg_constraint
    where conrelid = 'public.notes'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%words IS NULL%deleted_at IS NOT NULL%';
  execute format('alter table public.notes drop constraint %I', v_name);
end;
$$;
alter table public.notes
  add check ((words is null and doodle is null) = (deleted_at is not null)),
  add check (not is_quote or words is not null or deleted_at is not null);

-- Builds the strokes again from their numbers, or gives null if anything about them is odd.
create function private.clean_doodle(p_doodle jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v_stroke jsonb;
  v_numbers integer[];
  v_points integer := 0;
  v_clean jsonb := '[]';
begin
  if octet_length(p_doodle::text) > 16000 or jsonb_typeof(p_doodle) is distinct from 'array'
      or jsonb_array_length(p_doodle) not between 1 and 40 then
    return null;
  end if;
  for v_stroke in select value from jsonb_array_elements(p_doodle) loop
    if jsonb_typeof(v_stroke) <> 'array' or jsonb_array_length(v_stroke) < 3
        or jsonb_array_length(v_stroke) % 2 = 0 then
      return null;
    end if;
    -- Only plain whole numbers of up to four digits get as far as the cast.
    if exists (select 1 from jsonb_array_elements(v_stroke) e
        where jsonb_typeof(e.value) <> 'number' or e.value::text !~ '^[0-9]{1,4}$') then
      return null;
    end if;
    select array_agg(value::integer order by place) into v_numbers
      from jsonb_array_elements_text(v_stroke) with ordinality e (value, place);
    if v_numbers[1] > 1 or exists (select 1 from unnest(v_numbers) with ordinality n (value, place)
        where place > 1 and value > case when place % 2 = 0 then 1000 else 600 end) then
      return null;
    end if;
    v_points := v_points + (cardinality(v_numbers) - 1) / 2;
    if v_points > 1000 then
      return null;
    end if;
    v_clean := v_clean || jsonb_build_array(to_jsonb(v_numbers));
  end loop;
  return v_clean;
end;
$$;

drop function private.shown_notes(uuid);

-- As before, with the doodle, which an envelope hides like its words.
create function private.shown_notes(p_user uuid)
returns table (id uuid, place timestamptz, is_mine boolean, is_shared boolean, is_envelope boolean,
  is_ready boolean, is_waiting boolean, is_deleted boolean, words text, is_quote boolean,
  said_by text, created_at timestamptz, opens_at timestamptz, doodle jsonb)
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
    case when j.is_shared then j.opens_at end,
    case when not j.is_envelope then j.doodle end
  from judged j;
$$;

-- An app from before doodles needs words, and shows these. Newer ones look at has_words.
create function private.note_words(p_words text) returns text
language sql immutable set search_path = '' as $$
  select coalesce(p_words, '(a doodle, update Proxima to see it)');
$$;

create or replace function private.notes_page(p_user uuid, p_after uuid) returns jsonb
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
          'shared', true, 'at', s.created_at, 'has_words', s.words is not null, 'words', private.note_words(s.words), 'doodle', s.doodle, 'quote', s.is_quote,
          'said_by', s.said_by, 'opens_at', s.opens_at, 'waiting', false)
        order by s.opens_at desc, s.id desc)
      from shown s
      where s.is_ready and not s.is_deleted), '[]') else '[]' end,
    'notes', coalesce((
      select jsonb_agg(case when p.is_envelope
          then jsonb_build_object('kind', 'envelope', 'id', p.id, 'opens_at', p.opens_at)
          else jsonb_build_object('kind', 'note', 'id', p.id, 'mine', p.is_mine,
            'shared', p.is_shared, 'at', p.created_at, 'has_words', p.words is not null, 'words', private.note_words(p.words), 'doodle', p.doodle, 'quote', p.is_quote,
            'said_by', p.said_by, 'opens_at', p.opens_at, 'waiting', p.is_waiting) end
        order by p.number)
      from page p
      where p.number <= 30), '[]'),
    'next', (select p.id from page p where p.number = 30 and exists (
      select 1 from page where number = 31))));
$$;

drop function private.write_note(uuid, text, boolean, text, timestamptz, text, timestamptz);
create function private.write_note(p_id uuid, p_words text, p_is_quote boolean, p_said_by text,
  p_opens_at timestamptz, p_time_error text, p_paired_at timestamptz, p_doodle jsonb default null)
returns jsonb
language plpgsql volatile set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_pair_id uuid;
  v_words text;
  v_said_by text;
  v_doodle jsonb;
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
  if jsonb_typeof(p_doodle) <> 'null' then
    v_doodle := private.clean_doodle(p_doodle);
    if v_doodle is null then
      return private.fail('doodle_invalid');
    end if;
  end if;
  if v_words is null and (v_doodle is null or p_is_quote) then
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

  -- A doodle takes as much room as a hundred notes.
  if v_doodle is not null and (select count(*) from public.notes
      where user_id = v_me and doodle is not null and created_at > now() - interval '24 hours') >= 20 then
    return private.fail('daily_limit');
  end if;

  insert into public.notes (id, user_id, pair_id, words, is_quote, said_by, opens_at, doodle)
  values (coalesce(p_id, gen_random_uuid()), v_me, v_pair_id, v_words,
    coalesce(p_is_quote, false), v_said_by, p_opens_at, v_doodle)
  on conflict (id) do nothing;
  if not found then
    return private.fail('gone');
  end if;

  return private.first_notes(v_me);
end;
$$;

create or replace function public.delete_note(p_id uuid) returns jsonb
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
    set words = null, doodle = null, is_quote = false, said_by = null,
      deleted_at = clock_timestamp(), changed_at = clock_timestamp()
    where id = p_id and user_id = v_me and deleted_at is null;

  return private.first_notes(v_me);
end;
$$;

-- Any note: words, a doodle or both, sealed if p_opens_at is given.
create function public.send_note(p_id uuid, p_words text, p_is_quote boolean, p_said_by text,
  p_opens_at timestamptz, p_paired_at timestamptz, p_doodle jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_opens_at timestamptz := date_trunc('minute', p_opens_at, 'UTC');
  v_error text;
begin
  -- 367 days, so that any time on the same day a year ahead fits, also after a 29 February. In
  -- hours, because a day is not always 24 of them in the time zone of the session.
  if p_opens_at is null then
    null;
  elsif not isfinite(v_opens_at) or v_opens_at > now() + interval '8808 hours' then
    v_error := 'day_invalid';
  elsif v_opens_at <= now() then
    v_error := 'time_passed';
  end if;
  return private.write_note(
    p_id, p_words, p_is_quote, p_said_by, v_opens_at, v_error, p_paired_at, p_doodle);
end;
$$;

-- The status ------------------------------------------------------------------

create or replace function private.home_of(p_user uuid) returns jsonb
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
      where c.pair_id = mine.pair_id and c.day >= (now() at time zone 'utc' - interval '12 hours')::date),
    'since', (
      select jsonb_build_object('words', s.words, 'day', s.day, 'changed_at', s.changed_at)
      from public.since_days s where s.pair_id = mine.pair_id))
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
          'home', private.home_of(p_user),
          'nudges', private.nudges_of(p_user),
          'question', private.question_state(p_user))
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

-- Like save_countdown, for a day that has been. Up to today in the first time zone on earth.
create function public.save_since(p_words text, p_day date, p_seen timestamptz, p_paired_at timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_pair_id uuid;
  v_words text;
  v_now public.since_days;
begin
  if not exists (select 1 from public.profiles where id = v_me) then
    return private.fail('not_signed_in');
  end if;
  select pair_id into v_pair_id from public.pair_members where user_id = v_me;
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
    return private.fail('countdown_too_long');
  end if;
  v_words := private.clean_text(p_words);
  if v_words is null then
    return private.fail('text_missing');
  end if;
  if char_length(v_words) > 24 then
    return private.fail('countdown_too_long');
  end if;
  if (p_day between date '1900-01-01' and (now() at time zone 'utc' + interval '14 hours')::date) is not true then
    return private.fail('day_not_past');
  end if;

  select * into v_now from public.since_days where pair_id = v_pair_id;
  if v_now.words = v_words and v_now.day = p_day then
    return private.status_of(v_me);
  end if;
  if v_now.changed_at is distinct from p_seen then
    return private.fail('changed');
  end if;
  insert into public.since_days (pair_id, words, day) values (v_pair_id, v_words, p_day)
  on conflict (pair_id) do update
    set words = excluded.words, day = excluded.day, changed_at = excluded.changed_at;
  return private.status_of(v_me);
end;
$$;

create function public.remove_since(p_seen timestamptz) returns jsonb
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
  delete from public.since_days where pair_id = v_pair_id and changed_at = p_seen;
  if not found and exists (select 1 from public.since_days where pair_id = v_pair_id) then
    return private.fail('changed');
  end if;
  return private.status_of(v_me);
end;
$$;

-- Loading the page says that what is on it was read.
create function public.get_questions() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_page jsonb;
begin
  if not exists (select 1 from public.profiles where id = v_me) then
    return private.fail('not_signed_in');
  end if;
  v_page := private.questions_page(v_me);
  if v_page is null then
    return private.fail('not_paired');
  end if;
  update public.answers mine set read_at = now()
    from public.pair_members m
    where m.user_id = v_me and mine.user_id = v_me and mine.pair_id = m.pair_id and mine.read_at is null
      and mine.day >= private.question_day(m.time_zone) - 1
      and exists (select 1 from public.answers theirs where theirs.pair_id = mine.pair_id
        and theirs.day = mine.day and theirs.user_id <> v_me
        -- Not one that arrived after the page was made.
        and v_page -> 'data' -> case when mine.day = private.question_day(m.time_zone)
          then 'today' else 'yesterday' end ->> 'they_answered' = 'true');
  return v_page;
end;
$$;

-- p_day is the day on the page. Yesterday's can still be answered.
create function public.answer_question(p_id uuid, p_day date, p_words text, p_paired_at timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_member public.pair_members;
  v_words text;
  v_today date;
begin
  perform 1 from public.profiles where id = v_me for no key update;
  if not found then
    return private.fail('not_signed_in');
  end if;
  select * into v_member from public.pair_members where user_id = v_me;
  if not found then
    return private.fail('not_paired');
  end if;
  -- A retry of one that worked.
  if exists (select 1 from public.answers where id = p_id and user_id = v_me and pair_id = v_member.pair_id) then
    return public.get_questions();
  end if;
  -- One at a time, so both get the same question, and none after an unpair.
  perform 1 from public.pairs
    where id = v_member.pair_id and ended_at is null and created_at = p_paired_at
    for no key update;
  if not found or p_id is null then
    return private.fail('changed');
  end if;

  if octet_length(p_words) > 4000 then
    return private.fail('answer_too_long');
  end if;
  v_words := private.clean_text(p_words);
  if v_words is null then
    return private.fail('text_missing');
  end if;
  if char_length(v_words) > 80 then
    return private.fail('answer_too_long');
  end if;
  v_today := private.question_day(v_member.time_zone);
  if (p_day in (v_today, v_today - 1)) is not true then
    return private.fail('question_over');
  end if;

  insert into public.answers (id, user_id, pair_id, day, question_id, words)
  values (p_id, v_me, v_member.pair_id, p_day, private.question_for(v_member.pair_id, p_day), v_words)
  on conflict do nothing;
  if not found then
    -- Answered on another phone.
    return private.fail('changed');
  end if;
  return public.get_questions();
end;
$$;

-- Empties it, for both. It still counts as given, or someone could read, take back and answer again.
create function public.take_back_answer(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  if not exists (select 1 from public.profiles where id = v_me) then
    return private.fail('not_signed_in');
  end if;
  update public.answers set words = null where id = p_id and user_id = v_me;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('remove', '[]'::jsonb));
end;
$$;

-- get_memories with the questions both have answered, which an app from before would not understand. A
-- page holds whole days from `next` on, so only those of the same days are added.
create function public.get_scrapbook(p_zone text, p_before date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_page jsonb := public.get_memories(p_zone, p_before);
  v_zone text := private.known_zone(p_zone);
  v_pair uuid;
  v_more jsonb;
begin
  if v_page ->> 'ok' <> 'true' then
    return v_page;
  end if;
  select pair_id into v_pair from public.pair_members where user_id = v_me;
  select jsonb_agg(jsonb_build_object('kind', 'question', 'id', mine.id, 'at', x.at, 'mine', true,
      'shared', mine.pair_id = v_pair is true, 'question', q.words, 'my_words', mine.words,
      -- After an unpair only one's own is left.
      'their_words', case when mine.pair_id = v_pair then theirs.words end))
    into v_more
    from public.answers mine
    join public.questions q on q.id = mine.question_id
    left join public.answers theirs on theirs.pair_id = mine.pair_id and theirs.day = mine.day
      and theirs.user_id <> v_me
    cross join lateral (select greatest(mine.created_at,
      case when mine.pair_id = v_pair then theirs.created_at end) as at) x
    where mine.user_id = v_me and mine.words is not null
      and (mine.pair_id is distinct from v_pair or theirs.words is not null)
      and (p_before is null or (x.at at time zone v_zone)::date < p_before)
      and (v_page -> 'data' ->> 'next' is null
        or (x.at at time zone v_zone)::date >= (v_page -> 'data' ->> 'next')::date);
  if v_more is null then
    return v_page;
  end if;
  return jsonb_set(v_page, '{data,entries}', (
    select jsonb_agg(e.value order by (e.value ->> 'at')::timestamptz desc, e.value ->> 'id')
    from jsonb_array_elements(v_page -> 'data' -> 'entries' || v_more) e));
end;
$$;

create or replace function public.delete_account() returns jsonb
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
  delete from public.answers where user_id = v_me;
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

revoke all on function public.save_since(text, date, timestamptz, timestamptz), public.remove_since(timestamptz),
  public.get_questions(), public.answer_question(uuid, date, text, timestamptz), public.take_back_answer(uuid),
  public.get_scrapbook(text, date),
  public.send_note(uuid, text, boolean, text, timestamptz, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.save_since(text, date, timestamptz, timestamptz), public.remove_since(timestamptz),
  public.get_questions(), public.answer_question(uuid, date, text, timestamptz), public.take_back_answer(uuid),
  public.get_scrapbook(text, date),
  public.send_note(uuid, text, boolean, text, timestamptz, timestamptz, jsonb) to authenticated;

select * from private.push_check();
