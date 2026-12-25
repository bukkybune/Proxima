# Contract: the small things on Home

It builds on [contract.md](contract.md), [moods-and-pictures.md](moods-and-pictures.md) and [notes.md](notes.md). Types: `src/types/home.ts`. If something here is wrong or missing, raise it with the architect.

Three things: how far apart the two are, one countdown, and "you're both up". All only while paired. All in the status that is polled anyway: `pair.home`.

**Not here, with no button or line in its place:** a map, a city or place name for the other person, any history, sharing in the background, local times, several countdowns, repeating ones, reminders, notifications.

## 1. Distance

**The rules**
- Off until the person asks for it with a tap. Each of the two decides alone, and the distance shows only when both have a place.
- A place is the phone's location, or a city picked from a list. The other person cannot tell which.
- **The other phone gets a rounded distance and nothing else.** Never a position, a city, a time, or whether someone is sharing.
- **Stop sharing:** the phone sends nothing more and the distance rests on the last place. **The other person is not told,** and nothing in any answer shows it. Even the database does not know: the choice lives on the phone.
- **Remove my place:** deleted from the database at once, and the distance goes away for both. They can notice that, but not why.
- Only while the app is open. No background location, and the app never asks for it.
- After an unpair both places are deleted. A new pair starts with none, and a phone that was sharing has to be asked again.
- Signing out stops sharing on that phone. The last place stays, as with "Stop sharing". Deleting the account deletes it.

**What is stored:** only the latest place, rounded to 0.05 degrees, a square of about 5.5 km (3.5 mi). The columns cannot hold anything finer. The phone rounds before sending, so the exact position never leaves it.

**What is not protected. Do not promise more than this:**
- **The other person can find out roughly where you are, if they try.** By setting their own place to three different cities and comparing the distances they get close to your square. The limit of 12 changes a day only slows that down. The square is what protects you, so it must not be made smaller. In a small town it can still say a lot.
- A distance that changes shows that one of you moved and opened the app.
- The distance proves nothing. Anyone can pick a city.
- Someone made to share can pick a city, or stop, without it showing. Removing does show.
- Whoever runs the database can see the stored squares, time zones and countdowns, and when a place was changed in the last day or so of use.

**Steps.** `distance_km` is 0 under 6 km, then whole up to 30, fives up to 100, tens beyond. The app shows:

- 0: "so close"
- `measurementSystem` from `expo-localization` is `us` or `uk`: miles, whole under 20, fives under 60, tens beyond: "14 mi", "5,960 mi"
- otherwise the kilometers as they come: "9,600 km"

## 2. You're both up

It shows when it is from 7:00 to 21:59 for **both**, each in their own time zone, and neither one's current mood is 😴 set today (their own today). Otherwise there is nothing, not even a hint.

- It is a guess from the clock. **Never use when someone opened the app,** here or anywhere near it.
- The phone sends its time zone's name when it differs from `home.time_zone`. The database works out daylight saving by itself. The zone is for this pair only and goes with it.
- The other person's zone is never sent. But the sign goes on and off at 7 AM and 10 PM of one of the two, so someone who watches it can work out the other's zone. That is accepted.
- An old zone stays until that phone opens the app in the new one.

## 3. Countdown

One for the pair. Either person adds, changes or removes it, and both see the same words. The paper says "till" by itself, so they type "Tolu's birthday" and it reads right for both. Up to 24 characters. From today up to a year ahead.

- **Each phone counts by its own day.** The days left are the difference between two dates, never hours.
- On the day it says "today!". The day after it is gone by itself.
- If the other person changed it while the form was open, saving gives `changed`, and the form shows the new one. Nobody writes over what they have not seen.

## 4. Data model

One new migration, `supabase/migrations/20261229000000_home_extras.sql`, database level 8. All before it **have been run live: never edit them**. Pasted whole, all or nothing. It changes no existing value.

```sql
-- What each person's phone tells about itself, for this pair only. The row, and all of this with it,
-- goes when the pair ends or the account is deleted. North and east are whole steps of 0.05 degrees,
-- at most about 5.5 km, so nothing more exact can be stored.
alter table public.pair_members
  add column time_zone text check (octet_length(time_zone) <= 64),
  add column north smallint check (north between -1800 and 1800),
  add column east smallint check (east between -3600 and 3600),
  -- When the place was changed in the last 24 hours, at most 12 times.
  add column place_changes timestamptz[] not null default '{}' check (cardinality(place_changes) <= 12),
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
```

The columns sit in `pair_members` because its rows disappear with the pair, whatever ends it. The countdown needs the trigger, because an ended pair keeps its row in `pairs`.

```sql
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
```

`status_of` gets `'home', private.home_of(p_user)` inside `pair`. `database_level()` returns 8. **`rough_distance` must stay `strict`:** without it a missing place came out as 20,020 km.

A full prototype, tested, is in `/tmp/p7/proto.sql` on the build machine.

## 5. Functions

Set up like all others. All return `PairingResult`, with the fresh status.

| Function | Possible errors besides `not_signed_in` |
| --- | --- |
| `save_time_zone(p_zone text)` | |
| `save_place(p_latitude double precision, p_longitude double precision, p_paired_at timestamptz)` | `place_invalid`, `not_paired`, `changed`, `place_limit` |
| `remove_place()` | |
| `save_countdown(p_words text, p_day date, p_seen timestamptz, p_paired_at timestamptz)` | `not_paired`, `changed`, `text_missing`, `countdown_too_long`, `day_invalid` |
| `remove_countdown(p_seen timestamptz)` | `changed` |

- **`save_time_zone`:** a name the database does not know is saved as none, which never counts as up. Solo: success with nothing done.
- **`save_place`:** rounds to steps of 0.05 degrees. Refuses null, NaN, infinity and anything off the globe. Locks the caller's row in `pair_members`. The same square again is a success and does not count. At most 12 changes in any 24 hours, by the times kept in `place_changes`, and removing does not clear them.
- **`save_countdown`:** locks the pair, as notes do. `p_seen` is the `changed_at` on the form, null for a new one. The same words and day as now: success, so a retry is safe. `p_day` from today to 368 days ahead, counted from the last time zone on earth, so that every phone's today and "a year ahead" fit.
- **`remove_countdown`:** already gone is a success. A newer one than `p_seen`: `changed`.

Tested on Postgres 16 with 16 connections, with unpairing and pairing in between: 3,719 calls, no deadlock and no error, and no countdown left on an ended pair. `home_of` takes about 0.3 ms.

## 6. App: data

- All five go through the same queue as moods and pairing.
- **Sharing** is on this phone only, saved under the user id **and** `paired_at`, with the name of a picked city. So it is off for a new person. Clear it on sign-out and when the pair ends.
- **When:** paired, sharing, and the app comes to the foreground, or 30 minutes have passed with it open. First `getForegroundPermissionsAsync`, **never** the question itself. Then the last known position if it is under 10 minutes old, otherwise `getCurrentPositionAsync` with `Accuracy.Low`, given up after 15 seconds. Round. Send only if the square differs from the last one sent. Any failure is silent and waits for the next time.
- **Never log a position,** keep it in a file, or put it in an error.
- An answer that arrives after "Stop sharing", an unpair or a sign-out is not sent on.
- **Time zone:** `timeZone()` from `src/lib/memories.ts`. When a status has another `home.time_zone`, send it, once per zone and launch. A failure is silent.
- **Cities:** `src/data/cities.ts`, 8,668 cities, about 200 KB. Load it with `await import()` only when the search is used. `name|place|north|east`, the largest first; latitude is `north / 20`. Search from two letters, ignoring case and accents, first those that begin with it, at most 5. Show "Franklin, TN" for the US, otherwise "Lagos, Nigeria" from `COUNTRIES`. No network, no permission. The phone's own geocoder is not used: on Android it needs the location permission.

## 7. App: screens

The board is `/home/claude/design/HomePlus.dc.html`: places, sizes, tilts and the little sun are exact there. **Nothing on Home moves for these three.** What is not there leaves its place empty.

| On Home | What |
| --- | --- |
| Distance | Beside the dashed line. Shrinks to fit, never wraps. A tap opens `/distance`. While it shows, the person's own words take two lines instead of three, or they would touch. |
| "you're both up" | Under the title, with the sun. Not a button, no motion. |
| Countdown | The taped paper above the other person's name: "12 days" / "till Tolu's birthday". "1 day". The words on one line, shrinking to fit. The heart and the spark behind it are left out while it shows. A tap opens `/countdown`. |
| On the day | "today!" / "Tolu's birthday". The first time Home is seen that day the paper pops and a few small hearts rise from it, once, in under two seconds. Never again that day on this phone. With reduce motion only the words. |

**The way in,** while paired: a whisper in small faint handwriting, in the place where the thing would be, without a box.

- "how far?" where the distance goes, if they have no place.
- After that one was opened once, "count the days?" where the paper goes, if there is no countdown.
- **One at a time, and each is gone for good once it was opened,** also without setting anything up. Remembered on the phone for each person. After that the way in is Settings, which has "Distance" and "Countdown" while paired.

**`/distance`,** in the paper look, only while paired. "How far apart".

- On the paper: "{partner} only sees the distance, never where you are."
- Nothing set: "Use my location", which brings the phone's question, and "pick a city", a clear field with up to 5 chips under it and small at the end "City list: GeoNames, CC BY 4.0", which opens its page. The license asks for that.
- Sharing: "Using your location while the app is open." "Stop sharing", with the line "Your last place stays. {partner} isn't told."
- Stopped, or the phone no longer allows it: "Using your last place." and "Use my location".
- A city: "Using Nashville, TN.", or "Using a city you picked." on another phone.
- With any place: "pick a city" as above, and the quiet button "Remove my place". It asks "Remove your place?", "The distance goes away for both of you.", with "Cancel" and "Remove".
- A place, but no distance yet: "It shows on Home once {partner} adds a place too."

**`/countdown`,** in the paper look, only while paired. "Count the days".

- The paper: "till" printed small, then the words. Under it "which day?" and the calendar from "Seal a note", made to share.
- "Save", once there are words and a day. An existing one: "Remove", which asks "Remove this countdown?", "It goes away for both of you."
- After `changed`: the message, and the newest one in the form.

A screen reader says "You are 14 miles apart" or "You are so close", "You're both up", and "12 days till Tolu's birthday".

## 8. Packages and settings

Added: `expo-location`, `expo-localization`. Both are in Expo Go. In a built app `app.json` asks for approximate location only: Android never lists the exact one, and iPhones start with it off. In Expo Go the phone may offer "precise"; it is rounded all the same.

**Migration first, then the app.** The installed app ignores `pair.home`: its 804 tests pass against the prototype.

## 9. Who does what, and tests

| Owner | Files |
| --- | --- |
| Backend | everything under `supabase/`, and the one line `NEEDED_DATABASE_LEVEL = 8` in `src/types/pairing.ts`, **in the same commit as the migration** |
| Mobile | everything under `src/` except `src/types/` and `src/data/` |
| Architect | `src/types/`, `src/data/`, `docs/`, `jest/`, configs |

**Backend** (`supabase/tests/home.test.ts`):
- **nobody learns a place:** as the other person, no answer of any public function has a position, a zone other than their own, or anything that differs between "stopped" and "sharing"
- distance: one place missing on either side, every step's edges, the date line, the poles, the same for both; the stored square never finer than 0.05 degrees
- the limit, over 24 hours, with removing in between, and the same square not counted
- both up: 6:59, 7:00, 21:59 and 22:00 on each side; Chicago and Lagos on both days when the clocks change; an unknown zone, none; 😴 today, yesterday, before and after midnight, deleted, from an earlier pair, replaced; with and without `\uFE0F`
- countdown: every error, both people at once, a retry, `p_seen` old and null, the first and last day, over by itself, a new one after an old one
- unpair, a new pair, the same person again, and a deleted account leave nothing behind
- the migration on a database in use; 38 public functions, still three in `private`. One old test looks for the word "both" in every answer: give it a rarer word.

**App:** no question from the phone without a tap, ever; refused, refused for good, turned off later; nothing sent before the first tap, after stopping, solo, in the background or twice for one square; what is sent is rounded; miles and kilometers at every edge; searching cities with accents and with no match; whispers one at a time and gone for good; each state above; Home with all three, with none, with long words, with large text and on a narrow phone, nothing moved; days left across midnight, a clock change, a new year and 29 February; the happy moment once; reduce motion; both changing the countdown; another person and an unpair clearing the phone's own settings. One integration test against the real migration with all three.

## 10. Order of work

The backend builder commits the migration first; only the app's integration tests need it. After running it live, check on a real phone that the phone's question comes only after the tap, and that "approximate" is enough.
