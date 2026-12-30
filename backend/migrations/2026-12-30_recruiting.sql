-- Recruiting assistant. Paste all of it into the Supabase SQL Editor and press
-- Run. It only adds things, and is safe to run more than once.
-- The table at the end should say true on every line.

begin;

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

commit;

-- Make the API see the new tables straight away.
notify pgrst, 'reload schema';

-- Check: every row should say true in the "ready" column.
select t.name as item,
       coalesce(c.relrowsecurity
           and not has_table_privilege('anon', c.oid, 'select, insert, update, delete')
           and not has_table_privilege('authenticated', c.oid, 'select, insert, update, delete'), false) as ready
from unnest(array['recruiting_settings', 'recruits', 'recruit_messages', 'recruit_drafts']) t(name)
left join pg_class c on c.oid = to_regclass('public.' || t.name);
