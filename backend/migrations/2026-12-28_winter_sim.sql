-- Winter / Sim: bay schedule, weekly combines, weekly tournaments and the
-- sim-to-outdoor formula. Paste all of it into the Supabase SQL Editor and
-- press Run. It only adds things, and is safe to run more than once.
-- The table at the end should say true on every line.

begin;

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

-- The winter season, between Fall and Spring. Change the dates in the app under
-- Winter > Winter Settings. Skipped if any season already covers these days.
insert into seasons (academic_year, kind, name, start_date, end_date)
select '2026-27', 'winter', 'Winter 2026-27', '2026-11-01', '2027-02-28'
where not exists (
    select 1 from seasons
    where (academic_year = '2026-27' and kind = 'winter')
       or (start_date <= '2027-02-28' and end_date >= '2026-11-01')
);

commit;

-- Make the API see the new tables straight away.
notify pgrst, 'reload schema';

-- Check: every row should say true in the "ready" column.
select t.name as item,
       coalesce(c.relrowsecurity
           and not has_table_privilege('anon', c.oid, 'select, insert, update, delete')
           and not has_table_privilege('authenticated', c.oid, 'select, insert, update, delete'), false) as ready
from unnest(array['sim_settings', 'bay_bookings', 'sim_combines', 'sim_tournaments', 'sim_rounds']) t(name)
left join pg_class c on c.oid = to_regclass('public.' || t.name)
union all
select 'winter season', exists (select 1 from seasons where kind = 'winter')
union all
select 'course rating on tournaments', exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'schedule_tournaments' and column_name = 'course_rating')
order by ready, item;
