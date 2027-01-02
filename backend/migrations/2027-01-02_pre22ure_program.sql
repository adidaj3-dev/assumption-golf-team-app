-- The Pre22ure Program. Paste all of it into the Supabase SQL Editor and press
-- Run. It only adds one table, and is safe to run more than once.
-- The last line should say true.

begin;

-- ---------------------------------------------------------------------------
-- The Pre22ure Program: scores on the tests that aren't practice combines
-- (those stay in combine_sessions). Only the backend reads or writes it.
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

alter table program_results enable row level security;
revoke all on program_results from anon, authenticated;
grant all on program_results to service_role;

commit;

-- Make the API see the new table straight away.
notify pgrst, 'reload schema';

select 'program_results' as item,
       c.relrowsecurity
           and not has_table_privilege('anon', c.oid, 'select, insert, update, delete')
           and not has_table_privilege('authenticated', c.oid, 'select, insert, update, delete') as ready
from pg_class c where c.oid = to_regclass('public.program_results');
