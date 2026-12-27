-- Lock down direct database access.
--
-- Run the whole file in the Supabase SQL Editor. It is safe to run more than
-- once, and it changes permissions only: no rows are touched. Either all of
-- it applies or none of it does.
--
-- Backend (service role) and Table Editor (postgres) access is unchanged.

begin;

-- 1. Turn on row rules for the three tables that never had them in
--    schema.sql. No policies are needed: only the backend uses these tables.
alter table public.courses enable row level security;
alter table public.holes enable row level security;
alter table public.tournaments enable row level security;

-- 2. Make the admin view follow the row rules of whoever is asking.
alter view public.rounds_admin_view set (security_invoker = true);

-- 3. Players can read their own rounds, scores and combines, but no longer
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

-- 4. Second lock: remove table permissions the browser never needs.
revoke all on public.courses, public.holes, public.tournaments, public.rounds_admin_view
    from anon, authenticated;
revoke insert, update, delete, truncate on public.rounds, public.hole_scores, public.combine_sessions
    from anon, authenticated;

commit;

-- Check: every row below should say true in the "locked" column.
select c.relname as name,
       (case when c.relkind = 'v'
             then coalesce(c.reloptions && array['security_invoker=true', 'security_invoker=on'], false)
             else c.relrowsecurity end)
       and not has_table_privilege('anon', c.oid, 'insert, update, delete')
       and not has_table_privilege('authenticated', c.oid, 'insert, update, delete') as locked
from pg_class c
where c.relnamespace = 'public'::regnamespace
  and c.relname in ('courses', 'holes', 'tournaments', 'rounds', 'hole_scores',
                    'combine_sessions', 'rounds_admin_view')
order by 1;
