"""Winter / Sim: who can book the bay and when, weekly combines, leaderboards,
the sim-to-outdoor formula, and spring opening from the winter average."""
from datetime import datetime, timedelta

import pytest

import main
import sim

ANN = "00000000-0000-0000-0000-00000000000a"
BOB = "00000000-0000-0000-0000-00000000000b"
CAL = "00000000-0000-0000-0000-00000000000c"
WENDY = "00000000-0000-0000-0000-00000000000d"
WINTER = "00000000-0000-0000-0000-0000000000f2"
NOW = datetime(2027, 1, 13, 12, 0)  # a Wednesday, campus time


@pytest.fixture
def world(db, api, monkeypatch):
    class FixedClock(datetime):
        @classmethod
        def now(cls, tz=None):
            local = NOW.replace(tzinfo=main.TEAM_TIMEZONE)
            return local.astimezone(tz)

    monkeypatch.setattr(sim, "datetime", FixedClock)
    monkeypatch.setattr(main, "datetime", FixedClock)
    db.add("players", *(
        {"id": i, "full_name": n, "role": "player", "team": t}
        for i, n, t in ((ANN, "Ann", "men"), (BOB, "Bob", "men"), (CAL, "Cal", "men"), (WENDY, "Wendy", "women"))
    ))
    db.add("seasons",
           {"id": "fall", "academic_year": "2026-27", "kind": "fall", "name": "Fall", "start_date": "2026-09-01", "end_date": "2026-10-31"},
           {"id": WINTER, "academic_year": "2026-27", "kind": "winter", "name": "Winter", "start_date": "2026-11-01", "end_date": "2027-02-28"},
           {"id": "spring", "academic_year": "2026-27", "kind": "spring", "name": "Spring", "start_date": "2027-03-01", "end_date": "2027-05-31"})
    db.add("sim_settings", {"id": True, "men_strokes": 4, "women_strokes": 2, "strokes_locked": False,
                            "booking_open_through": None, "conditions": None})
    return db


def as_player(player_id, team="men"):
    main.app.dependency_overrides[main.get_current_player] = lambda: {"id": player_id, "role": "player", "team": team}


def as_coach():
    main.app.dependency_overrides[main.get_current_player] = lambda: {"id": "coach", "role": "coach", "team": "men"}


def slot(start, end, **more):
    return {"start": f"2027-01-{start}", "end": f"2027-01-{end}", **more}


# --- Bay ---------------------------------------------------------------

def test_players_wait_until_the_coach_opens_booking(world, api):
    body = slot("14T18:00", "14T20:00", player_ids=[ANN])
    as_player(ANN)
    assert api.post("/sim/bay", json=body).status_code == 403
    as_coach()
    assert api.patch("/sim/settings", json={"booking_open_through": "2027-01-17"}).status_code == 200
    as_player(ANN)
    assert api.post("/sim/bay", json=body).status_code == 200
    late = slot("18T18:00", "18T20:00", player_ids=[ANN])
    assert api.post("/sim/bay", json=late).status_code == 403  # past the last open day


def test_one_bay_cannot_be_booked_twice(world, api):
    assert api.post("/sim/bay", json=slot("14T18:00", "14T20:00", team="men")).status_code == 200
    assert api.post("/sim/bay", json=slot("14T19:00", "14T21:00", team="women")).status_code == 409
    assert api.post("/sim/bay", json=slot("14T20:00", "14T21:00", team="women")).status_code == 200  # back to back


def test_weekly_repeat_is_all_or_nothing(world, api):
    api.post("/sim/bay", json=slot("28T18:00", "28T19:00", title="Recruiting visit"))
    clash = api.post("/sim/bay", json=slot("14T18:00", "14T20:00", team="men", repeat_until="2027-02-04"))
    assert clash.status_code == 409 and "Jan 28" in clash.json()["detail"]
    assert len(world.tables["bay_bookings"]) == 1
    ok = api.post("/sim/bay", json=slot("15T18:00", "15T20:00", team="men", repeat_until="2027-02-05"))
    assert ok.json() == {"booked": 4}


def test_times_come_back_as_campus_time_and_overnight_shows_on_both_days(world, api):
    api.post("/sim/bay", json=slot("14T22:00", "15T01:00", player_ids=[BOB]))
    for day in ("2027-01-14", "2027-01-15"):
        [b] = api.get(f"/sim/bay?start={day}&days=1").json()["bookings"]
        assert (b["start"], b["end"]) == ("2027-01-14T22:00", "2027-01-15T01:00")
    assert api.get("/sim/bay?start=2027-01-16&days=1").json()["bookings"] == []


def test_players_change_only_their_own_bookings(world, api):
    api.patch("/sim/settings", json={"booking_open_through": "2027-02-28"})
    as_player(ANN)
    api.post("/sim/bay", json=slot("14T18:00", "14T20:00", player_ids=[ANN, BOB]))
    booking = world.tables["bay_bookings"][0]["id"]
    as_player(WENDY, "women")
    assert api.get("/sim/bay?start=2027-01-14&days=1").json()["bookings"][0]["mine"] is False
    as_player(BOB)
    assert api.get("/sim/bay?start=2027-01-14&days=1").json()["bookings"][0]["mine"] is True
    moved = slot("14T19:00", "14T21:00", player_ids=[BOB])
    assert api.put(f"/sim/bay/{booking}", json=moved).status_code == 403
    assert api.delete(f"/sim/bay/{booking}").status_code == 403
    as_player(ANN)
    assert api.put(f"/sim/bay/{booking}", json=moved).status_code == 200  # overlapping its old time is fine
    assert api.delete(f"/sim/bay/{booking}").json() == {"cancelled": 1}


def test_administrator_books_by_name_and_only_their_key_cancels(world, api):
    world.add("athletics_link", {"id": True, "token": "tok"})
    url = "/public/athletics/tok/sim/bay"
    body = slot("14T09:00", "14T10:00", name="Pat Admin")
    assert api.post(url, json=body).status_code == 403  # not open yet
    api.patch("/sim/settings", json={"booking_open_through": "2027-02-28"})
    made = api.post(url, json=body).json()
    shown = api.get(f"{url}?start=2027-01-14&days=1")
    assert shown.json()["bookings"][0]["guest_name"] == "Pat Admin"
    assert made["key"] not in shown.text
    assert api.post(f"{url}/{made['id']}/cancel", json={"key": "guess"}).status_code == 403
    assert api.post(f"{url}/{made['id']}/cancel", json={"key": made["key"]}).status_code == 200
    assert api.post("/public/athletics/wrong/sim/bay", json=body).status_code == 404


# --- Combines ------------------------------------------------------------

def test_combine_week_counts_sessions_from_that_week_only(world, api):
    put = {"team": "men", "week_start": "2027-01-13", "combines": ["tour_level_driver"], "through": "2027-01-20"}
    assert api.put("/sim/combines", json=put).json()["week_start"] == "2027-01-11"
    assert {r["week_start"] for r in world.tables["sim_combines"]} == {"2027-01-11", "2027-01-18"}
    world.add("combine_sessions", *(
        {"id": str(n), "player_id": ANN, "combine_type": "tour_level_driver", "total_points": points, "completed_at": at}
        for n, (points, at) in enumerate([
            (12, "2027-01-12T15:00:00+00:00"), (19, "2027-01-18T04:30:00+00:00"),  # Sunday 11:30 PM on campus
            (30, "2027-01-18T05:30:00+00:00"),  # just after midnight, next week
        ])
    ))
    week = api.get("/sim/combines?week=2027-01-11").json()["teams"]
    ann = next(p for p in week["men"]["players"] if p["player_id"] == ANN)
    assert ann["scores"] == {"tour_level_driver": 19}
    assert week["women"]["combines"] == []


def test_saving_a_combine_week_again_replaces_it(world, api):
    first = {"team": "men", "week_start": "2027-01-11", "combines": ["tour_level_driver", "speed_accuracy_ladder"]}
    api.put("/sim/combines", json=first)
    api.put("/sim/combines", json={**first, "combines": ["speed_accuracy_ladder"]})
    assert [r["combine_type"] for r in world.tables["sim_combines"]] == ["speed_accuracy_ladder"]
    as_player(ANN)
    assert api.put("/sim/combines", json=first).status_code == 403


# --- Tournaments, formula, seasons -----------------------------------------

def tournament(n, **more):
    return {"id": f"00000000-0000-0000-0000-0000000010{n:02d}", "season_id": WINTER, "name": f"Week {n}",
            "course_name": "Pebble", "start_date": "2027-01-11", "end_date": "2027-01-17", "num_rounds": 1,
            "men_par": 72, "women_par": 72, "men_rating": None, "women_rating": None, "notes": None, **more}


def sim_round(n, player_id, strokes, **more):
    return {"id": f"{n}-{player_id}", "sim_tournament_id": tournament(n)["id"], "player_id": player_id,
            "round_number": 1, "strokes": strokes, "fairways_hit": None, "fairways_total": None, "greens_hit": None, **more}


def test_leaderboards_add_four_for_men_and_two_for_women(world, api):
    world.add("sim_tournaments", tournament(1))
    url = f"/sim/tournaments/{tournament(1)['id']}/scores"
    as_player(ANN)
    assert api.put(url, json={"strokes": 75}).status_code == 200
    assert api.put(url, json={"strokes": 70, "player_id": BOB}).status_code == 403
    as_player(WENDY, "women")
    boards = api.put(url, json={"strokes": 88}).json()["boards"]
    assert [(r["full_name"], r["outdoor_total"], r["outdoor_to_par"]) for r in boards["men"]] == [("Ann", 79, 7)]
    assert [(r["full_name"], r["outdoor_total"], r["outdoor_to_par"]) for r in boards["women"]] == [("Wendy", 90, 18)]


def test_players_cannot_post_after_it_ends(world, api):
    world.add("sim_tournaments", tournament(1, start_date="2027-01-04", end_date="2027-01-10"))
    url = f"/sim/tournaments/{tournament(1)['id']}/scores"
    as_player(ANN)
    assert api.put(url, json={"strokes": 75}).status_code == 400
    as_coach()
    assert api.put(url, json={"strokes": 75, "player_id": ANN}).status_code == 200


def test_tied_players_share_a_rank(world, api):
    world.add("sim_tournaments", tournament(1))
    world.add("sim_rounds", sim_round(1, ANN, 74), sim_round(1, BOB, 74), sim_round(1, CAL, 80))
    board = api.get("/sim/standings").json()["men"]
    assert [(r["full_name"], r["rank"], r["outdoor_to_par"]) for r in board] == [("Ann", 1, 6), ("Bob", 1, 6), ("Cal", 3, 12)]


def test_spring_opens_at_the_winter_average_and_fades(world, api):
    # The coach's agreed example: a 79 winter average, then 75 and 77, shows 77.8.
    world.add("sim_tournaments", tournament(1))
    world.add("sim_rounds", sim_round(1, ANN, 75, fairways_hit=7, fairways_total=14, greens_hit=9))
    get = lambda: api.get(f"/players/{ANN}/season-averages").json()  # noqa: E731
    assert get()["spring"] == {"rounds": 0, "to_par": 7, "from_winter": True}
    world.add("schedule_tournaments", {"id": "sp1", "season_id": "spring", "team": "men", "course_rating": None})
    world.add("rounds", *(
        {"id": f"r{s}", "player_id": ANN, "schedule_tournament_id": "sp1", "summary_strokes": s, "summary_par": 72} for s in (75, 77)
    ))
    now = get()
    assert now["spring"] == {"rounds": 2, "to_par": 5.8, "from_winter": True}
    assert now["fall"] == {"rounds": 0, "to_par": None}
    assert (now["winter"]["fairway_pct"], now["winter"]["green_pct"]) == (50, 50)


def fall_and_sim(world, fall_rating=None, sim_rating=None):
    world.add("schedule_tournaments", {"id": "f1", "season_id": "fall", "team": "men", "course_rating": fall_rating})
    fall = {ANN: 78, BOB: 80, CAL: 82}  # 6, 8 and 10 over par 72
    world.add("rounds", *({"id": f"f{p}", "player_id": p, "schedule_tournament_id": "f1", "summary_strokes": s, "summary_par": 72}
                          for p, s in fall.items()))
    for week in range(1, 7):
        start = (datetime(2026, 11, 2) + timedelta(weeks=week)).date().isoformat()
        world.add("sim_tournaments", tournament(week, start_date=start, end_date=start, men_rating=sim_rating))
        # The first three are warm-ups and wildly high, so counting them would show.
        world.add("sim_rounds", *(sim_round(week, p, 99 if week <= 3 else s - 5) for p, s in fall.items()))


def test_fall_check_suggests_the_gap_and_skips_warm_ups(world, api):
    fall_and_sim(world)
    check = api.get("/sim/settings").json()["check"]
    assert (check["men"]["fall_avg"], check["men"]["sim_avg"], check["men"]["suggested"]) == (8, 3, 5)
    assert check["men"]["compared_to"] == "par" and check["men"]["sim_rounds"] == 9
    assert check["women"]["suggested"] is None


def test_fall_check_uses_ratings_when_every_round_has_one(world, api):
    fall_and_sim(world, fall_rating=70, sim_rating=73)
    men = api.get("/sim/settings").json()["check"]["men"]
    assert (men["compared_to"], men["suggested"]) == ("rating", 8)


def test_strokes_can_be_locked(world, api):
    assert api.patch("/sim/settings", json={"men_strokes": 5}).json()["men_strokes"] == 5
    api.patch("/sim/settings", json={"strokes_locked": True})
    assert api.patch("/sim/settings", json={"men_strokes": 6}).status_code == 400
    assert api.patch("/sim/settings", json={"booking_open_through": "2027-02-01"}).status_code == 200  # still allowed
    as_player(ANN)
    assert api.get("/sim/settings").status_code == 403


def test_winter_home(world, api):
    world.add("sim_tournaments", tournament(1))
    api.post("/sim/bay", json=slot("13T11:00", "13T13:00", team="women"))
    api.post("/sim/bay", json=slot("14T18:00", "14T20:00", player_ids=[ANN]))
    as_player(ANN)
    home = api.get("/sim/home").json()
    assert home["in_use_now"] is True and home["my_next"]["start"] == "2027-01-14T18:00"
    assert home["tournament"]["posted"] == 0 and home["combines"] == {"assigned": 0, "done": 0}
