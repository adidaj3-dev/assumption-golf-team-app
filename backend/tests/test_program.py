"""The Pre22ure Program: the 61 tests, test days and the 22 levels."""
from datetime import date
from uuid import UUID, uuid4

import httpx
import pytest

import combine_levels
import main
import program
from combine_levels import TESTS

PLAYER = str(UUID(int=1))


def add_player(db, team="men", player_id=PLAYER, name="Player One"):
    db.add("players", {"id": player_id, "full_name": name, "role": "player", "team": team})


def log(db, slug, *scores):
    """Saved everyday tries, oldest first."""
    combine = TESTS[slug]["entry"] == "combine"
    for i, score in enumerate(scores):
        row = {"id": str(uuid4()), "player_id": PLAYER, "completed_at": f"2027-01-01T12:{i:02}:00+00:00"}
        if combine:
            db.add("combine_sessions", {**row, "combine_type": slug, "attempts": None, "total_points": score})
        else:
            db.add("program_results", {**row, "test": slug, "score": score})


def test_every_test_is_complete():
    assert len(TESTS) == 61
    assert set(main.COMBINE_DEFINITIONS) == {s for s, t in TESTS.items() if t["entry"] == "combine"}
    for slug, t in TESTS.items():
        assert t["setup"] and t["steps"] and t["scoring"] and t["note"], slug
        assert t["basis"] in ("tour", "calc", "est", "round"), slug


@pytest.mark.parametrize("team", ["men", "women"])
def test_every_standard_is_worth_its_points(team):
    for slug, t in TESTS.items():
        points = [combine_levels.level_points(slug, team, s) for s in t["standards"][team]]
        assert points == [needed for _, _, needed in combine_levels.LEVELS], slug
        assert all(t["low"] <= s <= t["high"] for s in t["standards"][team]), slug


def test_every_set_covers_the_whole_game():
    names = {t["name"]: t for t in TESTS.values()}
    used = [n for s in combine_levels.CATALOG["sets"] for n in s["tests"]]
    assert len(used) == len(set(used)) == 28
    for s in combine_levels.CATALOG["sets"]:
        assert [names[n]["skill"] for n in s["tests"]] == combine_levels.CATALOG["skills"]


@pytest.mark.parametrize("slug, body, score", [
    ("par_36", {"strokes": [2] * 12 + [3] * 6}, 42),
    ("14_drive_test", {"drives": ["fairway_long2"] * 5 + ["near"] * 5 + ["miss"] * 4}, 25),
    ("wedge_points_test", {"misses": [{"yards": y, "feet": y * 0.3} for y in TESTS["wedge_points_test"]["yards"]]}, 67),
    ("division_playing_test", {"round": {"score": 78, "rating": 73.5, "slope": 130}}, 3.9),
    ("q_school_test", {"total": -7}, -7),
])
def test_scores_are_worked_out_on_the_server(db, api, slug, body, score):
    add_player(db)
    done = api.post(f"/program/tests/{slug}/results", json={**body, "player_id": PLAYER})
    assert done.status_code == 200, done.text
    assert done.json()["score"] == score
    assert done.json()["level_points"] == combine_levels.level_points(slug, "men", score)
    assert db.tables["program_results"][0]["logged_by"] == "coach"


@pytest.mark.parametrize("slug, body, status", [
    ("par_36", {"strokes": [2] * 17}, 400),
    ("14_drive_test", {"drives": ["eagle"] * 14}, 400),
    ("wedge_points_test", {"misses": [{"yards": 60, "feet": 0}] * 30}, 400),
    ("18_putt_test", {"total": 19}, 400),
    ("18_putt_test", {"strokes": [1]}, 400),
    ("wedge_combine", {"total": 20}, 404),
    ("made_up", {"total": 20}, 404),
])
def test_bad_scores_are_refused(db, api, slug, body, status):
    add_player(db)
    assert api.post(f"/program/tests/{slug}/results", json={**body, "player_id": PLAYER}).status_code == status
    assert not db.tables.get("program_results")


def progress(api, player_id=PLAYER):
    return api.get(f"/program/players/{player_id}").json()


def results(*tries):
    """Test day results as (skill, points), oldest first."""
    slugs = {TESTS[t]["skill"]: t for t in program.SETS["winter"]} | {"Tour": program.TOUR_PLAYING_TEST}
    return [{"id": str(i), "test_day_id": "d", "test": slugs[skill], "level_points": points} for i, (skill, points) in enumerate(tries)]


def standing(*tries):
    state = program._replay(results(*tries))
    return program._levels(state), state


def all_six(points):
    return [(s, points) for s in program.SKILLS]


def test_a_new_player_starts_at_level_1():
    p, _ = standing()
    assert (p["now"]["number"], p["now"]["stamp"], p["passed"], p["now"]["left"]) == (1, "team", 0, program.SKILLS)
    assert [lv["number"] for d in p["divisions"] for lv in d["levels"]] + [t["number"] for t in p["tour"]] == list(range(1, 23))


def test_the_path_through_a_division():
    p, _ = standing(*all_six(45))
    assert (p["passed"], p["now"]["number"], p["now"]["left"]) == (6, None, [])  # only the playing test is left
    p, _ = standing(*all_six(45), ("Playing tests", 39))
    assert p["now"]["division"] == "D3" and p["now"]["stamp"] == "team"
    p, _ = standing(*all_six(45), ("Playing tests", 42))
    assert (p["now"]["division"], p["now"]["stamp"], p["now"]["left"]) == ("D3", "lineup", program.SKILLS)
    p, _ = standing(*all_six(45), ("Playing tests", 42), *all_six(50), ("Playing tests", 50))
    assert (p["now"]["division"], p["now"]["stamp"], p["passed"]) == ("D2", "team", 6)


def test_one_hot_score_only_counts_in_its_own_division():
    p, state = standing(*all_six(95), ("Playing tests", 95))
    assert (p["now"]["division"], p["passed"]) == ("D2", 6)  # D3 team and lineup at once, nothing in D2
    assert all(r["passed"] for r in state["results"])


def test_a_miss_keeps_what_was_passed():
    p, state = standing(("Driver", 44), ("Wedges", 20), ("Driver", 10))
    assert [lv["team"] for lv in p["divisions"][0]["levels"]] == [False, False, False, False, False, True]
    assert [r["passed"] for r in state["results"]] == [True, False, False]


def test_all_22_levels():
    divisions = [t for points in (50, 70, 90) for t in (*all_six(points), ("Playing tests", points))]
    p, _ = standing(*divisions, *all_six(100))
    assert (p["passed"], p["now"]["number"]) == (21, 22)
    p, state = standing(*divisions, *all_six(100), *[("Tour", 120)] * 3)
    assert p["passed"] == 21 and not state["results"][-1]["passed"]  # four rounds, however good three are
    p, _ = standing(*divisions, *all_six(100), *[("Tour", v) for v in (90, 100, 120, 90)])
    assert (p["passed"], p["now"]) == (22, None)


DAY = {"day": "2027-01-14", "set_key": "winter", "team": "men"}


@pytest.fixture
def clock(monkeypatch):
    now = {"today": date(2027, 1, 14)}
    monkeypatch.setattr(program, "_today", lambda: now["today"])
    return now


def sign_in(player_id=None):
    me = {"id": player_id, "role": "player", "team": "men"} if player_id else {"id": "coach", "role": "coach", "team": None}
    main.app.dependency_overrides[main.get_current_player] = lambda: me


def body_for(slug, good=True):
    """A perfect or hopeless try at a Winter Sim Set test."""
    t = TESTS[slug]
    if t["entry"] == "combine":
        d = main.COMBINE_DEFINITIONS[slug]
        return {"attempts": [d["results"][0 if good else -1]["code"]] * d["attempts"]}
    if t["entry"] == "misses":
        return {"misses": [{"yards": y, "feet": 0 if good else 700} for y in t["yards"]]}
    return {"total": t["high"] if good else t["low"]}


def take(api, day, slug, good=True, player_id=PLAYER):
    return api.post(f"/program/days/{day}/tests/{slug}", json={**body_for(slug, good), "player_id": player_id})


def statuses(api, index=0):
    return [t["status"] for t in progress(api)["days"][index]["tests"]]


def test_a_test_day_from_start_to_finish(db, api, clock):
    add_player(db)
    day = api.post("/program/days", json=DAY).json()[0]["id"]
    *skills, playing = program.SETS["winter"]
    assert statuses(api) == ["open"] * 6 + ["locked"]
    assert take(api, day, playing).status_code == 409
    for slug in skills[1:]:
        done = take(api, day, slug)
        assert done.status_code == 200 and done.json()["passed"], done.text
    missed = take(api, day, skills[0], good=False).json()
    assert (missed["passed"], missed["needed"], missed["left"]) == (False, 40, ["Short putting"])
    assert take(api, day, skills[0]).status_code == 409  # one try
    assert take(api, day, skills[1]).status_code == 409
    assert statuses(api) == ["failed"] + ["passed"] * 5 + ["locked"]

    # Still locked until the coach makes another day, where only that one is left.
    clock["today"] = date(2027, 1, 28)
    api.post("/program/days", json={"day": "2027-01-28", "set_key": "winter", "player_ids": [PLAYER]})
    assert statuses(api, 1) == ["open"] + ["passed"] * 5 + ["locked"]
    again = progress(api)["days"][1]["id"]
    assert take(api, again, skills[0]).json()["passed"]
    assert statuses(api, 1)[-1] == "open"
    up = take(api, again, playing).json()
    assert up["passed"] and up["moved_up"] and up["now"]["division"] == "D2"
    assert api.get("/program/team?team=men").json()[0]["passed"] == 6
    assert db.tables.get("combine_sessions") is None  # nothing leaks into the everyday stats


def test_passes_carry_over_to_another_set(db, api, clock):
    add_player(db)
    day = api.post("/program/days", json=DAY).json()[0]["id"]
    take(api, day, program.SETS["winter"][0])
    clock["today"] = date(2027, 4, 1)
    api.post("/program/days", json={"day": "2027-04-01", "set_key": "core", "team": "all", "playing_open": False})
    assert statuses(api, 1) == ["passed"] + ["open"] * 5 + ["closed"]


def test_who_can_score_a_test_day(db, api, clock):
    partner, woman = str(UUID(int=2)), str(UUID(int=3))
    add_player(db)
    add_player(db, player_id=partner, name="Partner")
    add_player(db, player_id=woman, team="women", name="Woman")
    day = api.post("/program/days", json=DAY).json()[0]["id"]
    slug, other = program.SETS["winter"][:2]
    assert take(api, day, slug, player_id=woman).status_code == 400
    sign_in(PLAYER)
    assert take(api, day, slug).status_code == 403  # not your own
    sign_in(partner)
    saved = take(api, day, slug).json()
    assert api.delete(f"/program/official/{saved['id']}").status_code == 403
    assert api.post("/program/days", json=DAY).status_code == 403
    clock["today"] = date(2027, 1, 15)
    assert take(api, day, other).status_code == 409
    sign_in()
    assert take(api, day, other).status_code == 200  # the coach can catch up
    assert api.delete(f"/program/days/{day}").status_code == 400
    assert api.delete(f"/program/official/{saved['id']}").status_code == 200
    assert statuses(api)[0] == "missed"


def test_changing_a_test_day(db, api, clock):
    add_player(db)
    day = api.post("/program/days", json=DAY).json()[0]["id"]
    later = {**DAY, "day": "2027-01-21", "set_key": "grass"}
    assert api.put(f"/program/days/{day}", json=later).json()[0]["day"] == "2027-01-21"
    assert statuses(api) == ["upcoming"] * 6 + ["locked"]
    assert take(api, day, "par_18").status_code == 409
    assert api.post("/program/days", json={**DAY, "team": None}).status_code == 400
    assert api.post("/program/days", json={**DAY, "set_key": "nope"}).status_code == 400
    assert api.delete(f"/program/days/{day}").json() == []


def test_the_coach_can_change_a_set(db, api, clock):
    add_player(db)
    sets = lambda: {s["key"]: s["tests"] for s in api.get("/program").json()["sets"]}
    original = sets()
    made_before = api.post("/program/days", json=DAY).json()[0]
    swapped = ["18_putt_test", *original["winter"][1:]]
    assert api.put("/program/sets/winter", json={"tests": swapped}).status_code == 200
    assert sets() == {**original, "winter": swapped}
    assert [t["test"] for t in progress(api)["days"][0]["tests"]] == original["winter"] and made_before["set_key"] == "winter"
    for key, tests, status in (("nope", swapped, 404), ("winter", ["nope"], 400), ("winter", swapped[1:], 400),
                               ("winter", [*swapped[:6], program.TOUR_PLAYING_TEST], 400)):
        assert api.put(f"/program/sets/{key}", json={"tests": tests}).status_code == status
    sign_in(PLAYER)
    assert api.put("/program/sets/winter", json={"tests": swapped}).status_code == 403


def test_everyday_scores_stay_out_of_the_program(db, api):
    add_player(db)
    log(db, "par_36", *[40] * 5)
    log(db, "make_percentage_test", *[40] * 5)
    p = progress(api)
    assert (p["points"], p["passed"], p["tests"]["par_36"]["count"]) == (0, 0, 5)


def test_pre22ure_points_add_up_the_best_of_each_test():
    assert program._pre22ure_points(results(("Driver", 30), ("Driver", 55), ("Driver", 41), ("Wedges", 20))) == 75


def test_everyday_scores_count_everywhere_else(db, api):
    add_player(db)
    log(db, "par_36", 44, 42)       # lower is better
    log(db, "wedge_combine", 23)
    summary = {c["slug"]: c for c in api.get(f"/players/{PLAYER}/combines/summary").json()}
    assert (summary["par_36"]["best"], summary["par_36"]["average"], summary["par_36"]["unit"]) == (42, 43, "strokes")
    assert len(summary) == 14  # the original 13, plus what has been done
    row = api.get("/combine-standings?team=men").json()[0]
    points = [combine_levels.level_points("par_36", "men", 43), combine_levels.level_points("wedge_combine", "men", 23)]
    assert (row["tests_done"], row["level_points"]) == (2, sum(points) / 2)
    week = api.put("/sim/combines", json={"team": "men", "week_start": "2026-12-28", "combines": ["par_36", "wedge_combine"]}).json()
    assert week["teams"]["men"]["players"][0]["scores"] == {"par_36": 42, "wedge_combine": 23}


def test_practice_is_scored_but_never_saved(db, api):
    add_player(db)
    for slug, body, score in (("q_school_test", {"total": -7}, -7), ("make_percentage_test", {"attempts": ["make"] * 30 + ["miss"] * 10}, 30)):
        done = api.post(f"/program/tests/{slug}/practice", json={**body, "player_id": PLAYER})
        assert done.status_code == 200, done.text
        assert done.json() == {"score": score, **combine_levels.rating(slug, "men", score)}
    assert api.post("/program/tests/make_percentage_test/practice", json={"attempts": ["make"]}).status_code == 400
    assert not db.tables.get("program_results") and not db.tables.get("combine_sessions")
    assert progress(api)["points"] == 0


def test_only_the_coach_deletes_scores(db, api):
    add_player(db)
    log(db, "par_36", 42)
    row = db.tables["program_results"][0]["id"]
    main.app.dependency_overrides[main.get_current_player] = lambda: {"id": PLAYER, "role": "player", "team": "men"}
    assert api.delete(f"/program/results/{row}").status_code == 403
    main.app.dependency_overrides[main.get_current_player] = lambda: {"id": "coach", "role": "coach", "team": None}
    assert api.delete(f"/program/results/{row}").status_code == 200
    assert progress(api)["tests"] == {}


def test_it_opens_before_the_database_file_is_run(db, api, monkeypatch):
    add_player(db)
    handle = db.handle

    def no_table(request):
        if request.url.path.endswith(("/program_results", "/program_sets", "/program_test_days", "/program_test_results")):
            return httpx.Response(404, json={"message": "no table", "code": "PGRST205", "hint": None, "details": None})
        return handle(request)
    monkeypatch.setattr(db, "handle", no_table)
    monkeypatch.setattr(main.supabase.postgrest.session, "_transport", httpx.MockTransport(no_table))
    assert api.get("/program").status_code == 200
    assert progress(api)["passed"] == 0
    failed = api.post("/program/tests/q_school_test/results", json={"total": 3, "player_id": PLAYER})
    assert (failed.status_code, failed.json()["detail"]) == (503, program.NOT_READY)
    assert api.put("/program/sets/winter", json={"tests": program.SETS["winter"]}).status_code == 503
    assert api.get("/program/days").json() == []
    assert api.post("/program/days", json=DAY).status_code == 503
    assert api.get("/combine-standings?team=men").json()[0]["level_points"] is None
