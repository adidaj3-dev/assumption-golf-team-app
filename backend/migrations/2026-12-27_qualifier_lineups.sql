-- Lineups filled from qualifier scores.
--
-- Run the whole file in the Supabase SQL Editor BEFORE merging the pull
-- request. It is safe to run more than once, and either all of it applies or
-- none of it does. Existing lineups keep their players and stay exactly as set.

begin;

do $$
begin
    if not exists (select 1 from information_schema.columns
                   where table_schema = 'public' and table_name = 'lineup_events' and column_name = 'coach_set') then
        -- Lineups made before this were all picked by hand, so they start as
        -- coach_set, with the cut line below the last player they have.
        alter table public.lineup_events
            add column qualifier_start date,
            add column qualifier_end date,
            add column qualifier_rounds int not null default 1 check (qualifier_rounds between 1 and 10),
            add column cut_line int not null default 5 check (cut_line between 5 and 8),
            add column coach_set boolean not null default true;
        update public.lineup_events l set cut_line = greatest(5, least(8, coalesce(
            (select max(slot) from public.lineup_entries e where e.lineup_event_id = l.id), 5)));
        alter table public.lineup_events alter column coach_set set default false;
    end if;
end $$;

-- Checked at the end of each statement, so players can swap slots.
alter table public.lineup_entries drop constraint if exists lineup_entries_lineup_event_id_slot_key;
alter table public.lineup_entries add constraint lineup_entries_lineup_event_id_slot_key
    unique (lineup_event_id, slot) deferrable initially immediate;

-- Saves a whole lineup in one step, so a failure can't leave it half changed.
-- Players who stay keep their row, because tournament rounds point at it.
create or replace function save_lineup(p_lineup uuid, p_players uuid[])
returns void
language plpgsql
set search_path = public
as $$
begin
    perform 1 from lineup_events where id = p_lineup for update;
    delete from lineup_entries where lineup_event_id = p_lineup and player_id <> all (p_players);
    update lineup_entries e set slot = o.slot
        from unnest(p_players) with ordinality as o(player_id, slot)
        where e.lineup_event_id = p_lineup and e.player_id = o.player_id;
    insert into lineup_entries (lineup_event_id, player_id, slot)
        select p_lineup, o.player_id, o.slot
        from unnest(p_players) with ordinality as o(player_id, slot)
        where not exists (
            select 1 from lineup_entries e where e.lineup_event_id = p_lineup and e.player_id = o.player_id
        );
    update lineup_events set coach_set = true where id = p_lineup;
end;
$$;
revoke execute on function save_lineup(uuid, uuid[]) from public, anon, authenticated;
grant execute on function save_lineup(uuid, uuid[]) to service_role;

commit;

-- Check: should list the five new columns.
select column_name from information_schema.columns
where table_schema = 'public' and table_name = 'lineup_events'
  and column_name in ('qualifier_start', 'qualifier_end', 'qualifier_rounds', 'cut_line', 'coach_set')
order by 1;
