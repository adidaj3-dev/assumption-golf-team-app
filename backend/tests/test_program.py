"""The Pre22ure Program: the 61 tests, their scores and the 22 levels."""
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
    """Saved tries, oldest first."""
    combine = TESTS[slug]["entry"] == "combine"
    for i, score in enumerate(scores):
        row = {"id": str(uuid4()), "player_id": PLAYER, "completed_at": f"2027-01-01T12:{i:02}:00+00:00"}
        if combine:
            db.add("combine_sessions", {**row, "combine_type": slug, "attempts": None, "total_points": score})
        else:
            db.add("program_results", {**row, "test": slug, "score": score})


def level_scores(team, column):
    return {slug: TESTS[slug]["standards"][team][column] for slug in program.SKILL_TESTS}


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


def progress(api):
    return api.get(f"/program/players/{PLAYER}").json()


def test_a_new_player_starts_at_level_1(db, api):
    add_player(db)
    p = progress(api)
    assert (p["now"]["number"], p["now"]["stamp"], p["passed"], p["tests"]) == (1, "team", 0, {})
    assert [lv["number"] for d in p["divisions"] for lv in d["levels"]] + [t["number"] for t in p["tour"]] == list(range(1, 23))


def test_a_level_needs_enough_tries_and_is_kept(db, api):
    add_player(db)
    log(db, "make_percentage_test", 30, 30, 30, 30)
    assert progress(api)["passed"] == 0
    log(db, "par_36", 46, 45, 45, 46, 45)  # 45.4 average: the D3 team needs 45.5
    assert progress(api)["divisions"][0]["levels"][2] == {
        "number": 3, "skill": "Short game", "tests": ["par_36"], "team": True, "lineup": False}
    db.tables["program_results"] += [{"id": str(uuid4()), "player_id": PLAYER, "test": "par_36", "score": 60,
                                      "completed_at": f"2027-01-02T12:0{i}:00+00:00"} for i in range(5)]
    p = progress(api)
    assert p["divisions"][0]["levels"][2]["team"]
    assert p["tests"]["par_36"]["average"] == 60 and p["tests"]["par_36"]["best"] == 45


def test_the_path_through_a_division(db, api):
    add_player(db, team="women")
    for slug, score in level_scores("women", 0).items():
        # Combine scores are whole numbers, so these average just over the standard.
        log(db, slug, *[int(score) + 1 if TESTS[slug]["entry"] == "combine" else score] * 5)
    now = progress(api)["now"]
    assert (now["number"], now["test"], now["stamp"]) == (None, "division_playing_test", "team")
    log(db, "division_playing_test", 13, 12, 14)
    assert progress(api)["now"]["stamp"] == "lineup"


def test_the_lineup_playing_test_is_twice_in_a_row(db, api):
    add_player(db)
    log(db, "division_playing_test", 4, 4, 4, 9, 9, 9)
    assert progress(api)["divisions"][0]["playing"] == {"test": "division_playing_test", "team": True, "lineup": False}
    db.tables["program_results"].clear()
    log(db, "division_playing_test", 4, 4, 4, 4, 4, 4)
    assert progress(api)["divisions"][0]["playing"]["lineup"]


def test_all_22_levels(db, api):
    add_player(db)
    for slug, score in level_scores("men", 6).items():
        log(db, slug, *[int(score) + 1 if TESTS[slug]["entry"] == "combine" else score] * 10)
    log(db, "division_playing_test", *[-3] * 6)
    p = progress(api)
    assert (p["passed"], p["now"]["number"]) == (21, 22)
    log(db, "tour_playing_test_level_22", -3, -4, -2, -3)
    p = progress(api)
    assert (p["passed"], p["now"]) == (22, None)


def test_the_coach_can_change_a_set(db, api):
    sets = lambda: {s["key"]: s["tests"] for s in api.get("/program").json()["sets"]}
    original = sets()
    swapped = ["par_18", *original["winter"][1:]]
    assert api.put("/program/sets/winter", json={"tests": swapped}).status_code == 200
    assert sets() == {**original, "winter": swapped}
    for key, tests in (("core", swapped), ("nope", swapped), ("winter", ["nope"])):
        assert api.put(f"/program/sets/{key}", json={"tests": tests}).status_code == 400
    assert api.put("/program/sets/winter", json={"tests": []}).status_code == 422
    main.app.dependency_overrides[main.get_current_player] = lambda: {"id": PLAYER, "role": "player", "team": "men"}
    assert api.put("/program/sets/winter", json={"tests": swapped}).status_code == 403


def test_pre22ure_points(db, api):
    add_player(db)
    assert progress(api)["points"] == 0
    needed = TESTS["par_36"]["standards"]["men"]
    log(db, "par_36", needed[6], needed[6])  # 2 of 5 tries at 100 points
    assert progress(api)["points"] == 40
    log(db, "q_school_test", TESTS["q_school_test"]["standards"]["men"][2])  # one try is a full set
    assert progress(api)["points"] == 100
    log(db, "36_putt_skill_test", TESTS["36_putt_skill_test"]["standards"]["men"][6])  # not in a set
    assert progress(api)["points"] == 100
    api.put("/program/sets/winter", json={"tests": ["36_putt_skill_test"]})
    assert progress(api)["points"] == 120


def test_practice_is_scored_but_never_saved(db, api):
    add_player(db)
    for slug, body, score in (("q_school_test", {"total": -7}, -7), ("make_percentage_test", {"attempts": ["make"] * 30 + ["miss"] * 10}, 30)):
        done = api.post(f"/program/tests/{slug}/practice", json={**body, "player_id": PLAYER})
        assert done.status_code == 200, done.text
        assert done.json() == {"score": score, **combine_levels.rating(slug, "men", score)}
    assert api.post("/program/tests/make_percentage_test/practice", json={"attempts": ["make"]}).status_code == 400
    assert not db.tables.get("program_results") and not db.tables.get("combine_sessions")
    assert progress(api)["points"] == 0


def test_team_board_ranks_by_points(db, api):
    add_player(db, name="Ahead")
    add_player(db, player_id=str(UUID(int=2)), name="A Beginner")
    log(db, "par_36", *[42] * 5)
    board = api.get("/program/team?team=men").json()
    assert [(p["full_name"], p["passed"]) for p in board] == [("Ahead", 3), ("A Beginner", 0)]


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
        if request.url.path.endswith(("/program_results", "/program_sets")):
            return httpx.Response(404, json={"message": "no table", "code": "PGRST205", "hint": None, "details": None})
        return handle(request)
    monkeypatch.setattr(db, "handle", no_table)
    monkeypatch.setattr(main.supabase.postgrest.session, "_transport", httpx.MockTransport(no_table))
    assert api.get("/program").status_code == 200
    assert progress(api)["passed"] == 0
    failed = api.post("/program/tests/q_school_test/results", json={"total": 3, "player_id": PLAYER})
    assert (failed.status_code, failed.json()["detail"]) == (503, program.NOT_READY)
    assert api.put("/program/sets/winter", json={"tests": ["par_18"]}).status_code == 503
