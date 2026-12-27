-- Tournament scores filled in from the school's recaps.
--
-- Run the whole file in the Supabase SQL Editor BEFORE merging the pull
-- request. Either all of it applies or none of it does, and it is safe to run
-- more than once. It only adds columns; no scores are changed.

begin;

-- Ties a tournament score to the tournament on the season schedule, and says
-- which round it was. The unique index is what stops a round counting twice.
alter table rounds add column if not exists schedule_tournament_id uuid
    references schedule_tournaments(id) on delete cascade;
alter table rounds add column if not exists tournament_round int check (tournament_round between 1 and 4);
create unique index if not exists rounds_tournament_score_key
    on rounds (schedule_tournament_id, player_id, tournament_round);

-- When the athletics site was last checked for this tournament's scores,
-- anything there the coach should look at, and whether the coach has saved
-- the scores themselves (after which they're never filled in again).
alter table schedule_tournaments add column if not exists scores_checked_at timestamptz;
alter table schedule_tournaments add column if not exists scores_note text;
alter table schedule_tournaments add column if not exists scores_by_coach boolean not null default false;

-- Scores already typed into a lineup belong to that lineup's tournament.
update rounds r
set schedule_tournament_id = n.tournament_id, tournament_round = n.round_number
from (
    select r2.id, le.schedule_tournament_id as tournament_id,
           row_number() over (
               partition by le.schedule_tournament_id, r2.player_id order by r2.completed_at, r2.id
           ) as round_number
    from rounds r2
    join lineup_entries e on e.id = r2.lineup_entry_id
    join lineup_events le on le.id = e.lineup_event_id
    where le.schedule_tournament_id is not null
) n
where n.id = r.id and r.schedule_tournament_id is null and n.round_number <= 4;

commit;
