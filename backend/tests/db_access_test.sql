-- Who can do what, checked as each Supabase role. Run via run_db_access_test.sh.
\set ON_ERROR_STOP on
\set QUIET on
\pset format unaligned
\pset tuples_only on

-- Runs a statement as a role (and login), and returns 'denied' or the number
-- of rows it returned or changed.
create function pg_temp.try(who text, uid text, stmt text) returns text language plpgsql as $$
declare n bigint;
begin
    perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', who)::text, true);
    execute format('set local role %I', who);
    begin
        execute stmt;
        get diagnostics n = row_count;
    exception when insufficient_privilege then
        reset role;
        return 'denied';
    end;
    reset role;
    return n::text;
end $$;

create function pg_temp.expect(label text, got text, want text) returns text language plpgsql as $$
begin
    if got is distinct from want then
        raise exception 'FAIL: % (got %, wanted %)', label, got, want;
    end if;
    return 'ok - ' || label;
end $$;

begin;

-- Ann and Bob are players in a qualifier (Bob marks Ann's card); Cat is coach.
\set ann '00000000-0000-0000-0000-00000000000a'
\set bob '00000000-0000-0000-0000-00000000000b'
\set cat '00000000-0000-0000-0000-00000000000c'
\set newbie '00000000-0000-0000-0000-00000000000d'
\set course '00000000-0000-0000-0000-0000000000c1'
\set hole '00000000-0000-0000-0000-0000000000f1'
\set round '00000000-0000-0000-0000-0000000000e1'
insert into auth.users (id) values (:'ann'), (:'bob'), (:'cat'), (:'newbie');
insert into players (id, full_name, role) values (:'ann', 'Ann', 'player'), (:'bob', 'Bob', 'player'), (:'cat', 'Cat', 'coach');
insert into courses (id, name) values (:'course', 'Test Course');
insert into holes (id, course_id, hole_number, par, handicap) values (:'hole', :'course', 1, 4, 1);
insert into tournaments (name, course_id, slug) values ('Test', :'course', 'access-test');
insert into rounds (id, player_id, course_id, round_type, marked_by) values (:'round', :'ann', :'course', 'qualifier', :'bob');
insert into hole_scores (round_id, hole_id, strokes) values (:'round', :'hole', 5);
insert into combine_sessions (player_id, combine_type, attempts, total_points) values (:'ann', 'driver', '[]', 10);

-- Anonymous visitor (public key only)
select pg_temp.expect('anon cannot read ' || t, pg_temp.try('anon', null, 'select 1 from ' || t), 'denied')
from unnest(array['courses', 'holes', 'tournaments', 'rounds_admin_view']) t;
select pg_temp.expect('anon sees no rows in ' || t, pg_temp.try('anon', null, 'select 1 from ' || t), '0')
from unnest(array['players', 'rounds', 'hole_scores', 'combine_sessions']) t;
select pg_temp.expect('anon cannot delete from ' || t, pg_temp.try('anon', null, 'delete from ' || t), 'denied')
from unnest(array['courses', 'holes', 'tournaments', 'rounds', 'hole_scores', 'combine_sessions', 'rounds_admin_view']) t;

select pg_temp.expect(who || ' cannot touch ' || t || ' (' || verb || ')', pg_temp.try(who, null, format(verb, t)), 'denied')
from unnest(array['sim_settings', 'bay_bookings', 'sim_combines', 'sim_tournaments', 'sim_rounds']) t,
     unnest(array['select 1 from %s', 'delete from %s']) verb, unnest(array['anon', 'authenticated']) who;

select pg_temp.expect(who || ' cannot touch ' || t || ' (' || verb || ')', pg_temp.try(who, null, format(verb, t)), 'denied')
from unnest(array['campaigns', 'campaign_people', 'donations', 'pledges', 'birdie_events',
                  'recruiting_settings', 'recruits', 'recruit_messages', 'recruit_drafts', 'ai_usage',
                  'coach_settings', 'prospects', 'prospect_results', 'prospect_rankings', 'prospect_decisions',
                  'aid_awards', 'budget_items', 'coach_reports']) t,
     unnest(array['select 1 from %s', 'delete from %s']) verb, unnest(array['anon', 'authenticated']) who;

-- The fundraiser's tables, with the shapes backend/fundraiser.py writes
insert into campaigns (id, slug, title) values ('00000000-0000-0000-0000-0000000000ca', 'test', 'Test');
insert into campaign_people (id, campaign_id, slug, name)
    values ('00000000-0000-0000-0000-0000000000cb', '00000000-0000-0000-0000-0000000000ca', 'pat', 'Pat');
insert into donations (campaign_id, person_id, amount)
    values ('00000000-0000-0000-0000-0000000000ca', '00000000-0000-0000-0000-0000000000cb', 22);
insert into pledges (campaign_id, person_id, kind, per_birdie, cap, donor_name)
    values ('00000000-0000-0000-0000-0000000000ca', '00000000-0000-0000-0000-0000000000cb', 'per_birdie', 2, 50, 'D');
insert into pledges (campaign_id, kind, flat_amount, donor_name) values ('00000000-0000-0000-0000-0000000000ca', 'flat', 122, 'D');
insert into pledges (campaign_id, kind, per_birdie, donor_name) values ('00000000-0000-0000-0000-0000000000ca', 'team', 1, 'D');
do $$ begin
    insert into pledges (campaign_id, kind, per_birdie, donor_name) values ('00000000-0000-0000-0000-0000000000ca', 'per_birdie', 1, 'D');
    raise exception 'FAIL: a per-birdie pledge was saved with no player';
exception when check_violation then null; end $$;
do $$ begin
    delete from campaign_people where slug = 'pat';
    raise exception 'FAIL: deleted someone who has gifts recorded';
exception when foreign_key_violation then null; end $$;

-- Recruiting: one settings row, no email read twice, one open reply per recruit
insert into recruits (id, full_name) values ('00000000-0000-0000-0000-0000000000d1', 'Sam');
insert into recruit_messages (id, recruit_id, direction, outlook_id)
    values ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000d1', 'in', 'x');
insert into recruit_drafts (recruit_id, message_id, body)
    values ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d2', 'Hi');
do $$ begin
    insert into recruit_messages (direction, outlook_id) values ('in', 'x');
    raise exception 'FAIL: the same email was saved twice';
exception when unique_violation then null; end $$;
do $$ begin
    insert into recruit_drafts (recruit_id, message_id, body)
        select recruit_id, message_id, 'Hi again' from recruit_drafts;
    raise exception 'FAIL: a recruit had two open replies';
exception when unique_violation then null; end $$;
do $$ begin
    insert into recruiting_settings (id) values (2);
    raise exception 'FAIL: a second settings row was saved';
exception when check_violation then null; end $$;

-- An AI call's cost, with the shape backend/ai.py writes
insert into ai_usage (job, model, tokens_in, tokens_out, searches, cost) values ('read_email', 'm', 1000, 200, 0, 0.0002);

-- The one sim bay
insert into bay_bookings (starts_at, ends_at) values ('2027-01-12 18:00-05', '2027-01-12 20:00-05'), ('2027-01-12 20:00-05', '2027-01-12 21:00-05');
do $$ begin
    insert into bay_bookings (starts_at, ends_at) values ('2027-01-12 19:59-05', '2027-01-12 20:01-05');
    raise exception 'FAIL: the bay was double-booked';
exception when exclusion_violation then null; end $$;

-- Player
select pg_temp.expect('player reads own ' || t, pg_temp.try('authenticated', :'ann', 'select 1 from ' || t), '1')
from unnest(array['players', 'rounds', 'hole_scores', 'combine_sessions']) t;
select pg_temp.expect('player sees nobody else''s ' || t, pg_temp.try('authenticated', :'bob', 'select 1 from ' || t), '0')
from unnest(array['rounds', 'hole_scores', 'combine_sessions']) t;
select pg_temp.expect('player cannot: ' || s, pg_temp.try('authenticated', :'ann', s), 'denied')
from unnest(array[
    'update hole_scores set strokes = 3',
    'delete from hole_scores',
    'update rounds set completed_at = now(), marker_signed_at = now()',
    'update rounds set marked_by = null',
    'update rounds set is_qualifying = true, summary_strokes = 60',
    'insert into rounds (player_id, round_type, summary_strokes) values (auth.uid(), ''qualifier'', 60)',
    'delete from rounds',
    'update combine_sessions set total_points = 999',
    'select 1 from rounds_admin_view',
    'delete from rounds_admin_view',
    'update courses set name = ''x''',
    'update holes set par = 5'
]) s;
select pg_temp.expect('player cannot become coach', pg_temp.try('authenticated', :'ann', 'update players set role = ''coach'''), '0');

-- Sign-up, exactly as Login.jsx inserts it
select pg_temp.expect('sign-up cannot claim coach', pg_temp.try('authenticated', :'newbie',
    format('insert into players (id, full_name, role, team) values (%L, ''New'', ''coach'', ''men'')', :'newbie')), 'denied');
select pg_temp.expect('sign-up creates own player row', pg_temp.try('authenticated', :'newbie',
    format('insert into players (id, full_name, role, team) values (%L, ''New'', ''player'', ''men'')', :'newbie')), '1');

-- Coach login
select pg_temp.expect('coach reads all players', pg_temp.try('authenticated', :'cat', 'select 1 from players'), '4');
select pg_temp.expect('coach reads all ' || t, pg_temp.try('authenticated', :'cat', 'select 1 from ' || t), '1')
from unnest(array['rounds', 'hole_scores', 'combine_sessions']) t;

-- Backend (service key)
select pg_temp.expect('service reads ' || t, pg_temp.try('service_role', null, 'select 1 from ' || t), '1')
from unnest(array['courses', 'holes', 'tournaments', 'rounds', 'hole_scores', 'combine_sessions', 'rounds_admin_view']) t;
select pg_temp.expect('service can: ' || s, pg_temp.try('service_role', null, s), '1')
from unnest(array[
    'update hole_scores set strokes = 4',
    'update rounds set completed_at = now()',
    'update combine_sessions set total_points = 11',
    'update courses set name = ''Renamed''',
    'insert into rounds (player_id, course_id) select player_id, course_id from rounds'
]) s;

-- Saving a lineup: backend only, all in one step, and players who stay keep
-- their row because tournament rounds point at it.
\set lineup '00000000-0000-0000-0000-0000000000a1'
insert into lineup_events (id, team, name) values (:'lineup', 'men', 'Test');
select pg_temp.expect('player cannot save a lineup', pg_temp.try('authenticated', :'ann',
    format('select save_lineup(%L, array[%L]::uuid[])', :'lineup', :'ann')), 'denied');
select pg_temp.expect('service saves a lineup', pg_temp.try('service_role', null,
    format('select save_lineup(%L, array[%L, %L]::uuid[])', :'lineup', :'ann', :'bob')), '1');
select id as ann_entry from lineup_entries where player_id = :'ann' \gset
insert into rounds (player_id, lineup_entry_id) values (:'ann', :'ann_entry');
select pg_temp.expect('service swaps and replaces players', pg_temp.try('service_role', null,
    format('select save_lineup(%L, array[%L, %L]::uuid[])', :'lineup', :'newbie', :'ann')), '1');
select pg_temp.expect('order is as sent, and a player who stays keeps their row', (select string_agg(slot || ':' ||
    case when id = :'ann_entry' then 'ann' when player_id = :'newbie' then 'newbie' else '?' end, ' ' order by slot)
    from lineup_entries), '1:newbie 2:ann');
select pg_temp.expect('lineup is marked as set by the coach', (select coach_set::text from lineup_events), 'true');
delete from rounds where lineup_entry_id = :'ann_entry';

-- A tournament round can only be saved once per player, and other rounds
-- (which have no tournament) are not held to that.
insert into seasons (id, academic_year, kind, name, start_date, end_date)
    values ('00000000-0000-0000-0000-0000000000b1', '2000-01', 'fall', 'Test', '2000-09-01', '2000-10-31');
insert into schedule_tournaments (id, season_id, team, name, start_date, end_date)
    values ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b1', 'men', 'Test', '2000-09-05', '2000-09-06');
insert into rounds (player_id, schedule_tournament_id, tournament_round, round_type)
    values (:'ann', '00000000-0000-0000-0000-0000000000b2', 1, 'tournament');
do $$ begin
    insert into rounds (player_id, schedule_tournament_id, tournament_round, round_type)
        select player_id, schedule_tournament_id, 1, 'tournament' from rounds where schedule_tournament_id is not null;
    raise exception 'FAILED: the same tournament round was saved twice';
exception when unique_violation then null;
end $$;
delete from schedule_tournaments where id = '00000000-0000-0000-0000-0000000000b2';
select pg_temp.expect('deleting a tournament takes its scores with it',
    (select count(*)::text from rounds where schedule_tournament_id is not null), '0');

-- Table Editor (postgres): the admin view shows names and can delete a round
select pg_temp.expect('table editor sees rounds with names', pg_temp.try('postgres', null,
    'select 1 from rounds_admin_view where player_name = ''Ann'''), '2');
select pg_temp.expect('table editor deletes a round', pg_temp.try('postgres', null,
    format('delete from rounds_admin_view where round_id = %L', :'round')), '1');
select pg_temp.expect('its scores are gone too', (select count(*)::text from hole_scores), '0');

rollback;
