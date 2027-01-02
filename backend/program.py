"""The Pre22ure Program: 22 levels from high school golf to the Tour, earned on
test days the coach sets. Also the 61 skills tests it is built from
(program_tests.json), whose everyday scores count for a player's own stats only.

Levels 1 to 18 are six skills in each of three divisions. Each has two stamps,
"team" and "lineup". A division also has a playing test, which is not a level.
Levels 19 to 21 are Tour skills, and Level 22 is the Tour Playing Test.

A player is always at one of the STAGES. On a test day they get one try at each
skill they haven't passed at that stage. A miss stays locked until their next
test day. When all six are passed the playing test opens, and passing it moves
them to the next stage. A pass belongs to the skill, so it carries over from one
set of tests to another."""
from datetime import date, datetime, timezone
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
STAGES = [(key, stamp, points) for key, _, *both in DIVISIONS for stamp, points in zip(("team", "lineup"), both)] + [("Tour", None, 100)]
SKILLS, PLAYING = combine_levels.CATALOG["skills"][:6], combine_levels.CATALOG["skills"][6]
TOUR_LEVELS = [(19, "Putting", SKILLS[:2]), (20, "Scoring shots", SKILLS[2:4]), (21, "Long game", SKILLS[4:6])]
TOUR_PLAYING_TEST = "tour_playing_test_level_22"
TOUR_ROUNDS = 4  # Level 22 is the average of this many

DRIVE_POINTS = {"fairway_long2": 4, "fairway_long1": 3, "fairway": 2, "near_long2": 3, "near_long1": 2, "near": 1, "miss": 0}
STROKE_SPOTS = {"par_36": 18, "par_18": 9}
SETS = {
    s["key"]: [next(t["slug"] for t in TESTS.values() if t["name"] == name) for name in s["tests"]]
    for s in combine_levels.CATALOG["sets"]
}
NOT_READY = "Saving isn't turned on yet. Your coach has one database step to run first."


# ---------------------------------------------------------------------------
# Skills tests: everyday scores, for a player's own stats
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
    return {**SETS, **{r["key"]: r["tests"] for r in rows if r["key"] in SETS and all(t in TESTS for t in r["tests"])}}


# ---------------------------------------------------------------------------
# Test days and levels
# ---------------------------------------------------------------------------

def _today() -> date:
    return datetime.now(main.TEAM_TIMEZONE).date()


def _or_empty(load) -> list:
    """What it loads, or nothing before the database file has been run."""
    try:
        return load()
    except APIError as err:
        if _missing_table(err):
            return []
        raise


def _days() -> list:
    return _or_empty(lambda: main._fetch_all(
        lambda: main.supabase.table("program_test_days").select("*").order("day").order("id")))


def _official(player_ids: list) -> dict:
    """{player: their test day results, oldest first}"""
    found = {p: [] for p in player_ids}
    for r in _or_empty(lambda: main._fetch_all_by_ids(
            "program_test_results", "id, test_day_id, player_id, test, score, level_points, completed_at", "player_id", player_ids)):
        found[r["player_id"]].append({**r, "score": float(r["score"])})
    for rows in found.values():
        rows.sort(key=lambda r: r["completed_at"])
    return found


def _replay(results: list) -> dict:
    """Goes through a player's results in order. Marks each one with the points it
    needed and whether it passed, and finds the stage they are at now."""
    best = {}  # {(division, skill): points}, only from tries made in that division
    tour_rounds, stage, marked = [], 0, []
    for r in results:
        division, stamp, needed = STAGES[min(stage, len(STAGES) - 1)]
        skill, points = TESTS[r["test"]]["skill"], r["level_points"]
        if r["test"] == TOUR_PLAYING_TEST:
            tour_rounds.append(points)
            points = sum(tour_rounds[-TOUR_ROUNDS:]) / TOUR_ROUNDS  # fewer than four can't reach it
        best[division, skill] = max(points, best.get((division, skill), 0))
        marked.append({**r, "division": division, "stamp": stamp, "needed": needed, "passed": points >= needed})
        while stage < len(STAGES) and all(
                best.get((STAGES[stage][0], s), 0) >= STAGES[stage][2] for s in (*SKILLS, PLAYING)):
            stage += 1
    return {"best": best, "stage": stage, "results": marked}


def _left(state: dict) -> list:
    """The skills still to pass at the player's stage."""
    if state["stage"] == len(STAGES):
        return []
    division, _, needed = STAGES[state["stage"]]
    return [s for s in SKILLS if state["best"].get((division, s), 0) < needed]


def _levels(state: dict) -> dict:
    has = lambda division, skill, points: state["best"].get((division, skill), 0) >= points
    divisions, number = [], 0
    for key, name, team_points, lineup_points in DIVISIONS:
        levels = []
        for skill in SKILLS:
            number += 1
            levels.append({"number": number, "skill": skill, "team": has(key, skill, team_points), "lineup": has(key, skill, lineup_points)})
        divisions.append({
            "key": key, "name": name, "team_points": team_points, "lineup_points": lineup_points, "levels": levels,
            "playing": {"team": has(key, PLAYING, team_points), "lineup": has(key, PLAYING, lineup_points)}})
    tour = [{"number": n, "skill": name, "covers": skills, "done": all(has("Tour", s, 100) for s in skills)} for n, name, skills in TOUR_LEVELS]
    tour.append({"number": 22, "skill": "Tour Playing Test", "covers": [], "done": has("Tour", PLAYING, 100)})

    now = None
    if state["stage"] < len(STAGES):
        division, stamp, needed = STAGES[state["stage"]]
        left = _left(state)
        if division == "Tour":
            at = next(t["number"] for t in tour if not t["done"])
        else:
            at = next((lv["number"] for d in divisions if d["key"] == division for lv in d["levels"] if not lv[stamp]), None)
        now = {"number": at, "division": division, "stamp": stamp, "needed": needed, "left": left}
    passed = sum(lv["team"] for d in divisions for lv in d["levels"]) + sum(t["done"] for t in tour)
    return {"divisions": divisions, "tour": tour, "now": now, "passed": passed}


def _pre22ure_points(results: list) -> int:
    """The best test day result on every test, in level points, added up."""
    best = {}
    for r in results:
        best[r["test"]] = max(r["level_points"], best.get(r["test"], 0))
    return sum(best.values())


def _is_for(day: dict, who: dict) -> bool:
    return who["id"] in day["player_ids"] if day["player_ids"] else who["team"] and day["team"] in (who["team"], "all")


def _day_tests(day: dict, state: dict) -> list:
    """Where the player stands on each of a day's tests: passed, failed, open,
    locked (the playing test, until the six are passed), closed (no playing test
    that day), upcoming or missed."""
    done = {r["test"]: r for r in state["results"] if r["test_day_id"] == day["id"]}
    left, today = _left(state), _today().isoformat()
    at_tour = state["stage"] < len(STAGES) and STAGES[state["stage"]][0] == "Tour"
    found = []
    for slug in day["tests"]:
        playing = TESTS[slug]["skill"] == PLAYING
        if playing and (TOUR_PLAYING_TEST in done or (at_tour and slug not in done)):
            slug = TOUR_PLAYING_TEST
        result = done.get(slug)
        if result:
            status = "passed" if result["passed"] else "failed"
        elif state["stage"] == len(STAGES) or (not playing and TESTS[slug]["skill"] not in left):
            status = "passed"
        elif playing and not day["playing_open"]:
            status = "closed"
        elif playing and left:
            status = "locked"
        else:
            status = "open" if day["day"] == today else "upcoming" if day["day"] > today else "missed"
        found.append({"test": slug, "status": status, "result": result})
    return found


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
            {**s, "tests": sets[s["key"]], "original": SETS[s["key"]], "can_change": True}
            for s in combine_levels.CATALOG["sets"]
        ],
        "tests": [{**t, "standards": combine_levels.standards(slug)} for slug, t in TESTS.items()],
    }


class SetIn(BaseModel):
    tests: list[str]


@router.put("/sets/{key}")
def change_set(key: str, body: SetIn, player=Depends(main.get_current_player)):
    """The coach swaps the tests in a set. Test days already made keep theirs."""
    main._require_coach(player)
    if key not in SETS:
        raise HTTPException(404, "Set not found")
    if any(t not in TESTS or t == TOUR_PLAYING_TEST for t in body.tests):
        raise HTTPException(400, "One of those tests can't go in a set")
    if [TESTS[t]["skill"] for t in body.tests] != combine_levels.CATALOG["skills"]:
        raise HTTPException(400, "A set needs one test for each skill and one playing test")
    _write(lambda: main.supabase.table("program_sets").upsert(
        {"key": key, "tests": body.tests, "updated_at": datetime.now(timezone.utc).isoformat()}, on_conflict="key").execute())
    return get_program(player)


def _write(save):
    try:
        return save()
    except APIError as err:
        if _missing_table(err):
            raise HTTPException(503, NOT_READY)
        raise


def _player(player_id) -> dict:
    rows = main.supabase.table("players").select("id, full_name, team").eq("id", str(player_id)).limit(1).execute().data
    if not rows:
        raise HTTPException(404, "Player not found")
    return rows[0]


@router.get("/players/{player_id}")
def get_progress(player_id: UUID, player=Depends(main.get_current_player)):
    """Their skills test stats, and where they stand in the program."""
    # Any signed-in teammate can look, like every other result in the app.
    who = _player(player_id)
    tests = _results([who["id"]])[who["id"]]
    state = _replay(_official([who["id"]])[who["id"]])
    return {
        **who, **_levels(state), "points": _pre22ure_points(state["results"]),
        "days": [{**_day_out(d), "tests": _day_tests(d, state)} for d in _days() if _is_for(d, who)],
        "tests": {s: _test_summary(s, who["team"], rows) for s, rows in tests.items()},
    }


@router.get("/team")
def get_team(team: Literal["men", "women"], player=Depends(main.get_current_player)):
    roster = main.supabase.table("players").select("id, full_name").eq("team", team).neq("role", "coach").execute().data
    results = _official([p["id"] for p in roster])
    board = []
    for p in roster:
        levels = _levels(_replay(results[p["id"]]))
        board.append({**p, "now": levels["now"], "passed": levels["passed"], "points": _pre22ure_points(results[p["id"]])})
    return sorted(board, key=lambda p: (-p["points"], -p["passed"], p["full_name"]))


class DayIn(BaseModel):
    day: date
    set_key: str
    playing_open: bool = True
    team: Optional[Literal["men", "women", "all"]] = None  # or the players below
    player_ids: list[UUID] = Field(default=[], max_length=60)
    note: Optional[str] = Field(default=None, max_length=300)


def _day_out(day: dict) -> dict:
    return {**{k: day[k] for k in ("id", "day", "set_key", "playing_open", "team", "player_ids", "note")},
            "is_today": day["day"] == _today().isoformat()}


def _day_row(body: DayIn) -> dict:
    if body.set_key not in SETS:
        raise HTTPException(400, "Pick one of the four sets")
    if not body.team and not body.player_ids:
        raise HTTPException(400, "Pick a team or some players")
    return {
        "day": body.day.isoformat(), "set_key": body.set_key, "playing_open": body.playing_open,
        "team": None if body.player_ids else body.team, "player_ids": [str(p) for p in body.player_ids] or None,
        "note": (body.note or "").strip() or None,
    }


def _get_day(day_id) -> dict:
    day = next((d for d in _days() if d["id"] == str(day_id)), None)
    if not day:
        raise HTTPException(404, "Test day not found")
    return day


def _has_results(day_id) -> bool:
    return bool(main.supabase.table("program_test_results").select("id").eq("test_day_id", str(day_id)).limit(1).execute().data)


@router.get("/days")
def list_days(player=Depends(main.get_current_player)):
    return [_day_out(d) for d in _days()]


@router.post("/days")
def add_day(body: DayIn, player=Depends(main.get_current_player)):
    main._require_coach(player)
    row = {**_day_row(body), "tests": _sets()[body.set_key]}
    _write(lambda: main.supabase.table("program_test_days").insert(row).execute())
    return list_days(player)


@router.put("/days/{day_id}")
def change_day(day_id: UUID, body: DayIn, player=Depends(main.get_current_player)):
    main._require_coach(player)
    day, row = _get_day(day_id), _day_row(body)
    if body.set_key != day["set_key"]:
        if _has_results(day_id):
            raise HTTPException(400, "Scores are already in for this day, so its set can't change")
        row["tests"] = _sets()[body.set_key]
    main.supabase.table("program_test_days").update(row).eq("id", str(day_id)).execute()
    return list_days(player)


@router.delete("/days/{day_id}")
def delete_day(day_id: UUID, player=Depends(main.get_current_player)):
    main._require_coach(player)
    _get_day(day_id)
    if _has_results(day_id):
        raise HTTPException(400, "Scores are already in for this day. Delete those first.")
    main.supabase.table("program_test_days").delete().eq("id", str(day_id)).execute()
    return list_days(player)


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
    attempts: Optional[list[str]] = None  # everyday ones go to the combines endpoint instead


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
    row = _write(lambda: main.supabase.table("program_results").insert(
        {"player_id": who["id"], "logged_by": player["id"], "test": slug, "score": score, "detail": detail}).execute()).data[0]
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


WHY_NOT = {
    "passed": "They have already passed this one",
    "failed": "They have used their one try. It opens again on their next test day.",
    "locked": "The playing test opens once all six skills tests are passed",
    "closed": "There is no playing test on this test day",
    "upcoming": "This test day hasn't started yet",
    "missed": "This test day is over. Ask the coach.",
}


@router.post("/days/{day_id}/tests/{slug}")
def log_official(day_id: UUID, slug: str, body: ResultIn, player=Depends(main.get_current_player)):
    """A player's one try at a test on a test day."""
    day, who = _get_day(day_id), _player(body.player_id or player["id"])
    if not _is_for(day, who) or who["team"] not in ("men", "women"):
        raise HTTPException(400, f"This test day isn't for {who['full_name']}")
    if player["role"] != "coach" and who["id"] == player["id"]:
        raise HTTPException(403, "Have a partner or the coach enter your score on a test day")
    before = _replay(_official([who["id"]])[who["id"]])
    spot = next((t for t in _day_tests(day, before) if t["test"] == slug), None)
    if not spot:
        raise HTTPException(404, "That test isn't part of this test day")
    # The coach can still enter a score after the day is over.
    if spot["status"] != "open" and not (spot["status"] == "missed" and player["role"] == "coach"):
        raise HTTPException(409, WHY_NOT[spot["status"]])
    score, detail = _score(TESTS[slug], body)
    rated = combine_levels.rating(slug, who["team"], score)
    try:
        row = main.supabase.table("program_test_results").insert({
            "test_day_id": day["id"], "player_id": who["id"], "logged_by": player["id"], "test": slug,
            "score": score, "detail": detail, "level_points": rated["level_points"],
            "completed_at": datetime.now(timezone.utc).isoformat(),
        }).execute().data[0]
    except APIError as err:
        if err.code == "23505":  # two phones at once
            raise HTTPException(409, WHY_NOT["failed"])
        raise
    state = _replay(_official([who["id"]])[who["id"]])
    mark = next(r for r in state["results"] if r["id"] == row["id"])
    return {"id": row["id"], "score": score, **rated, "passed": mark["passed"], "needed": mark["needed"],
            "moved_up": state["stage"] > before["stage"], "left": _left(state), "now": _levels(state)["now"]}


@router.delete("/official/{result_id}")
def delete_official(result_id: UUID, player=Depends(main.get_current_player)):
    """Gives the player their try back."""
    main._require_coach(player)
    if not main.supabase.table("program_test_results").delete().eq("id", str(result_id)).execute().data:
        raise HTTPException(404, "Score not found")
    return {"deleted": True}
