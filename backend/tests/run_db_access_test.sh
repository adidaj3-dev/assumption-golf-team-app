#!/usr/bin/env bash
# Tests database access rules on a throwaway LOCAL Postgres (15+), never Supabase.
# Usage: run_db_access_test.sh [schema.sql] [migration.sql ...]
# Uses the usual PGHOST/PGPORT/PGUSER settings; the user must be a superuser.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
schema="${1:-$here/../schema.sql}"
shift || true
db="golf_access_test_$$"
trap 'dropdb --if-exists "$db"' EXIT
createdb "$db"
run() { psql -X -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }

# The parts of Supabase the schema relies on: roles, default grants, auth, storage.
run <<'SQL'
do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'postgres') then create role postgres; end if;
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
end $$;
alter role postgres bypassrls;
grant all on schema public to postgres;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges for role postgres in schema public
    grant all on tables to anon, authenticated, service_role;
create schema auth authorization postgres;
grant usage on schema auth to anon, authenticated, service_role;
set role postgres;
create table auth.users (id uuid primary key);
create schema storage;
create table storage.buckets (
    id text primary key, name text not null, public boolean default false,
    file_size_limit bigint, allowed_mime_types text[]
);
create function auth.uid() returns uuid language sql stable as
    $$ select (nullif(current_setting('request.jwt.claims', true), '')::json ->> 'sub')::uuid $$;
create function auth.role() returns text language sql stable as
    $$ select nullif(current_setting('request.jwt.claims', true), '')::json ->> 'role' $$;
reset role;
create publication supabase_realtime;
alter publication supabase_realtime owner to postgres;
grant create on database :"DBNAME" to postgres;
SQL

for f in "$schema" "$@"; do run -c 'set role postgres' -f "$f"; done
run -f "$here/db_access_test.sql"
echo "All database access checks passed."
