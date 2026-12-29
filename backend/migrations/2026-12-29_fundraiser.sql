-- Fundraiser page and donor books. Paste all of it into the Supabase SQL
-- Editor and press Run. It only adds things, and is safe to run more than once.
-- The table at the end should say true on every line.

begin;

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

commit;

-- Make the API see the new tables straight away.
notify pgrst, 'reload schema';

-- Check: every row should say true in the "ready" column.
select t.name as item,
       coalesce(c.relrowsecurity
           and not has_table_privilege('anon', c.oid, 'select, insert, update, delete')
           and not has_table_privilege('authenticated', c.oid, 'select, insert, update, delete'), false) as ready
from unnest(array['campaigns', 'campaign_people', 'donations', 'pledges', 'birdie_events']) t(name)
left join pg_class c on c.oid = to_regclass('public.' || t.name)
union all
select 'photo storage', exists (select 1 from storage.buckets where id = 'fundraiser-photos' and public);
