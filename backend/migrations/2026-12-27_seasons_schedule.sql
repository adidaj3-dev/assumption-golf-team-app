-- Seasons, tournament schedule and practice calendar.
--
-- Run the whole file in the Supabase SQL Editor before deploying this feature.
-- Safe to run more than once: it never changes or removes existing rows. If
-- you deleted a Fall 2026 tournament in the app, running it again adds it back.

begin;

-- Seasons and the real schedule. Every tournament and practice belongs to one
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

create table if not exists practices (
    id uuid primary key default gen_random_uuid(),
    season_id uuid not null references seasons(id),
    team text not null default 'all' check (team in ('men', 'women', 'all')),
    title text not null default 'Practice',
    practice_date date not null,
    start_time time,
    end_time time,
    location text,
    notes text,
    series_id uuid,                          -- shared by practices created together as a weekly repeat
    created_by uuid references players(id) on delete set null,
    created_at timestamptz default now()
);
create index if not exists practices_season_idx on practices (season_id, practice_date);

-- No policies on purpose: the app reads and writes these through the backend.
alter table seasons enable row level security;
alter table schedule_tournaments enable row level security;
alter table practices enable row level security;
revoke all on seasons, schedule_tournaments, practices from anon, authenticated;
grant all on seasons, schedule_tournaments, practices to service_role;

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

commit;
