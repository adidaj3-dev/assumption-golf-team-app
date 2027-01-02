-- Golf Team App — Phase 1 schema
-- Run this in the Supabase SQL editor (or psql) to set up your database.
-- This file reflects the actual live setup, including fixes made after the
-- initial rollout (the is_coach() helper and the player self-signup policy
-- below) — if you ever need to rebuild the database from scratch, this is
-- the single source of truth.

-- Players (extends Supabase auth.users with team-specific info)
create table players (
    id uuid primary key references auth.users(id) on delete cascade,
    full_name text not null,
    role text not null default 'player' check (role in ('player', 'captain', 'coach')),
    created_at timestamptz default now()
);

-- Courses
create table courses (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    created_by uuid references players(id),
    created_at timestamptz default now()
);

-- Holes (par + handicap per hole, per course)
create table holes (
    id uuid primary key default gen_random_uuid(),
    course_id uuid not null references courses(id) on delete cascade,
    hole_number int not null check (hole_number between 1 and 18),
    par int not null check (par between 3 and 5),
    handicap int not null check (handicap between 1 and 18),
    yardage int,
    tee_box text,
    unique (course_id, hole_number)
);

-- Tournaments (a round of play tied to a public leaderboard link)
create table tournaments (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    course_id uuid not null references courses(id),
    slug text not null unique,          -- used in the public URL, e.g. fall-invite-2026
    is_active boolean default true,
    created_by uuid references players(id),
    created_at timestamptz default now()
);

-- Rounds (one player's round, tournament OR practice)
create table rounds (
    id uuid primary key default gen_random_uuid(),
    player_id uuid not null references players(id),
    course_id uuid not null references courses(id),
    tournament_id uuid references tournaments(id),  -- null = practice round
    started_at timestamptz default now(),
    completed_at timestamptz,
    total_putts int
);

-- Hole-by-hole scores for a round
create table hole_scores (
    id uuid primary key default gen_random_uuid(),
    round_id uuid not null references rounds(id) on delete cascade,
    hole_id uuid not null references holes(id),
    strokes int not null,
    putts int,
    fairway_hit boolean,      -- null for par 3s where it doesn't apply
    gir boolean,
    created_at timestamptz default now(),
    unique (round_id, hole_id)
);

-- Enable real-time on the tables the leaderboard/dashboard need to watch live
alter publication supabase_realtime add table rounds;
alter publication supabase_realtime add table hole_scores;

-- Row Level Security: players read their own rounds/scores, coaches read
-- everything, and only the backend (service role) writes them.
alter table courses enable row level security;
alter table holes enable row level security;
alter table tournaments enable row level security;
alter table rounds enable row level security;
alter table hole_scores enable row level security;
alter table players enable row level security;

-- Helper function used by the "coach can read everything" policies below.
-- This runs with elevated privileges (security definer) specifically so it
-- can check a player's role WITHOUT re-triggering the policy that's calling
-- it — checking players.role directly inside a policy ON the players table
-- causes infinite recursion in Postgres, which this function avoids.
create or replace function is_coach()
returns boolean
language sql
security definer
set search_path = public
as $$
  select exists (select 1 from players where id = auth.uid() and role = 'coach');
$$;

create policy "players read own row" on players
    for select using (auth.uid() = id);

create policy "coaches read all players" on players
    for select using (is_coach());

-- Lets a newly signed-up user create their OWN player row (id must match
-- their own auth id), and only ever as role='player' — this is what makes
-- the app's signup form work. Without it, sign-ups succeed in Supabase Auth
-- but silently fail to get a matching players row.
create policy "users can create own player row" on players
    for insert with check (auth.uid() = id and role = 'player');

-- Read-only on purpose. Who may write a score (the marker rule on qualifier
-- cards, signing, coach corrections) is enforced in backend/main.py, so a
-- write policy here would let a player skip those rules by calling Supabase
-- directly with their own login.
create policy "players read own rounds" on rounds
    for select using (auth.uid() = player_id);

create policy "coaches read all rounds" on rounds
    for select using (is_coach());

create policy "players read own hole_scores" on hole_scores
    for select using (exists (select 1 from rounds r where r.id = round_id and r.player_id = auth.uid()));

create policy "coaches read all hole_scores" on hole_scores
    for select using (is_coach());

-- Public (anonymous) read access to a tournament's data, via the tournament's own tables — 
-- handled in the API layer (Phase 1 backend) rather than direct table access, so anonymous
-- visitors never touch the players/rounds tables directly.

-- Practice combines (driver, putting, etc.) — combine_type + attempts are
-- validated against the COMBINE_DEFINITIONS dict in the backend, not here.
create table combine_sessions (
    id uuid primary key default gen_random_uuid(),
    player_id uuid not null references players(id),
    combine_type text not null,
    attempts jsonb not null,       -- ordered array of result codes, e.g. ["fairway","near",...]
    total_points int not null,
    completed_at timestamptz default now()
);

alter table combine_sessions enable row level security;

-- Read-only for the same reason as rounds: the backend works out the points.
create policy "players read own combine_sessions" on combine_sessions
    for select using (auth.uid() = player_id);

create policy "coaches read all combine_sessions" on combine_sessions
    for select using (is_coach());

-- Men's/Women's team split, for the Individual Standings tab. Set at
-- signup for new players; existing players need this set manually once
-- (Table Editor → players → team column) since it didn't exist before.
alter table players add column team text check (team in ('men', 'women'));

-- What kind of round this is. 'team' rounds are the only ones that count
-- toward season scoring average / standings — and only once COMPLETE (9 or
-- 18 holes, checked in the backend against the course's actual hole count).
-- 'tournament' is stored but not yet wired up to real functionality.
alter table rounds add column round_type text not null default 'individual'
    check (round_type in ('team', 'individual', 'qualifier', 'tournament'));

-- Captain role, added on top of player/coach.
alter table players drop constraint players_role_check;
alter table players add constraint players_role_check
    check (role in ('player', 'captain', 'coach'));

-- Tournament formats system (Phase 1: event setup + team/pairing generator).
-- Actual play/scoring for each format comes in later phases — this is just
-- the event shell and its team assignments.
create table events (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    event_date date,
    course_id uuid references courses(id),
    format_type text not null check (format_type in (
        'stroke_individual', 'stroke_team', 'best_ball', 'scramble_2', 'scramble_4',
        'alt_shot', 'shamble', 'chapman', 'skins', 'stableford',
        'greyhound_cup', 'wolf', 'match_play'
    )),
    num_holes int not null default 18 check (num_holes in (6, 9, 18, 36)),
    status text not null default 'setup' check (status in ('setup', 'active', 'completed')),
    created_by uuid references players(id),
    created_at timestamptz default now()
);

create table event_teams (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null references events(id) on delete cascade,
    team_name text not null
);

create table event_team_members (
    id uuid primary key default gen_random_uuid(),
    event_team_id uuid not null references event_teams(id) on delete cascade,
    player_id uuid not null references players(id)
);

alter table events enable row level security;
alter table event_teams enable row level security;
alter table event_team_members enable row level security;

-- Everyone on the team can see events and team assignments (same
-- transparency model as everything else); only the backend (service role,
-- gated in Python to coach/captain) ever writes them.
create policy "anyone signed in reads events" on events
    for select using (auth.role() = 'authenticated');
create policy "anyone signed in reads event_teams" on event_teams
    for select using (auth.role() = 'authenticated');
create policy "anyone signed in reads event_team_members" on event_team_members
    for select using (auth.role() = 'authenticated');

-- Phase 2: tie a round to a tournament event so stroke play (individual and
-- team) can compute a live leaderboard from the same per-player round data
-- every other round type already uses.
alter table rounds add column event_id uuid references events(id);

-- Family link: the public, no-login leaderboard for one event. Null means
-- the event is private; the backend fills this in when a coach or captain
-- turns the link on, and clears it when they turn it off.
alter table events add column if not exists public_slug text unique;

-- Phase 4: team-ball formats (scramble, alt shot) — one shared scorecard
-- per team, resumable by any teammate.
alter table rounds add column event_team_id uuid references event_teams(id);

-- Phase 5+: Wolf needs one decision recorded per hole (who's the wolf, did
-- they pick a partner or go it alone) — everything else (strokes) reuses
-- the normal individual round entry.
create table wolf_hole_decisions (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null references events(id) on delete cascade,
    event_team_id uuid not null references event_teams(id) on delete cascade,
    hole_number int not null,
    wolf_player_id uuid not null references players(id),
    partner_player_id uuid references players(id),
    created_at timestamptz default now(),
    unique (event_id, event_team_id, hole_number)
);

alter table wolf_hole_decisions enable row level security;
create policy "anyone signed in reads wolf_hole_decisions" on wolf_hole_decisions
    for select using (auth.role() = 'authenticated');

-- Admin convenience view — Browse this in Supabase's Table Editor instead
-- of the raw `rounds` table, so you see player names and readable status
-- instead of UUIDs. Deleting a row here (Table Editor supports deleting
-- from this view) cascades to remove that round's hole_scores too, via
-- the INSTEAD OF DELETE trigger below — this is the quickest way to clear
-- out a dormant/mistaken round straight from Supabase.
--
-- security_invoker makes the view follow the row rules of whoever is asking.
-- Without it the view would show every player's rounds to anyone with the
-- public key. The Table Editor connects as postgres, so it still sees it all.
create or replace view rounds_admin_view with (security_invoker = true) as
select
    p.full_name as player_name,
    case
        when r.completed_at is not null then 'Complete'
        else 'Incomplete'
    end as status,
    r.round_type,
    c.name as course_name,
    (select count(*) from hole_scores hs where hs.round_id = r.id) as holes_entered,
    r.started_at,
    r.completed_at,
    r.id as round_id,
    r.player_id,
    r.course_id,
    r.event_id,
    r.event_team_id
from rounds r
join players p on p.id = r.player_id
left join courses c on c.id = r.course_id
order by r.started_at desc;

-- Makes rounds_admin_view deletable from Supabase's Table Editor: a plain
-- view can't be deleted from directly (it joins 3 tables), so this trigger
-- intercepts a DELETE on the view and removes the round's hole_scores
-- first, then the round itself.
create or replace function delete_round_via_admin_view()
returns trigger as $$
begin
    delete from hole_scores where round_id = old.round_id;
    delete from rounds where id = old.round_id;
    return old;
end;
$$ language plpgsql;

drop trigger if exists rounds_admin_view_delete on rounds_admin_view;
create trigger rounds_admin_view_delete
    instead of delete on rounds_admin_view
    for each row
    execute function delete_round_via_admin_view();

-- Qualifier scorecard marking: for a Qualifier round, a groupmate can enter
-- the official strokes on your behalf (real-tournament style) while you
-- separately log your own putts/fairway/GIR for the same round. marked_by
-- is who's entering strokes when that's someone other than the round's own
-- player; null for every normal (non-marked) round.
alter table rounds add column marked_by uuid references players(id);

-- 4 tee-time groups the coach sets before a qualifier. Re-set wholesale
-- each time (the backend deletes and re-inserts all 4 on save) rather than
-- keeping event-by-event history — see PUT /qualifier/groups.
create table qualifier_groups (
    id uuid primary key default gen_random_uuid(),
    group_number int not null check (group_number between 1 and 4),
    tee_time text,
    unique (group_number)
);

-- A player can only be in one group at a time.
create table qualifier_group_members (
    id uuid primary key default gen_random_uuid(),
    qualifier_group_id uuid not null references qualifier_groups(id) on delete cascade,
    player_id uuid not null references players(id) on delete cascade,
    unique (player_id)
);

alter table qualifier_groups enable row level security;
alter table qualifier_group_members enable row level security;

-- Everyone can read the groups (so a player can see their own tee time and
-- groupmates); only the backend (service role, gated to coach in Python)
-- ever writes them.
create policy "anyone signed in reads qualifier_groups" on qualifier_groups
    for select using (auth.role() = 'authenticated');
create policy "anyone signed in reads qualifier_group_members" on qualifier_group_members
    for select using (auth.role() = 'authenticated');

-- Quick/summary round entry: a round entered as a single total (course
-- name + par typed directly, no hole-by-hole breakdown) instead of going
-- through the Course/holes system. course_id stays null for these.
alter table rounds alter column course_id drop not null;

-- Manual "count this toward the qualifying scoring average" override.
-- round_type = 'qualifier' always counts regardless of this flag; this
-- flag additionally lets the coach designate ANY round (team, individual,
-- or tournament) as counting toward qualifying, by coaching judgment.
alter table rounds add column is_qualifying boolean not null default false;

-- When summary_strokes is set, this round has NO hole_scores rows at all —
-- every stats/standings calculation falls back to these totals for it.
alter table rounds add column summary_course_name text;
alter table rounds add column summary_par int;
alter table rounds add column summary_strokes int;
alter table rounds add column summary_putts int;
alter table rounds add column summary_fairways_hit int;
alter table rounds add column summary_fairways_total int;
alter table rounds add column summary_gir_hit int;
alter table rounds add column summary_gir_total int;

-- Lineups: one per team per tournament. How they get filled is described
-- further down, where the qualifier columns are added.
create table lineup_events (
    id uuid primary key default gen_random_uuid(),
    team text not null check (team in ('men', 'women')),
    name text not null,
    course_name text,
    course_par int,
    created_by uuid references players(id),
    created_at timestamptz default now()
);

create table lineup_entries (
    id uuid primary key default gen_random_uuid(),
    lineup_event_id uuid not null references lineup_events(id) on delete cascade,
    player_id uuid not null references players(id) on delete cascade,
    slot int not null check (slot between 1 and 10),
    unique (lineup_event_id, slot),
    unique (lineup_event_id, player_id)
);

-- Ties a tournament round (quick-entry, up to 3 per lineup entry) back to
-- the lineup slot it was scored for, so tournament averages can be computed.
alter table rounds add column lineup_entry_id uuid references lineup_entries(id);

alter table lineup_events enable row level security;
alter table lineup_entries enable row level security;

create policy "anyone signed in reads lineup_events" on lineup_events
    for select using (auth.role() = 'authenticated');
create policy "anyone signed in reads lineup_entries" on lineup_entries
    for select using (auth.role() = 'authenticated');

-- Qualifier scoring v2: each player keeps the next player's official score
-- (rounds.marked_by = the marker) AND their own separate copy. Nobody logs
-- stats on a qualifier. A card completes only after both its marker and its
-- player sign it, and only if the two copies match hole for hole.
create table round_own_scores (
    round_id uuid not null references rounds(id) on delete cascade,
    hole_id uuid not null references holes(id) on delete cascade,
    strokes int not null check (strokes between 1 and 20),
    primary key (round_id, hole_id)
);
alter table round_own_scores enable row level security;
create policy "anyone signed in reads round_own_scores" on round_own_scores
    for select using (auth.role() = 'authenticated');

alter table rounds add column marker_signed_at timestamptz;
alter table rounds add column player_signed_at timestamptz;

-- At most one open marked qualifier card per player, so two groupmates
-- starting at the same instant can't create duplicate cards.
create unique index one_open_marked_qualifier_card
    on rounds (player_id)
    where round_type = 'qualifier' and marked_by is not null and completed_at is null;

-- Course database: courses imported from the national course service.
-- Each row stays "one course + one tee box"; these columns record where it
-- came from so it's never imported twice.
alter table courses
    add column external_id text,
    add column tee_name text,
    add column gender text,
    add column club_name text,
    add column city text,
    add column state text,
    add column country text,
    add column course_rating numeric,
    add column slope_rating int;
create unique index courses_external_tee_key
    on courses (external_id, tee_name, gender) where external_id is not null;

-- A few real holes are par 6.
alter table holes drop constraint holes_par_check;
alter table holes add constraint holes_par_check check (par between 3 and 6);

-- Drill library: drills with your own notes/videos, results players log,
-- and assignments from the coach (to one player or a whole team).
create table drills (
    id uuid primary key default gen_random_uuid(),
    title text not null,
    category text not null,
    level text not null,
    problem text,                            -- the specific fault or weakness the drill is for
    goal text,
    setup text,
    equipment text,
    instructions text not null,
    scoring text,
    targets text,
    coach_notes text,
    duration_minutes int,
    video_url text,
    metric_label text,                       -- what a result means, e.g. "Putts made out of 10"; null = nothing to log
    higher_is_better boolean not null default true,
    is_test boolean not null default false,  -- a scored test (shows a team leaderboard)
    published boolean not null default true,
    created_by uuid references players(id),
    created_at timestamptz default now()
);
create unique index drills_title_key on drills (lower(title));

create table drill_results (
    id uuid primary key default gen_random_uuid(),
    drill_id uuid not null references drills(id) on delete cascade,
    player_id uuid not null references players(id) on delete cascade,
    value numeric not null,
    notes text,
    logged_by uuid references players(id),
    created_at timestamptz default now()
);
create index drill_results_drill_idx on drill_results (drill_id, player_id);

create table drill_assignments (
    id uuid primary key default gen_random_uuid(),
    drill_id uuid not null references drills(id) on delete cascade,
    player_id uuid references players(id) on delete cascade,
    team text check (team in ('men', 'women', 'all')),
    due_date date,
    note text,
    assigned_by uuid references players(id),
    created_at timestamptz default now(),
    check ((player_id is not null) <> (team is not null))   -- exactly one target
);

-- Only the backend uses these tables, so browser logins get no access.
revoke all on drills, drill_results, drill_assignments from anon, authenticated;
alter table drills enable row level security;
alter table drill_results enable row level security;
alter table drill_assignments enable row level security;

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

-- Ties a tournament score to the tournament on the season schedule, and says
-- which round it was. The unique index is what stops a round counting twice.
alter table rounds add column if not exists schedule_tournament_id uuid
    references schedule_tournaments(id) on delete cascade;
alter table rounds add column if not exists tournament_round int check (tournament_round between 1 and 4);
create unique index if not exists rounds_tournament_score_key
    on rounds (schedule_tournament_id, player_id, tournament_round);

-- When the athletics site was last checked for this tournament's scores,
-- anything there the coach should look at, and whether the coach has saved
-- the scores themselves (after which they're never filled in again).
alter table schedule_tournaments add column if not exists scores_checked_at timestamptz;
alter table schedule_tournaments add column if not exists scores_note text;
alter table schedule_tournaments add column if not exists scores_by_coach boolean not null default false;

-- Lineups filled from qualifier scores. The qualifier columns say which
-- rounds count; cut_line is how many players travel (slots 1-5 start, the rest
-- are individuals). While coach_set is false the backend works the lineup out
-- from the scores and lineup_entries stays empty.
alter table lineup_events
    add column qualifier_start date,
    add column qualifier_end date,
    add column qualifier_rounds int not null default 1 check (qualifier_rounds between 1 and 10),
    add column cut_line int not null default 5 check (cut_line between 5 and 8),
    add column coach_set boolean not null default false;

-- Checked at the end of each statement, so players can swap slots.
alter table lineup_entries drop constraint lineup_entries_lineup_event_id_slot_key;
alter table lineup_entries add constraint lineup_entries_lineup_event_id_slot_key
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

-- Second lock behind the row rules: take away table permissions the browser
-- never needs, so one mistaken policy can't reopen writes. The backend
-- (service role) and the Table Editor (postgres) are not affected.
revoke all on courses, holes, tournaments, rounds_admin_view from anon, authenticated;
revoke insert, update, delete, truncate on rounds, hole_scores, combine_sessions from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Player profiles, private notes, swing videos, athletic department link
-- ---------------------------------------------------------------------------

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

-- ---------------------------------------------------------------------------
-- Winter / Sim: bay schedule, weekly combines, weekly tournaments
-- ---------------------------------------------------------------------------

-- The coach's winter settings (one row).
create table if not exists sim_settings (
    id boolean primary key default true check (id),
    men_strokes numeric(3,1) not null default 4 check (men_strokes between -5 and 15),    -- added to a sim score
    women_strokes numeric(3,1) not null default 2 check (women_strokes between -5 and 15),
    strokes_locked boolean not null default false,
    booking_open_through date,               -- last day anyone can book the bay; null = coach only
    conditions text                          -- pins, wind, green speed and gimmes for rounds that count
);

-- Who has the one sim bay, and when. The exclusion rule makes it impossible
-- for two bookings to overlap, even if two people tap Book at once.
create table if not exists bay_bookings (
    id uuid primary key default gen_random_uuid(),
    starts_at timestamptz not null,
    ends_at timestamptz not null,
    title text,
    team text check (team in ('men', 'women', 'all')),   -- set when a whole team has the bay
    player_ids uuid[] not null default '{}',
    notes text,
    set_by_coach boolean not null default false,
    booked_by uuid references players(id) on delete set null,
    guest_name text,                         -- an administrator who booked from the athletic department link
    guest_key text,                          -- lets that same phone or computer cancel it
    series_id uuid,                          -- shared by bookings created together as a weekly repeat
    created_at timestamptz not null default now(),
    check (ends_at > starts_at),
    constraint bay_bookings_no_overlap exclude using gist (tstzrange(starts_at, ends_at) with &&)
);

-- The combines each team has to do in a week. week_start is a Monday.
create table if not exists sim_combines (
    id uuid primary key default gen_random_uuid(),
    team text not null check (team in ('men', 'women')),
    week_start date not null check (extract(isodow from week_start) = 1),
    combine_type text not null,
    unique (team, week_start, combine_type)
);

-- Weekly sim tournaments. Men and women play the same one from their own tees.
create table if not exists sim_tournaments (
    id uuid primary key default gen_random_uuid(),
    season_id uuid not null references seasons(id),
    name text not null,
    course_name text not null,
    start_date date not null,
    end_date date not null,
    num_rounds int not null default 1 check (num_rounds between 1 and 4),
    men_par int not null check (men_par between 54 and 80),
    women_par int not null check (women_par between 54 and 80),
    men_rating numeric(4,1),
    women_rating numeric(4,1),
    notes text,
    created_at timestamptz not null default now(),
    check (end_date >= start_date)
);
create index if not exists sim_tournaments_season_idx on sim_tournaments (season_id, start_date);

-- Sim scores, exactly as GSPro showed them. They live apart from `rounds` so
-- they can never mix into fall or spring stats. The outdoor score is worked
-- out when shown, so changing the strokes added updates every round.
create table if not exists sim_rounds (
    id uuid primary key default gen_random_uuid(),
    sim_tournament_id uuid not null references sim_tournaments(id) on delete cascade,
    player_id uuid not null references players(id) on delete cascade,
    round_number int not null default 1 check (round_number between 1 and 4),
    strokes int not null check (strokes between 45 and 180),
    fairways_hit int check (fairways_hit between 0 and fairways_total),
    fairways_total int check (fairways_total between 1 and 18),
    greens_hit int check (greens_hit between 0 and 18),
    entered_by uuid references players(id) on delete set null,
    created_at timestamptz not null default now(),
    unique (sim_tournament_id, player_id, round_number)
);
create index if not exists sim_rounds_player_idx on sim_rounds (player_id);

-- Optional. Lets the fall check compare against course rating instead of par.
alter table schedule_tournaments add column if not exists course_rating numeric(4,1);

-- Only the backend touches these, so browser logins get no access.
alter table sim_settings enable row level security;
alter table bay_bookings enable row level security;
alter table sim_combines enable row level security;
alter table sim_tournaments enable row level security;
alter table sim_rounds enable row level security;
revoke all on sim_settings, bay_bookings, sim_combines, sim_tournaments, sim_rounds from anon, authenticated;
grant all on sim_settings, bay_bookings, sim_combines, sim_tournaments, sim_rounds to service_role;

insert into sim_settings (id) values (true) on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Fundraiser: a public page, and the coach's private donor books
--
-- One row in `campaigns` is one fundraiser with its own page, so the next one
-- (a clinic, an auction, apparel) is a new row, not new code. Donor names and
-- individual amounts live only in `donations` and `pledges`, which nothing but
-- the backend can read, and backend/fundraiser.py never puts on the page.
-- ---------------------------------------------------------------------------

create table if not exists campaigns (
    id uuid primary key default gen_random_uuid(),
    slug text not null unique check (slug ~ '^[a-z0-9-]+$'),   -- the page is /give/<slug>
    title text not null,            -- the name everywhere on the page. The address never uses it
    tagline text,                   -- the line right under the title
    mottos text,                    -- the lines at the very top, one per line
    status text not null default 'draft' check (status in ('draft', 'live', 'closed')),
    preview_key text not null default replace(gen_random_uuid()::text, '-', ''),  -- opens a draft page
    ask_levels int[] not null default '{22,122,222}',
    deadline date,
    giving_url text,                -- Assumption's official giving page. Nothing else ever takes money
    giving_param text,              -- if that page accepts one, e.g. "designation": carries the player's name
    approved_by_athletics boolean not null default false,
    birdie_challenge boolean not null default true,
    sponsor_email text,
    story text,
    sponsor_levels text,            -- one per line: name | amount | what they get
    sponsors text,                  -- the ones who signed on, to thank on the page. One per line, as are these three:
    results text,
    schedule text,
    funds text,
    created_at timestamptz not null default now()
);

-- Everyone on the page, in the coach's order. Separate from `players`, because
-- some people on the page have no app account. player_id links the ones who do.
create table if not exists campaign_people (
    id uuid primary key default gen_random_uuid(),
    campaign_id uuid not null references campaigns(id) on delete cascade,
    player_id uuid references players(id) on delete set null,
    slug text not null check (slug ~ '^[a-z0-9-]+$'),
    name text not null,
    kind text not null default 'player' check (kind in ('coach', 'player')),
    team text check (team in ('men', 'women')),
    title text,                     -- "Men's captain", "Women's head coach"
    class_year text,
    hometown text,
    bio text,
    headshot_url text,
    video_url text,
    goal numeric(10,2) check (goal > 0),    -- blank = no goal bar
    position int not null default 999,
    hidden boolean not null default false,
    created_at timestamptz not null default now(),
    unique (campaign_id, slug)
);

-- Money that reached Assumption. No person means it was given to the team.
create table if not exists donations (
    id uuid primary key default gen_random_uuid(),
    campaign_id uuid not null references campaigns(id) on delete cascade,
    person_id uuid references campaign_people(id) on delete restrict,
    amount numeric(10,2) not null check (amount > 0),
    donated_on date not null default current_date,
    donor_name text,
    notes text,
    source text not null default 'coach',   -- 'coach' = typed in; an import would use its own name
    external_id text,                       -- the gift's number in that import, so it can't count twice
    is_sample boolean not null default false,
    created_at timestamptz not null default now(),
    unique (campaign_id, source, external_id)
);
create index if not exists donations_campaign_idx on donations (campaign_id);

-- Promises. What is owed is worked out from the birdies when shown. A pledge
-- counts as money raised only once paid, at the amount that was paid.
create table if not exists pledges (
    id uuid primary key default gen_random_uuid(),
    campaign_id uuid not null references campaigns(id) on delete cascade,
    person_id uuid references campaign_people(id) on delete restrict,
    kind text not null check (kind in ('per_birdie', 'flat', 'team')),  -- team = every player's birdies
    per_birdie numeric(10,2) check (per_birdie > 0),
    cap numeric(10,2) check (cap > 0),
    flat_amount numeric(10,2) check (flat_amount > 0),
    donor_name text not null,
    contact text,
    pledged_on date not null default current_date,
    thanked boolean not null default false,
    paid_on date,
    amount_paid numeric(10,2) check (amount_paid > 0),
    notes text,
    is_sample boolean not null default false,
    created_at timestamptz not null default now(),
    check ((kind = 'flat') = (flat_amount is not null)),
    check ((kind = 'flat') = (per_birdie is null)),
    check (kind <> 'per_birdie' or person_id is not null),
    check (kind <> 'team' or person_id is null),
    check ((paid_on is null) = (amount_paid is null))
);
create index if not exists pledges_campaign_idx on pledges (campaign_id);

-- One player's birdies and eagles in one tournament.
create table if not exists birdie_events (
    id uuid primary key default gen_random_uuid(),
    campaign_id uuid not null references campaigns(id) on delete cascade,
    person_id uuid not null references campaign_people(id) on delete cascade,
    tournament text not null,
    played_on date not null,
    birdies int not null default 0 check (birdies between 0 and 72),
    eagles int not null default 0 check (eagles between 0 and 36),
    is_sample boolean not null default false,
    unique (campaign_id, person_id, tournament, played_on)
);

-- Only the backend touches these, so browser logins get no access.
alter table campaigns enable row level security;
alter table campaign_people enable row level security;
alter table donations enable row level security;
alter table pledges enable row level security;
alter table birdie_events enable row level security;
revoke all on campaigns, campaign_people, donations, pledges, birdie_events from anon, authenticated;
grant all on campaigns, campaign_people, donations, pledges, birdie_events to service_role;

-- Photos the coach uploads for the page. Public, because the page is.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fundraiser-photos', 'fundraiser-photos', true, 2097152, array['image/jpeg'])
on conflict (id) do update
    set public = excluded.public,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;


-- ---------------------------------------------------------------------------
-- Recruiting: prospects, their emails, and the replies waiting for the coach
--
-- These rows are about high school students, so nothing but the backend can
-- read them, and backend/recruiting.py answers only the coach.
-- ---------------------------------------------------------------------------

-- One row. The rules live here and not in the code, because the code is public.
create table if not exists recruiting_settings (
    id int primary key default 1 check (id = 1),
    paused boolean not null default false,
    criteria jsonb,                 -- null until the coach saves some: placeholders are used
    guidance text,                  -- what the coach wants replies to say, in their own words
    signature text,
    mail_cursor text,               -- where the last Outlook check stopped
    checked_at timestamptz,
    check_error text
);
insert into recruiting_settings (id) values (1) on conflict do nothing;

create table if not exists recruits (
    id uuid primary key default gen_random_uuid(),
    team text check (team in ('men', 'women')),
    full_name text not null,
    email text,
    phone text,
    grad_year int check (grad_year between 2000 and 2100),
    hometown text,
    high_school text,
    current_college text,           -- set for a transfer: NCAA transfer rules apply first
    gpa numeric(5,2),
    gpa_scale numeric(5,2),
    test_scores text,
    intended_major text,
    scoring_average numeric(5,2),
    handicap numeric(4,1),          -- a plus handicap is negative: +2 is -2
    rankings jsonb not null default '[]',
    results jsonb not null default '[]',
    links jsonb not null default '[]',
    summary text,
    checks jsonb not null default '[]',     -- what the online check found
    checked_at timestamptz,
    fit text not null default 'unknown' check (fit in ('meets', 'close', 'below', 'unknown')),
    fit_reasons jsonb not null default '[]',
    review_reasons jsonb not null default '[]',     -- not empty = the coach should look
    stage text not null default 'new'
        check (stage in ('new', 'watching', 'contacted', 'visit', 'offered', 'committed', 'closed')),
    coach_notes text,
    coach_set text[] not null default '{}',         -- facts the coach typed, which an email never overwrites
    is_sample boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index if not exists recruits_email_idx on recruits (email);

create table if not exists recruit_messages (
    id uuid primary key default gen_random_uuid(),
    recruit_id uuid references recruits(id) on delete cascade,
    direction text not null check (direction in ('in', 'out')),
    outlook_id text unique,         -- so the same email is never read twice
    conversation_id text,
    from_name text,
    from_email text,
    reply_to text,                  -- where a reply goes
    subject text,
    body text,                      -- emptied when the email turns out not to be recruiting
    attachments jsonb not null default '[]',        -- names only. The files stay in Outlook
    sent_at timestamptz not null default now(),
    status text not null default 'new' check (status in ('new', 'reading', 'done', 'ignored', 'failed')),
    status_at timestamptz not null default now(),
    attempts int not null default 0,
    error text,
    is_sample boolean not null default false
);
create index if not exists recruit_messages_recruit_idx on recruit_messages (recruit_id);
create index if not exists recruit_messages_status_idx on recruit_messages (status);

-- A reply is only ever sent from 'waiting', by the coach pressing Send.
create table if not exists recruit_drafts (
    id uuid primary key default gen_random_uuid(),
    recruit_id uuid not null references recruits(id) on delete cascade,
    message_id uuid not null references recruit_messages(id) on delete cascade,
    body text not null,
    warnings jsonb not null default '[]',
    status text not null default 'waiting' check (status in ('waiting', 'sending', 'sent', 'discarded', 'unsure')),
    approved_by uuid references players(id) on delete set null,
    approved_at timestamptz,
    is_sample boolean not null default false,
    created_at timestamptz not null default now()
);
-- One open reply per recruit, so two can't both go out.
create unique index if not exists recruit_drafts_one_open on recruit_drafts (recruit_id)
    where status in ('waiting', 'sending', 'unsure');

alter table recruiting_settings enable row level security;
alter table recruits enable row level security;
alter table recruit_messages enable row level security;
alter table recruit_drafts enable row level security;
revoke all on recruiting_settings, recruits, recruit_messages, recruit_drafts from anon, authenticated;
grant all on recruiting_settings, recruits, recruit_messages, recruit_drafts to service_role;

-- ---------------------------------------------------------------------------
-- What every AI call cost, so all of them together stop at one monthly limit
-- (backend/ai.py). Only the kind of work is kept here, never what was said.
-- ---------------------------------------------------------------------------
create table if not exists ai_usage (
    id bigint generated always as identity primary key,
    created_at timestamptz not null default now(),
    job text not null,              -- such as read_email
    model text not null,
    tokens_in int not null default 0,
    tokens_out int not null default 0,
    searches int not null default 0,
    cost numeric(12,6) not null check (cost >= 0)       -- dollars
);
create index if not exists ai_usage_created_idx on ai_usage (created_at);

alter table ai_usage enable row level security;
revoke all on ai_usage from anon, authenticated;
grant all on ai_usage to service_role;

-- Answered emails are moved out of the way in Outlook
alter table recruit_messages add column if not exists filing text check (filing in ('waiting', 'done'));
create index if not exists recruit_messages_filing_idx on recruit_messages (filing) where filing = 'waiting';
alter table recruiting_settings add column if not exists filing_error text;

-- How the recruit compared with the rules when the reply was written
alter table recruit_drafts add column if not exists fit text check (fit in ('meets', 'close', 'below', 'unknown'));


-- ---------------------------------------------------------------------------
-- Assistant coach: prospects, aid, budget and reports
--
-- Everything here is private to the coach (high school students, aid amounts),
-- so nothing but the backend can read it, and it answers only the coach.
-- ---------------------------------------------------------------------------

-- One row. Real numbers live here and not in the code, because the code is public.
create table if not exists coach_settings (
    id int primary key default 1 check (id = 1),
    settings jsonb not null default '{}'
);
insert into coach_settings (id) values (1) on conflict do nothing;

-- Players the coach is looking for. People who emailed are in `recruits`.
create table if not exists prospects (
    id uuid primary key default gen_random_uuid(),
    team text not null check (team in ('men', 'women')),
    kind text not null default 'junior' check (kind in ('junior', 'transfer', 'watch')),    -- watch = at a college, not in the portal
    full_name text not null,
    grad_year int check (grad_year between 2000 and 2100),      -- high school class
    start_year int check (start_year between 2000 and 2100),    -- fall they would join, when it isn't the grad year
    hometown text,
    school text,
    link text,
    gpa numeric(4,2) check (gpa between 0 and 5),
    scoring_average numeric(5,2),       -- typed or imported, used until there are results
    status text not null default 'new' check (status in ('new', 'yes', 'maybe', 'no')),
    notes text,
    need_aid numeric(10,2),             -- the family's own estimate for one year
    athletic_aid numeric(10,2),         -- what the coach is thinking of, for one year
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists prospect_results (
    id uuid primary key default gen_random_uuid(),
    prospect_id uuid not null references prospects(id) on delete cascade,
    event text not null,
    played_on date not null,
    scores int[] not null,
    course_par int not null check (course_par between 54 and 80),
    finish text,
    source text not null default 'typed',
    unique (prospect_id, event, played_on)
);

-- A copy of each list, so a climb shows up. One row per player, list and day.
create table if not exists prospect_rankings (
    id uuid primary key default gen_random_uuid(),
    prospect_id uuid not null references prospects(id) on delete cascade,
    source text not null,
    as_of date not null,
    rank int not null check (rank > 0),
    unique (prospect_id, source, as_of)
);

-- Every yes, maybe and no, with what was known that day. This is what it learns from.
create table if not exists prospect_decisions (
    id uuid primary key default gen_random_uuid(),
    prospect_id uuid references prospects(id) on delete cascade,
    team text not null,
    status text not null,
    reasons text[] not null default '{}',
    note text,
    known jsonb not null default '{}',
    created_at timestamptz not null default now()
);

create table if not exists aid_awards (
    id uuid primary key default gen_random_uuid(),
    team text not null check (team in ('men', 'women')),
    name text not null,
    amount numeric(10,2) not null check (amount >= 0),      -- athletic aid for one year
    first_year int not null check (first_year between 2000 and 2100),   -- 2026 means 2026-27
    last_year int not null check (last_year between 2000 and 2100),
    created_at timestamptz not null default now(),
    check (last_year >= first_year)
);

create table if not exists budget_items (
    id uuid primary key default gen_random_uuid(),
    team text not null check (team in ('men', 'women', 'both')),
    year int not null check (year between 2000 and 2100),
    category text not null check (category in ('travel', 'lodging', 'meals', 'entry', 'equipment', 'recruiting', 'other')),
    label text not null,
    planned numeric(10,2) not null default 0 check (planned >= 0),
    actual numeric(10,2) check (actual >= 0),       -- null = not spent yet
    schedule_tournament_id uuid references schedule_tournaments(id) on delete set null,
    created_at timestamptz not null default now()
);

create table if not exists coach_reports (
    id uuid primary key default gen_random_uuid(),
    kind text not null check (kind in ('men', 'women', 'recruiting', 'learning', 'answer')),
    week date,                      -- its Monday, for the ones written on a schedule
    question text,
    summary text not null,
    points jsonb not null default '[]',
    created_at timestamptz not null default now(),
    unique (kind, week)             -- so the same week's report is never saved twice
);

create index if not exists prospect_results_prospect_idx on prospect_results (prospect_id);
create index if not exists prospect_rankings_prospect_idx on prospect_rankings (prospect_id);

alter table coach_settings enable row level security;
alter table prospects enable row level security;
alter table prospect_results enable row level security;
alter table prospect_rankings enable row level security;
alter table prospect_decisions enable row level security;
alter table aid_awards enable row level security;
alter table budget_items enable row level security;
alter table coach_reports enable row level security;
revoke all on coach_settings, prospects, prospect_results, prospect_rankings, prospect_decisions, aid_awards,
    budget_items, coach_reports from anon, authenticated;
grant all on coach_settings, prospects, prospect_results, prospect_rankings, prospect_decisions, aid_awards,
    budget_items, coach_reports to service_role;

-- ---------------------------------------------------------------------------
-- The Pre22ure Program and its skills tests. Only the backend reads or writes
-- these. program_results has everyday scores on the tests that aren't in
-- combine_sessions.
-- ---------------------------------------------------------------------------
create table if not exists program_results (
    id uuid primary key default gen_random_uuid(),
    player_id uuid not null references players(id) on delete cascade,
    logged_by uuid references players(id) on delete set null,
    test text not null,                 -- a slug from backend/program_tests.json
    score numeric(7,2) not null,
    detail jsonb,                       -- each shot, or the round's score, rating and slope
    completed_at timestamptz not null default now()
);
create index if not exists program_results_player on program_results (player_id, test, completed_at);

-- The coach's changes to the program's sets of tests. No row = the original set.
create table if not exists program_sets (
    key text primary key,               -- a set's key from backend/program_tests.json
    tests jsonb not null,               -- test slugs, in order
    updated_at timestamptz not null default now()
);

-- Test days, the only way to earn Pre22ure levels. For a team, or for player_ids.
create table if not exists program_test_days (
    id uuid primary key default gen_random_uuid(),
    day date not null,
    set_key text not null,
    tests jsonb not null,               -- the set's tests when the day was made
    playing_open boolean not null default true,
    team text check (team in ('men', 'women', 'all')),
    player_ids uuid[],
    note text,
    created_at timestamptz not null default now(),
    check (team is not null or player_ids is not null)
);

create table if not exists program_test_results (
    id uuid primary key default gen_random_uuid(),
    test_day_id uuid not null references program_test_days(id),
    player_id uuid not null references players(id) on delete cascade,
    logged_by uuid references players(id) on delete set null,
    test text not null,
    score numeric(7,2) not null,
    detail jsonb,
    level_points integer not null,      -- as rated that day, so a later change of targets never takes a pass away
    completed_at timestamptz not null default now(),
    unique (test_day_id, player_id, test)   -- one try each
);
create index if not exists program_test_results_player on program_test_results (player_id);

alter table program_results enable row level security;
alter table program_sets enable row level security;
alter table program_test_days enable row level security;
alter table program_test_results enable row level security;
revoke all on program_results, program_sets, program_test_days, program_test_results from anon, authenticated;
grant all on program_results, program_sets, program_test_days, program_test_results to service_role;
