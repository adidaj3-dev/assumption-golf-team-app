-- High Roller Golf's own database. Only the "golf" edge function touches it:
-- row rules are on with no policies, and browser keys have no permissions.

-- The two people who can open the app. Only a hash of each access code is
-- kept, so a code cannot be read back out of the database.
create table if not exists people (
    role text primary key check (role in ('player', 'coach')),
    code_hash text not null unique,
    read_at timestamptz not null default now() -- when they last opened Messages
);

-- The player's rounds, courses, practice results and settings. The phone keeps
-- its own copy; seq lets it ask for only what changed since last time.
create sequence if not exists items_seq;
create table if not exists items (
    id text primary key,
    kind text not null check (kind in ('rounds', 'courses', 'combines', 'drillLogs', 'settings')),
    data jsonb,
    deleted boolean not null default false,
    seq bigint not null default nextval('items_seq')
);
create index if not exists items_seq_idx on items (seq);

create or replace function bump_item_seq() returns trigger
language plpgsql set search_path = '' as $$
begin
    new.seq := nextval('public.items_seq');
    return new;
end $$;
drop trigger if exists items_bump on items;
create trigger items_bump before update on items for each row execute function bump_item_seq();

create table if not exists videos (
    id uuid primary key,
    uploaded_by text not null references people(role),
    path text not null unique,
    description text,
    size_bytes bigint not null,
    status text not null default 'uploading' check (status in ('uploading', 'ready')),
    created_at timestamptz not null default now()
);

create table if not exists messages (
    id uuid primary key default gen_random_uuid(),
    author text not null references people(role),
    body text not null check (length(body) between 1 and 4000),
    video_id uuid references videos(id) on delete set null,
    created_at timestamptz not null default now()
);
create index if not exists messages_created_idx on messages (created_at desc);
create index if not exists messages_video_idx on messages (video_id);

alter table people enable row level security;
alter table items enable row level security;
alter table videos enable row level security;
alter table messages enable row level security;
revoke all on people, items, videos, messages from anon, authenticated;
revoke all on sequence items_seq from anon, authenticated;
revoke execute on function bump_item_seq() from public, anon, authenticated;
grant all on people, items, videos, messages to service_role;
grant usage on sequence items_seq to service_role;

-- Private bucket: files open only through short-lived links the function makes.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('videos', 'videos', false, 52428800, array['video/*'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;
