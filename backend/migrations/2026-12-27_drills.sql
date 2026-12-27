-- Create the drill library tables.
--
-- The Drills page shipped before these tables were added to the live
-- database, so every request it made failed. Safe to run more than once: it
-- only creates what is missing and never touches existing rows.

begin;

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

commit;

-- Make the API see the new tables straight away.
notify pgrst, 'reload schema';
