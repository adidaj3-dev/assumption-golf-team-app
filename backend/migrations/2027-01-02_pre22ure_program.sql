-- The Pre22ure Program. Paste all of it into the Supabase SQL Editor and press
-- Run. It only adds four tables, and is safe to run more than once.
-- All four lines at the end should say true.

begin;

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

commit;

-- Make the API see the new table straight away.
notify pgrst, 'reload schema';

select c.relname as item,
       c.relrowsecurity
           and not has_table_privilege('anon', c.oid, 'select, insert, update, delete')
           and not has_table_privilege('authenticated', c.oid, 'select, insert, update, delete') as ready
from pg_class c where c.oid in (to_regclass('public.program_results'), to_regclass('public.program_sets'),
                to_regclass('public.program_test_days'), to_regclass('public.program_test_results'))
order by 1;
