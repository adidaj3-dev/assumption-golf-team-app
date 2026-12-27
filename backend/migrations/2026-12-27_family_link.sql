-- Family link: the public, no-login leaderboard for one event.
--
-- Run in the Supabase SQL Editor before deploying the family link feature.
-- Safe to run more than once. It only adds an empty column, so every event
-- stays private until a coach or captain turns its link on.
alter table events add column if not exists public_slug text unique;
