-- Player profiles, private notes, swing videos, athletic department link.
--
-- Run the whole file in the Supabase SQL Editor before deploying this
-- feature. Safe to run more than once. It only adds new, empty tables and a
-- private video bucket; nothing existing is changed.

begin;

-- Info and headshot shown on a player's profile.
create table if not exists player_profiles (
    player_id uuid primary key references players(id) on delete cascade,
    headshot_url text,
    class_year text,
    hometown text,
    high_school text,
    height text,
    bio_url text
);

-- Swing videos. The files live in the private "swing-videos" storage bucket.
create table if not exists player_videos (
    id uuid primary key,
    player_id uuid not null references players(id) on delete cascade,
    uploaded_by uuid not null references players(id) on delete cascade,
    storage_path text not null unique,
    description text,
    size_bytes bigint not null,
    status text not null default 'uploading' check (status in ('uploading', 'ready')),
    created_at timestamptz not null default now()
);
create index if not exists player_videos_player_idx on player_videos (player_id, created_at desc);

-- Notes back and forth between one player and the coach.
create table if not exists player_notes (
    id uuid primary key default gen_random_uuid(),
    player_id uuid not null references players(id) on delete cascade,
    author_id uuid not null references players(id) on delete cascade,
    video_id uuid references player_videos(id) on delete set null,
    body text not null,
    created_at timestamptz not null default now()
);
create index if not exists player_notes_player_idx on player_notes (player_id, created_at desc);

-- When each person last opened a player's notes and videos ("2 new").
create table if not exists player_inbox_reads (
    player_id uuid not null references players(id) on delete cascade,
    reader_id uuid not null references players(id) on delete cascade,
    read_at timestamptz not null,
    primary key (player_id, reader_id)
);

-- The one no-login, read-only athletic department link. No row = turned off.
create table if not exists athletics_link (
    id boolean primary key default true check (id),
    token text not null unique
);

-- Only the backend touches these: row rules on with no policies, and no
-- table permissions for browser logins as a second lock.
alter table player_profiles enable row level security;
alter table player_videos enable row level security;
alter table player_notes enable row level security;
alter table player_inbox_reads enable row level security;
alter table athletics_link enable row level security;
revoke all on player_profiles, player_videos, player_notes, player_inbox_reads, athletics_link
    from anon, authenticated;

-- Private bucket, videos only, 50 MB each (the Free plan's maximum). There
-- are no storage policies, so files open only through links the backend makes.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('swing-videos', 'swing-videos', false, 52428800, array['video/*'])
on conflict (id) do update
    set public = excluded.public,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

commit;
