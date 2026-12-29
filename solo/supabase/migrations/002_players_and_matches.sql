-- Several players share the app, each with their own private data, and can
-- play live matches together. Everything saved before this belongs to p1.
create table if not exists players (
    id text primary key check (id ~ '^p[0-9]+$'),
    test boolean not null default false -- made-up players for checking the app; real ones never see them
);
insert into players (id) values ('p1') on conflict do nothing;

-- A login is a player, or the coach of one player.
alter table messages drop constraint if exists messages_author_fkey;
alter table videos drop constraint if exists videos_uploaded_by_fkey;
alter table people add column if not exists player_id text not null default 'p1' references players(id);
alter table people drop constraint if exists people_pkey;
alter table people add primary key (player_id, role);

alter table items add column if not exists player_id text not null default 'p1' references players(id);
alter table items drop constraint if exists items_pkey;
alter table items add primary key (player_id, id);
drop index if exists items_seq_idx;
create index if not exists items_player_seq_idx on items (player_id, seq);

alter table messages add column if not exists player_id text not null default 'p1' references players(id);
alter table messages drop constraint if exists messages_author_check;
alter table messages add constraint messages_author_check check (author in ('player', 'coach'));
create index if not exists messages_player_idx on messages (player_id, created_at desc);
drop index if exists messages_created_idx;
alter table videos add column if not exists player_id text not null default 'p1' references players(id);
alter table videos drop constraint if exists videos_uploaded_by_check;
alter table videos add constraint videos_uploaded_by_check check (uploaded_by in ('player', 'coach'));
create index if not exists videos_player_idx on videos (player_id);

-- data holds the setup: format, course, players with their tees and
-- handicaps, and sides. player_ids are the app's own players in it.
create table if not exists matches (
    id text primary key,
    created_by text not null references players(id),
    player_ids text[] not null,
    data jsonb not null,
    status text not null default 'live' check (status in ('live', 'final')),
    result jsonb,
    created_at timestamptz not null default now(),
    finished_at timestamptz
);
create index if not exists matches_created_by_idx on matches (created_by);
create index if not exists matches_players_idx on matches using gin (player_ids);

-- One row per hole for each player (or each side that shares a ball), so two
-- phones scoring at once never overwrite each other's holes.
create table if not exists match_scores (
    match_id text not null references matches(id) on delete cascade,
    slot text not null,
    hole int not null check (hole between 0 and 17),
    data jsonb,
    primary key (match_id, slot, hole)
);

alter table players enable row level security;
alter table matches enable row level security;
alter table match_scores enable row level security;
revoke all on players, matches, match_scores from anon, authenticated;
grant all on players, matches, match_scores to service_role;
