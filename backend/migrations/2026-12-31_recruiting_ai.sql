-- The recruiting assistant's shared AI connection. Run 2026-12-30_recruiting.sql
-- first. Paste all of this into the Supabase SQL Editor and press Run. It only
-- adds things, and is safe to run more than once.
-- The table at the end should say true on every line.

begin;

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

commit;

-- Make the API see the new table and columns straight away.
notify pgrst, 'reload schema';

-- Check: every row should say true in the "ready" column.
select 'ai_usage' as item,
       coalesce((select c.relrowsecurity
           and not has_table_privilege('anon', c.oid, 'select, insert, update, delete')
           and not has_table_privilege('authenticated', c.oid, 'select, insert, update, delete')
        from pg_class c where c.oid = to_regclass('public.ai_usage')), false) as ready
union all
select t.name || '.' || t.col,
       exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = t.name and column_name = t.col)
from (values ('recruit_messages', 'filing'), ('recruiting_settings', 'filing_error'), ('recruit_drafts', 'fit')) t(name, col);
