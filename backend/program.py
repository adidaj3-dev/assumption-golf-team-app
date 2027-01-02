"""The Pre22ure Program: 22 levels from high school golf to the Tour, and the 61
tests behind them (program_tests.json).

Levels 1 to 18 are six skills in each of three divisions. Each has two stamps,
"team" and "lineup". A division also has a playing test, which is not a level.
Levels 19 to 21 are Tour skills, and Level 22 is the Tour Playing Test.
A stamp is kept once it is earned.

The program itself uses four sets of tests, which the coach can change. Pre22ure
points add up a player's level points on every test in them. Practice tries are
scored but never saved."""
from datetime import datetime, timezone
from typing import Annotated, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from postgrest.exceptions import APIError
from pydantic import BaseModel, Field

import combine_levels
import main
from combine_levels import TESTS

router = APIRouter(prefix="/program")

DIVISIONS = [("D3", "High school and D3", 40, 50), ("D2", "D2", 60, 70), ("D1", "D1", 80, 90)]
TOUR_POINTS = 100
TOUR_TRIES = 10
SKILL_TESTS = [next(t["slug"] for t in TESTS.values() if t["skill"] == s and t["core"]) for s in combine_levels.CATALOG["skills"][:6]]
TOUR_LEVELS = [(19, "Putting", SKILL_TESTS[:2]), (20, "Scoring shots", SKILL_TESTS[2:4]), (21, "Long game", SKILL_TESTS[4:6])]
PLAYING_TEST, TOUR_PLAYING_TEST = (t["slug"] for t in TESTS.values() if t["entry"] == "round")

DRIVE_POINTS = {"fairway_long2": 4, "fairway_long1": 3, "fairway": 2, "near_long2": 3, "near_long1": 2, "near": 1, "miss": 0}
STROKE_SPOTS = {"par_36": 18, "par_18": 9}
SETS = {
    s["key"]: [next(t["slug"] for t in TESTS.values() if t["name"] == name) for name in s["tests"]]
    for s in combine_levels.CATALOG["sets"]
}
LEVEL_SET = "core"  # its tests decide the levels, so it can't be changed
NOT_READY = "Saving isn't turned on yet. Your coach has one database step to run first."


# ---------------------------------------------------------------------------
# Results
# ---------------------------------------------------------------------------

def _missing_table(err: APIError) -> bool:
    return err.code in ("PGRST205", "42P01")


def _saved(player_ids: list) -> Optional[list]:
    """Everything logged on the program's own tests. None until the database
    file has been run, so the section still opens before then."""
    try:
        return main._fetch_all_by_ids("program_results", "id, player_id, test, score, completed_at", "player_id", player_ids)
    except APIError as err:
        if _missing_table(err):
            return None
        raise


def _results(player_ids: list) -> dict:
    """{player: {test: [oldest to newest]}}, with the practice combines counted in."""
    found = {p: {} for p in player_ids}
    combines = main._fetch_all_by_ids(
        "combine_sessions", "id, player_id, combine_type, attempts, total_points, completed_at", "player_id", player_ids)
    for s in combines:
        definition = main.COMBINE_DEFINITIONS.get(s["combine_type"])
        if definition:
            found[s["player_id"]].setdefault(s["combine_type"], []).append(
                {"id": s["id"], "score": main._combine_points(s, definition), "at": s["completed_at"], "combine": True})
    for r in _saved(player_ids) or []:
        if r["test"] in TESTS:
            found[r["player_id"]].setdefault(r["test"], []).append(
                {"id": r["id"], "score": float(r["score"]), "at": r["completed_at"], "combine": False})
    for tests in found.values():
        for rows in tests.values():
            rows.sort(key=lambda r: r["at"])
    return found


def _sets() -> dict:
    """{set: its tests}, with the coach's changes."""
    try:
        rows = main.supabase.table("program_sets").select("key, tests").execute().data
    except APIError as err:
        if not _missing_table(err):
            raise
        rows = []
    changed = {r["key"]: [s for s in r["tests"] if s in TESTS] for r in rows}
    return {key: changed.get(key) or tests if key != LEVEL_SET else tests for key, tests in SETS.items()}


# ---------------------------------------------------------------------------
# Levels
# ---------------------------------------------------------------------------

def _averages(rows: list, tries: int) -> list:
    """The average of every run of `tries` results in a row."""
    scores = [r["score"] for r in rows]
    return [sum(scores[i:i + tries]) / tries for i in range(len(scores) - tries + 1)]


def _points(slug: str, team: Optional[str], averages: list) -> list:
    return [p for a in averages if (p := combine_levels.level_points(slug, team, a)) is not None]


def _levels(tests: dict, team: Optional[str]) -> dict:
    best = {slug: max(_points(slug, team, _averages(tests.get(slug, []), TESTS[slug]["tries"])), default=None) for slug in SKILL_TESTS}
    rounds = _points(PLAYING_TEST, team, _averages(tests.get(PLAYING_TEST, []), 3))
    earned = lambda points, needed: points is not None and points >= needed

    divisions, number, now = [], 0, None
    for key, name, team_points, lineup_points in DIVISIONS:
        levels = []
        for skill, slug in zip(combine_levels.CATALOG["skills"], SKILL_TESTS):
            number += 1
            levels.append({"number": number, "skill": skill, "tests": [slug], "team": earned(best[slug], team_points), "lineup": earned(best[slug], lineup_points)})
        playing = {
            "test": PLAYING_TEST, "team": any(p >= team_points for p in rounds),
            # Twice in a row: two sets of three rounds, one straight after the other.
            "lineup": any(min(a, b) >= lineup_points for a, b in zip(rounds, rounds[3:])),
        }
        for stamp in ("team", "lineup"):
            todo = next((lv for lv in levels if not lv[stamp]), None)
            if not now and todo:
                now = {"number": todo["number"], "division": key, "skill": todo["skill"], "test": todo["tests"][0], "stamp": stamp}
            elif not now and not playing[stamp]:
                now = {"number": None, "division": key, "skill": "Playing test", "test": PLAYING_TEST, "stamp": stamp}
        divisions.append({"key": key, "name": name, "team_points": team_points, "lineup_points": lineup_points, "levels": levels, "playing": playing})

    tour = []
    for number, skill, slugs in TOUR_LEVELS:
        done = [any(p >= TOUR_POINTS for p in _points(s, team, _averages(tests.get(s, []), TOUR_TRIES))) for s in slugs]
        tour.append({"number": number, "skill": skill, "tests": slugs, "done": all(done)})
        if not now and not all(done):
            now = {"number": number, "division": "Tour", "skill": skill, "test": slugs[done.index(False)], "stamp": None}
    last = any(p >= TOUR_POINTS for p in _points(TOUR_PLAYING_TEST, team, _averages(tests.get(TOUR_PLAYING_TEST, []), 4)))
    tour.append({"number": 22, "skill": "Tour Playing Test", "tests": [TOUR_PLAYING_TEST], "done": last})
    if not now and not last:
        now = {"number": 22, "division": "Tour", "skill": "Tour Playing Test", "test": TOUR_PLAYING_TEST, "stamp": None}
    passed = sum(lv["team"] for d in divisions for lv in d["levels"]) + sum(t["done"] for t in tour)
    return {"divisions": divisions, "tour": tour, "now": now, "passed": passed}


def _pre22ure_points(tests: dict, team: Optional[str], sets: dict) -> int:
    """Level points on every test in the sets, added up. Each test is the average
    of its latest tries, and a try not done yet counts as 0, so neither one lucky
    day nor one good test is worth much."""
    total = 0
    for slug in {s for slugs in sets.values() for s in slugs}:
        needed = TESTS[slug]["tries"]
        recent = [combine_levels.level_points(slug, team, r["score"]) or 0 for r in tests.get(slug, [])[-needed:]]
        total += sum(recent) / needed
    return int(total + 1e-6)


def _test_summary(slug: str, team: Optional[str], rows: list) -> dict:
    test = TESTS[slug]
    recent = [r["score"] for r in rows[-test["tries"]:]]
    scores = [r["score"] for r in rows]
    return {
        "count": len(rows), "recent_count": len(recent), "tries_for_a_level": test["tries"],
        "average": round(sum(recent) / len(recent), max(1, test["decimals"])),
        "best": (min if test["lower_is_better"] else max)(scores),
        **combine_levels.rating(slug, team, sum(recent) / len(recent)),
        "results": [{**r, **combine_levels.rating(slug, team, r["score"])} for r in rows[:-11:-1]],
    }


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@router.get("")
def get_program(player=Depends(main.get_current_player)):
    sets = _sets()
    return {
        **combine_levels.CATALOG,
        "sets": [
            {**s, "tests": sets[s["key"]], "original": SETS[s["key"]], "can_change": s["key"] != LEVEL_SET}
            for s in combine_levels.CATALOG["sets"]
        ],
        "tests": [{**t, "standards": combine_levels.standards(slug)} for slug, t in TESTS.items()],
    }


class SetIn(BaseModel):
    tests: list[str] = Field(min_length=1, max_length=12)


@router.put("/sets/{key}")
def change_set(key: str, body: SetIn, player=Depends(main.get_current_player)):
    """The coach swaps the tests in a set. Scores already saved are untouched."""
    main._require_coach(player)
    if key not in SETS or key == LEVEL_SET:
        raise HTTPException(400, "That set can't be changed")
    tests = list(dict.fromkeys(body.tests))
    if any(t not in TESTS for t in tests):
        raise HTTPException(400, "One of those tests doesn't exist")
    try:
        main.supabase.table("program_sets").upsert(
            {"key": key, "tests": tests, "updated_at": datetime.now(timezone.utc).isoformat()}, on_conflict="key").execute()
    except APIError as err:
        if _missing_table(err):
            raise HTTPException(503, NOT_READY)
        raise
    return get_program(player)


def _player(player_id) -> dict:
    rows = main.supabase.table("players").select("id, full_name, team").eq("id", str(player_id)).limit(1).execute().data
    if not rows:
        raise HTTPException(404, "Player not found")
    return rows[0]


@router.get("/players/{player_id}")
def get_progress(player_id: UUID, player=Depends(main.get_current_player)):
    # Any signed-in teammate can look, like every other result in the app.
    who = _player(player_id)
    tests = _results([who["id"]])[who["id"]]
    return {**who, **_levels(tests, who["team"]), "points": _pre22ure_points(tests, who["team"], _sets()), "tests": {s: _test_summary(s, who["team"], rows) for s, rows in tests.items()}}


@router.get("/team")
def get_team(team: Literal["men", "women"], player=Depends(main.get_current_player)):
    roster = main.supabase.table("players").select("id, full_name").eq("team", team).neq("role", "coach").execute().data
    results, sets = _results([p["id"] for p in roster]), _sets()
    board = [{**p, **{k: v for k, v in _levels(results[p["id"]], team).items() if k in ("now", "passed")},
              "points": _pre22ure_points(results[p["id"]], team, sets)} for p in roster]
    return sorted(board, key=lambda p: (-p["points"], -p["passed"], p["full_name"]))


class Shot(BaseModel):
    yards: int = Field(ge=20, le=260)
    feet: float = Field(ge=0, le=800)


class Round(BaseModel):
    score: int = Field(ge=50, le=150)
    rating: float = Field(ge=55, le=85)
    slope: int = Field(ge=55, le=155)


class ResultIn(BaseModel):
    """One of these, depending on the test's "entry"."""
    player_id: Optional[UUID] = None  # who it is for, when a partner runs the phone
    total: Optional[float] = None
    strokes: Optional[list[Annotated[int, Field(ge=1, le=12)]]] = None
    drives: Optional[list[str]] = None
    misses: Optional[list[Shot]] = None
    round: Optional[Round] = None
    attempts: Optional[list[str]] = None  # practice only: real ones go to the combines endpoint


def _score(test: dict, body: ResultIn) -> tuple:
    """The test's score, and what it was worked out from."""
    kind = "attempts" if test["entry"] == "combine" else test["entry"]
    given = getattr(body, kind, None)
    if given is None:
        raise HTTPException(400, "That isn't how this test is scored")
    if kind == "attempts":
        return main._score_combine_attempts(test["slug"], given), given
    if kind == "strokes":
        if len(given) != STROKE_SPOTS[test["slug"]]:
            raise HTTPException(400, "Every spot needs a score")
        return sum(given), given
    if kind == "drives":
        if len(given) != 14 or any(d not in DRIVE_POINTS for d in given):
            raise HTTPException(400, "All 14 drives need a result")
        return sum(DRIVE_POINTS[d] for d in given), given
    if kind == "misses":
        if sorted(s.yards for s in given) != sorted(test["yards"]):
            raise HTTPException(400, "Every shot needs a result")
        points = [max(0, min(100, 112 - 4.5 * 100 * s.feet / (s.yards * 3))) for s in given]
        return round(sum(points) / len(points), 1), [s.model_dump() for s in given]
    if kind == "round":
        return round((given.score - given.rating) * 113 / given.slope, 1), given.model_dump()
    if not test["low"] <= given <= test["high"]:  # also refuses NaN
        raise HTTPException(400, f"Enter a score from {test['low']} to {test['high']}")
    return round(given, 2), None


@router.post("/tests/{slug}/results")
def log_result(slug: str, body: ResultIn, player=Depends(main.get_current_player)):
    test = TESTS.get(slug)
    if not test or test["entry"] == "combine":  # those are saved by the combines page
        raise HTTPException(404, "Test not found")
    score, detail = _score(test, body)
    who = _player(body.player_id or player["id"])
    try:
        row = main.supabase.table("program_results").insert(
            {"player_id": who["id"], "logged_by": player["id"], "test": slug, "score": score, "detail": detail}).execute().data[0]
    except APIError as err:
        if _missing_table(err):
            raise HTTPException(503, NOT_READY)
        raise
    return {"id": row["id"], "score": score, **combine_levels.rating(slug, who["team"], score)}


@router.post("/tests/{slug}/practice")
def practice(slug: str, body: ResultIn, player=Depends(main.get_current_player)):
    """Scores a practice try and forgets it."""
    test = TESTS.get(slug)
    if not test:
        raise HTTPException(404, "Test not found")
    score, _ = _score(test, body)
    who = _player(body.player_id or player["id"])
    return {"score": score, **combine_levels.rating(slug, who["team"], score)}


@router.delete("/results/{result_id}")
def delete_result(result_id: UUID, player=Depends(main.get_current_player)):
    if player["role"] != "coach":
        raise HTTPException(403, "Only the coach can delete a score")
    if not main.supabase.table("program_results").delete().eq("id", str(result_id)).execute().data:
        raise HTTPException(404, "Score not found")
    return {"deleted": True}
