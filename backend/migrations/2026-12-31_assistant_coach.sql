-- Assistant coach and prospect list. Paste all of it into the Supabase SQL
-- Editor and press Run. It only adds things, and is safe to run more than once.
-- The table at the end should say true on every line.

begin;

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

commit;

-- Make the API see the new tables straight away.
notify pgrst, 'reload schema';

-- Check: every row should say true in the "ready" column.
select t.name as item,
       coalesce(c.relrowsecurity
           and not has_table_privilege('anon', c.oid, 'select, insert, update, delete')
           and not has_table_privilege('authenticated', c.oid, 'select, insert, update, delete'), false) as ready
from unnest(array['coach_settings', 'prospects', 'prospect_results', 'prospect_rankings', 'prospect_decisions',
                  'aid_awards', 'budget_items', 'coach_reports']) t(name)
left join pg_class c on c.oid = to_regclass('public.' || t.name);
