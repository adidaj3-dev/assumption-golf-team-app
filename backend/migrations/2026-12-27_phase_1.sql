-- Phase 1: every database change for the combined release, in one file.
--
-- Run the whole file in the Supabase SQL Editor BEFORE merging the pull
-- request. Either all of it applies or none of it does. It is safe to run
-- more than once, and safe if the access lockdown or the drill tables are
-- already in place. No rounds, scores or players are changed, and existing
-- lineups keep their players. (If you deleted a Fall 2026 tournament in the
-- app, running it again adds it back.)

begin;

-- ===========================================================================
-- 1. Access lockdown
-- ===========================================================================

-- Turn on row rules for the three tables that never had them in
--    schema.sql. No policies are needed: only the backend uses these tables.
alter table public.courses enable row level security;
alter table public.holes enable row level security;
alter table public.tournaments enable row level security;

-- Make the admin view follow the row rules of whoever is asking.
alter view public.rounds_admin_view set (security_invoker = true);

-- Players can read their own rounds, scores and combines, but no longer
--    write them directly. Writes go through the backend, which enforces the
--    qualifier marker and signing rules.
drop policy if exists "players manage own rounds" on public.rounds;
drop policy if exists "players read own rounds" on public.rounds;
create policy "players read own rounds" on public.rounds
    for select using (auth.uid() = player_id);

drop policy if exists "players manage own hole_scores" on public.hole_scores;
drop policy if exists "players read own hole_scores" on public.hole_scores;
create policy "players read own hole_scores" on public.hole_scores
    for select using (exists (select 1 from public.rounds r where r.id = round_id and r.player_id = auth.uid()));

drop policy if exists "players manage own combine_sessions" on public.combine_sessions;
drop policy if exists "players read own combine_sessions" on public.combine_sessions;
create policy "players read own combine_sessions" on public.combine_sessions
    for select using (auth.uid() = player_id);

-- Second lock: remove table permissions the browser never needs.
revoke all on public.courses, public.holes, public.tournaments, public.rounds_admin_view
    from anon, authenticated;
revoke insert, update, delete, truncate on public.rounds, public.hole_scores, public.combine_sessions
    from anon, authenticated;

-- ===========================================================================
-- 2. Drill library
-- ===========================================================================

create table if not exists public.drills (
    id uuid primary key default gen_random_uuid(),
    title text not null,
    category text not null,
    level text not null,
    goal text,
    setup text,
    equipment text,
    instructions text not null,
    scoring text,
    targets text,
    coach_notes text,
    duration_minutes int,
    video_url text,
    metric_label text,
    higher_is_better boolean not null default true,
    is_test boolean not null default false,
    published boolean not null default true,
    created_by uuid references public.players(id),
    created_at timestamptz default now()
);
-- The specific fault or weakness the drill is for.
alter table public.drills add column if not exists problem text;
create unique index if not exists drills_title_key on public.drills (lower(title));

create table if not exists public.drill_results (
    id uuid primary key default gen_random_uuid(),
    drill_id uuid not null references public.drills(id) on delete cascade,
    player_id uuid not null references public.players(id) on delete cascade,
    value numeric not null,
    notes text,
    logged_by uuid references public.players(id),
    created_at timestamptz default now()
);
create index if not exists drill_results_drill_idx on public.drill_results (drill_id, player_id);

create table if not exists public.drill_assignments (
    id uuid primary key default gen_random_uuid(),
    drill_id uuid not null references public.drills(id) on delete cascade,
    player_id uuid references public.players(id) on delete cascade,
    team text check (team in ('men', 'women', 'all')),
    due_date date,
    note text,
    assigned_by uuid references public.players(id),
    created_at timestamptz default now(),
    check ((player_id is not null) <> (team is not null))
);

-- Only the backend uses these tables, so browser logins get no access.
alter table public.drills enable row level security;
alter table public.drill_results enable row level security;
alter table public.drill_assignments enable row level security;
revoke all on public.drills, public.drill_results, public.drill_assignments from anon, authenticated;

-- ===========================================================================
-- 3. Family link for team events
-- Events stay private until the link is turned on.
-- ===========================================================================

alter table events add column if not exists public_slug text unique;

-- ===========================================================================
-- 4. Seasons, tournament schedule and calendar
-- ===========================================================================

-- Seasons and the real schedule. Every tournament and calendar event belongs to one
-- season. Fun team events (the events table) are matched to a season by date.
create table if not exists seasons (
    id uuid primary key default gen_random_uuid(),
    academic_year text not null,             -- e.g. '2026-27'
    kind text not null check (kind in ('fall', 'winter', 'spring')),
    name text not null,                      -- e.g. 'Fall 2026'
    start_date date not null,
    end_date date not null,
    created_at timestamptz default now(),
    unique (academic_year, kind),
    check (end_date >= start_date)
);

-- Real tournaments the men or women travel to. When both teams play the same
-- one, each team has its own row, because dates and results differ.
create table if not exists schedule_tournaments (
    id uuid primary key default gen_random_uuid(),
    season_id uuid not null references seasons(id),
    team text not null check (team in ('men', 'women')),
    name text not null,
    host text,
    course_name text,
    course_par int,
    location text,
    start_date date not null,
    end_date date not null,
    status text not null default 'scheduled' check (status in ('scheduled', 'cancelled')),
    notes text,
    finish_position int check (finish_position > 0),   -- null = no result posted yet
    finish_tied boolean not null default false,
    field_size int check (field_size > 0),
    team_to_par int,
    team_strokes int,
    result_notes text,
    recap_url text,
    results_url text,
    created_by uuid references players(id) on delete set null,
    created_at timestamptz default now(),
    unique (team, name, start_date),
    check (end_date >= start_date)
);
create index if not exists schedule_tournaments_season_idx on schedule_tournaments (season_id, start_date);

-- An earlier version of this file made a practices-only table. If it is there,
-- keep its rows and turn it into the calendar table.
do $$ begin
    if to_regclass('public.practices') is not null and to_regclass('public.calendar_events') is null then
        alter table practices rename to calendar_events;
        alter table calendar_events rename column practice_date to start_date;
        alter table calendar_events alter column title drop default;
        alter table calendar_events add column end_date date;
        update calendar_events set end_date = start_date;
        alter table calendar_events alter column end_date set not null;
        alter table calendar_events add check (end_date >= start_date);
        alter table calendar_events add column kind text not null default 'practice'
            check (kind in ('practice', 'practice_round', 'weights', 'travel', 'off_day', 'meeting', 'other'));
        alter index practices_season_idx rename to calendar_events_season_idx;
    end if;
end $$;

-- Everything on the calendar besides tournaments and team events.
create table if not exists calendar_events (
    id uuid primary key default gen_random_uuid(),
    season_id uuid not null references seasons(id),
    kind text not null default 'practice'
        check (kind in ('practice', 'practice_round', 'weights', 'travel', 'off_day', 'meeting', 'other')),
    team text not null default 'all' check (team in ('men', 'women', 'all')),
    title text not null,
    start_date date not null,
    end_date date not null,
    start_time time,
    end_time time,
    location text,
    notes text,
    series_id uuid,                          -- shared by events created together as a weekly repeat
    created_by uuid references players(id) on delete set null,
    created_at timestamptz default now(),
    check (end_date >= start_date)
);
create index if not exists calendar_events_season_idx on calendar_events (season_id, start_date);

-- No policies on purpose: the app reads and writes these through the backend.
alter table seasons enable row level security;
alter table schedule_tournaments enable row level security;
alter table calendar_events enable row level security;
revoke all on seasons, schedule_tournaments, calendar_events from anon, authenticated;
grant all on seasons, schedule_tournaments, calendar_events to service_role;

-- The posted result of a finished team event, e.g. "Team 2 wins at -6".
alter table events add column if not exists result_summary text;

-- Ties a lineup to the real tournament it was set for.
alter table lineup_events add column if not exists schedule_tournament_id uuid
    references schedule_tournaments(id) on delete set null;

-- Season dates are a starting point; the coach can change them in the app.
insert into seasons (academic_year, kind, name, start_date, end_date) values
    ('2026-27', 'fall', 'Fall 2026', '2026-09-01', '2026-10-31'),
    ('2026-27', 'spring', 'Spring 2027', '2027-03-01', '2027-05-31')
on conflict (academic_year, kind) do nothing;

-- Fall 2026, copied on 2026-12-27 from
-- https://assumptiongreyhounds.com/sports/mens-golf/schedule and
-- https://assumptiongreyhounds.com/sports/womens-golf/schedule.
-- The site showed no finish for the men at Jefferson, and no Spring 2027
-- tournaments for either team.
insert into schedule_tournaments
    (season_id, team, name, host, course_name, location, start_date, end_date,
     finish_position, field_size, team_to_par, recap_url, results_url)
select s.id, t.team, t.name, t.host, t.course_name, t.location, t.start_date::date, t.end_date::date,
       t.finish_position, t.field_size, t.team_to_par,
       'https://assumptiongreyhounds.com/news/2026/' || t.recap || '.aspx',
       'https://scoreboard.clippd.com/tournaments/' || t.results || '/scoring/team'
from seasons s
cross join (values
    ('men', 'Jefferson Rams Fall Invitational', 'Jefferson', 'Jeffersonville Golf Club', 'Norristown, Pa.',
     '2026-09-23', '2026-09-24', null::int, null::int, null::int, null, '244798'),
    ('men', 'Penmen Invitational', 'Southern New Hampshire', 'Concord Country Club', 'Concord, N.H.',
     '2026-09-29', '2026-09-29', 5, 8, 20, '9/29/mens-golf-placed-fifth-at-penmen-invitational', '247258'),
    ('men', 'Saint Anselm Fall Invite', 'Saint Anselm', 'Candia Woods Golf Links', 'Candia, N.H.',
     '2026-10-07', '2026-10-08', 1, 8, 9, '10/8/mens-golf-wins-saint-anselm-fall-invitational', '247442'),
    ('men', 'Post Eagles Fall Invitational', 'Post', 'Watertown Golf Club', 'Watertown, Conn.',
     '2026-10-12', '2026-10-13', 3, 9, 54, '10/13/mens-golf-placed-third-at-the-post-eagles-fall-invite', '245496'),
    ('men', 'Northeast 10 Championship', 'American International', 'Twin Hills Country Club', 'Longmeadow, Mass.',
     '2026-10-19', '2026-10-20', 4, 7, 53, '10/20/mens-golf-place-fourth-at-ne10-championships', '248266'),
    ('women', 'Jefferson Rams Fall Invitational', 'Jefferson', 'Jeffersonville Golf Club', 'Norristown, Pa.',
     '2026-09-23', '2026-09-24', 6, 8, 181, '9/24/womens-golf-opens-the-year-at-jefferson-rams-fall-invitational', '244797'),
    ('women', 'Hawks Invitational', 'Saint Anselm', 'Derryfield Country Club', 'Manchester, N.H.',
     '2026-10-07', '2026-10-08', 3, 3, 117, '10/8/womens-golf-takes-third-at-saint-anselm-fall-invite', '246177'),
    ('women', 'Northeast 10 Championship', 'Jefferson', 'Jeffersonville Golf Club', 'Norristown, Pa.',
     '2026-10-14', '2026-10-15', 5, 6, 127, '10/15/womens-golf-finish-fifth-at-the-2026-ne10-championship', '244743'),
    ('women', 'Holy Cross Invite', 'Holy Cross', 'Worcester Country Club', 'Worcester, Mass.',
     '2026-10-19', '2026-10-20', 11, 13, 192, '10/20/womens-golf-rounds-out-fall-semester-at-holy-cross-invite', '248724')
) as t (team, name, host, course_name, location, start_date, end_date,
        finish_position, field_size, team_to_par, recap, results)
where s.academic_year = '2026-27' and s.kind = 'fall'
on conflict (team, name, start_date) do nothing;

-- ===========================================================================
-- 5. Lineups filled from qualifier scores
-- ===========================================================================

do $$
begin
    if not exists (select 1 from information_schema.columns
                   where table_schema = 'public' and table_name = 'lineup_events' and column_name = 'coach_set') then
        -- Lineups made before this were all picked by hand, so they start as
        -- coach_set, with the cut line below the last player they have.
        alter table public.lineup_events
            add column qualifier_start date,
            add column qualifier_end date,
            add column qualifier_rounds int not null default 1 check (qualifier_rounds between 1 and 10),
            add column cut_line int not null default 5 check (cut_line between 5 and 8),
            add column coach_set boolean not null default true;
        update public.lineup_events l set cut_line = greatest(5, least(8, coalesce(
            (select max(slot) from public.lineup_entries e where e.lineup_event_id = l.id), 5)));
        alter table public.lineup_events alter column coach_set set default false;
    end if;
end $$;

-- Checked at the end of each statement, so players can swap slots.
alter table public.lineup_entries drop constraint if exists lineup_entries_lineup_event_id_slot_key;
alter table public.lineup_entries add constraint lineup_entries_lineup_event_id_slot_key
    unique (lineup_event_id, slot) deferrable initially immediate;

-- Saves a whole lineup in one step, so a failure can't leave it half changed.
-- Players who stay keep their row, because tournament rounds point at it.
create or replace function save_lineup(p_lineup uuid, p_players uuid[])
returns void
language plpgsql
set search_path = public
as $$
begin
    perform 1 from lineup_events where id = p_lineup for update;
    delete from lineup_entries where lineup_event_id = p_lineup and player_id <> all (p_players);
    update lineup_entries e set slot = o.slot
        from unnest(p_players) with ordinality as o(player_id, slot)
        where e.lineup_event_id = p_lineup and e.player_id = o.player_id;
    insert into lineup_entries (lineup_event_id, player_id, slot)
        select p_lineup, o.player_id, o.slot
        from unnest(p_players) with ordinality as o(player_id, slot)
        where not exists (
            select 1 from lineup_entries e where e.lineup_event_id = p_lineup and e.player_id = o.player_id
        );
    update lineup_events set coach_set = true where id = p_lineup;
end;
$$;
revoke execute on function save_lineup(uuid, uuid[]) from public, anon, authenticated;
grant execute on function save_lineup(uuid, uuid[]) to service_role;

-- ===========================================================================
-- 6. Player profiles, private notes, swing videos, athletic department link
-- ===========================================================================

-- Info and headshot shown on a player's profile.
create table if not exists player_profiles (
    player_id uuid primary key references players(id) on delete cascade,
    headshot_url text,
    class_year text,
    hometown text,
    high_school text,
    height text,
    bio_url text
);

-- Swing videos. The files live in the private "swing-videos" storage bucket.
create table if not exists player_videos (
    id uuid primary key,
    player_id uuid not null references players(id) on delete cascade,
    uploaded_by uuid not null references players(id) on delete cascade,
    storage_path text not null unique,
    description text,
    size_bytes bigint not null,
    status text not null default 'uploading' check (status in ('uploading', 'ready')),
    created_at timestamptz not null default now()
);
create index if not exists player_videos_player_idx on player_videos (player_id, created_at desc);

-- Notes back and forth between one player and the coach.
create table if not exists player_notes (
    id uuid primary key default gen_random_uuid(),
    player_id uuid not null references players(id) on delete cascade,
    author_id uuid not null references players(id) on delete cascade,
    video_id uuid references player_videos(id) on delete set null,
    body text not null,
    created_at timestamptz not null default now()
);
create index if not exists player_notes_player_idx on player_notes (player_id, created_at desc);

-- When each person last opened a player's notes and videos ("2 new").
create table if not exists player_inbox_reads (
    player_id uuid not null references players(id) on delete cascade,
    reader_id uuid not null references players(id) on delete cascade,
    read_at timestamptz not null,
    primary key (player_id, reader_id)
);

-- The one no-login, read-only athletic department link. No row = turned off.
create table if not exists athletics_link (
    id boolean primary key default true check (id),
    token text not null unique
);

-- Only the backend touches these: row rules on with no policies, and no
-- table permissions for browser logins as a second lock.
alter table player_profiles enable row level security;
alter table player_videos enable row level security;
alter table player_notes enable row level security;
alter table player_inbox_reads enable row level security;
alter table athletics_link enable row level security;
revoke all on player_profiles, player_videos, player_notes, player_inbox_reads, athletics_link
    from anon, authenticated;

-- Private bucket, videos only, 50 MB each (the Free plan's maximum). There
-- are no storage policies, so files open only through links the backend makes.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('swing-videos', 'swing-videos', false, 52428800, array['video/*'])
on conflict (id) do update
    set public = excluded.public,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

commit;

-- Make the API see the new tables straight away.
notify pgrst, 'reload schema';

-- Check: every row should say true in the "ready" column.
select item, ready from (
    select c.relname::text as item,
           (case when c.relkind = 'v'
                 then coalesce(c.reloptions && array['security_invoker=true', 'security_invoker=on'], false)
                 else c.relrowsecurity end)
           and not has_table_privilege('anon', c.oid, 'insert, update, delete')
           and not has_table_privilege('authenticated', c.oid, 'insert, update, delete') as ready
    from unnest(array[
        'courses', 'holes', 'tournaments', 'rounds', 'hole_scores', 'combine_sessions', 'rounds_admin_view',
        'drills', 'drill_results', 'drill_assignments', 'seasons', 'schedule_tournaments', 'calendar_events',
        'player_profiles', 'player_videos', 'player_notes', 'player_inbox_reads', 'athletics_link'
    ]) t(name)
    join pg_class c on c.oid = to_regclass('public.' || t.name)
    union all
    select 'column ' || t.tab || '.' || t.col,
           exists (select 1 from information_schema.columns
                   where table_schema = 'public' and table_name = t.tab and column_name = t.col)
    from (values ('events', 'public_slug'), ('events', 'result_summary'), ('drills', 'problem'),
                 ('lineup_events', 'cut_line'), ('lineup_events', 'schedule_tournament_id')) t(tab, col)
    union all
    select 'swing video storage', exists (select 1 from storage.buckets where id = 'swing-videos' and not public)
) checks
order by ready, item;
