"""
Golf Team App — Phase 1 backend
Run with: uvicorn main:app --reload
"""
import json
import logging
import os
import random
import re
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from datetime import time as time_of_day
from typing import Annotated, Literal, Optional
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import FastAPI, HTTPException, Depends, Header, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from supabase import create_client, Client
from dotenv import load_dotenv

import combine_levels
import open_golf

load_dotenv()

# ---------------------------------------------------------------------------
# Setup
# ---------------------------------------------------------------------------

SUPABASE_URL = os.environ["SUPABASE_URL"]
SUPABASE_SERVICE_KEY = os.environ["SUPABASE_SERVICE_KEY"]  # server-side key, never sent to frontend

supabase: Client = create_client(SUPABASE_URL, SUPABASE_SERVICE_KEY)

app = FastAPI(title="Golf Team App API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # tighten to your frontend domain before going live
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def unhandled_error(request: Request, exc: Exception):
    """Without this, an unexpected server error comes back with no CORS
    headers, so the browser hides the real problem behind a generic
    'Failed to fetch'. Return the actual message (and log the traceback) so
    the app can show what went wrong."""
    logging.getLogger("uvicorn.error").exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=500,
        content={"detail": f"Server error: {type(exc).__name__}: {exc}"},
        headers={"Access-Control-Allow-Origin": "*"},
    )


def get_current_player(authorization: Optional[str] = Header(None)) -> dict:
    """Validates the Supabase JWT sent from the frontend and returns the player row."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "Missing auth token")
    token = authorization.split(" ", 1)[1]
    user = supabase.auth.get_user(token)
    if not user or not user.user:
        raise HTTPException(401, "Invalid token")
    player = supabase.table("players").select("*").eq("id", user.user.id).single().execute()
    if not player.data:
        raise HTTPException(404, "Player profile not found")
    return player.data


# Supabase returns at most this many rows per request (its default "Max rows"
# setting) and silently drops the rest. Don't lower that setting below this.
PAGE_SIZE = 1000

# Ids go in the request URL, which has a length limit. 50 full rounds is 900
# holes, so a batch of rounds normally fits in one page.
ID_BATCH_SIZE = 50


def _fetch_all(build_query) -> list:
    """Every row of a query, however many there are. `build_query` returns a
    fresh query each call, and must end its ordering with a unique column
    (id) — otherwise rows can repeat or go missing between pages."""
    rows = []
    while True:
        page = build_query().range(len(rows), len(rows) + PAGE_SIZE - 1).execute().data
        rows.extend(page)
        if len(page) < PAGE_SIZE:
            return rows


def _fetch_all_by_ids(table: str, columns: str, id_column: str, ids: list) -> list:
    """Every row of `table` whose `id_column` is one of `ids`."""
    rows = []
    for i in range(0, len(ids), ID_BATCH_SIZE):
        batch = ids[i:i + ID_BATCH_SIZE]
        rows.extend(_fetch_all(
            lambda: supabase.table(table).select(columns).in_(id_column, batch).order("id")
        ))
    return rows


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------

class HoleIn(BaseModel):
    hole_number: int
    par: int
    handicap: int
    yardage: Optional[int] = None
    tee_box: Optional[str] = None


class CourseIn(BaseModel):
    name: str
    holes: list[HoleIn]


class RoundStartIn(BaseModel):
    course_id: UUID
    tournament_id: Optional[UUID] = None
    round_type: str = "individual"  # 'team' | 'individual' | 'qualifier' | 'tournament'
    event_id: Optional[UUID] = None  # set when round_type == 'tournament'
    event_team_id: Optional[UUID] = None  # set for team-ball formats (scramble, alt shot)
    # Coach: create this round for any player. Non-coach: mark a qualifier-
    # group teammate's scorecard (only valid when round_type == 'qualifier'
    # and both players are in the same qualifier group) — see start_round.
    for_player_id: Optional[UUID] = None


class HoleScoreIn(BaseModel):
    hole_id: UUID
    # Optional (not just nullable) so a request can supply ONLY strokes, or
    # ONLY the stats fields, without the other side's data in the payload at
    # all — see submit_hole_score, which merges whichever fields were
    # actually sent onto whatever's already stored instead of overwriting
    # the whole row. This is what lets a qualifier-group teammate enter your
    # strokes while you separately log your own putts/fairway/GIR for the
    # same hole without either of you erasing the other's entry.
    strokes: Optional[int] = None
    putts: Optional[int] = None
    fairway_hit: Optional[bool] = None
    gir: Optional[bool] = None


class QualifierGroupIn(BaseModel):
    group_number: int
    tee_time: Optional[str] = None
    player_ids: list[UUID] = []


class QualifierGroupsIn(BaseModel):
    groups: list[QualifierGroupIn]


class TournamentIn(BaseModel):
    name: str
    course_id: UUID
    slug: str


class LineupEventIn(BaseModel):
    team: str
    name: str
    course_name: Optional[str] = None
    course_par: Optional[int] = None
    # The tournament on the season schedule this lineup is for.
    schedule_tournament_id: Optional[UUID] = None
    # Which qualifier fills it: rounds played on these dates (both included),
    # and how many rounds each player's total is made of.
    qualifier_start: Optional[date] = None
    qualifier_end: Optional[date] = None
    qualifier_rounds: int = Field(1, ge=1, le=10)
    cut_line: int = Field(5, ge=5, le=8)


class LineupEventPatchIn(BaseModel):
    """Only the fields actually sent are changed."""
    name: Optional[str] = None
    course_name: Optional[str] = None
    course_par: Optional[int] = None
    schedule_tournament_id: Optional[UUID] = None
    qualifier_start: Optional[date] = None
    qualifier_end: Optional[date] = None
    qualifier_rounds: Optional[int] = Field(None, ge=1, le=10)
    cut_line: Optional[int] = Field(None, ge=5, le=8)


class LineupPlayersIn(BaseModel):
    """The whole lineup in order: first five start, the rest are individuals."""
    player_ids: list[UUID]


class LineupRoundIn(BaseModel):
    """A quick-entry (no hole-by-hole) round score for one lineup entry —
    up to 3 per player per tournament."""
    strokes: int


class RoundTotalsIn(BaseModel):
    """A round kept as totals instead of hole-by-hole, course name + par
    typed directly."""
    course_name: str = Field(min_length=1)
    course_par: int = Field(gt=0)
    strokes: int = Field(gt=0)
    putts: Optional[int] = None
    fairways_hit: Optional[int] = None
    fairways_total: Optional[int] = None
    gir_hit: Optional[int] = None
    gir_total: Optional[int] = None


class QuickRoundIn(RoundTotalsIn):
    """Coach entering a round for a player without going hole-by-hole."""
    for_player_id: UUID
    round_type: str
    is_qualifying: bool = False


class QualifyingFlagIn(BaseModel):
    is_qualifying: bool


# ---------------------------------------------------------------------------
# Courses (admin/coach creates these — manual entry for Phase 1;
# OCR auto-fill comes in Phase 4 and will POST to this same endpoint)
# ---------------------------------------------------------------------------

@app.post("/courses")
def create_course(course: CourseIn, player=Depends(get_current_player)):
    _require_coach(player)
    if len(course.holes) not in (9, 18):
        raise HTTPException(400, "Course must have 9 or 18 holes")

    course_row = supabase.table("courses").insert(
        {"name": course.name, "created_by": player["id"]}
    ).execute().data[0]

    holes_payload = [
        {"course_id": course_row["id"], **h.model_dump()} for h in course.holes
    ]
    supabase.table("holes").insert(holes_payload).execute()

    return course_row


@app.get("/courses")
def list_courses():
    """Lists all courses — used to populate the course picker before starting a round."""
    # Every tee box is its own row, so this passes Supabase's 1,000-row page quickly.
    return _fetch_all(
        lambda: supabase.table("courses")
        .select("id, name, created_at, external_id, tee_name, gender, city, state, course_rating, slope_rating")
        .order("name").order("id")
    )


@app.get("/courses/{course_id}")
def get_course(course_id: UUID):
    course = supabase.table("courses").select("*").eq("id", str(course_id)).single().execute().data
    if not course:
        raise HTTPException(404, "Course not found")
    holes = (
        supabase.table("holes")
        .select("*")
        .eq("course_id", str(course_id))
        .order("hole_number")
        .execute()
        .data
    )
    course["holes"] = holes
    return course


# ---------------------------------------------------------------------------
# Course database — search the national course service, import on demand.
#
# Every course in our own `courses`/`holes` tables is one course + one tee
# box (so a round, standings, GSPro tie-ins etc. all point at ONE set of
# holes). Searching hits our saved courses first, then the online course
# service (GolfCourseAPI). When someone picks an online course and a tee,
# it's copied into our database once — from then on it's just a saved
# course, so the database grows by use and nothing re-fetches.
# ---------------------------------------------------------------------------

GOLF_COURSE_API_BASE = os.environ.get("GOLF_COURSE_API_BASE", "https://api.golfcourseapi.com").rstrip("/")
GOLF_COURSE_API_KEY = os.environ.get("GOLF_COURSE_API_KEY")


def _course_api_get(path: str, params: Optional[dict] = None):
    if not GOLF_COURSE_API_KEY:
        raise HTTPException(503, "Online course search isn't set up yet (GOLF_COURSE_API_KEY is missing on the server).")
    url = f"{GOLF_COURSE_API_BASE}{path}"
    if params:
        url += "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(
        url, headers={"Authorization": f"Bearer {GOLF_COURSE_API_KEY}", "Accept": "application/json"}
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            raise HTTPException(502, "The course service rejected our API key.")
        if e.code == 404:
            raise HTTPException(404, "That course wasn't found in the course service.")
        if e.code == 429:
            raise HTTPException(429, "The course service's daily limit was reached — try again later.")
        raise HTTPException(502, f"The course service returned an error ({e.code}).")
    except Exception:
        raise HTTPException(502, "Couldn't reach the course service.")


def _fetch_online_course(external_id: str) -> dict:
    if str(external_id).startswith(open_golf.PREFIX):
        return open_golf.fetch(str(external_id))
    data = _course_api_get(f"/v1/courses/{urllib.parse.quote(str(external_id), safe='')}")
    if isinstance(data, dict) and isinstance(data.get("course"), dict):
        return data["course"]
    return data if isinstance(data, dict) else {}


def _num(value, cast):
    try:
        return cast(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _normalized_tees(course: dict) -> list:
    """Flattens the service's tees (grouped male/female) into one list of
    tee boxes that have a full 9- or 18-hole layout."""
    raw = course.get("tees") or {}
    pairs = []
    if isinstance(raw, dict):
        for gender, tee_list in raw.items():
            for t in tee_list or []:
                pairs.append((gender, t))
    elif isinstance(raw, list):
        for t in raw:
            pairs.append((t.get("gender") or "male", t))
    tees = []
    for gender, t in pairs:
        holes = t.get("holes") or []
        if len(holes) not in (9, 18) or not t.get("tee_name"):
            continue
        tees.append({
            "tee_name": str(t["tee_name"]),
            "gender": "female" if str(gender).lower().startswith("f") else "male",
            "total_yards": _num(t.get("total_yards"), int),
            "par_total": _num(t.get("par_total"), int),
            "course_rating": _num(t.get("course_rating"), float),
            "slope_rating": _num(t.get("slope_rating"), int),
            "holes": holes,
        })
    return tees


def _holes_payload(course_id: str, tee_name: str, holes: list) -> list:
    n = len(holes)
    handicaps = [_num(h.get("handicap"), int) for h in holes]
    if all(x is not None for x in handicaps):
        order = sorted(handicaps)
        handicaps = [order.index(x) + 1 for x in handicaps]  # rank → a clean 1..n stroke index
    else:
        handicaps = list(range(1, n + 1))
    payload = []
    for i, h in enumerate(holes):
        par = _num(h.get("par"), int)
        if par is None or not 3 <= par <= 6:
            raise HTTPException(422, f"The course service has incomplete data for hole {i + 1}. Add this course manually instead.")
        payload.append({
            "course_id": course_id,
            "hole_number": i + 1,
            "par": par,
            "handicap": handicaps[i],
            "yardage": _num(h.get("yardage"), int),
            "tee_box": tee_name,
        })
    return payload


@app.get("/course-search")
def course_search(q: str, online: bool = False, player=Depends(get_current_player)):
    """Search our saved courses. The online course service is only queried
    when asked (online=true) — each call counts against the daily limit, so
    the app only goes online when nothing saved matches or the user asks.

    The backup source (open_golf.py) answers only when the main one is out of
    lookups for the day."""
    q = q.strip()
    if len(q) < 2:
        return {"saved": [], "online": [], "online_enabled": bool(GOLF_COURSE_API_KEY), "online_error": None, "from_backup": False}
    saved = (
        supabase.table("courses")
        .select("id, name, external_id, gender, city, state, tee_name, course_rating, slope_rating")
        .ilike("name", f"%{q}%")
        .order("name")
        .limit(200)  # one row per tee box, and one course can have more than 20
        .execute()
        .data
    )
    online_results, online_error, from_backup = [], None, False
    if online and GOLF_COURSE_API_KEY and len(q) >= 3:
        try:
            data = _course_api_get("/v1/search", {"search_query": q})
            for c in (data.get("courses") or [])[:15]:
                loc = c.get("location") or {}
                online_results.append({
                    "external_id": str(c.get("id")),
                    "club_name": c.get("club_name"),
                    "course_name": c.get("course_name"),
                    "city": loc.get("city"),
                    "state": loc.get("state"),
                })
        except HTTPException as e:
            online_error = e.detail
            if e.status_code == 429:
                try:
                    online_results = open_golf.search(q, _fetch_all(
                        lambda: supabase.table("courses").select("name, club_name, city, state").order("id")
                    ))
                    from_backup, online_error = True, None
                except HTTPException:
                    pass  # the main source's message says it better
    return {
        "saved": saved, "online": online_results, "online_enabled": bool(GOLF_COURSE_API_KEY),
        "online_error": online_error, "from_backup": from_backup,
    }


@app.get("/course-tees")
def course_tees(external_id: str, player=Depends(get_current_player)):
    """The tee boxes available for one online course, flagged if already saved."""
    course = _fetch_online_course(external_id)
    imported = (
        supabase.table("courses").select("id, tee_name, gender").eq("external_id", external_id).execute().data
    )
    tees = []
    for t in _normalized_tees(course):
        local = next((i["id"] for i in imported if i["tee_name"] == t["tee_name"] and i["gender"] == t["gender"]), None)
        tees.append({**{k: v for k, v in t.items() if k != "holes"}, "number_of_holes": len(t["holes"]), "local_course_id": local})
    return {"club_name": course.get("club_name"), "course_name": course.get("course_name"), "tees": tees}


class CourseImportIn(BaseModel):
    external_id: str
    tee_name: str
    gender: str = "male"


@app.post("/course-import")
def course_import(body: CourseImportIn, player=Depends(get_current_player)):
    """Copies an online course, with every tee box, into our own database and
    returns the tee that was picked. Tees already saved are left alone, so
    picking a missing tee also completes a course saved with only some."""
    gender = "female" if body.gender.lower().startswith("f") else "male"
    picked = (body.tee_name, gender)

    def saved_tees():
        rows = (
            supabase.table("courses").select("id, name, tee_name, gender").eq("external_id", body.external_id).execute().data
        )
        return {(r["tee_name"], r["gender"]): {"id": r["id"], "name": r["name"]} for r in rows}

    saved = saved_tees()
    if picked in saved:
        return saved[picked]

    course = _fetch_online_course(body.external_id)
    tees = _normalized_tees(course)
    if not any((t["tee_name"], t["gender"]) == picked for t in tees):
        raise HTTPException(404, "That tee box wasn't found for this course.")
    tees.sort(key=lambda t: (t["tee_name"], t["gender"]) != picked)  # the picked tee first

    club, cname = course.get("club_name"), course.get("course_name")
    base = club or cname or "Course"
    if cname and club and cname != club:
        base = f"{club} — {cname}"
    loc = course.get("location") or {}

    for tee in tees:
        key = (tee["tee_name"], tee["gender"])
        if key in saved:
            continue
        row = None
        try:
            row = supabase.table("courses").insert({
                "name": f"{base} · {tee['tee_name']} ({'Women' if tee['gender'] == 'female' else 'Men'})",
                "created_by": player["id"],
                "external_id": body.external_id,
                "tee_name": tee["tee_name"],
                "gender": tee["gender"],
                "club_name": club,
                "city": loc.get("city"),
                "state": loc.get("state"),
                "country": loc.get("country"),
                "course_rating": tee["course_rating"],
                "slope_rating": tee["slope_rating"],
            }).execute().data[0]
            supabase.table("holes").insert(_holes_payload(row["id"], tee["tee_name"], tee["holes"])).execute()
            saved[key] = {"id": row["id"], "name": row["name"]}
        except Exception:
            if row:
                supabase.table("courses").delete().eq("id", row["id"]).execute()  # no half-saved tees
            if key != picked:
                logging.getLogger("uvicorn.error").warning("Couldn't save tee %s of course %s", key, body.external_id)
                continue  # the picked tee is what the player is waiting for
            # Two people importing the same tee at once — the unique index lets one win.
            found = saved_tees().get(picked)
            if row or not found:
                raise
            saved[picked] = found
    return saved[picked]


# ---------------------------------------------------------------------------
# Tournaments
# ---------------------------------------------------------------------------

@app.post("/tournaments")
def create_tournament(t: TournamentIn, player=Depends(get_current_player)):
    if player["role"] != "coach":
        raise HTTPException(403, "Only coaches can create tournaments")
    row = supabase.table("tournaments").insert(
        {"name": t.name, "course_id": str(t.course_id), "slug": t.slug, "created_by": player["id"]}
    ).execute().data[0]
    return row


@app.get("/tournaments/{slug}/leaderboard")
def get_public_leaderboard(slug: str):
    """Public, unauthenticated endpoint — this is what the family/friends link hits."""
    tournament = (
        supabase.table("tournaments").select("*").eq("slug", slug).single().execute().data
    )
    if not tournament:
        raise HTTPException(404, "Tournament not found")

    rounds = (
        supabase.table("rounds")
        .select("id, completed_at, players!player_id(full_name)")
        .eq("tournament_id", tournament["id"])
        .execute()
        .data
    )

    leaderboard = []
    for r in rounds:
        scores = (
            supabase.table("hole_scores")
            .select("strokes, holes(par)")
            .eq("round_id", r["id"])
            .execute()
            .data
        )
        total_strokes = sum(s["strokes"] for s in scores)
        total_par = sum(s["holes"]["par"] for s in scores)
        leaderboard.append(
            {
                "player_name": r["players"]["full_name"],
                "holes_played": len(scores),
                "total_strokes": total_strokes,
                "score_to_par": total_strokes - total_par,
                "completed": r["completed_at"] is not None,
            }
        )

    leaderboard.sort(key=lambda x: x["score_to_par"])
    return {"tournament_name": tournament["name"], "leaderboard": leaderboard}


# ---------------------------------------------------------------------------
# Rounds & hole-by-hole scoring (players use these)
# ---------------------------------------------------------------------------

VALID_ROUND_TYPES = {"team", "individual", "qualifier", "tournament"}


PLAYABLE_EVENT_FORMATS = {
    "stroke_individual", "stroke_team", "best_ball", "shamble",
    "scramble_2", "scramble_4", "alt_shot", "chapman",
    "stableford", "skins", "match_play", "greyhound_cup", "wolf",
}  # every format now has a working play/leaderboard path

# One ball per team — needs the shared, resumable scorecard (any teammate
# can pick it up). Chapman becomes one-ball after both tee shots, so it
# belongs here even though it starts with two balls.
TEAM_BALL_FORMATS = {"scramble_2", "scramble_4", "alt_shot", "chapman"}

# Everyone plays their own ball, and the team's per-hole result is the BEST
# of the teammates' individual scores that hole. Shamble uses this same math
# once the shared tee shot is chosen — nothing else about it is different
# from Best Ball digitally.
BEST_BALL_STYLE_FORMATS = {"best_ball", "shamble"}

# Formats scored from raw hole-by-hole strokes but with a points-based (not
# score-to-par) leaderboard.
STABLEFORD_POINTS = {-3: 6, -2: 5, -1: 3, 0: 2, 1: 1}  # relative-to-par -> points; 2+ over par = 0

# Formats needing exactly two sides (event_teams) compared head-to-head,
# hole by hole, using the same "best of the side's players" per-hole result
# (a side of 1 player = ordinary singles match play).
HEAD_TO_HEAD_FORMATS = {"match_play", "greyhound_cup"}


@app.post("/rounds/start")
def start_round(r: RoundStartIn, player=Depends(get_current_player)):
    if r.round_type not in VALID_ROUND_TYPES:
        raise HTTPException(400, f"Invalid round_type: {r.round_type}")

    target_player_id = player["id"]
    marked_by = None
    if r.for_player_id is not None:
        target = supabase.table("players").select("id").eq("id", str(r.for_player_id)).single().execute().data
        if not target:
            raise HTTPException(400, "Selected player not found")

        if player["role"] == "coach":
            target_player_id = str(r.for_player_id)
        else:
            # Players keep qualifier cards through /qualifier/start (the
            # marker-rotation flow), never by starting a round for someone else.
            raise HTTPException(403, "Only the coach can enter a round for another player")

    if r.round_type == "tournament":
        if not r.event_id:
            raise HTTPException(400, "event_id is required for a tournament round")
        event = supabase.table("events").select("format_type, status").eq("id", str(r.event_id)).single().execute().data
        if not event:
            raise HTTPException(404, "Event not found")
        if event["status"] == "completed":
            raise HTTPException(400, "This event is over and its result is posted")
        if event["format_type"] not in PLAYABLE_EVENT_FORMATS:
            raise HTTPException(400, f"'{event['format_type']}' rounds aren't playable yet — coming in a later update")

        if event["format_type"] in TEAM_BALL_FORMATS:
            if not r.event_team_id:
                raise HTTPException(400, "event_team_id is required for this format")
            # Confirm this player is actually on that team.
            members = (
                supabase.table("event_team_members")
                .select("player_id")
                .eq("event_team_id", str(r.event_team_id))
                .execute()
                .data
            )
            if not any(m["player_id"] == player["id"] for m in members):
                raise HTTPException(403, "You're not on this team for this event")

            # Resume the team's existing round if one's already in progress,
            # rather than starting a second, competing scorecard.
            existing = (
                supabase.table("rounds")
                .select("*")
                .eq("event_id", str(r.event_id))
                .eq("event_team_id", str(r.event_team_id))
                .is_("completed_at", "null")
                .order("started_at", desc=True)
                .execute()
                .data
            )
            if existing:
                return existing[0]

    row = supabase.table("rounds").insert(
        {
            "player_id": target_player_id,
            "course_id": str(r.course_id),
            "tournament_id": str(r.tournament_id) if r.tournament_id else None,
            "round_type": r.round_type,
            "event_id": str(r.event_id) if r.event_id else None,
            "event_team_id": str(r.event_team_id) if r.event_team_id else None,
            "marked_by": marked_by,
        }
    ).execute().data[0]
    return row


def _can_write_round(round_row: dict, player: dict) -> bool:
    """A round can be written to by whoever started it — OR, for team-ball
    rounds, by any member of that event team, since the whole point is that
    any teammate can pick up the shared scorecard — OR, always, by a coach,
    so mistakes can be corrected without touching the database directly.

    Qualifier cards are the exception: the OFFICIAL strokes are written only
    by the marker (round_row["marked_by"]) — never by the round's own player,
    who instead keeps a separate copy via /rounds/{id}/own-score."""
    if player["role"] == "coach":
        return True
    if round_row.get("marked_by") and round_row.get("round_type") == "qualifier":
        return round_row["marked_by"] == player["id"]
    if round_row["player_id"] == player["id"]:
        return True
    if round_row.get("marked_by") == player["id"]:
        return True
    if round_row.get("event_team_id"):
        members = (
            supabase.table("event_team_members")
            .select("player_id")
            .eq("event_team_id", round_row["event_team_id"])
            .execute()
            .data
        )
        return any(m["player_id"] == player["id"] for m in members)
    return False


@app.post("/rounds/{round_id}/holes")
def submit_hole_score(round_id: UUID, score: HoleScoreIn, player=Depends(get_current_player)):
    round_row = supabase.table("rounds").select("*").eq("id", str(round_id)).single().execute().data
    if not round_row or not _can_write_round(round_row, player):
        raise HTTPException(403, "Not your round")
    if player["role"] != "coach" and round_row.get("marker_signed_at"):
        raise HTTPException(400, "This card is already signed — tap Edit to unsign it before changing a score.")

    hole_id = str(score.hole_id)
    # Only merge in the fields the caller actually sent (model_fields_set),
    # not every field HoleScoreIn knows about — this is what lets a
    # qualifier-group marker send {hole_id, strokes} and the round's own
    # player separately send {hole_id, putts, fairway_hit, gir} for the same
    # hole without either one wiping out what the other already saved.
    provided = score.model_fields_set - {"hole_id"}
    if round_row["round_type"] == "qualifier":
        # Qualifiers are scores only: putts, fairways and greens belong to
        # individual practice, whoever is entering the card.
        provided &= {"strokes"}

    existing = (
        supabase.table("hole_scores")
        .select("*")
        .eq("round_id", str(round_id))
        .eq("hole_id", hole_id)
        .execute()
        .data
    )
    existing_row = existing[0] if existing else None

    if existing_row is None and "strokes" not in provided:
        raise HTTPException(
            400,
            "This hole hasn't been scored yet — ask whoever's marking your card to enter the strokes first.",
        )

    update = {"round_id": str(round_id), "hole_id": hole_id}
    for field in ("strokes", "putts", "fairway_hit", "gir"):
        if field in provided:
            update[field] = getattr(score, field)
        elif existing_row is not None:
            update[field] = existing_row[field]

    row = supabase.table("hole_scores").upsert(
        update, on_conflict="round_id,hole_id",
    ).execute().data[0]
    return row


@app.post("/rounds/{round_id}/complete")
def complete_round(round_id: UUID, player=Depends(get_current_player)):
    round_row = supabase.table("rounds").select("*").eq("id", str(round_id)).single().execute().data
    if not round_row or not _can_write_round(round_row, player):
        raise HTTPException(403, "Not your round")
    if player["role"] != "coach" and round_row.get("marked_by") and round_row.get("round_type") == "qualifier":
        raise HTTPException(403, "Qualifier cards are completed by both players signing the card")

    scores = supabase.table("hole_scores").select("putts").eq("round_id", str(round_id)).execute().data
    total_putts = sum(s["putts"] for s in scores if s["putts"] is not None) or None

    updated = supabase.table("rounds").update(
        {"completed_at": "now()", "total_putts": total_putts}
    ).eq("id", str(round_id)).execute().data[0]
    return updated


@app.get("/rounds/{round_id}/summary")
def round_summary(round_id: UUID, player=Depends(get_current_player)):
    """
    Summary for a single round, at whatever point it's at — this works for a
    finished round OR one still in progress, so it's what powers both the
    'turn' summary after 9 holes and the final summary after 18.
    """
    round_row = supabase.table("rounds").select("*").eq("id", str(round_id)).single().execute().data
    if not round_row:
        raise HTTPException(404, "Round not found")
    # Any signed-in teammate can view any round — small-team transparency.

    scores = (
        supabase.table("hole_scores")
        .select("strokes, putts, fairway_hit, gir, holes(hole_number, par)")
        .eq("round_id", str(round_id))
        .execute()
        .data
    )

    if not scores:
        return {"holes_played": 0}

    total_strokes = sum(s["strokes"] for s in scores)
    total_par = sum(s["holes"]["par"] for s in scores)
    hole_putts = [s["putts"] for s in scores if s["putts"] is not None]
    gir_scores = [s for s in scores if s["gir"] is not None]
    girs_hit = sum(1 for s in gir_scores if s["gir"])
    fairway_scores = [s for s in scores if s["fairway_hit"] is not None]
    fairways_hit = sum(1 for s in fairway_scores if s["fairway_hit"])

    return {
        "holes_played": len(scores),
        "total_strokes": total_strokes,
        "score_to_par": total_strokes - total_par,
        "putts": sum(hole_putts) if hole_putts else None,
        "gir_count": girs_hit,
        "gir_total": len(gir_scores),
        "gir_pct": round(100 * girs_hit / len(gir_scores), 1) if gir_scores else None,
        "fairway_count": fairways_hit,
        "fairway_pct": round(100 * fairways_hit / len(fairway_scores), 1) if fairway_scores else None,
        "round_type": round_row["round_type"],
        "completed": round_row["completed_at"] is not None,
        "started_at": round_row["started_at"],
        "completed_at": round_row["completed_at"],
    }


@app.get("/players/{player_id}/rounds")
def player_rounds(player_id: UUID, player=Depends(get_current_player)):
    """Lists every round a player has (in-progress or completed), newest
    first, with a quick summary of each — used for the coach's per-player
    round history view.

    Batched into a few queries (rounds, all hole_scores, all course holes)
    instead of 2 extra round-trips PER round — the old version was doing
    dozens of sequential Supabase calls for a player with a full season of
    rounds, which was a big part of the app feeling slow."""
    # Any signed-in teammate can view any player's stats/rounds — small-team
    # transparency, not just coach-only.

    rounds = _fetch_all(
        lambda: (
            supabase.table("rounds")
            .select(
                "id, started_at, completed_at, round_type, course_id, event_id, event_team_id, "
                "marked_by, is_qualifying, lineup_entry_id, summary_course_name, summary_par, "
                "summary_strokes, courses(name)"
            )
            .eq("player_id", str(player_id))
            .order("started_at", desc=True)
            .order("id")
        )
    )

    if not rounds:
        return []

    hole_based_ids = [r["id"] for r in rounds if r["summary_strokes"] is None]
    course_ids = list({r["course_id"] for r in rounds if r["course_id"]})

    all_scores = _fetch_all_by_ids("hole_scores", "round_id, strokes, holes(par)", "round_id", hole_based_ids)
    scores_by_round = {}
    for s in all_scores:
        scores_by_round.setdefault(s["round_id"], []).append(s)

    all_holes = _fetch_all_by_ids("holes", "course_id", "course_id", course_ids)
    hole_count_by_course = {}
    for h in all_holes:
        hole_count_by_course[h["course_id"]] = hole_count_by_course.get(h["course_id"], 0) + 1

    results = []
    for r in rounds:
        is_summary = r["summary_strokes"] is not None
        if is_summary:
            holes_played = None
            score_to_par = r["summary_strokes"] - (r["summary_par"] or 0)
            course_name = r["summary_course_name"] or "Unknown course"
            counts_for_standings = False
        else:
            scores = scores_by_round.get(r["id"], [])
            total_strokes = sum(s["strokes"] for s in scores)
            total_par = sum(s["holes"]["par"] for s in scores)
            course_total_holes = hole_count_by_course.get(r["course_id"], 0)
            is_complete_length = len(scores) in (9, 18) and len(scores) == course_total_holes
            holes_played = len(scores)
            score_to_par = (total_strokes - total_par) if scores else None
            course_name = r["courses"]["name"] if r["courses"] else "Unknown course"
            counts_for_standings = (
                r["round_type"] == "team" and r["completed_at"] is not None and is_complete_length
            )
        results.append({
            "id": r["id"],
            "course_id": r["course_id"],
            "course_name": course_name,
            "started_at": r["started_at"],
            "completed_at": r["completed_at"],
            "round_type": r["round_type"],
            "event_id": r["event_id"],
            "event_team_id": r["event_team_id"],
            "marked_by": r["marked_by"],
            "is_qualifying": r["is_qualifying"],
            "is_summary": is_summary,
            "holes_played": holes_played,
            "score_to_par": score_to_par,
            "completed": r["completed_at"] is not None,
            "counts_for_standings": counts_for_standings,
        })
    return results


def _course_hole_count(course_id: str) -> int:
    """How many holes a course has — used to decide whether a round was
    actually played to completion (9 or 18 holes) for standings purposes."""
    holes = supabase.table("holes").select("id").eq("course_id", course_id).execute().data
    return len(holes)


# ---------------------------------------------------------------------------
# Qualifier Groups — 4 tee-time groups the coach sets before a qualifier,
# used to let a player mark a groupmate's scorecard (see start_round and
# _same_qualifier_group) instead of only ever entering their own.
# ---------------------------------------------------------------------------

@app.get("/qualifier/groups")
def get_qualifier_groups(player=Depends(get_current_player)):
    """All 4 groups with their members — used by the coach's setup screen."""
    groups = (
        supabase.table("qualifier_groups")
        .select("id, group_number, tee_time")
        .order("group_number")
        .execute()
        .data
    )
    members = (
        supabase.table("qualifier_group_members")
        .select("qualifier_group_id, players(id, full_name)")
        .execute()
        .data
    )
    members_by_group = {}
    for m in members:
        members_by_group.setdefault(m["qualifier_group_id"], []).append(m["players"])

    return [
        {
            "group_number": g["group_number"],
            "tee_time": g["tee_time"],
            "members": sorted(members_by_group.get(g["id"], []), key=lambda p: p["full_name"]),
        }
        for g in groups
    ]


@app.put("/qualifier/groups")
def save_qualifier_groups(body: QualifierGroupsIn, player=Depends(get_current_player)):
    """Coach-only: replaces all 4 groups wholesale — the coach re-sets these
    before each qualifier rather than maintaining event-by-event history."""
    if player["role"] != "coach":
        raise HTTPException(403, "Coach access only")
    if len(body.groups) > 4 or any(g.group_number not in (1, 2, 3, 4) for g in body.groups):
        raise HTTPException(400, "There can only be groups numbered 1 through 4")

    existing_ids = [g["id"] for g in supabase.table("qualifier_groups").select("id").execute().data]
    if existing_ids:
        supabase.table("qualifier_group_members").delete().in_("qualifier_group_id", existing_ids).execute()
        supabase.table("qualifier_groups").delete().in_("id", existing_ids).execute()

    for g in body.groups:
        row = supabase.table("qualifier_groups").insert(
            {"group_number": g.group_number, "tee_time": g.tee_time}
        ).execute().data[0]
        if g.player_ids:
            supabase.table("qualifier_group_members").insert(
                [{"qualifier_group_id": row["id"], "player_id": str(pid)} for pid in g.player_ids]
            ).execute()

    return get_qualifier_groups(player)


@app.get("/qualifier/my-group")
def get_my_qualifier_group(player=Depends(get_current_player)):
    """The current player's own group + groupmates — used to offer 'mark a
    teammate's scorecard' when starting a Qualifier round. Returns an empty
    group if the coach hasn't assigned one (so the frontend can just fall
    through to the normal course picker)."""
    membership = (
        supabase.table("qualifier_group_members")
        .select("qualifier_group_id")
        .eq("player_id", player["id"])
        .execute()
        .data
    )
    if not membership:
        return {"group_number": None, "tee_time": None, "members": []}

    group_id = membership[0]["qualifier_group_id"]
    group = supabase.table("qualifier_groups").select("group_number, tee_time").eq("id", group_id).single().execute().data
    members = (
        supabase.table("qualifier_group_members")
        .select("players(id, full_name)")
        .eq("qualifier_group_id", group_id)
        .execute()
        .data
    )
    return {
        "group_number": group["group_number"],
        "tee_time": group["tee_time"],
        "members": sorted((m["players"] for m in members), key=lambda p: p["full_name"]),
    }


# ---------------------------------------------------------------------------
# Qualifier scoring — rotation inside each group, two copies, sign the card.
#
# Group members are sorted (name, then id) and arranged in a circle: each
# player keeps the NEXT player's official score, and the PREVIOUS player keeps
# theirs. Each player also keeps their own score as a second copy. So every
# player has two rounds rows involved:
#   - their own round   (player_id = me,     marked_by = my marker)
#       official strokes  -> hole_scores        (entered by my marker)
#       my own copy       -> round_own_scores   (entered by me)
#   - the round they mark (player_id = target, marked_by = me)
# Nobody records stats on a qualifier. Once every hole is in and the official
# and own copies match for both cards, each player hits Sign Card; a round
# completes (and so counts toward averages / the player's profile) only when
# BOTH its marker and its player have signed.
# ---------------------------------------------------------------------------

class QualifierStartIn(BaseModel):
    course_id: UUID


class OwnScoreIn(BaseModel):
    hole_id: UUID
    strokes: int


def _qualifier_assignments(player_id: str):
    membership = (
        supabase.table("qualifier_group_members")
        .select("qualifier_group_id")
        .eq("player_id", player_id)
        .execute()
        .data
    )
    if not membership:
        return None
    members = (
        supabase.table("qualifier_group_members")
        .select("players(id, full_name, role)")
        .eq("qualifier_group_id", membership[0]["qualifier_group_id"])
        .execute()
        .data
    )
    people = sorted(
        (m["players"] for m in members if m["players"] and m["players"].get("role") != "coach"),
        key=lambda p: (p["full_name"].lower(), p["id"]),
    )
    ids = [p["id"] for p in people]
    if player_id not in ids or len(people) < 2:
        return None
    i = ids.index(player_id)
    return {
        "members": people,
        "target": people[(i + 1) % len(people)],  # whose card I keep
        "marker": people[(i - 1) % len(people)],  # who keeps mine
    }


def _open_qualifier_round(player_id: str, marker_id: str):
    rows = (
        supabase.table("rounds")
        .select("*")
        .eq("player_id", player_id)
        .eq("round_type", "qualifier")
        .is_("completed_at", "null")
        .execute()
        .data
    )
    return next((r for r in rows if r.get("marked_by") == marker_id), None)


def _ensure_qualifier_round(player_id: str, marker_id: str, course_id: str) -> dict:
    existing = _open_qualifier_round(player_id, marker_id)
    if existing:
        return existing
    try:
        return supabase.table("rounds").insert(
            {"player_id": player_id, "course_id": course_id, "round_type": "qualifier", "marked_by": marker_id}
        ).execute().data[0]
    except Exception:
        # Two groupmates starting at the same instant can both try to create
        # the same card — the unique index lets one win; pick up the winner.
        again = _open_qualifier_round(player_id, marker_id)
        if again:
            return again
        raise


def _round_has_scores(round_id: str) -> bool:
    return bool(supabase.table("hole_scores").select("id").eq("round_id", round_id).limit(1).execute().data)


def _my_qualifier_cards(player_id: str, include_completed: bool = False) -> dict:
    assignment = _qualifier_assignments(player_id)
    base = {
        "assignment": {"target": assignment["target"], "marker": assignment["marker"]} if assignment else None,
        "active": False, "course_id": None, "course_name": None, "holes": [], "mine": None, "marking": None,
    }

    if not assignment:
        return base

    def latest(rows):
        rows = [r for r in rows if include_completed or r["completed_at"] is None]
        rows.sort(key=lambda r: r["started_at"], reverse=True)
        return rows[0] if rows else None

    # Only cards matching the CURRENT rotation count — a stray in-progress
    # round from an older group arrangement is ignored here.
    mine_row = latest([
        r for r in supabase.table("rounds").select("*").eq("player_id", player_id).eq("round_type", "qualifier").execute().data
        if r.get("marked_by") == assignment["marker"]["id"]
    ])
    marking_row = latest([
        r for r in supabase.table("rounds").select("*").eq("marked_by", player_id).eq("round_type", "qualifier").execute().data
        if r["player_id"] == assignment["target"]["id"]
    ])
    rows = [r for r in (mine_row, marking_row) if r]
    if not rows:
        return base

    course_id = rows[0]["course_id"]
    holes = (
        supabase.table("holes")
        .select("id, hole_number, par, handicap, yardage")
        .eq("course_id", course_id)
        .order("hole_number")
        .execute()
        .data
    )
    course = supabase.table("courses").select("name").eq("id", course_id).single().execute().data
    round_ids = [r["id"] for r in rows]
    official = supabase.table("hole_scores").select("round_id, hole_id, strokes").in_("round_id", round_ids).execute().data
    own = supabase.table("round_own_scores").select("round_id, hole_id, strokes").in_("round_id", round_ids).execute().data
    people_ids = list({x for r in rows for x in (r["player_id"], r["marked_by"])})
    names = {
        p["id"]: p["full_name"]
        for p in supabase.table("players").select("id, full_name").in_("id", people_ids).execute().data
    }

    def build(r, kind):
        off = {s["hole_id"]: s["strokes"] for s in official if s["round_id"] == r["id"]}
        ow = {s["hole_id"]: s["strokes"] for s in own if s["round_id"] == r["id"]}
        hole_rows, missing, mismatched = [], [], []
        for h in holes:
            o, w = off.get(h["id"]), ow.get(h["id"])
            hole_rows.append({"hole_id": h["id"], "hole_number": h["hole_number"], "par": h["par"], "official": o, "own": w})
            if o is None or w is None:
                missing.append(h["hole_number"])
            elif o != w:
                mismatched.append(h["hole_number"])
        return {
            "kind": kind,
            "round_id": r["id"],
            "player_id": r["player_id"],
            "player_name": names.get(r["player_id"], "Unknown"),
            "marker_id": r["marked_by"],
            "marker_name": names.get(r["marked_by"], "Unknown"),
            "holes": hole_rows,
            "official_total": sum(off.values()) if off else None,
            "own_total": sum(ow.values()) if ow else None,
            "missing": missing,
            "mismatched": mismatched,
            "ready": bool(holes) and not missing and not mismatched,
            "marker_signed": bool(r.get("marker_signed_at")),
            "player_signed": bool(r.get("player_signed_at")),
            "completed": r["completed_at"] is not None,
        }

    base.update({
        "active": True,
        "course_id": course_id,
        "course_name": course["name"] if course else "Unknown course",
        "holes": holes,
        "mine": build(mine_row, "mine") if mine_row else None,
        "marking": build(marking_row, "marking") if marking_row else None,
    })
    return base


@app.get("/qualifier/my-cards")
def qualifier_my_cards(include_completed: bool = False, player=Depends(get_current_player)):
    return _my_qualifier_cards(player["id"], include_completed)


@app.post("/qualifier/start")
def start_qualifier(body: QualifierStartIn, player=Depends(get_current_player)):
    if player["role"] == "coach":
        raise HTTPException(403, "Qualifier cards are kept by the players in each group")
    a = _qualifier_assignments(player["id"])
    if not a:
        raise HTTPException(400, "You're not in a qualifier group with at least one other player yet — ask your coach.")

    me, target, marker = player["id"], a["target"]["id"], a["marker"]["id"]
    mine = _open_qualifier_round(me, marker)
    theirs = _open_qualifier_round(target, me)

    # If either card already exists, its course wins so both cards (and every
    # hole id written to them) are always for the same course.
    course_id = str((mine or theirs or {}).get("course_id") or body.course_id)
    mine = mine or _ensure_qualifier_round(me, marker, course_id)
    theirs = theirs or _ensure_qualifier_round(target, me, course_id)

    if mine["course_id"] != theirs["course_id"]:
        if not _round_has_scores(theirs["id"]):
            supabase.table("rounds").update({"course_id": mine["course_id"]}).eq("id", theirs["id"]).execute()
        elif not _round_has_scores(mine["id"]):
            supabase.table("rounds").update({"course_id": theirs["course_id"]}).eq("id", mine["id"]).execute()
        else:
            raise HTTPException(409, "Your card and your groupmate's card are on different courses — ask your coach to sort it out.")
    return _my_qualifier_cards(me)


@app.post("/rounds/{round_id}/own-score")
def submit_own_score(round_id: UUID, body: OwnScoreIn, player=Depends(get_current_player)):
    """The player's OWN copy of their qualifier score — kept separately from
    the official strokes their marker enters, so the two can be compared."""
    round_row = supabase.table("rounds").select("*").eq("id", str(round_id)).single().execute().data
    if not round_row or round_row["round_type"] != "qualifier" or not round_row.get("marked_by"):
        raise HTTPException(400, "Only a marked qualifier card has an own-score copy")
    is_coach = player["role"] == "coach"
    if round_row["player_id"] != player["id"] and not is_coach:
        raise HTTPException(403, "Not your card")
    if not is_coach and (round_row.get("player_signed_at") or round_row["completed_at"]):
        raise HTTPException(400, "This card is already signed — tap Edit to unsign it before changing a score.")
    if body.strokes < 1 or body.strokes > 20:
        raise HTTPException(400, "Enter a score between 1 and 20")
    hole = (
        supabase.table("holes").select("id").eq("id", str(body.hole_id)).eq("course_id", round_row["course_id"]).execute().data
    )
    if not hole:
        raise HTTPException(400, "That hole isn't on this round's course")
    return supabase.table("round_own_scores").upsert(
        {"round_id": str(round_id), "hole_id": str(body.hole_id), "strokes": body.strokes},
        on_conflict="round_id,hole_id",
    ).execute().data[0]


def _card_problem(card: dict) -> Optional[str]:
    if card["ready"]:
        return None
    who = "your" if card["kind"] == "mine" else f"{card['player_name']}'s"
    if card["missing"]:
        return f"Holes {', '.join(map(str, card['missing']))} still need a score on {who} card (both copies)."
    return f"The two copies of {who} card don't match on hole(s) {', '.join(map(str, card['mismatched']))}."


@app.post("/qualifier/sign")
def sign_qualifier_cards(player=Depends(get_current_player)):
    state = _my_qualifier_cards(player["id"])
    cards = [c for c in (state["mine"], state["marking"]) if c]
    if not cards:
        raise HTTPException(400, "You don't have a qualifier card in progress")
    for c in cards:
        problem = _card_problem(c)
        if problem:
            raise HTTPException(400, problem)

    now = datetime.now(timezone.utc).isoformat()
    for c in cards:
        field = "player_signed_at" if c["kind"] == "mine" else "marker_signed_at"
        supabase.table("rounds").update({field: now}).eq("id", c["round_id"]).execute()
        row = supabase.table("rounds").select("marker_signed_at, player_signed_at").eq("id", c["round_id"]).single().execute().data
        if row["marker_signed_at"] and row["player_signed_at"]:
            # Both signatures in: the round is official and lands in the
            # player's profile / averages from here on.
            supabase.table("rounds").update({"completed_at": now}).eq("id", c["round_id"]).execute()
    return _my_qualifier_cards(player["id"], include_completed=True)


@app.post("/qualifier/unsign")
def unsign_qualifier_cards(player=Depends(get_current_player)):
    state = _my_qualifier_cards(player["id"], include_completed=True)
    cards = [c for c in (state["mine"], state["marking"]) if c]
    if any(c["completed"] for c in cards):
        raise HTTPException(400, "This card is already final — ask your coach if something needs to change.")
    for c in cards:
        field = "player_signed_at" if c["kind"] == "mine" else "marker_signed_at"
        supabase.table("rounds").update({field: None}).eq("id", c["round_id"]).execute()
    return _my_qualifier_cards(player["id"], include_completed=True)


# ---------------------------------------------------------------------------
# Lineups — one per team per tournament, filled from qualifier scores.
#
# Until the coach sets it, a lineup is worked out from the qualifier every
# time it's read: the best eight take slots 1-8. Slots 1-5 are the starting
# lineup and 6-8 are the individual spots, used in order down to the cut line
# (5-8), which is how many players the coach can take that week.
#
# The coach can set the lineup by hand at any point (coach_set). From then on
# the players are stored in lineup_entries and new qualifier scores no longer
# move it, until the coach goes back to following the qualifier. Tournament
# rounds hang off lineup_entries, so a lineup has to be set before it's scored.
# ---------------------------------------------------------------------------

STARTING_SPOTS = 5
LINEUP_SPOTS = 8
TEAM_TIMEZONE = ZoneInfo("America/New_York")  # qualifier dates are days on campus


def _lineup_category(slot: int, cut_line: int) -> str:
    if slot > cut_line:
        return "Below Cut Line"
    return "Starting Lineup" if slot <= STARTING_SPOTS else "Individual"


def _qualifier_ranking(event: dict) -> list:
    """The team ranked by its qualifier scores for this lineup.

    Each player's total to par covers their first `qualifier_rounds` full
    qualifier rounds started within the lineup's dates. Players who have
    finished more of those rounds rank ahead of players who have finished
    fewer. Ties go to the better final round, then its last 9, 6, 3 and 1
    holes; anyone still level is marked "coach", for the coach to decide.
    Players without a finished round are listed last, with no rank."""
    if not event.get("qualifier_start") or not event.get("qualifier_end"):
        return []

    roster = (
        supabase.table("players")
        .select("id, full_name")
        .eq("team", event["team"])
        .neq("role", "coach")
        .execute()
        .data
    )
    first_day = date.fromisoformat(event["qualifier_start"])
    day_after = date.fromisoformat(event["qualifier_end"]) + timedelta(days=1)
    starts_at, ends_at = (
        datetime.combine(d, time_of_day.min, TEAM_TIMEZONE).astimezone(timezone.utc).isoformat()
        for d in (first_day, day_after)
    )
    rounds = _fetch_all(
        lambda: (
            supabase.table("rounds")
            .select("id, player_id, course_id, started_at, summary_strokes, summary_par")
            .in_("player_id", [p["id"] for p in roster])
            .eq("round_type", "qualifier")
            .not_.is_("completed_at", "null")
            .gte("started_at", starts_at)
            .lt("started_at", ends_at)
            .order("started_at")
            .order("id")
        )
    ) if roster else []

    hole_based = [r for r in rounds if r["summary_strokes"] is None]
    scores_by_round = {}
    for s in _fetch_all_by_ids(
        "hole_scores", "round_id, strokes, holes(hole_number, par)", "round_id", [r["id"] for r in hole_based]
    ):
        scores_by_round.setdefault(s["round_id"], []).append(s)
    hole_count_by_course = {}
    for h in _fetch_all_by_ids("holes", "course_id", "course_id", list({r["course_id"] for r in hole_based})):
        hole_count_by_course[h["course_id"]] = hole_count_by_course.get(h["course_id"], 0) + 1

    cards = {}  # player id -> their counted rounds, oldest first
    for r in rounds:
        if r["summary_strokes"] is not None:
            holes, strokes, par = None, r["summary_strokes"], r["summary_par"] or 0
        else:
            scores = scores_by_round.get(r["id"], [])
            if len(scores) not in (9, 18) or len(scores) != hole_count_by_course.get(r["course_id"], 0):
                continue
            scores.sort(key=lambda s: s["holes"]["hole_number"])
            holes = [s["strokes"] - s["holes"]["par"] for s in scores]
            strokes, par = sum(s["strokes"] for s in scores), sum(s["holes"]["par"] for s in scores)
        counted = cards.setdefault(r["player_id"], [])
        if len(counted) < event["qualifier_rounds"]:
            counted.append({"strokes": strokes, "to_par": strokes - par, "holes": holes})

    ranking, level = [], {}
    for p in sorted(roster, key=lambda p: p["full_name"].lower()):
        counted = cards.get(p["id"], [])
        entry = {
            "player_id": p["id"],
            "full_name": p["full_name"],
            "rank": None,
            "rounds": [{"strokes": c["strokes"], "to_par": c["to_par"]} for c in counted],
            "to_par": sum(c["to_par"] for c in counted) if counted else None,
            "tiebreak": None,  # "scorecard" | "coach" when level with someone
        }
        ranking.append(entry)
        if counted:
            level.setdefault((-len(counted), entry["to_par"]), []).append((entry, counted[-1]))

    def last_holes(card):
        return tuple(sum(card["holes"][-n:]) for n in (9, 6, 3, 1))

    order = {}
    for (rounds_key, to_par), tied in level.items():
        # A round entered as a total has no holes to compare, so the last-holes
        # steps only apply when everyone level after the final round has them.
        no_holes = {c["to_par"] for _, c in tied if c["holes"] is None}
        keys = [
            (rounds_key, to_par, c["to_par"], () if c["to_par"] in no_holes else last_holes(c))
            for _, c in tied
        ]
        for (entry, _), key in zip(tied, keys):
            order[entry["player_id"]] = key
            if len(tied) > 1:
                entry["tiebreak"] = "coach" if keys.count(key) > 1 else "scorecard"

    ranking.sort(key=lambda e: (e["to_par"] is None, order.get(e["player_id"], ())))
    for i, e in enumerate(ranking):
        if e["to_par"] is not None:
            e["rank"] = i + 1
    return ranking


def _lineup_event_or_404(lineup_event_id: UUID) -> dict:
    rows = supabase.table("lineup_events").select("*").eq("id", str(lineup_event_id)).execute().data
    if not rows:
        raise HTTPException(404, "Lineup not found")
    return rows[0]


def _lineup_entries(lineup_event_id: UUID) -> list:
    return (
        supabase.table("lineup_entries")
        .select("id, slot, player_id, players(id, full_name)")
        .eq("lineup_event_id", str(lineup_event_id))
        .order("slot")
        .execute()
        .data
    )


def _lineup_rounds(event: dict, entries: list) -> list:
    """The tournament scores of the players in a lineup. When the lineup is
    for a tournament on the schedule, that's every score saved for the
    tournament, whether it was typed in here, on the tournament's own page,
    or filled in from the recap."""
    if not entries:
        return []
    query = supabase.table("rounds").select(
        "id, player_id, lineup_entry_id, tournament_round, summary_strokes, summary_par, completed_at"
    )
    if not event.get("schedule_tournament_id"):
        return query.in_("lineup_entry_id", [e["id"] for e in entries]).order("completed_at").execute().data
    entry_ids = {e["player_id"]: e["id"] for e in entries}
    rounds = (
        query.eq("schedule_tournament_id", event["schedule_tournament_id"])
        .in_("player_id", list(entry_ids)).order("tournament_round").execute().data
    )
    return [{**r, "lineup_entry_id": entry_ids[r["player_id"]]} for r in rounds]


def _move_lineup_rounds(entries: list, tournament_id: Optional[str]):
    """Scores typed into a lineup follow it to the tournament it's now for."""
    rounds = (
        supabase.table("rounds").select("id, player_id, schedule_tournament_id")
        .in_("lineup_entry_id", [e["id"] for e in entries]).order("completed_at").execute().data
    ) if entries else []
    if tournament_id:
        rounds = [r for r in rounds if r["schedule_tournament_id"] != tournament_id]
    if not rounds:
        return
    if tournament_id and (
        supabase.table("rounds").select("id").eq("schedule_tournament_id", tournament_id)
        .in_("player_id", list({r["player_id"] for r in rounds})).limit(1).execute().data
    ):
        raise HTTPException(400, "That tournament already has scores for these players, so they'd count twice")
    played = {}
    for r in rounds:
        played[r["player_id"]] = played.get(r["player_id"], 0) + 1
        supabase.table("rounds").update({
            "schedule_tournament_id": tournament_id,
            "tournament_round": played[r["player_id"]] if tournament_id else None,
        }).eq("id", r["id"]).execute()


def _check_lineup_dates(start, end):
    if (start is None) != (end is None):
        raise HTTPException(400, "Set both the first and last qualifier day, or neither")
    if start and str(end) < str(start):
        raise HTTPException(400, "The last qualifier day can't be before the first")


@app.post("/lineups")
def create_lineup(body: LineupEventIn, player=Depends(get_current_player)):
    _require_coach(player)
    if body.team not in ("men", "women"):
        raise HTTPException(400, "team must be 'men' or 'women'")
    _check_lineup_dates(body.qualifier_start, body.qualifier_end)
    row = body.model_dump(mode="json")
    if row["schedule_tournament_id"] is None:
        del row["schedule_tournament_id"]
    event = supabase.table("lineup_events").insert(
        {**row, "coach_set": False, "created_by": player["id"]}
    ).execute().data[0]
    return get_lineup(UUID(event["id"]), player)


@app.get("/lineups")
def list_lineups(team: str, player=Depends(get_current_player)):
    if team not in ("men", "women"):
        raise HTTPException(400, "team must be 'men' or 'women'")
    return (
        supabase.table("lineup_events")
        .select("*")
        .eq("team", team)
        .order("created_at", desc=True)
        .execute()
        .data
    )


@app.patch("/lineups/{lineup_event_id}")
def update_lineup(lineup_event_id: UUID, body: LineupEventPatchIn, player=Depends(get_current_player)):
    """Coach-only: the tournament details, the qualifier dates and the cut line."""
    _require_coach(player)
    event = _lineup_event_or_404(lineup_event_id)
    changes = body.model_dump(mode="json", exclude_unset=True)
    for field in ("name", "qualifier_rounds", "cut_line"):
        if field in changes and not changes[field]:
            raise HTTPException(400, f"{field} can't be blank")
    merged = {**event, **changes}
    _check_lineup_dates(merged.get("qualifier_start"), merged.get("qualifier_end"))

    # Tournament scores keep their own copy of the course, so a corrected par
    # has to reach the ones already entered.
    round_ids = []
    if any(f in changes and changes[f] != event.get(f) for f in ("course_name", "course_par")):
        round_ids = [r["id"] for r in _lineup_rounds(event, _lineup_entries(lineup_event_id))]
    if round_ids and merged["course_par"] is None:
        raise HTTPException(400, "Course par is needed once tournament scores are in")

    if merged.get("schedule_tournament_id") != event.get("schedule_tournament_id"):
        _move_lineup_rounds(_lineup_entries(lineup_event_id), merged["schedule_tournament_id"])
    if changes:
        supabase.table("lineup_events").update(changes).eq("id", str(lineup_event_id)).execute()
    if round_ids:
        supabase.table("rounds").update(
            {"summary_course_name": merged["course_name"], "summary_par": merged["course_par"]}
        ).in_("id", round_ids).execute()
    return get_lineup(lineup_event_id, player)


@app.put("/lineups/{lineup_event_id}/players")
def set_lineup_players(lineup_event_id: UUID, body: LineupPlayersIn, player=Depends(get_current_player)):
    """Coach-only: sets the lineup by hand, in order. This is both the
    override and the way to lock in the qualifier result."""
    _require_coach(player)
    event = _lineup_event_or_404(lineup_event_id)
    ids = [str(pid) for pid in body.player_ids]
    if not ids:
        raise HTTPException(400, "Pick at least one player")
    if len(ids) > LINEUP_SPOTS:
        raise HTTPException(400, f"A lineup has at most {LINEUP_SPOTS} players")
    if len(ids) != len(set(ids)):
        raise HTTPException(400, "A player can only be in the lineup once")

    entries = _lineup_entries(lineup_event_id)
    new_ids = set(ids) - {e["player_id"] for e in entries}
    if new_ids:
        found = supabase.table("players").select("id").in_("id", list(new_ids)).eq("team", event["team"]).neq("role", "coach").execute().data
        if len(found) != len(new_ids):
            raise HTTPException(400, f"Everyone in this lineup has to be on the {event['team']}'s team")

    scored = {r["lineup_entry_id"] for r in _lineup_rounds(event, entries)}
    dropped = [e["players"]["full_name"] for e in entries if e["id"] in scored and e["player_id"] not in ids]
    if dropped:
        raise HTTPException(400, f"{', '.join(dropped)} already has tournament scores here, so can't be taken out")

    supabase.rpc("save_lineup", {"p_lineup": str(lineup_event_id), "p_players": ids}).execute()
    return get_lineup(lineup_event_id, player)


@app.post("/lineups/{lineup_event_id}/follow-qualifier")
def follow_qualifier(lineup_event_id: UUID, player=Depends(get_current_player)):
    """Coach-only: drops the hand-set lineup and goes back to filling it from
    the qualifier scores."""
    _require_coach(player)
    event = _lineup_event_or_404(lineup_event_id)
    if not event.get("qualifier_start"):
        raise HTTPException(400, "Set the qualifier dates first")
    if _lineup_rounds(event, _lineup_entries(lineup_event_id)):
        raise HTTPException(400, "This lineup already has tournament scores, so it can't be refilled")
    supabase.table("lineup_events").update({"coach_set": False}).eq("id", str(lineup_event_id)).execute()
    supabase.table("lineup_entries").delete().eq("lineup_event_id", str(lineup_event_id)).execute()
    return get_lineup(lineup_event_id, player)


@app.get("/lineups/{lineup_event_id}")
def get_lineup(lineup_event_id: UUID, player=Depends(get_current_player)):
    event = _lineup_event_or_404(lineup_event_id)
    ranking = _qualifier_ranking(event)
    from_qualifier = [e for e in ranking if e["rank"]][:LINEUP_SPOTS]

    if event["coach_set"]:
        entries = _lineup_entries(lineup_event_id)
        spots = [(e["slot"], e["id"], e["player_id"], e["players"]["full_name"]) for e in entries]
        rounds = _lineup_rounds(event, entries)
    else:
        spots = [(e["rank"], None, e["player_id"], e["full_name"]) for e in from_qualifier]
        rounds = []

    rounds_by_entry = {}
    for r in rounds:
        to_par = r["summary_strokes"] - r["summary_par"] if r["summary_par"] is not None else None
        rounds_by_entry.setdefault(r["lineup_entry_id"], []).append(
            {"id": r["id"], "strokes": r["summary_strokes"], "to_par": to_par}
        )

    qualifier_by_player = {e["player_id"]: e for e in ranking}
    entry_results = []
    for slot, entry_id, player_id, full_name in spots:
        entry_rounds = rounds_by_entry.get(entry_id, [])
        to_pars = [r["to_par"] for r in entry_rounds if r["to_par"] is not None]
        qualifier = qualifier_by_player.get(player_id, {})
        entry_results.append({
            "id": entry_id,  # None until the coach sets the lineup
            "slot": slot,
            "category": _lineup_category(slot, event["cut_line"]),
            "player_id": player_id,
            "full_name": full_name,
            "qualifier_rank": qualifier.get("rank"),
            "qualifier_to_par": qualifier.get("to_par"),
            "tournament_avg_to_par": round(sum(to_pars) / len(to_pars), 2) if to_pars else None,
            "rounds": entry_rounds,
        })

    return {
        "id": event["id"],
        "team": event["team"],
        "name": event["name"],
        "course_name": event["course_name"],
        "course_par": event["course_par"],
        "schedule_tournament_id": event.get("schedule_tournament_id"),
        "qualifier_start": event["qualifier_start"],
        "qualifier_end": event["qualifier_end"],
        "qualifier_rounds": event["qualifier_rounds"],
        "cut_line": event["cut_line"],
        "coach_set": event["coach_set"],
        "entries": entry_results,
        "qualifier": ranking,
    }


@app.post("/lineups/{lineup_event_id}/entries/{entry_id}/rounds")
def add_lineup_round(lineup_event_id: UUID, entry_id: UUID, body: LineupRoundIn, player=Depends(get_current_player)):
    """Coach-only: logs one of a player's up-to-3 tournament round scores for
    this lineup entry. Always a quick/summary entry — no hole-by-hole here —
    and always counts toward qualifying + individual averages (is_qualifying
    is forced true), per how real tournament rounds should count."""
    _require_coach(player)
    event = _lineup_event_or_404(lineup_event_id)
    entry = next((e for e in _lineup_entries(lineup_event_id) if e["id"] == str(entry_id)), None)
    if not entry:
        raise HTTPException(404, "Lineup entry not found")
    if entry["slot"] > event["cut_line"]:
        raise HTTPException(400, "This player is below the cut line")
    if event["course_par"] is None:
        raise HTTPException(400, "Add the course par to this lineup before entering scores")
    logged = _lineup_rounds(event, [entry])
    if len(logged) >= 3:
        raise HTTPException(400, "Already have 3 rounds logged for this player in this tournament")
    tournament = {}
    if event.get("schedule_tournament_id"):
        tournament = {
            "schedule_tournament_id": event["schedule_tournament_id"],
            "tournament_round": max((r["tournament_round"] for r in logged), default=0) + 1,
        }

    return supabase.table("rounds").insert({
        "player_id": entry["player_id"],
        "round_type": "tournament",
        "lineup_entry_id": str(entry_id),
        "is_qualifying": True,
        "completed_at": datetime.now(timezone.utc).isoformat(),
        "summary_course_name": event["course_name"],
        "summary_par": event["course_par"],
        "summary_strokes": body.strokes,
        **tournament,
    }).execute().data[0]


def _totals_columns(body: RoundTotalsIn, is_qualifier: bool) -> dict:
    """The rounds columns for typed-in totals. Qualifiers keep the score only."""
    for made, total, name in (
        (body.fairways_hit, body.fairways_total, "Fairways"), (body.gir_hit, body.gir_total, "Greens"),
    ):
        if made is not None and total is not None and made > total:
            raise HTTPException(400, f"{name} hit can't be more than the total")
    return {
        "summary_course_name": body.course_name,
        "summary_par": body.course_par,
        "summary_strokes": body.strokes,
        "summary_putts": None if is_qualifier else body.putts,
        "summary_fairways_hit": None if is_qualifier else body.fairways_hit,
        "summary_fairways_total": None if is_qualifier else body.fairways_total,
        "summary_gir_hit": None if is_qualifier else body.gir_hit,
        "summary_gir_total": None if is_qualifier else body.gir_total,
    }


@app.post("/rounds/quick")
def quick_round(body: QuickRoundIn, player=Depends(get_current_player)):
    """Coach-only: logs a round for a player without hole-by-hole entry —
    just the course name/par and the round's totals. Completes immediately."""
    if player["role"] != "coach":
        raise HTTPException(403, "Coach access only")
    if body.round_type not in VALID_ROUND_TYPES:
        raise HTTPException(400, f"Invalid round_type: {body.round_type}")

    is_qualifier = body.round_type == "qualifier"  # scores only, no other stats
    now_iso = datetime.now(timezone.utc).isoformat()
    row = supabase.table("rounds").insert({
        "player_id": str(body.for_player_id),
        "round_type": body.round_type,
        "is_qualifying": body.is_qualifying or is_qualifier,
        "completed_at": now_iso,
        **_totals_columns(body, is_qualifier),
    }).execute().data[0]
    return row


@app.put("/rounds/{round_id}/totals")
def update_round_totals(round_id: UUID, body: RoundTotalsIn, player=Depends(get_current_player)):
    """Coach-only: corrects a round that was entered as totals."""
    _require_coach(player)
    rows = supabase.table("rounds").select("*").eq("id", str(round_id)).execute().data
    if not rows:
        raise HTTPException(404, "Round not found")
    if rows[0]["summary_strokes"] is None:
        raise HTTPException(400, "This round was scored hole by hole, so fix it on its scorecard")
    if rows[0].get("schedule_tournament_id"):
        # The tournament's own page saves all of its scores together.
        raise HTTPException(400, "This is a tournament score. Change it on the tournament's page")
    return (
        supabase.table("rounds").update(_totals_columns(body, rows[0]["round_type"] == "qualifier"))
        .eq("id", str(round_id)).execute().data[0]
    )


@app.patch("/rounds/{round_id}/qualifying")
def set_round_qualifying(round_id: UUID, body: QualifyingFlagIn, player=Depends(get_current_player)):
    """Coach-only: manually marks (or unmarks) any round — team, individual,
    or tournament — as counting toward the qualifying scoring average,
    independent of what round_type it was actually played as."""
    if player["role"] != "coach":
        raise HTTPException(403, "Coach access only")
    round_row = supabase.table("rounds").select("id").eq("id", str(round_id)).single().execute().data
    if not round_row:
        raise HTTPException(404, "Round not found")
    updated = (
        supabase.table("rounds")
        .update({"is_qualifying": body.is_qualifying})
        .eq("id", str(round_id))
        .execute()
        .data[0]
    )
    return updated


def _fold_rounds_into_stats(rounds_for_player: list, scores_by_round: dict) -> dict:
    """Core aggregation shared by _compute_player_stats (one player) and
    _compute_bulk_stats (whole roster at once). Folds a player's completed
    rounds — hole-by-hole AND quick/summary-entry alike — into:
      - scoring_avg_to_par: EVERY completed round of any type counts (this
        is the all-inclusive "Individual" combined average).
      - qualifying_avg_to_par: only rounds actually played as
        round_type='qualifier' OR manually flagged is_qualifying by the
        coach (tournament/lineup rounds are auto-flagged this way).
      - tournament_avg_to_par: only rounds tied to a lineup entry or to a
        tournament on the schedule.
      - gir_pct / fairway_pct / putts_per_round: only holes (or, for putts,
        rounds) where that stat was recorded. A blank means "not logged",
        never a miss — nobody logs stats on a qualifier, for example.
    `rounds_for_player` must be sorted newest-first and include the
    is_qualifying/lineup_entry_id/schedule_tournament_id/summary_* columns."""
    if not rounds_for_player:
        return {"rounds_played": 0, "last_round": None}

    total_score_to_par = 0
    fairways_hit = fairways_total = 0
    girs_hit = girs_total = 0
    putts_total = putts_rounds = 0
    rounds_counted = 0
    qualifying_to_par = []
    tournament_to_par = []

    for r in rounds_for_player:
        is_summary = r.get("summary_strokes") is not None
        if is_summary:
            to_par = r["summary_strokes"] - (r.get("summary_par") or 0)
            if r.get("summary_putts") is not None:
                putts_total += r["summary_putts"]
                putts_rounds += 1
            if r.get("summary_fairways_total"):
                fairways_total += r["summary_fairways_total"]
                fairways_hit += r.get("summary_fairways_hit") or 0
            if r.get("summary_gir_total"):
                girs_total += r["summary_gir_total"]
                girs_hit += r.get("summary_gir_hit") or 0
            total_score_to_par += to_par
            rounds_counted += 1
        else:
            scores = scores_by_round.get(r["id"], [])
            if not scores:
                continue
            for s in scores:
                if s["gir"] is not None:
                    girs_total += 1
                    if s["gir"]:
                        girs_hit += 1
                if s["fairway_hit"] is not None:
                    fairways_total += 1
                    if s["fairway_hit"]:
                        fairways_hit += 1
            hole_putts = [s["putts"] for s in scores if s["putts"] is not None]
            if hole_putts:
                putts_total += sum(hole_putts)
                putts_rounds += 1
            to_par = sum(s["strokes"] for s in scores) - sum(s["holes"]["par"] for s in scores)
            total_score_to_par += to_par
            rounds_counted += 1

        if r.get("round_type") == "qualifier" or r.get("is_qualifying"):
            qualifying_to_par.append(to_par)
        if r.get("lineup_entry_id") or r.get("schedule_tournament_id"):
            tournament_to_par.append(to_par)

    if rounds_counted == 0:
        return {"rounds_played": 0, "last_round": None}

    # Front-9 / back-9 breakdown for the most recent completed round — only
    # meaningful for a hole-by-hole round; a summary round just has a total.
    most_recent = rounds_for_player[0]
    if most_recent.get("summary_strokes") is not None:
        last_round = {
            "date": most_recent["completed_at"],
            "front9_to_par": None,
            "back9_to_par": None,
            "total_to_par": most_recent["summary_strokes"] - (most_recent.get("summary_par") or 0),
        }
    else:
        last_scores = scores_by_round.get(most_recent["id"], [])
        front = [s for s in last_scores if s["holes"]["hole_number"] <= 9]
        back = [s for s in last_scores if s["holes"]["hole_number"] > 9]

        def _to_par(scores):
            if not scores:
                return None
            return sum(s["strokes"] for s in scores) - sum(s["holes"]["par"] for s in scores)

        last_round = {
            "date": most_recent["completed_at"],
            "front9_to_par": _to_par(front),
            "back9_to_par": _to_par(back),
            "total_to_par": _to_par(last_scores),
        }

    return {
        "rounds_played": rounds_counted,
        "scoring_avg_to_par": round(total_score_to_par / rounds_counted, 2),
        "qualifying_avg_to_par": round(sum(qualifying_to_par) / len(qualifying_to_par), 2) if qualifying_to_par else None,
        "tournament_avg_to_par": round(sum(tournament_to_par) / len(tournament_to_par), 2) if tournament_to_par else None,
        "gir_pct": round(100 * girs_hit / girs_total, 1) if girs_total else None,
        "fairway_pct": round(100 * fairways_hit / fairways_total, 1) if fairways_total else None,
        "putts_per_round": round(putts_total / putts_rounds, 2) if putts_rounds else None,
        "last_round": last_round,
    }


_ROUND_STATS_COLUMNS = (
    "id, completed_at, round_type, course_id, is_qualifying, lineup_entry_id, schedule_tournament_id, "
    "summary_strokes, summary_par, summary_putts, summary_fairways_hit, "
    "summary_fairways_total, summary_gir_hit, summary_gir_total"
)


def _compute_player_stats(player_id: str) -> dict:
    """Shared stats logic — used by both the player's own stats screen and
    the coach's team overview, so both stay consistent."""
    completed_rounds = _fetch_all(
        lambda: (
            supabase.table("rounds")
            .select(_ROUND_STATS_COLUMNS)
            .eq("player_id", player_id)
            .not_.is_("completed_at", "null")
            .order("completed_at", desc=True)
            .order("id")
        )
    )
    if not completed_rounds:
        return {"rounds_played": 0, "last_round": None}

    hole_based_ids = [r["id"] for r in completed_rounds if r["summary_strokes"] is None]
    all_scores = _fetch_all_by_ids("hole_scores", "round_id, strokes, putts, fairway_hit, gir, holes(hole_number, par)", "round_id", hole_based_ids)
    scores_by_round = {}
    for s in all_scores:
        scores_by_round.setdefault(s["round_id"], []).append(s)

    return _fold_rounds_into_stats(completed_rounds, scores_by_round)


@app.get("/players/{player_id}/stats")
def player_stats(player_id: UUID, player=Depends(get_current_player)):
    # Any signed-in teammate can view any player's stats/rounds — small-team
    # transparency, not just coach-only.
    return _compute_player_stats(str(player_id))


def _compute_bulk_stats(player_ids: list[str]) -> dict:
    """Same output as calling _compute_player_stats() once per player, but in
    a few batched queries instead of 3 queries PER player — this is what the coach's
    Team tab loads every time it opens, so for a full roster the old version
    meant dozens of sequential round-trips to Supabase. This was the single
    biggest cause of the app feeling slow."""
    if not player_ids:
        return {}

    completed_rounds = _fetch_all(
        lambda: (
            supabase.table("rounds")
            .select(f"player_id, {_ROUND_STATS_COLUMNS}")
            .in_("player_id", player_ids)
            .not_.is_("completed_at", "null")
            .order("completed_at", desc=True)
            .order("id")
        )
    )

    by_player = {}
    for r in completed_rounds:
        by_player.setdefault(r["player_id"], []).append(r)

    hole_based_ids = [r["id"] for r in completed_rounds if r["summary_strokes"] is None]
    all_scores = _fetch_all_by_ids("hole_scores", "round_id, strokes, putts, fairway_hit, gir, holes(hole_number, par)", "round_id", hole_based_ids)
    scores_by_round = {}
    for s in all_scores:
        scores_by_round.setdefault(s["round_id"], []).append(s)

    results = {}
    for pid in player_ids:
        results[pid] = _fold_rounds_into_stats(by_player.get(pid, []), scores_by_round)
    return results


@app.get("/coach/team-stats")
def team_stats(player=Depends(get_current_player)):
    """Coach-only: every player's stats in one call, for the coach dashboard."""
    if player["role"] != "coach":
        raise HTTPException(403, "Coach access only")

    all_players = (
        supabase.table("players")
        .select("id, full_name, role, team")
        .neq("role", "coach")  # players and captains both count as roster members; never a coach
        .order("full_name")
        .execute()
        .data
    )

    stats_by_player = _compute_bulk_stats([p["id"] for p in all_players])

    return [
        {"player_id": p["id"], "full_name": p["full_name"], "role": p["role"], "team": p["team"], **stats_by_player[p["id"]]}
        for p in all_players
    ]


# ---------------------------------------------------------------------------
# Practice Combines
#
# Each combine is defined once, here, as data — not hardcoded per-combine UI
# or logic. To add a new combine (e.g. a putting combine tomorrow), add a new
# entry to COMBINE_DEFINITIONS with its own attempt count and result/point
# options; the submit/list endpoints and the frontend both work generically
# off this definition, no new code needed for the simple attempt-based ones.
# The score each level needs is in combine_levels.py. "benchmarks" holds the
# older unsourced ranges of the few combines that have no standards yet.
# ---------------------------------------------------------------------------

COMBINE_DEFINITIONS = {
    "tour_level_driver": {
        "name": "Tour-Level Driver Combine",
        "category": "Driver",
        "objective": "Improve driver accuracy and distance.",
        "instructions": "Hit 10 drives at a fairway 30 yards wide. Long is 270 yards or more for men, 230 for women. Near is within 10 yards of the edge.",
        "scoring_type": "sum_points",
        "attempts": 10,
        "attempt_labels": None,  # default labels "Attempt 1", "Attempt 2", ...
        "results": [
            {"code": "fairway_long", "label": "Fairway + Long", "points": 3},
            {"code": "fairway", "label": "Fairway", "points": 2},
            {"code": "near", "label": "Near Fairway", "points": 1},
            {"code": "miss", "label": "Missed Fairway", "points": 0},
        ],
        "max_points": 30,
        "benchmarks": [],
    },
    "speed_accuracy_ladder": {
        "name": "Speed + Accuracy Ladder",
        "category": "Driver",
        "objective": "Improve swing speed and accuracy.",
        "instructions": "Hit one drive each at 70%, 80%, 90% and 100% of your playing speed, then one at max intent. Go through all five speeds 3 times (15 total). Use a virtual fairway 30 yards wide.",
        "scoring_type": "sum_points",
        "attempts": 15,
        "attempt_labels": [
            f"Round {n} — {speed}" for n in (1, 2, 3)
            for speed in ("70% Speed", "80% Speed", "90% Speed", "100% Speed", "Max Intent")
        ],
        "results": [
            {"code": "fairway", "label": "Fairway", "points": 2},
            {"code": "near", "label": "Near Fairway", "points": 1},
            {"code": "miss", "label": "Missed Fairway", "points": 0},
        ],
        "max_points": 30,
        "benchmarks": [
            {"level": "D1", "range": "12-16"},
            {"level": "PGA", "range": "16-20"},
        ],
    },
    "three_six_nine_circle": {
        "name": "3-6-9 Circle Drill",
        "category": "Putting",
        "objective": "Build consistency putting from inside 10 feet.",
        "instructions": "Putt 10 balls each from 3, 6, and 9 feet (30 total). Move to a new spot after every putt.",
        "scoring_type": "sum_points",
        "attempts": 30,
        "attempt_labels": [f"{d} ft — Putt {i}" for d in (3, 6, 9) for i in range(1, 11)],
        "results": [
            {"code": "make", "label": "Make", "points": 1},
            {"code": "miss", "label": "Miss", "points": 0},
        ],
        "max_points": 30,
        "benchmarks": [],
    },
    "lag_putting": {
        "name": "Lag Putting Combine",
        "category": "Putting",
        "objective": "Improve distance control on long putts.",
        "instructions": "Putt 10 balls each from 20, 40, and 60 feet (30 total). Move to a new spot or a new hole after every putt. Score each putt by how close it finishes.",
        "scoring_type": "sum_points",
        "attempts": 30,
        "attempt_labels": [f"{d} ft — Putt {i}" for d in (20, 40, 60) for i in range(1, 11)],
        "results": [
            {"code": "inside3", "label": "Make / Inside 3 ft", "points": 3},
            {"code": "inside6", "label": "Inside 6 ft", "points": 2},
            {"code": "inside10", "label": "Inside 10 ft", "points": 1},
            {"code": "outside10", "label": "Outside 10 ft", "points": 0},
        ],
        "max_points": 90,
        "benchmarks": [],
    },
    "pressure_ladder": {
        "name": "Pressure Ladder",
        "category": "Putting",
        "objective": "Build pressure putting under increasing distance.",
        "instructions": "Putt 2 balls each from 5, 7, 9, 11, and 13 feet. A distance only counts as a completion if BOTH putts are made. Use a different spot for the second putt.",
        "scoring_type": "ladder_completions",
        "groups": [
            {"label": "5 ft"},
            {"label": "7 ft"},
            {"label": "9 ft"},
            {"label": "11 ft"},
            {"label": "13 ft"},
        ],
        "sub_attempts_per_group": 2,
        "results": [
            {"code": "make", "label": "Make", "points": 1},
            {"code": "miss", "label": "Miss", "points": 0},
        ],
        "max_points": 5,  # max possible completions
        "benchmarks": [],
    },
    "make_percentage_test": {
        "name": "Make-Percentage Test",
        "category": "Putting",
        "objective": "Measure short-range make percentage under volume.",
        "instructions": "Putt 20 balls each from 5 feet and 8 feet (40 total). Move to a new spot after every putt.",
        "scoring_type": "sum_points",
        "attempts": 40,
        "attempt_labels": [f"{d} ft — Putt {i}" for d in (5, 8) for i in range(1, 21)],
        "results": [
            {"code": "make", "label": "Make", "points": 1},
            {"code": "miss", "label": "Miss", "points": 0},
        ],
        "max_points": 40,
        "benchmarks": [],
    },
    "tournament_putting_challenge": {
        "name": "Tournament Putting Challenge",
        "category": "Putting",
        "objective": "Simulate real course putting conditions.",
        "instructions": "Putt 5 balls each on a left-to-right breaker, right-to-left breaker, uphill putt, and downhill putt (20 total). Score each putt by how close it finishes.",
        "scoring_type": "sum_points",
        "attempts": 20,
        "attempt_labels": [
            f"{cond} — Putt {i}"
            for cond in ("L-to-R Breaker", "R-to-L Breaker", "Uphill", "Downhill")
            for i in range(1, 6)
        ],
        "results": [
            {"code": "inside3", "label": "Make / Inside 3 ft", "points": 3},
            {"code": "inside6", "label": "Inside 6 ft", "points": 2},
            {"code": "inside10", "label": "Inside 10 ft", "points": 1},
            {"code": "outside10", "label": "Outside 10 ft", "points": 0},
        ],
        "max_points": 60,
        "benchmarks": [
            {"level": "D2", "range": "18-26"},
            {"level": "D1", "range": "22-30"},
            {"level": "PGA", "range": "30-36"},
        ],
    },
    "ladder_distance_control": {
        "name": "Ladder Distance Control",
        "category": "Short Game",
        "objective": "Improve distance control with wedges.",
        "instructions": "Hit 5 shots each to targets at 20, 30, 40, and 50 yards (20 total). Change the target after every shot.",
        "scoring_type": "sum_points",
        "attempts": 20,
        "attempt_labels": [f"{d} yds — Shot {i}" for d in (20, 30, 40, 50) for i in range(1, 6)],
        "results": [
            {"code": "inside3", "label": "Inside 3 ft", "points": 3},
            {"code": "inside6", "label": "Inside 6 ft", "points": 2},
            {"code": "inside10", "label": "Inside 10 ft", "points": 1},
            {"code": "outside10", "label": "Outside 10 ft", "points": 0},
        ],
        "max_points": 60,
        "benchmarks": [],
    },
    "up_and_down_gauntlet": {
        "name": "Up-and-Down Gauntlet",
        "category": "Short Game",
        "objective": "Improve consistency around the green.",
        "instructions": "Play 3 short chips (5 to 10 yards), 3 long chips (15 to 25 yards) and 3 bunker shots, each from a new spot. Putt out every ball: two shots or fewer is an up-and-down.",
        "scoring_type": "sum_points",
        "attempts": 9,
        "attempt_labels": [f"{shot} — Ball {i}" for shot in ("Short chip", "Long chip", "Bunker") for i in range(1, 4)],
        "results": [
            {"code": "updown", "label": "Up-and-Down", "points": 1},
            {"code": "miss", "label": "Miss", "points": 0},
        ],
        "max_points": 9,
        "benchmarks": [],
    },
    "wedge_combine": {
        "name": "Wedge Combine",
        "category": "Wedges",
        "objective": "Improve wedge distance control from key scoring distances.",
        "instructions": "Hit 10 shots each from 50, 75, and 100 yards (30 total). Change the target after every shot.",
        "scoring_type": "sum_points",
        "attempts": 30,
        "attempt_labels": [f"{d} yds — Shot {i}" for d in (50, 75, 100) for i in range(1, 11)],
        "results": [
            {"code": "inside5", "label": "Inside 5 ft", "points": 3},
            {"code": "inside10", "label": "Inside 10 ft", "points": 2},
            {"code": "inside20", "label": "Inside 20 ft", "points": 1},
            {"code": "outside20", "label": "Outside 20 ft", "points": 0},
        ],
        "max_points": 90,
        "benchmarks": [],
    },
    "trajectory_triathlon": {
        "name": "Trajectory Triathlon Combine",
        "category": "Any Club",
        "objective": "Master trajectory control.",
        "instructions": "Hit 5 shots each with low, medium, and high trajectories (15 total).",
        "scoring_type": "sum_points",
        "attempts": 15,
        "attempt_labels": [f"{traj} — Shot {i}" for traj in ("Low", "Medium", "High") for i in range(1, 6)],
        "results": [
            {"code": "hit", "label": "Target Hit", "points": 2},
            {"code": "near", "label": "Near Miss", "points": 1},
            {"code": "miss", "label": "Miss", "points": 0},
        ],
        "max_points": 30,
        "benchmarks": [
            {"level": "D1", "range": "18-24"},
            {"level": "PGA", "range": "24-30"},
        ],
    },
    "mid_iron_college_combine": {
        "name": "College Combine (6-Iron & 4-Iron)",
        "category": "Mid Irons / Woods",
        "objective": "Improve mid-iron accuracy.",
        "instructions": "Hit 10 shots to each of two targets (20 total). Men: 185 and 210 yards. Women: 155 and 180 yards. A 6-iron and a 4-iron are the Tour clubs for these, but use whatever club gets there.",
        "scoring_type": "sum_points",
        "attempts": 20,
        "attempt_labels": [f"{target} — Shot {i}" for target in ("Shorter target", "Longer target") for i in range(1, 11)],
        "results": [
            {"code": "inside10", "label": "Inside 10 ft", "points": 3},
            {"code": "inside20", "label": "Inside 20 ft", "points": 2},
            {"code": "inside30", "label": "Inside 30 ft", "points": 1},
            {"code": "outside30", "label": "Outside 30 ft", "points": 0},
        ],
        "max_points": 60,
        "benchmarks": [],
    },
    "fairway_finder_challenge": {
        "name": "Fairway Finder Challenge",
        "category": "Mid Irons / Woods",
        "objective": "Improve fairway accuracy.",
        "instructions": "Hit 10 shots with a fairway wood at a fairway 30 yards wide. Near is within 10 yards of the edge.",
        "scoring_type": "sum_points",
        "attempts": 10,
        "attempt_labels": None,
        "results": [
            {"code": "fairway", "label": "Fairway Hit", "points": 2},
            {"code": "near", "label": "Near Fairway", "points": 1},
            {"code": "miss", "label": "Miss", "points": 0},
        ],
        "max_points": 20,
        "benchmarks": [],
    },
}


class CombineSubmitIn(BaseModel):
    attempts: list[str]  # result codes, one per attempt, in order
    player_id: Optional[UUID] = None  # who this combine is FOR — defaults to
    # whoever is logged in, but any teammate can log it on someone else's
    # behalf (e.g. practicing in pairs and one person runs the phone).


@app.get("/combines")
def list_combines():
    """Returns every combine definition — the frontend builds its rules
    sheet and entry screen entirely from this, no per-combine frontend code."""
    return [get_combine(slug) for slug in COMBINE_DEFINITIONS]


@app.get("/combines/{slug}")
def get_combine(slug: str):
    definition = COMBINE_DEFINITIONS.get(slug)
    if not definition:
        raise HTTPException(404, "Combine not found")
    return {"slug": slug, **definition, "standards": combine_levels.standards(slug)}


def _score_combine_attempts(slug: str, attempts: list[str]) -> int:
    """Validates and scores a combine's attempt list — shared by new
    submissions and by the coach editing an existing session, so both stay
    consistent."""
    definition = COMBINE_DEFINITIONS.get(slug)
    if not definition:
        raise HTTPException(404, "Combine not found")

    scoring_type = definition.get("scoring_type", "sum_points")
    valid_codes = {r["code"] for r in definition["results"]}

    if scoring_type == "ladder_completions":
        expected_length = len(definition["groups"]) * definition["sub_attempts_per_group"]
    else:
        expected_length = definition["attempts"]

    if len(attempts) != expected_length:
        raise HTTPException(400, f"Expected {expected_length} attempts, got {len(attempts)}")

    for code in attempts:
        if code not in valid_codes:
            raise HTTPException(400, f"Invalid result code: {code}")

    if scoring_type == "ladder_completions":
        per_group = definition["sub_attempts_per_group"]
        total_points = 0
        for g in range(len(definition["groups"])):
            group_codes = attempts[g * per_group:(g + 1) * per_group]
            if all(code == "make" for code in group_codes):
                total_points += 1
    else:
        points_by_code = {r["code"]: r["points"] for r in definition["results"]}
        total_points = sum(points_by_code[code] for code in attempts)

    return total_points


def _combine_points(session: dict, definition: dict) -> float:
    """A session's points on the combine's current scale. A combine's number
    of shots can change (Speed + Accuracy Ladder went from 5 drives to 15),
    and an older, shorter session must not count as if the rest were misses."""
    points = session["total_points"]
    logged = len(session.get("attempts") or [])
    expected = definition.get("attempts")
    if not logged or not expected or logged == expected:
        return points
    return round(points * expected / logged, 1)


class CombineEditIn(BaseModel):
    attempts: list[str]


@app.patch("/combines/sessions/{session_id}")
def edit_combine_session(session_id: UUID, edit: CombineEditIn, player=Depends(get_current_player)):
    """Coach-only: corrects a logged combine session (e.g. a mis-tap during
    entry) by re-scoring a replacement attempts list."""
    if player["role"] != "coach":
        raise HTTPException(403, "Coach access only")

    session = supabase.table("combine_sessions").select("*").eq("id", str(session_id)).single().execute().data
    if not session:
        raise HTTPException(404, "Combine session not found")

    total_points = _score_combine_attempts(session["combine_type"], edit.attempts)
    updated = supabase.table("combine_sessions").update(
        {"attempts": edit.attempts, "total_points": total_points}
    ).eq("id", str(session_id)).execute().data[0]
    return updated


@app.delete("/combines/sessions/{session_id}")
def delete_combine_session(session_id: UUID, player=Depends(get_current_player)):
    """Coach-only: removes a bad/duplicate/test combine session entirely."""
    if player["role"] != "coach":
        raise HTTPException(403, "Coach access only")

    session = supabase.table("combine_sessions").select("id").eq("id", str(session_id)).single().execute().data
    if not session:
        raise HTTPException(404, "Combine session not found")

    supabase.table("combine_sessions").delete().eq("id", str(session_id)).execute()
    return {"deleted": True}


@app.post("/combines/{slug}/submit")
def submit_combine(slug: str, submission: CombineSubmitIn, player=Depends(get_current_player)):
    total_points = _score_combine_attempts(slug, submission.attempts)
    definition = COMBINE_DEFINITIONS[slug]

    # Who this combine is actually FOR — defaults to whoever is logged in,
    # but can be a teammate (validated as a real player) if logged on their
    # behalf during group practice.
    target_player_id, team = player["id"], player.get("team")
    if submission.player_id is not None:
        target = supabase.table("players").select("id, team").eq("id", str(submission.player_id)).single().execute().data
        if not target:
            raise HTTPException(400, "Selected player not found")
        target_player_id, team = str(submission.player_id), target["team"]

    row = supabase.table("combine_sessions").insert({
        "player_id": target_player_id,
        "combine_type": slug,
        "attempts": submission.attempts,
        "total_points": total_points,
    }).execute().data[0]

    return {
        **row, "max_points": definition["max_points"], "benchmarks": definition["benchmarks"],
        "standards": combine_levels.standards(slug, team), **combine_levels.rating(slug, team, total_points),
    }


@app.get("/players/{player_id}/combines")
def player_combines(player_id: UUID, combine_type: Optional[str] = None, player=Depends(get_current_player)):
    """History of a player's combine sessions, optionally filtered to one
    combine type. Used both for the player's own practice history and the
    coach's view into any player's progress."""
    # Any signed-in teammate can view any player's stats/rounds — small-team
    # transparency, not just coach-only.

    query = (
        supabase.table("combine_sessions")
        .select("*")
        .eq("player_id", str(player_id))
        .order("completed_at", desc=True)
    )
    if combine_type:
        query = query.eq("combine_type", combine_type)

    return query.execute().data


# ---------------------------------------------------------------------------
# Team roster, live rounds, scorecards, and combine summaries
# ---------------------------------------------------------------------------

@app.get("/team/players")
def team_players(player=Depends(get_current_player)):
    """Full roster — any signed-in player can call this (not coach-only).
    Used for the 'who is this combine for' picker so teammates can log
    scores for each other during group practice.

    Players never see the coach in this list. The coach DOES see themself
    (as well as every player) so they can still log their own combines/rounds
    — they just never show up in a PLAYER's view of the roster."""
    all_rows = (
        supabase.table("players")
        .select("id, full_name, role, team")
        .order("full_name")
        .execute()
        .data
    )
    if player["role"] == "coach":
        return all_rows
    return [p for p in all_rows if p["role"] != "coach"]


@app.get("/coach/live-rounds")
def live_rounds(player=Depends(get_current_player)):
    """Coach-only: every round currently in progress (not yet completed),
    with a live running score — for watching practice/tournament rounds
    hole-by-hole as they happen."""
    if player["role"] != "coach":
        raise HTTPException(403, "Coach access only")

    rounds = _fetch_all(
        lambda: (
            supabase.table("rounds")
            .select(
                "id, started_at, round_type, marked_by, marker_signed_at, player_signed_at, "
                "players!player_id(full_name, team), courses(name)"
            )
            .is_("completed_at", "null")
            .order("id")
        )
    )

    if not rounds:
        return []

    marker_ids = list({r["marked_by"] for r in rounds if r.get("marked_by")})
    marker_names = (
        {p["id"]: p["full_name"] for p in supabase.table("players").select("id, full_name").in_("id", marker_ids).execute().data}
        if marker_ids else {}
    )

    round_ids = [r["id"] for r in rounds]
    all_scores = _fetch_all_by_ids("hole_scores", "round_id, strokes, holes(hole_number, par)", "round_id", round_ids)
    scores_by_round = {}
    for s in all_scores:
        scores_by_round.setdefault(s["round_id"], []).append(s)

    results = []
    for r in rounds:
        scores = scores_by_round.get(r["id"], [])
        total_strokes = sum(s["strokes"] for s in scores)
        total_par = sum(s["holes"]["par"] for s in scores)
        last_hole = max((s["holes"]["hole_number"] for s in scores), default=0)
        results.append({
            "round_id": r["id"],
            "player_name": r["players"]["full_name"],
            "team": r["players"]["team"],
            "course_name": r["courses"]["name"] if r["courses"] else "Unknown course",
            "started_at": r["started_at"],
            "round_type": r["round_type"],
            "marker_name": marker_names.get(r.get("marked_by")),
            "marker_signed": bool(r.get("marker_signed_at")),
            "player_signed": bool(r.get("player_signed_at")),
            "holes_played": len(scores),
            "current_hole": last_hole + 1 if last_hole < 18 else last_hole,
            "score_to_par": (total_strokes - total_par) if scores else None,
        })

    results.sort(key=lambda x: (x["score_to_par"] is None, x["score_to_par"] or 0))
    return results


@app.get("/rounds/{round_id}/scorecard")
def round_scorecard(round_id: UUID, player=Depends(get_current_player)):
    """Full hole-by-hole detail for a round — the actual scorecard, not just
    the aggregate summary from /rounds/{id}/summary."""
    round_row = supabase.table("rounds").select("*").eq("id", str(round_id)).single().execute().data
    if not round_row:
        raise HTTPException(404, "Round not found")
    # Any signed-in teammate can view any round — small-team transparency.

    if round_row["summary_strokes"] is not None:
        # Entered as totals: there is no course or hole-by-hole card behind it.
        return {
            "course_name": round_row["summary_course_name"] or "Unknown course",
            "started_at": round_row["started_at"],
            "completed_at": round_row["completed_at"],
            "round_type": round_row["round_type"],
            "can_edit": player["role"] == "coach" and not round_row.get("schedule_tournament_id"),
            "holes": [],
            "totals": {
                "course_name": round_row["summary_course_name"],
                "course_par": round_row["summary_par"],
                "strokes": round_row["summary_strokes"],
                "putts": round_row["summary_putts"],
                "fairways_hit": round_row["summary_fairways_hit"],
                "fairways_total": round_row["summary_fairways_total"],
                "gir_hit": round_row["summary_gir_hit"],
                "gir_total": round_row["summary_gir_total"],
            },
        }

    course = supabase.table("courses").select("name").eq("id", round_row["course_id"]).single().execute().data
    all_holes = (
        supabase.table("holes")
        .select("id, hole_number, par, handicap, yardage")
        .eq("course_id", round_row["course_id"])
        .order("hole_number")
        .execute()
        .data
    )
    scores = (
        supabase.table("hole_scores")
        .select("hole_id, strokes, putts, fairway_hit, gir")
        .eq("round_id", str(round_id))
        .execute()
        .data
    )
    scores_by_hole = {s["hole_id"]: s for s in scores}

    holes_out = []
    for h in all_holes:
        s = scores_by_hole.get(h["id"])
        holes_out.append({
            "hole_id": h["id"],
            "hole_number": h["hole_number"],
            "par": h["par"],
            "handicap": h["handicap"],
            "yardage": h["yardage"],
            "strokes": s["strokes"] if s else None,
            "putts": s["putts"] if s else None,
            "fairway_hit": s["fairway_hit"] if s else None,
            "gir": s["gir"] if s else None,
        })

    return {
        "course_name": course["name"] if course else "Unknown course",
        "started_at": round_row["started_at"],
        "completed_at": round_row["completed_at"],
        "round_type": round_row["round_type"],
        "can_edit": _can_write_round(round_row, player),
        "holes": holes_out,
    }


@app.delete("/rounds/{round_id}")
def delete_round(round_id: UUID, player=Depends(get_current_player)):
    """Coach-only: permanently deletes a round and its hole scores. For
    dormant/stuck in-progress rounds (a player closed the app mid-round and
    never came back) as well as cleaning up test or mistaken entries."""
    if player["role"] != "coach":
        raise HTTPException(403, "Coach access only")

    round_row = supabase.table("rounds").select("id").eq("id", str(round_id)).single().execute().data
    if not round_row:
        raise HTTPException(404, "Round not found")

    supabase.table("hole_scores").delete().eq("round_id", str(round_id)).execute()
    supabase.table("rounds").delete().eq("id", str(round_id)).execute()
    return {"deleted": True}


@app.get("/players/{player_id}/combines/summary")
def player_combines_summary(player_id: UUID, player=Depends(get_current_player)):
    """Every combine type this player has attempted, with their average and
    best score, and the level their last few tries average out to — the data
    behind the coach's Combines tab."""
    # Any signed-in teammate can view any player's stats/rounds — small-team
    # transparency, not just coach-only.

    team = next(iter(
        supabase.table("players").select("team").eq("id", str(player_id)).execute().data
    ), {}).get("team")
    sessions = _fetch_all(
        lambda: (
            supabase.table("combine_sessions")
            .select("combine_type, attempts, total_points, completed_at")
            .eq("player_id", str(player_id))
            .order("id")
        )
    )

    by_type = {}
    for s in sessions:
        by_type.setdefault(s["combine_type"], []).append(s)

    results = []
    for slug, defn in COMBINE_DEFINITIONS.items():
        attempts_list = by_type.get(slug, [])
        if not attempts_list:
            results.append({
                "slug": slug,
                "name": defn["name"],
                "category": defn["category"],
                "max_points": defn["max_points"],
                "benchmarks": defn["benchmarks"],
                "standards": combine_levels.standards(slug, team),
                "attempts_count": 0,
                "average": None,
                "best": None,
                "last_completed_at": None,
            })
            continue

        attempts_list.sort(key=lambda a: a["completed_at"])
        points = [_combine_points(a, defn) for a in attempts_list]
        recent = points[-combine_levels.TRIES_FOR_A_LEVEL:]
        results.append({
            "slug": slug,
            "name": defn["name"],
            "category": defn["category"],
            "max_points": defn["max_points"],
            "benchmarks": defn["benchmarks"],
            "standards": combine_levels.standards(slug, team),
            "recent_count": len(recent),
            "tries_for_a_level": combine_levels.TRIES_FOR_A_LEVEL,
            **combine_levels.rating(slug, team, sum(recent) / len(recent)),
            "attempts_count": len(points),
            "average": round(sum(points) / len(points), 1),
            "best": max(points),
            "last_completed_at": max(a["completed_at"] for a in attempts_list),
        })

    return results


# ---------------------------------------------------------------------------
# Individual Standings — men's/women's season rankings based ONLY on
# completed (9 or 18 hole) Team Rounds, with fixed rank-based tiers.
# ---------------------------------------------------------------------------

def _standings_avg(player_id: str, round_type: str = "team") -> Optional[float]:
    """Average score-to-par across this player's completed rounds of the
    given type, counting only ones actually played to a full 9 or 18 holes.
    Returns None if they have no qualifying rounds yet. Used for the Lineup
    (round_type='team'), Individual Standings (round_type='individual'),
    and Qualifier Leaderboard (round_type='qualifier').

    Kept for anywhere a single player's average is needed on its own;
    standings/round-leaderboard use the batched _compute_standings_avgs
    below instead, since looping this per roster player is the slow way."""
    rounds = (
        supabase.table("rounds")
        .select("id, course_id, completed_at")
        .eq("player_id", player_id)
        .eq("round_type", round_type)
        .not_.is_("completed_at", "null")
        .execute()
        .data
    )

    scores_to_par = []
    for r in rounds:
        scores = (
            supabase.table("hole_scores")
            .select("strokes, holes(par)")
            .eq("round_id", r["id"])
            .execute()
            .data
        )
        course_total_holes = _course_hole_count(r["course_id"])
        if len(scores) in (9, 18) and len(scores) == course_total_holes:
            total_strokes = sum(s["strokes"] for s in scores)
            total_par = sum(s["holes"]["par"] for s in scores)
            scores_to_par.append(total_strokes - total_par)

    if not scores_to_par:
        return None
    return round(sum(scores_to_par) / len(scores_to_par), 2)


def _compute_standings_avgs(player_ids: list[str], round_type: str = "team") -> dict:
    """Same result as calling _standings_avg() once per player, but batched
    into a few queries instead of 1 + 2-per-round for every roster
    player — this is what the Standings page loads for an entire team at
    once, so the old per-player loop was a lot of sequential round-trips."""
    if not player_ids:
        return {}

    rounds = _fetch_all(
        lambda: (
            supabase.table("rounds")
            .select("id, player_id, course_id")
            .in_("player_id", player_ids)
            .eq("round_type", round_type)
            .not_.is_("completed_at", "null")
            .order("id")
        )
    )
    if not rounds:
        return {pid: None for pid in player_ids}

    round_ids = [r["id"] for r in rounds]
    course_ids = list({r["course_id"] for r in rounds if r["course_id"]})

    all_scores = _fetch_all_by_ids("hole_scores", "round_id, strokes, holes(par)", "round_id", round_ids)
    scores_by_round = {}
    for s in all_scores:
        scores_by_round.setdefault(s["round_id"], []).append(s)

    all_holes = _fetch_all_by_ids("holes", "course_id", "course_id", course_ids)
    hole_count_by_course = {}
    for h in all_holes:
        hole_count_by_course[h["course_id"]] = hole_count_by_course.get(h["course_id"], 0) + 1

    scores_to_par_by_player = {}
    for r in rounds:
        scores = scores_by_round.get(r["id"], [])
        course_total_holes = hole_count_by_course.get(r["course_id"], 0)
        if len(scores) in (9, 18) and len(scores) == course_total_holes:
            total_strokes = sum(s["strokes"] for s in scores)
            total_par = sum(s["holes"]["par"] for s in scores)
            scores_to_par_by_player.setdefault(r["player_id"], []).append(total_strokes - total_par)

    results = {}
    for pid in player_ids:
        vals = scores_to_par_by_player.get(pid)
        results[pid] = round(sum(vals) / len(vals), 2) if vals else None
    return results


def _standings_tier(team: str, rank: int) -> str:
    if team == "women":
        return "In" if rank <= 5 else "Individual"
    # men
    if rank <= 5:
        return "Starting Lineup"
    if rank <= 9:
        return "Qualifier"
    return "Outside Cut Line"


@app.get("/standings")
def standings(team: str, player=Depends(get_current_player)):
    if team not in ("men", "women"):
        raise HTTPException(400, "team must be 'men' or 'women'")

    roster = (
        supabase.table("players")
        .select("id, full_name")
        .eq("team", team)
        .neq("role", "coach")
        .execute()
        .data
    )

    entries = []
    avgs = _compute_standings_avgs([p["id"] for p in roster])
    for p in roster:
        entries.append({"player_id": p["id"], "full_name": p["full_name"], "scoring_avg_to_par": avgs[p["id"]]})

    entries.sort(key=lambda e: (e["scoring_avg_to_par"] is None, e["scoring_avg_to_par"]))

    for i, e in enumerate(entries):
        e["rank"] = i + 1
        e["tier"] = _standings_tier(team, i + 1)

    return entries


def _compute_round_leaderboard_avgs(player_ids: list[str], mode: str) -> dict:
    """mode='individual' -> EVERY completed round of any type (hole-by-hole
    or quick/summary-entry) counts, giving each player's combined season
    average across everything they've played — Individual Standings is
    meant to track every round no matter how it was classified.
    mode='qualifier' -> only rounds actually played as round_type='qualifier'
    OR manually flagged is_qualifying by the coach (which already covers
    every tournament/lineup round, flagged that way automatically)."""
    if not player_ids:
        return {}

    rounds = _fetch_all(
        lambda: (
            supabase.table("rounds")
            .select("id, player_id, course_id, round_type, is_qualifying, summary_strokes, summary_par")
            .in_("player_id", player_ids)
            .not_.is_("completed_at", "null")
            .order("id")
        )
    )
    if mode == "qualifier":
        rounds = [r for r in rounds if r["round_type"] == "qualifier" or r["is_qualifying"]]
    if not rounds:
        return {pid: None for pid in player_ids}

    hole_based = [r for r in rounds if r["summary_strokes"] is None]
    round_ids = [r["id"] for r in hole_based]
    course_ids = list({r["course_id"] for r in hole_based if r["course_id"]})

    all_scores = _fetch_all_by_ids("hole_scores", "round_id, strokes, holes(par)", "round_id", round_ids)
    scores_by_round = {}
    for s in all_scores:
        scores_by_round.setdefault(s["round_id"], []).append(s)

    all_holes = _fetch_all_by_ids("holes", "course_id", "course_id", course_ids)
    hole_count_by_course = {}
    for h in all_holes:
        hole_count_by_course[h["course_id"]] = hole_count_by_course.get(h["course_id"], 0) + 1

    scores_to_par_by_player = {}
    for r in rounds:
        if r["summary_strokes"] is not None:
            to_par = r["summary_strokes"] - (r["summary_par"] or 0)
            scores_to_par_by_player.setdefault(r["player_id"], []).append(to_par)
            continue
        scores = scores_by_round.get(r["id"], [])
        course_total_holes = hole_count_by_course.get(r["course_id"], 0)
        if len(scores) in (9, 18) and len(scores) == course_total_holes:
            total_strokes = sum(s["strokes"] for s in scores)
            total_par = sum(s["holes"]["par"] for s in scores)
            scores_to_par_by_player.setdefault(r["player_id"], []).append(total_strokes - total_par)

    results = {}
    for pid in player_ids:
        vals = scores_to_par_by_player.get(pid)
        results[pid] = round(sum(vals) / len(vals), 2) if vals else None
    return results


@app.get("/round-leaderboard")
def round_leaderboard(team: str, round_type: str, player=Depends(get_current_player)):
    """Individual Standings (round_type='individual' -> every round, any
    type) and Qualifier Leaderboard (round_type='qualifier' -> qualifier-
    type or coach-flagged rounds) — same shape as /standings, but no lineup
    tiers, since the starting lineup is now the coach-set Lineup feature."""
    if team not in ("men", "women"):
        raise HTTPException(400, "team must be 'men' or 'women'")
    if round_type not in ("individual", "qualifier"):
        raise HTTPException(400, "round_type must be 'individual' or 'qualifier'")

    roster = (
        supabase.table("players")
        .select("id, full_name")
        .eq("team", team)
        .neq("role", "coach")
        .execute()
        .data
    )

    entries = []
    avgs = _compute_round_leaderboard_avgs([p["id"] for p in roster], round_type)
    for p in roster:
        entries.append({"player_id": p["id"], "full_name": p["full_name"], "scoring_avg_to_par": avgs[p["id"]]})

    entries.sort(key=lambda e: (e["scoring_avg_to_par"] is None, e["scoring_avg_to_par"]))

    for i, e in enumerate(entries):
        e["rank"] = i + 1

    return entries


# ---------------------------------------------------------------------------
# Combine Standings — same men's/women's tiering as Individual Standings,
# but ranked by season-wide combine performance instead of scoring average.
# ---------------------------------------------------------------------------

def _combine_standings_score(player_id: str) -> Optional[float]:
    """Average, across every combine attempt this player has ever logged, of
    what percentage of that combine's max possible points they scored.
    Averaging percentages (not raw points) is what makes attempts across
    different combines comparable on one scale."""
    sessions = (
        supabase.table("combine_sessions")
        .select("combine_type, attempts, total_points")
        .eq("player_id", player_id)
        .execute()
        .data
    )
    if not sessions:
        return None

    percentages = []
    for s in sessions:
        definition = COMBINE_DEFINITIONS.get(s["combine_type"])
        if not definition:
            continue
        percentages.append(100 * _combine_points(s, definition) / definition["max_points"])

    if not percentages:
        return None
    return round(sum(percentages) / len(percentages), 1)


def _compute_combine_standings_scores(player_ids: list[str]) -> dict:
    """Batched version of calling _combine_standings_score() once per
    player — batched instead of 1 query per roster player."""
    if not player_ids:
        return {}

    sessions = _fetch_all(
        lambda: (
            supabase.table("combine_sessions")
            .select("player_id, combine_type, attempts, total_points")
            .in_("player_id", player_ids)
            .order("id")
        )
    )

    percentages_by_player = {}
    for s in sessions:
        definition = COMBINE_DEFINITIONS.get(s["combine_type"])
        if not definition:
            continue
        percentages_by_player.setdefault(s["player_id"], []).append(
            100 * _combine_points(s, definition) / definition["max_points"]
        )

    results = {}
    for pid in player_ids:
        vals = percentages_by_player.get(pid)
        results[pid] = round(sum(vals) / len(vals), 1) if vals else None
    return results


@app.get("/combine-standings")
def combine_standings(team: str, player=Depends(get_current_player)):
    if team not in ("men", "women"):
        raise HTTPException(400, "team must be 'men' or 'women'")

    roster = (
        supabase.table("players")
        .select("id, full_name")
        .eq("team", team)
        .neq("role", "coach")
        .execute()
        .data
    )

    entries = []
    scores = _compute_combine_standings_scores([p["id"] for p in roster])
    for p in roster:
        entries.append({"player_id": p["id"], "full_name": p["full_name"], "combine_score_pct": scores[p["id"]]})

    # Higher percentage is better, so sort descending (None goes last).
    entries.sort(key=lambda e: (e["combine_score_pct"] is None, -(e["combine_score_pct"] or 0)))

    for i, e in enumerate(entries):
        e["rank"] = i + 1
        e["tier"] = _standings_tier(team, i + 1)

    return entries


# ---------------------------------------------------------------------------
# Tournament Events — Phase 1: event setup + random team/pairing generator.
# Actual per-format scoring/live leaderboards come in later phases; for now
# this handles creating an event and assigning players into teams/pairings.
# ---------------------------------------------------------------------------

FORMAT_LABELS = {
    "stroke_individual": "Stroke Play — Individual",
    "stroke_team": "Stroke Play — Team",
    "best_ball": "Best Ball",
    "scramble_2": "2-Man Scramble",
    "scramble_4": "4-Man Scramble",
    "alt_shot": "Alternate Shot",
    "shamble": "Shamble",
    "chapman": "Chapman (Pinehurst)",
    "skins": "Skins",
    "stableford": "Stableford",
    "greyhound_cup": "Greyhound Cup",
    "wolf": "Wolf",
    "match_play": "Match Play",
}

VALID_FORMATS = set(FORMAT_LABELS.keys())


class EventIn(BaseModel):
    name: str
    event_date: date  # puts the event on the season calendar
    course_id: Optional[UUID] = None
    format_type: str
    num_holes: int = 18


class GenerateTeamsIn(BaseModel):
    player_ids: list[UUID]
    group_size: int


class TeamIn(BaseModel):
    team_name: str
    player_ids: list[UUID]


class SaveTeamsIn(BaseModel):
    teams: list[TeamIn]


@app.get("/event-formats")
def list_event_formats():
    """Every supported tournament format, for the event-creation dropdown."""
    return [{"value": k, "label": v} for k, v in FORMAT_LABELS.items()]


@app.post("/events")
def create_event(event: EventIn, player=Depends(get_current_player)):
    _require_coach(player)
    if event.format_type not in VALID_FORMATS:
        raise HTTPException(400, f"Invalid format_type: {event.format_type}")
    if event.num_holes not in (6, 9, 18, 36):
        raise HTTPException(400, "num_holes must be 6, 9, 18, or 36")

    row = supabase.table("events").insert({
        "name": event.name,
        "event_date": event.event_date.isoformat(),
        "course_id": str(event.course_id) if event.course_id else None,
        "format_type": event.format_type,
        "num_holes": event.num_holes,
        "created_by": player["id"],
    }).execute().data[0]
    return row


@app.get("/events")
def list_events(player=Depends(get_current_player)):
    """Every event, newest first — visible to the whole team."""
    return (
        supabase.table("events")
        .select("*, courses(name)")
        .order("created_at", desc=True)
        .execute()
        .data
    )


@app.get("/events/{event_id}")
def get_event(event_id: UUID, player=Depends(get_current_player)):
    event = supabase.table("events").select("*, courses(name)").eq("id", str(event_id)).single().execute().data
    if not event:
        raise HTTPException(404, "Event not found")

    teams = supabase.table("event_teams").select("id, team_name").eq("event_id", str(event_id)).execute().data
    for t in teams:
        members = (
            supabase.table("event_team_members")
            .select("player_id, players(full_name)")
            .eq("event_team_id", t["id"])
            .execute()
            .data
        )
        t["members"] = [{"player_id": m["player_id"], "full_name": m["players"]["full_name"]} for m in members]

    event["teams"] = teams
    return event


@app.post("/events/{event_id}/generate-teams")
def generate_teams(event_id: UUID, body: GenerateTeamsIn, player=Depends(get_current_player)):
    """Randomly shuffles the given players into teams/pairings of the given
    size, replacing any teams already saved for this event. If the player
    count doesn't divide evenly, the last team just gets the remainder."""
    _require_coach(player)
    if body.group_size < 1:
        raise HTTPException(400, "group_size must be at least 1")

    event = supabase.table("events").select("id").eq("id", str(event_id)).single().execute().data
    if not event:
        raise HTTPException(404, "Event not found")

    # Clear any existing teams for this event first.
    existing = supabase.table("event_teams").select("id").eq("event_id", str(event_id)).execute().data
    for t in existing:
        supabase.table("event_teams").delete().eq("id", t["id"]).execute()

    shuffled = [str(pid) for pid in body.player_ids]
    random.shuffle(shuffled)

    groups = [shuffled[i:i + body.group_size] for i in range(0, len(shuffled), body.group_size)]

    saved_teams = []
    for i, group in enumerate(groups):
        team_row = supabase.table("event_teams").insert({
            "event_id": str(event_id),
            "team_name": f"Team {i + 1}",
        }).execute().data[0]
        for pid in group:
            supabase.table("event_team_members").insert({
                "event_team_id": team_row["id"],
                "player_id": pid,
            }).execute()
        saved_teams.append({"id": team_row["id"], "team_name": team_row["team_name"], "player_ids": group})

    return saved_teams


@app.put("/events/{event_id}/teams")
def save_teams(event_id: UUID, body: SaveTeamsIn, player=Depends(get_current_player)):
    """Manually save/overwrite an event's teams — used after a coach tweaks
    the randomly-generated groupings."""
    _require_coach(player)

    event = supabase.table("events").select("id").eq("id", str(event_id)).single().execute().data
    if not event:
        raise HTTPException(404, "Event not found")

    existing = supabase.table("event_teams").select("id").eq("event_id", str(event_id)).execute().data
    for t in existing:
        supabase.table("event_teams").delete().eq("id", t["id"]).execute()

    saved_teams = []
    for team in body.teams:
        team_row = supabase.table("event_teams").insert({
            "event_id": str(event_id),
            "team_name": team.team_name,
        }).execute().data[0]
        for pid in team.player_ids:
            supabase.table("event_team_members").insert({
                "event_team_id": team_row["id"],
                "player_id": str(pid),
            }).execute()
        saved_teams.append({"id": team_row["id"], "team_name": team_row["team_name"]})

    return saved_teams


@app.delete("/events/{event_id}")
def delete_event(event_id: UUID, player=Depends(get_current_player)):
    _require_coach(player)
    if supabase.table("rounds").select("id").eq("event_id", str(event_id)).limit(1).execute().data:
        raise HTTPException(400, "Players have already started rounds in this event, so it can't be deleted")
    supabase.table("events").delete().eq("id", str(event_id)).execute()
    return {"deleted": True}


# ---------------------------------------------------------------------------
# Phase 2: live leaderboard for stroke play events (individual and team).
# Built entirely from the same per-player round/hole_scores data every other
# round type already produces — no separate scoring pipeline needed.
# ---------------------------------------------------------------------------

def _team_best_per_hole(event_id: str, event_team_id: str) -> dict:
    """For a group of players (an event_team), returns {hole_id: best_strokes}
    across all their individual rounds tied to this event — the shared
    building block behind Best Ball/Shamble, Match Play, and the Greyhound
    Cup, all of which compare 'the side's best score per hole'."""
    members = (
        supabase.table("event_team_members")
        .select("player_id")
        .eq("event_team_id", event_team_id)
        .execute()
        .data
    )
    member_ids = [m["player_id"] for m in members]
    if not member_ids:
        return {}

    rounds = (
        supabase.table("rounds")
        .select("id, player_id")
        .eq("event_id", event_id)
        .in_("player_id", member_ids)
        .order("started_at", desc=True)
        .execute()
        .data
    )
    # Most recent round per member
    latest = {}
    for r in rounds:
        if r["player_id"] not in latest:
            latest[r["player_id"]] = r
    round_ids = [r["id"] for r in latest.values()]
    if not round_ids:
        return {}

    all_scores = (
        supabase.table("hole_scores")
        .select("hole_id, strokes")
        .in_("round_id", round_ids)
        .execute()
        .data
    )
    best = {}
    for s in all_scores:
        hid = s["hole_id"]
        if hid not in best or s["strokes"] < best[hid]:
            best[hid] = s["strokes"]
    return best


@app.get("/events/{event_id}/leaderboard")
def event_leaderboard(event_id: UUID, player=Depends(get_current_player)):
    event = supabase.table("events").select("*").eq("id", str(event_id)).single().execute().data
    if not event:
        raise HTTPException(404, "Event not found")
    return _compute_event_leaderboard(event)


def _compute_event_leaderboard(event: dict) -> dict:
    """The scoring behind both the signed-in leaderboard above and the
    public family link below, so the two can never disagree."""
    event_id = event["id"]
    fmt = event["format_type"]
    if fmt not in PLAYABLE_EVENT_FORMATS:
        raise HTTPException(400, f"Live leaderboard for '{fmt}' isn't built yet")

    # -----------------------------------------------------------------
    # Head-to-head formats: Match Play and the Greyhound Cup. Both compare
    # exactly two sides hole-by-hole using each side's best score per hole
    # (a side of one player is just an ordinary score).
    # -----------------------------------------------------------------
    if fmt in HEAD_TO_HEAD_FORMATS:
        teams = supabase.table("event_teams").select("id, team_name").eq("event_id", str(event_id)).execute().data
        if len(teams) != 2:
            raise HTTPException(400, f"{FORMAT_LABELS[fmt]} needs exactly 2 teams/sides — this event has {len(teams)}")

        holes = (
            supabase.table("holes")
            .select("id, hole_number, par")
            .eq("course_id", event["course_id"])
            .order("hole_number")
            .execute()
            .data
        ) if event["course_id"] else []

        best_a = _team_best_per_hole(str(event_id), teams[0]["id"])
        best_b = _team_best_per_hole(str(event_id), teams[1]["id"])

        hole_results = []  # 'A', 'B', or 'halve' per hole actually played by both sides
        for h in holes:
            if h["id"] in best_a and h["id"] in best_b:
                if best_a[h["id"]] < best_b[h["id"]]:
                    hole_results.append("A")
                elif best_b[h["id"]] < best_a[h["id"]]:
                    hole_results.append("B")
                else:
                    hole_results.append("halve")

        if fmt == "match_play":
            a_wins = hole_results.count("A")
            b_wins = hole_results.count("B")
            thru = len(hole_results)
            total_holes = len(holes) or event["num_holes"]
            holes_remaining = total_holes - thru
            status = a_wins - b_wins  # positive = team A up
            closed_out = abs(status) > holes_remaining and holes_remaining >= 0 and thru > 0

            return {
                "format_type": fmt,
                "team_a": teams[0]["team_name"],
                "team_b": teams[1]["team_name"],
                "status": status,  # +N = A is N up, -N = B is N up, 0 = all square
                "thru": thru,
                "total_holes": total_holes,
                "closed_out": closed_out,
                "closed_out_margin": f"{abs(status)}&{holes_remaining}" if closed_out else None,
            }

        # greyhound_cup: same per-hole results, bucketed into 6-hole segments.
        # Each segment is worth 3 points to whichever side wins more holes in
        # it (1.5 each on a tied segment) — a clean, real-Ryder-Cup-style
        # match per segment, not a running score-to-par. Overall holes won
        # (not segments) is kept purely as the tiebreaker if the cup itself
        # ends level on points.
        segment_size = 6
        segments = []
        for i in range(0, len(hole_results), segment_size):
            chunk = hole_results[i:i + segment_size]
            if len(chunk) < segment_size:
                break  # incomplete segment — not resolved yet
            a_holes = chunk.count("A")
            b_holes = chunk.count("B")
            if a_holes > b_holes:
                segments.append({"winner": "A", "points_a": 3, "points_b": 0, "a_holes": a_holes, "b_holes": b_holes})
            elif b_holes > a_holes:
                segments.append({"winner": "B", "points_a": 0, "points_b": 3, "a_holes": a_holes, "b_holes": b_holes})
            else:
                segments.append({"winner": None, "points_a": 1.5, "points_b": 1.5, "a_holes": a_holes, "b_holes": b_holes})

        cup_points_a = sum(s["points_a"] for s in segments)
        cup_points_b = sum(s["points_b"] for s in segments)
        total_holes_a = hole_results.count("A")
        total_holes_b = hole_results.count("B")

        return {
            "format_type": fmt,
            "team_a": teams[0]["team_name"],
            "team_b": teams[1]["team_name"],
            "segments": segments,
            "cup_points_a": cup_points_a,
            "cup_points_b": cup_points_b,
            "thru": len(hole_results),
            "total_holes": len(holes) or event["num_holes"],
            "tiebreaker_holes_a": total_holes_a,
            "tiebreaker_holes_b": total_holes_b,
        }

    # -----------------------------------------------------------------
    # Team-ball formats: Scramble, Alternate Shot, Chapman — one shared,
    # resumable round per team; its score IS the team's score.
    # -----------------------------------------------------------------
    if fmt in TEAM_BALL_FORMATS:
        teams = supabase.table("event_teams").select("id, team_name").eq("event_id", str(event_id)).execute().data
        team_leaderboard = []
        for t in teams:
            members = (
                supabase.table("event_team_members")
                .select("player_id, players(full_name)")
                .eq("event_team_id", t["id"])
                .execute()
                .data
            )
            member_names = [m["players"]["full_name"] for m in members]

            team_round = (
                supabase.table("rounds")
                .select("id, completed_at")
                .eq("event_id", str(event_id))
                .eq("event_team_id", t["id"])
                .order("started_at", desc=True)
                .limit(1)
                .execute()
                .data
            )
            if team_round:
                scores = (
                    supabase.table("hole_scores")
                    .select("strokes, holes(par)")
                    .eq("round_id", team_round[0]["id"])
                    .execute()
                    .data
                )
                if scores:
                    total_strokes = sum(s["strokes"] for s in scores)
                    total_par = sum(s["holes"]["par"] for s in scores)
                    team_score_to_par = total_strokes - total_par
                    holes_played = len(scores)
                else:
                    team_score_to_par = None
                    holes_played = 0
                completed = team_round[0]["completed_at"] is not None
            else:
                team_score_to_par = None
                holes_played = 0
                completed = False

            team_leaderboard.append({
                "team_name": t["team_name"],
                "team_score_to_par": team_score_to_par,
                "holes_played": holes_played,
                "completed": completed,
                "member_names": member_names,
            })

        team_leaderboard.sort(key=lambda e: (e["team_score_to_par"] is None, e["team_score_to_par"] or 0))
        return {"format_type": fmt, "leaderboard": team_leaderboard}

    # -----------------------------------------------------------------
    # Everyone plays their own ball — pull every round tied to this event
    # once, then branch on how to score it.
    # -----------------------------------------------------------------
    rounds = (
        supabase.table("rounds")
        .select("id, player_id, completed_at, players!player_id(full_name)")
        .eq("event_id", str(event_id))
        .order("started_at", desc=True)
        .execute()
        .data
    )
    latest_round_by_player = {}
    for r in rounds:
        if r["player_id"] not in latest_round_by_player:
            latest_round_by_player[r["player_id"]] = r

    def score_for_round(round_id):
        scores = (
            supabase.table("hole_scores")
            .select("strokes, holes(par)")
            .eq("round_id", round_id)
            .execute()
            .data
        )
        if not scores:
            return None, 0
        total_strokes = sum(s["strokes"] for s in scores)
        total_par = sum(s["holes"]["par"] for s in scores)
        return total_strokes - total_par, len(scores)

    if fmt == "stroke_individual":
        leaderboard = []
        for pid, r in latest_round_by_player.items():
            score_to_par, holes_played = score_for_round(r["id"])
            leaderboard.append({
                "player_name": r["players"]["full_name"],
                "score_to_par": score_to_par,
                "holes_played": holes_played,
                "completed": r["completed_at"] is not None,
            })
        leaderboard.sort(key=lambda e: (e["score_to_par"] is None, e["score_to_par"]))
        return {"format_type": fmt, "leaderboard": leaderboard}

    if fmt == "stableford":
        leaderboard = []
        for pid, r in latest_round_by_player.items():
            scores = (
                supabase.table("hole_scores")
                .select("strokes, holes(par)")
                .eq("round_id", r["id"])
                .execute()
                .data
            )
            points = 0
            for s in scores:
                relative = s["strokes"] - s["holes"]["par"]
                points += STABLEFORD_POINTS.get(relative, 0 if relative >= 2 else 6)
            leaderboard.append({
                "player_name": r["players"]["full_name"],
                "points": points if scores else None,
                "holes_played": len(scores),
                "completed": r["completed_at"] is not None,
            })
        leaderboard.sort(key=lambda e: (e["points"] is None, -(e["points"] or 0)))
        return {"format_type": fmt, "leaderboard": leaderboard}

    if fmt == "skins":
        holes = (
            supabase.table("holes")
            .select("id, hole_number")
            .eq("course_id", event["course_id"])
            .order("hole_number")
            .execute()
            .data
        ) if event["course_id"] else []

        strokes_by_hole = {h["id"]: {} for h in holes}  # hole_id -> {player_name: strokes}
        for pid, r in latest_round_by_player.items():
            scores = supabase.table("hole_scores").select("hole_id, strokes").eq("round_id", r["id"]).execute().data
            for s in scores:
                if s["hole_id"] in strokes_by_hole:
                    strokes_by_hole[s["hole_id"]][r["players"]["full_name"]] = s["strokes"]

        skins_won = {r["players"]["full_name"]: 0 for r in latest_round_by_player.values()}
        carryover = 0
        skins_log = []
        for h in holes:
            entries = strokes_by_hole.get(h["id"], {})
            if len(entries) < 2:
                continue  # not everyone's played this hole yet — leave it pending
            best_score = min(entries.values())
            winners = [name for name, s in entries.items() if s == best_score]
            pot = 1 + carryover
            if len(winners) == 1:
                skins_won[winners[0]] += pot
                skins_log.append({"hole_number": h["hole_number"], "winner": winners[0], "skins": pot})
                carryover = 0
            else:
                carryover = pot  # tied for low — skin carries to next hole
                skins_log.append({"hole_number": h["hole_number"], "winner": None, "skins": pot})

        leaderboard = [{"player_name": name, "skins": count} for name, count in skins_won.items()]
        leaderboard.sort(key=lambda e: -e["skins"])
        return {"format_type": fmt, "leaderboard": leaderboard, "carryover_pending": carryover, "log": skins_log}

    if fmt == "wolf":
        teams = supabase.table("event_teams").select("id, team_name").eq("event_id", str(event_id)).execute().data
        decisions = (
            supabase.table("wolf_hole_decisions")
            .select("*")
            .eq("event_id", str(event_id))
            .execute()
            .data
        )
        holes = (
            supabase.table("holes")
            .select("id, hole_number")
            .eq("course_id", event["course_id"])
            .order("hole_number")
            .execute()
            .data
        ) if event["course_id"] else []
        hole_id_by_number = {h["hole_number"]: h["id"] for h in holes}

        points = {}
        names_by_id = {}
        for t in teams:
            members = (
                supabase.table("event_team_members")
                .select("player_id, players(full_name)")
                .eq("event_team_id", t["id"])
                .execute()
                .data
            )
            for m in members:
                points[m["player_id"]] = 0
                names_by_id[m["player_id"]] = m["players"]["full_name"]

            member_ids = [m["player_id"] for m in members]
            rounds_by_member = {}
            for pid in member_ids:
                r = (
                    supabase.table("rounds")
                    .select("id")
                    .eq("event_id", str(event_id))
                    .eq("player_id", pid)
                    .order("started_at", desc=True)
                    .limit(1)
                    .execute()
                    .data
                )
                if r:
                    scores = supabase.table("hole_scores").select("hole_id, strokes").eq("round_id", r[0]["id"]).execute().data
                    rounds_by_member[pid] = {s["hole_id"]: s["strokes"] for s in scores}

            for decision in decisions:
                hid = hole_id_by_number.get(decision["hole_number"])
                if not hid or decision["event_team_id"] != t["id"]:
                    continue
                wolf_id = decision["wolf_player_id"]
                partner_id = decision.get("partner_player_id")
                strokes = {pid: rounds_by_member.get(pid, {}).get(hid) for pid in member_ids}
                if any(strokes.get(pid) is None for pid in member_ids):
                    continue  # wait until everyone's entered this hole

                if partner_id:
                    wolf_side = [wolf_id, partner_id]
                    other_side = [pid for pid in member_ids if pid not in wolf_side]
                    if not other_side:
                        continue  # a 2-player group has nobody left to play against
                    wolf_best = min(strokes[pid] for pid in wolf_side)
                    other_best = min(strokes[pid] for pid in other_side)
                    if wolf_best < other_best:
                        for pid in wolf_side:
                            points[pid] += 1
                    elif other_best < wolf_best:
                        for pid in other_side:
                            points[pid] += 1
                else:
                    other_side = [pid for pid in member_ids if pid != wolf_id]
                    wolf_score = strokes[wolf_id]
                    other_best = min(strokes[pid] for pid in other_side)
                    if wolf_score < other_best:
                        points[wolf_id] += 4  # lone wolf win — default 4x, adjustable
                    elif other_best < wolf_score:
                        for pid in other_side:
                            points[pid] += 1

        leaderboard = [{"player_name": names_by_id[pid], "points": pts} for pid, pts in points.items()]
        leaderboard.sort(key=lambda e: -e["points"])
        return {"format_type": fmt, "leaderboard": leaderboard}

    # Best Ball / Shamble
    teams = supabase.table("event_teams").select("id, team_name").eq("event_id", str(event_id)).execute().data
    if fmt in BEST_BALL_STYLE_FORMATS:
        team_leaderboard = []
        for t in teams:
            members = (
                supabase.table("event_team_members")
                .select("player_id, players(full_name)")
                .eq("event_team_id", t["id"])
                .execute()
                .data
            )
            member_rows = []
            best_strokes_by_hole = {}
            par_by_hole = {}
            for m in members:
                r = latest_round_by_player.get(m["player_id"])
                if not r:
                    member_rows.append({"player_name": m["players"]["full_name"], "score_to_par": None, "holes_played": 0})
                    continue
                indiv_score_to_par, indiv_holes_played = score_for_round(r["id"])
                member_rows.append({
                    "player_name": m["players"]["full_name"],
                    "score_to_par": indiv_score_to_par,
                    "holes_played": indiv_holes_played,
                })
                hole_scores = (
                    supabase.table("hole_scores")
                    .select("hole_id, strokes, holes(par)")
                    .eq("round_id", r["id"])
                    .execute()
                    .data
                )
                for hs in hole_scores:
                    hid = hs["hole_id"]
                    par_by_hole[hid] = hs["holes"]["par"]
                    if hid not in best_strokes_by_hole or hs["strokes"] < best_strokes_by_hole[hid]:
                        best_strokes_by_hole[hid] = hs["strokes"]

            if best_strokes_by_hole:
                team_strokes = sum(best_strokes_by_hole.values())
                team_par = sum(par_by_hole[hid] for hid in best_strokes_by_hole)
                team_score_to_par = team_strokes - team_par
                holes_played = len(best_strokes_by_hole)
            else:
                team_score_to_par = None
                holes_played = 0

            team_leaderboard.append({
                "team_name": t["team_name"],
                "team_score_to_par": team_score_to_par,
                "holes_played": holes_played,
                "members": member_rows,
            })

        team_leaderboard.sort(key=lambda e: (e["team_score_to_par"] is None, e["team_score_to_par"] or 0))
        return {"format_type": fmt, "leaderboard": team_leaderboard}

    # stroke_team: sum each team's members' individual scores-to-par
    team_leaderboard = []
    for t in teams:
        members = (
            supabase.table("event_team_members")
            .select("player_id, players(full_name)")
            .eq("event_team_id", t["id"])
            .execute()
            .data
        )
        member_rows = []
        team_total = 0
        any_score = False
        for m in members:
            r = latest_round_by_player.get(m["player_id"])
            if not r:
                member_rows.append({"player_name": m["players"]["full_name"], "score_to_par": None, "holes_played": 0})
                continue
            score_to_par, holes_played = score_for_round(r["id"])
            member_rows.append({
                "player_name": m["players"]["full_name"],
                "score_to_par": score_to_par,
                "holes_played": holes_played,
            })
            if score_to_par is not None:
                team_total += score_to_par
                any_score = True

        team_leaderboard.append({
            "team_name": t["team_name"],
            "team_score_to_par": team_total if any_score else None,
            "members": member_rows,
        })

    team_leaderboard.sort(key=lambda e: (e["team_score_to_par"] is None, e["team_score_to_par"] or 0))
    return {"format_type": fmt, "leaderboard": team_leaderboard}


# ---------------------------------------------------------------------------
# Public family link: a no-login leaderboard for one event. An event is
# private until a coach or captain turns its link on (events.public_slug);
# turning it off makes the old link stop working immediately.
# ---------------------------------------------------------------------------

# Scored hole by hole against the event's own course, so with no course set
# there is nothing to compare.
COURSE_REQUIRED_FORMATS = {"match_play", "greyhound_cup", "skins", "wolf"}

# Every family phone polls, and one leaderboard takes many queries. Sharing
# each result for a few seconds keeps a crowd of viewers from slowing down
# the players entering scores.
PUBLIC_LEADERBOARD_CACHE_SECONDS = 5
_public_leaderboard_cache: dict = {}  # event id -> (expires_at, payload)


def _require_event_manager(player: dict):
    if player["role"] != "coach":
        raise HTTPException(403, "Only the coach can manage the family link")


def _event_public_slug(event_id: UUID) -> Optional[str]:
    rows = supabase.table("events").select("public_slug").eq("id", str(event_id)).limit(1).execute().data
    if not rows:
        raise HTTPException(404, "Event not found")
    return rows[0]["public_slug"]


@app.post("/events/{event_id}/public-link")
def enable_public_link(event_id: UUID, player=Depends(get_current_player)):
    """Turns the family link on. Safe to call twice: an existing link is kept."""
    _require_event_manager(player)
    event = supabase.table("events").select("name").eq("id", str(event_id)).limit(1).execute().data
    if not event:
        raise HTTPException(404, "Event not found")

    # Readable name plus a random ending, so links can't be guessed.
    name_part = re.sub(r"[^a-z0-9]+", "-", event[0]["name"].lower())[:40].strip("-") or "event"
    supabase.table("events").update(
        {"public_slug": f"{name_part}-{secrets.token_hex(5)}"}
    ).eq("id", str(event_id)).is_("public_slug", "null").execute()
    return {"public_slug": _event_public_slug(event_id)}


@app.delete("/events/{event_id}/public-link")
def disable_public_link(event_id: UUID, player=Depends(get_current_player)):
    _require_event_manager(player)
    supabase.table("events").update({"public_slug": None}).eq("id", str(event_id)).execute()
    return {"public_slug": None}


def _public_event_payload(event: dict) -> dict:
    """Only what a family needs: event name, format, names, scores, holes
    played. No ids, emails or stats."""
    fmt = event["format_type"]
    payload = {"event_name": event["name"], "format_type": fmt, "format_label": FORMAT_LABELS[fmt], "not_ready": None}

    if fmt in COURSE_REQUIRED_FORMATS and not event["course_id"]:
        payload["not_ready"] = "Scores will appear once the coach picks a course for this event."
        return payload
    if fmt in HEAD_TO_HEAD_FORMATS:
        teams = supabase.table("event_teams").select("id").eq("event_id", event["id"]).execute().data
        if len(teams) != 2:
            payload["not_ready"] = "Scores will appear once the coach sets the two sides."
            return payload

    return {**payload, **_compute_event_leaderboard(event)}


@app.get("/public/events/{slug}/leaderboard")
def public_event_leaderboard(slug: str):
    """No login: this is what the family link loads."""
    rows = (
        supabase.table("events")
        .select("id, name, format_type, course_id, num_holes")
        .eq("public_slug", slug)
        .limit(1)
        .execute()
        .data
    )
    if not rows:
        raise HTTPException(404, "This leaderboard link isn't active")
    event = rows[0]

    cached = _public_leaderboard_cache.get(event["id"])
    if cached and cached[0] > time.monotonic():
        return cached[1]
    payload = _public_event_payload(event)
    _public_leaderboard_cache[event["id"]] = (time.monotonic() + PUBLIC_LEADERBOARD_CACHE_SECONDS, payload)
    return payload


class FinishEventIn(BaseModel):
    result_summary: Optional[str] = None  # left out = work it out from the leaderboard


def _to_par_text(n: int) -> str:
    return "even par" if n == 0 else f"{n:+d}"


def _event_result_summary(event: dict) -> Optional[str]:
    """One line naming the winner, or None when the scores don't decide one."""
    fmt = event["format_type"]
    if fmt in COURSE_REQUIRED_FORMATS and not event["course_id"]:
        return None
    if fmt in HEAD_TO_HEAD_FORMATS:
        sides = supabase.table("event_teams").select("id").eq("event_id", event["id"]).execute().data
        if len(sides) != 2:
            return None

    board = _compute_event_leaderboard(event)
    if fmt in HEAD_TO_HEAD_FORMATS:
        if not board["thru"]:
            return None
        a, b = board["team_a"], board["team_b"]
        if fmt == "match_play":
            status = board["status"]
            if status == 0:
                return f"{a} and {b} tied"
            left = board["total_holes"] - board["thru"]
            margin = f"{abs(status)} & {left}" if board["closed_out"] and left else f"{abs(status)} up"
            return f"{a if status > 0 else b} wins {margin}"
        points_a, points_b = board["cup_points_a"], board["cup_points_b"]
        holes_a, holes_b = board["tiebreaker_holes_a"], board["tiebreaker_holes_b"]
        if (points_a, holes_a) == (points_b, holes_b):
            return f"{a} and {b} tied {points_a:g}-{points_b:g}"
        winner = a if (points_a, holes_a) > (points_b, holes_b) else b
        note = " on holes won" if points_a == points_b else ""
        return f"{winner} wins {max(points_a, points_b):g}-{min(points_a, points_b):g}{note}"

    key = {"stableford": "points", "wolf": "points", "skins": "skins", "stroke_individual": "score_to_par"}.get(
        fmt, "team_score_to_par"
    )
    rows = [r for r in board["leaderboard"] if r[key] is not None]
    # Points and skins start at zero, so all zeros means nobody has scored.
    if not rows or (key in ("points", "skins") and not any(r[key] for r in rows)):
        return None
    best = rows[0][key]
    names = [r.get("team_name") or r["player_name"] for r in rows if r[key] == best]
    if key == "points":
        score = f"with {best} points"
    elif key == "skins":
        score = f"with {best} skin{'' if best == 1 else 's'}"
    else:
        score = f"at {_to_par_text(best)}"
    if len(names) == 1:
        return f"{names[0]} wins {score}"
    return f"{', '.join(names[:-1])} and {names[-1]} tied {score}"


@app.post("/events/{event_id}/finish")
def finish_event(event_id: UUID, body: FinishEventIn, player=Depends(get_current_player)):
    """Posts the final result. Call it again to correct the wording."""
    _require_coach(player)
    rows = supabase.table("events").select("*").eq("id", str(event_id)).limit(1).execute().data
    if not rows:
        raise HTTPException(404, "Event not found")
    summary = (body.result_summary or "").strip() or _event_result_summary(rows[0])
    if not summary:
        raise HTTPException(400, "There aren't enough scores to name a winner. Type the result instead.")
    return (
        supabase.table("events").update({"status": "completed", "result_summary": summary})
        .eq("id", str(event_id)).execute().data[0]
    )


@app.post("/events/{event_id}/reopen")
def reopen_event(event_id: UUID, player=Depends(get_current_player)):
    _require_coach(player)
    rows = (
        supabase.table("events").update({"status": "setup", "result_summary": None})
        .eq("id", str(event_id)).execute().data
    )
    if not rows:
        raise HTTPException(404, "Event not found")
    return rows[0]


class WolfDecisionIn(BaseModel):
    event_team_id: UUID
    hole_number: int
    wolf_player_id: UUID
    partner_player_id: Optional[UUID] = None  # null = lone wolf


@app.post("/events/{event_id}/wolf-decision")
def submit_wolf_decision(event_id: UUID, body: WolfDecisionIn, player=Depends(get_current_player)):
    """Any member of the wolf group (event_team) can log that hole's
    decision — same trust model as the shared team scorecard. The coach can
    log it for any group."""
    if not (
        supabase.table("event_teams").select("id")
        .eq("id", str(body.event_team_id)).eq("event_id", str(event_id)).execute().data
    ):
        raise HTTPException(404, "That group isn't in this event")
    members = (
        supabase.table("event_team_members")
        .select("player_id")
        .eq("event_team_id", str(body.event_team_id))
        .execute()
        .data
    )
    group = {m["player_id"] for m in members}
    if player["role"] != "coach" and player["id"] not in group:
        raise HTTPException(403, "Not in this wolf group")
    if not {str(p) for p in (body.wolf_player_id, body.partner_player_id) if p} <= group:
        raise HTTPException(400, "The wolf and partner have to be in this group")
    if body.wolf_player_id == body.partner_player_id:
        raise HTTPException(400, "The wolf can't be their own partner")

    existing = (
        supabase.table("wolf_hole_decisions")
        .select("id")
        .eq("event_id", str(event_id))
        .eq("event_team_id", str(body.event_team_id))
        .eq("hole_number", body.hole_number)
        .execute()
        .data
    )
    payload = {
        "event_id": str(event_id),
        "event_team_id": str(body.event_team_id),
        "hole_number": body.hole_number,
        "wolf_player_id": str(body.wolf_player_id),
        "partner_player_id": str(body.partner_player_id) if body.partner_player_id else None,
    }
    if existing:
        row = supabase.table("wolf_hole_decisions").update(payload).eq("id", existing[0]["id"]).execute().data[0]
    else:
        row = supabase.table("wolf_hole_decisions").insert(payload).execute().data[0]
    return row


@app.get("/events/{event_id}/wolf-decisions")
def get_wolf_decisions(event_id: UUID, player=Depends(get_current_player)):
    return supabase.table("wolf_hole_decisions").select("*").eq("event_id", str(event_id)).execute().data


# ---------------------------------------------------------------------------
# Seasons, the real tournament schedule, and the team calendar
#
# Everyone signed in can read the calendar. The coach changes all of it;
# captains can add and edit calendar events (practices, travel, off days...),
# but not seasons or tournaments. Team events (above) have no season of their
# own: they appear in whichever season covers their date.
# ---------------------------------------------------------------------------

MAX_EVENTS_PER_REPEAT = 150


class SeasonIn(BaseModel):
    kind: Literal["fall", "winter", "spring"]
    name: str = Field(min_length=1)
    start_date: date
    end_date: date


class ScheduleTournamentIn(BaseModel):
    season_id: UUID
    team: Literal["men", "women"]
    name: str = Field(min_length=1)
    host: Optional[str] = None
    course_name: Optional[str] = None
    course_par: Optional[int] = None
    course_rating: Optional[float] = Field(default=None, ge=50, le=90)
    location: Optional[str] = None
    start_date: date
    end_date: Optional[date] = None  # left out = a one-day tournament
    status: Literal["scheduled", "cancelled"] = "scheduled"
    notes: Optional[str] = None


class TournamentResultIn(BaseModel):
    finish_position: Optional[int] = Field(default=None, ge=1)
    finish_tied: bool = False
    field_size: Optional[int] = Field(default=None, ge=1)
    team_to_par: Optional[int] = None
    team_strokes: Optional[int] = Field(default=None, ge=1)
    result_notes: Optional[str] = None
    recap_url: Optional[str] = Field(default=None, pattern=r"^https?://")
    results_url: Optional[str] = Field(default=None, pattern=r"^https?://")


class CalendarEventFields(BaseModel):
    kind: Literal["practice", "practice_round", "weights", "travel", "off_day", "meeting", "other"] = "practice"
    team: Literal["men", "women", "all"] = "all"
    title: str = Field(min_length=1)
    start_time: Optional[time_of_day] = None
    end_time: Optional[time_of_day] = None
    location: Optional[str] = None
    notes: Optional[str] = None
    start_date: date
    end_date: Optional[date] = None  # left out = one day


class CalendarEventCreateIn(CalendarEventFields):
    season_id: UUID
    # Weekly repeat: every one of these weekdays (0 = Monday) from start_date
    # through repeat_until. Empty = just the one event.
    weekdays: list[Annotated[int, Field(ge=0, le=6)]] = []
    repeat_until: Optional[date] = None


class CalendarEventUpdateIn(CalendarEventFields):
    # Also give the later ones in the same weekly set these details. Their
    # dates stay as they are.
    following: bool = False


def _get_season(season_id) -> dict:
    rows = supabase.table("seasons").select("*").eq("id", str(season_id)).limit(1).execute().data
    if not rows:
        raise HTTPException(404, "Season not found")
    return rows[0]


def _check_in_season(season: dict, *days: date):
    # ISO dates sort the same as text, so no parsing needed.
    if any(not season["start_date"] <= d.isoformat() <= season["end_date"] for d in days):
        raise HTTPException(
            400,
            f"That date is outside {season['name']} ({season['start_date']} to {season['end_date']}). "
            "Change the season dates first if the season runs longer.",
        )


def _current_season_id(seasons: list[dict]) -> Optional[str]:
    """The season we're in; between seasons, the next one; after the last
    one, the most recent."""
    if not seasons:
        return None
    today = datetime.now(TEAM_TIMEZONE).date().isoformat()
    by_date = sorted(seasons, key=lambda s: s["start_date"])
    return next((s["id"] for s in by_date if s["end_date"] >= today), by_date[-1]["id"])


@app.get("/seasons")
def list_seasons(player=Depends(get_current_player)):
    seasons = supabase.table("seasons").select("*").order("start_date").execute().data
    current = _current_season_id(seasons)
    return [{**s, "is_current": s["id"] == current} for s in seasons]


def _season_payload(body: SeasonIn, season_id: Optional[UUID] = None) -> dict:
    if body.end_date < body.start_date:
        raise HTTPException(400, "The season can't end before it starts")
    start, end = body.start_date.isoformat(), body.end_date.isoformat()
    # The school year turns over in the summer.
    first_year = body.start_date.year - (0 if body.start_date.month >= 7 else 1)
    academic_year = f"{first_year}-{(first_year + 1) % 100:02d}"

    for other in supabase.table("seasons").select("*").execute().data:
        if season_id and other["id"] == str(season_id):
            continue
        if other["start_date"] <= end and other["end_date"] >= start:
            raise HTTPException(400, f"Those dates overlap {other['name']}")
        if other["academic_year"] == academic_year and other["kind"] == body.kind:
            raise HTTPException(400, f"{other['name']} is already set up for that school year")
    return {"academic_year": academic_year, "kind": body.kind, "name": body.name, "start_date": start, "end_date": end}


@app.post("/seasons")
def create_season(body: SeasonIn, player=Depends(get_current_player)):
    _require_coach(player)
    return supabase.table("seasons").insert(_season_payload(body)).execute().data[0]


@app.put("/seasons/{season_id}")
def update_season(season_id: UUID, body: SeasonIn, player=Depends(get_current_player)):
    _require_coach(player)
    _get_season(season_id)
    payload = _season_payload(body, season_id)

    start, end = payload["start_date"], payload["end_date"]
    for table, what in (
        ("schedule_tournaments", "A tournament"), ("calendar_events", "An event"), ("sim_tournaments", "A sim tournament"),
    ):
        outside = (
            supabase.table(table).select("id").eq("season_id", str(season_id))
            .or_(f"start_date.lt.{start},end_date.gt.{end}").limit(1).execute().data
        )
        if outside:
            raise HTTPException(400, f"{what} already on the calendar falls outside those dates. Move or delete it first.")
    return supabase.table("seasons").update(payload).eq("id", str(season_id)).execute().data[0]


@app.get("/seasons/{season_id}/calendar")
def season_calendar(season_id: UUID, player=Depends(get_current_player)):
    """Everything dated in one season, for both teams. The app filters by team."""
    season = _get_season(season_id)
    return {
        "season": season,
        "tournaments": (
            supabase.table("schedule_tournaments").select("*")
            .eq("season_id", str(season_id)).order("start_date").order("team").execute().data
        ),
        "events": (
            supabase.table("calendar_events").select("*")
            .eq("season_id", str(season_id)).order("start_date").order("start_time").execute().data
        ),
        "team_events": (
            supabase.table("events").select("*, courses(name)")
            .gte("event_date", season["start_date"]).lte("event_date", season["end_date"])
            .order("event_date").execute().data
        ),
    }


def _get_schedule_tournament(tournament_id: UUID) -> dict:
    rows = supabase.table("schedule_tournaments").select("*").eq("id", str(tournament_id)).limit(1).execute().data
    if not rows:
        raise HTTPException(404, "Tournament not found")
    return rows[0]


def _schedule_tournament_payload(body: ScheduleTournamentIn, tournament_id: Optional[UUID] = None) -> dict:
    end = body.end_date or body.start_date
    if end < body.start_date:
        raise HTTPException(400, "The tournament can't end before it starts")
    _check_in_season(_get_season(body.season_id), body.start_date, end)

    same = (
        supabase.table("schedule_tournaments").select("id")
        .eq("team", body.team).eq("name", body.name).eq("start_date", body.start_date.isoformat())
        .execute().data
    )
    if any(row["id"] != str(tournament_id) for row in same):
        raise HTTPException(400, f"{body.name} is already on the {body.team}'s schedule for that date")
    return {**body.model_dump(mode="json"), "end_date": end.isoformat()}


@app.get("/schedule/tournaments")
def list_schedule_tournaments(
    team: Optional[Literal["men", "women"]] = None,
    season_id: Optional[UUID] = None,
    player=Depends(get_current_player),
):
    query = supabase.table("schedule_tournaments").select("*")
    if team:
        query = query.eq("team", team)
    if season_id:
        query = query.eq("season_id", str(season_id))
    return query.order("start_date").order("team").execute().data


@app.get("/schedule/tournaments/{tournament_id}")
def get_schedule_tournament(tournament_id: UUID, player=Depends(get_current_player)):
    """One tournament, plus each of our players' scores in it."""
    tournament = _get_schedule_tournament(tournament_id)
    lineups = (
        supabase.table("lineup_events").select("*")
        .eq("schedule_tournament_id", str(tournament_id)).execute().data
    )
    cut_lines = {l["id"]: l.get("cut_line") for l in lineups}
    entries = (
        supabase.table("lineup_entries").select("id, slot, player_id, lineup_event_id, players(full_name)")
        .in_("lineup_event_id", [l["id"] for l in lineups]).order("slot").execute().data
    ) if lineups else []
    # Anyone below the lineup's cut line didn't travel.
    entries = [e for e in entries if e["slot"] <= (cut_lines[e["lineup_event_id"]] or 10)]
    rounds = (
        supabase.table("rounds")
        .select("player_id, tournament_round, summary_strokes, summary_par, players!player_id(full_name)")
        .eq("schedule_tournament_id", str(tournament_id)).order("tournament_round").execute().data
    )

    slots = {e["player_id"]: e["slot"] for e in entries}
    people = {e["player_id"]: e["players"]["full_name"] for e in entries}
    people.update((r["player_id"], r["players"]["full_name"]) for r in rounds)
    rows = []
    for player_id, name in people.items():
        mine = {r["tournament_round"]: r for r in rounds if r["player_id"] == player_id}
        has_par = mine and all(r["summary_par"] for r in mine.values())
        rows.append({
            "player_id": player_id,
            "player_name": name,
            "slot": slots.get(player_id),
            # A round they didn't play, or didn't finish, is null.
            "rounds": [mine[n]["summary_strokes"] if n in mine else None for n in range(1, max(mine, default=0) + 1)],
            "total": sum(r["summary_strokes"] for r in mine.values()) if mine else None,
            "to_par": sum(r["summary_strokes"] - r["summary_par"] for r in mine.values()) if has_par else None,
        })
    # Lowest total only compares fairly between players with the same number
    # of rounds, so whoever played more rounds is listed first.
    rows.sort(key=lambda r: (-sum(x is not None for x in r["rounds"]), r["total"] or 0, r["slot"] or 99, r["player_name"]))
    return {**tournament, "player_scores": rows}


@app.post("/schedule/tournaments")
def create_schedule_tournament(body: ScheduleTournamentIn, player=Depends(get_current_player)):
    _require_coach(player)
    payload = {**_schedule_tournament_payload(body), "created_by": player["id"]}
    return supabase.table("schedule_tournaments").insert(payload).execute().data[0]


@app.put("/schedule/tournaments/{tournament_id}")
def update_schedule_tournament(tournament_id: UUID, body: ScheduleTournamentIn, player=Depends(get_current_player)):
    _require_coach(player)
    before = _get_schedule_tournament(tournament_id)
    payload = _schedule_tournament_payload(body, tournament_id)
    # Player scores keep their own copy of the course.
    if any(payload[f] != before[f] for f in ("course_name", "course_par")):
        rounds = supabase.table("rounds").select("id").eq("schedule_tournament_id", str(tournament_id)).limit(1).execute().data
        if rounds and payload["course_par"] is None:
            raise HTTPException(400, "Course par is needed once player scores are in")
        if rounds:
            supabase.table("rounds").update(
                {"summary_course_name": payload["course_name"], "summary_par": payload["course_par"]}
            ).eq("schedule_tournament_id", str(tournament_id)).execute()
    return supabase.table("schedule_tournaments").update(payload).eq("id", str(tournament_id)).execute().data[0]


@app.put("/schedule/tournaments/{tournament_id}/result")
def save_tournament_result(tournament_id: UUID, body: TournamentResultIn, player=Depends(get_current_player)):
    _require_coach(player)
    _get_schedule_tournament(tournament_id)
    if body.finish_position and body.field_size and body.finish_position > body.field_size:
        raise HTTPException(400, "The finish can't be higher than the number of teams")
    return (
        supabase.table("schedule_tournaments").update(body.model_dump(mode="json"))
        .eq("id", str(tournament_id)).execute().data[0]
    )


@app.delete("/schedule/tournaments/{tournament_id}")
def delete_schedule_tournament(tournament_id: UUID, player=Depends(get_current_player)):
    _require_coach(player)
    supabase.table("schedule_tournaments").delete().eq("id", str(tournament_id)).execute()
    return {"deleted": True}


def _require_calendar_editor(player: dict):
    if player["role"] not in ("coach", "captain"):
        raise HTTPException(403, "Only the coach and captains can change the calendar")


def _check_event_times(body: CalendarEventFields, end: date):
    if end < body.start_date:
        raise HTTPException(400, "The event can't end before it starts")
    if end == body.start_date and body.start_time and body.end_time and body.end_time <= body.start_time:
        raise HTTPException(400, "The end time has to be after the start time")


@app.post("/calendar-events")
def create_calendar_events(body: CalendarEventCreateIn, player=Depends(get_current_player)):
    """Adds one event, or a weekly set of one-day events when weekdays are given."""
    _require_calendar_editor(player)
    season = _get_season(body.season_id)

    if body.weekdays:
        _check_event_times(body, body.start_date)
        if not body.repeat_until or body.repeat_until < body.start_date:
            raise HTTPException(400, "Pick an end date for the repeat, on or after the first date")
        _check_in_season(season, body.start_date, body.repeat_until)
        span = (body.repeat_until - body.start_date).days
        days = [body.start_date + timedelta(days=n) for n in range(span + 1)]
        dates = [(d, d) for d in days if d.weekday() in body.weekdays]
        if not dates:
            raise HTTPException(400, "None of those weekdays fall between the two dates")
        if len(dates) > MAX_EVENTS_PER_REPEAT:
            raise HTTPException(400, f"That's {len(dates)} events. Add {MAX_EVENTS_PER_REPEAT} or fewer at a time.")
    else:
        end = body.end_date or body.start_date
        _check_event_times(body, end)
        _check_in_season(season, body.start_date, end)
        dates = [(body.start_date, end)]

    shared = {
        **body.model_dump(mode="json", exclude={"start_date", "end_date", "weekdays", "repeat_until"}),
        "series_id": str(uuid4()) if len(dates) > 1 else None,
        "created_by": player["id"],
    }
    rows = [{**shared, "start_date": first.isoformat(), "end_date": last.isoformat()} for first, last in dates]
    return supabase.table("calendar_events").insert(rows).execute().data


def _get_calendar_event(event_id: UUID) -> dict:
    rows = supabase.table("calendar_events").select("*").eq("id", str(event_id)).limit(1).execute().data
    if not rows:
        raise HTTPException(404, "That event is no longer on the calendar")
    return rows[0]


@app.put("/calendar-events/{event_id}")
def update_calendar_event(event_id: UUID, body: CalendarEventUpdateIn, player=Depends(get_current_player)):
    _require_calendar_editor(player)
    event = _get_calendar_event(event_id)
    end = body.end_date or body.start_date
    _check_event_times(body, end)
    _check_in_season(_get_season(event["season_id"]), body.start_date, end)

    details = body.model_dump(mode="json", exclude={"start_date", "end_date", "following"})
    if body.following and event["series_id"]:
        (
            supabase.table("calendar_events").update(details)
            .eq("series_id", event["series_id"]).gt("start_date", event["start_date"]).execute()
        )
    dates = {"start_date": body.start_date.isoformat(), "end_date": end.isoformat()}
    return supabase.table("calendar_events").update({**details, **dates}).eq("id", str(event_id)).execute().data[0]


@app.delete("/calendar-events/{event_id}")
def delete_calendar_event(event_id: UUID, following: bool = False, player=Depends(get_current_player)):
    """Removes one event, or with following=true, it and every later one from
    the same weekly set. Captains can only remove what they added."""
    _require_calendar_editor(player)
    event = _get_calendar_event(event_id)
    if player["role"] != "coach" and event["created_by"] != player["id"]:
        raise HTTPException(403, "Captains can only delete events they added. Ask the coach to delete this one.")
    query = supabase.table("calendar_events").delete()
    if following and event["series_id"]:
        query = query.eq("series_id", event["series_id"]).gte("start_date", event["start_date"])
    else:
        query = query.eq("id", str(event_id))
    return {"deleted": len(query.execute().data)}


# ---------------------------------------------------------------------------
# Drill library
#
# Drills are plain data (title, category, level, instructions, scoring,
# targets, video link...). Coaches edit them in the app; players browse,
# watch the coach's video, log results, and see assignments. A "starter
# library" (drill_seed.py) can be loaded with one tap and edited freely.
# ---------------------------------------------------------------------------

DRILL_CATEGORIES = [
    "putting", "short_game", "wedges", "irons", "driving",
    "course_management", "mental_game", "fitness", "simulator", "scoring_games",
]
DRILL_LEVELS = ["beginner", "intermediate", "advanced", "collegiate"]


class DrillIn(BaseModel):
    title: str
    category: str
    level: str
    instructions: str
    problem: Optional[str] = None  # the specific fault or weakness the drill is for
    goal: Optional[str] = None
    setup: Optional[str] = None
    equipment: Optional[str] = None
    scoring: Optional[str] = None
    targets: Optional[str] = None
    coach_notes: Optional[str] = None
    duration_minutes: Optional[int] = None
    video_url: Optional[str] = None
    metric_label: Optional[str] = None
    higher_is_better: bool = True
    is_test: bool = False
    published: bool = True


def _clean_drill(d: dict) -> dict:
    if d["category"] not in DRILL_CATEGORIES:
        raise HTTPException(400, f"Category must be one of: {', '.join(DRILL_CATEGORIES)}")
    if d["level"] not in DRILL_LEVELS + ["all"]:
        raise HTTPException(400, "Level must be beginner, intermediate, advanced, collegiate or all")
    if not d["title"].strip() or not d["instructions"].strip():
        raise HTTPException(400, "A drill needs a title and instructions")
    url = (d.get("video_url") or "").strip()
    if url and not url.lower().startswith(("http://", "https://")):
        raise HTTPException(400, "Video link must start with http:// or https://")
    # empty strings → null so the app doesn't show blank sections
    return {k: (v.strip() or None) if isinstance(v, str) and k not in ("title", "instructions") else v for k, v in d.items()}


def _require_coach(player: dict):
    if player["role"] != "coach":
        raise HTTPException(403, "Coach access only")


def _best(values: list, higher_is_better: bool):
    if not values:
        return None
    return max(values) if higher_is_better else min(values)


@app.get("/drills")
def list_drills(
    category: Optional[str] = None,
    level: Optional[str] = None,
    q: Optional[str] = None,
    tests_only: bool = False,
    player=Depends(get_current_player),
):
    query = supabase.table("drills").select(
        "id, title, category, level, problem, goal, duration_minutes, video_url, metric_label, is_test, published"
    )
    if player["role"] != "coach":
        query = query.eq("published", True)
    if category:
        query = query.eq("category", category)
    if level:
        query = query.in_("level", [level, "all"])
    if tests_only:
        query = query.eq("is_test", True)
    rows = query.order("title").execute().data
    if q and q.strip():
        needle = q.strip().lower()
        rows = [r for r in rows if any(needle in (r[k] or "").lower() for k in ("title", "problem", "goal"))]
    return rows


@app.get("/drills/{drill_id}")
def get_drill(drill_id: UUID, player=Depends(get_current_player)):
    drill = supabase.table("drills").select("*").eq("id", str(drill_id)).execute().data
    if not drill or (not drill[0]["published"] and player["role"] != "coach"):
        raise HTTPException(404, "Drill not found")
    drill = drill[0]

    results = _fetch_all(
        lambda: (
            supabase.table("drill_results")
            .select("id, player_id, value, notes, created_at")
            .eq("drill_id", str(drill_id))
            .order("created_at", desc=True)
            .order("id")
        )
    )
    mine = [r for r in results if r["player_id"] == player["id"]]
    drill["my_results"] = mine[:15]
    drill["my_best"] = _best([float(r["value"]) for r in mine], drill["higher_is_better"])

    # Team board: each player's best, best first. Players never see the coach.
    names = {
        p["id"]: p["full_name"]
        for p in supabase.table("players").select("id, full_name, role").execute().data
        if p["role"] != "coach"
    }
    by_player: dict = {}
    for r in results:
        if r["player_id"] in names:
            by_player.setdefault(r["player_id"], []).append(float(r["value"]))
    board = [
        {"player_id": pid, "full_name": names[pid], "best": _best(vals, drill["higher_is_better"]), "attempts": len(vals)}
        for pid, vals in by_player.items()
    ]
    board.sort(key=lambda b: b["best"], reverse=drill["higher_is_better"])
    drill["team_board"] = board[:10]
    return drill


@app.post("/drills")
def create_drill(body: DrillIn, player=Depends(get_current_player)):
    _require_coach(player)
    data = _clean_drill(body.model_dump())
    try:
        return supabase.table("drills").insert({**data, "created_by": player["id"]}).execute().data[0]
    except Exception:
        raise HTTPException(400, "A drill with that title already exists")


@app.patch("/drills/{drill_id}")
def update_drill(drill_id: UUID, body: DrillIn, player=Depends(get_current_player)):
    _require_coach(player)
    data = _clean_drill(body.model_dump())
    rows = supabase.table("drills").update(data).eq("id", str(drill_id)).execute().data
    if not rows:
        raise HTTPException(404, "Drill not found")
    return rows[0]


@app.delete("/drills/{drill_id}")
def delete_drill(drill_id: UUID, player=Depends(get_current_player)):
    _require_coach(player)
    supabase.table("drills").delete().eq("id", str(drill_id)).execute()
    return {"deleted": True}


class DrillResultIn(BaseModel):
    value: float
    notes: Optional[str] = None
    player_id: Optional[UUID] = None  # coach only — log on someone's behalf


@app.post("/drills/{drill_id}/results")
def log_drill_result(drill_id: UUID, body: DrillResultIn, player=Depends(get_current_player)):
    drill = supabase.table("drills").select("id, metric_label").eq("id", str(drill_id)).execute().data
    if not drill:
        raise HTTPException(404, "Drill not found")
    if not drill[0]["metric_label"]:
        raise HTTPException(400, "This drill doesn't track a result")
    target = str(body.player_id) if body.player_id else player["id"]
    if target != player["id"] and player["role"] != "coach":
        raise HTTPException(403, "You can only log your own results")
    return supabase.table("drill_results").insert({
        "drill_id": str(drill_id),
        "player_id": target,
        "value": body.value,
        "notes": (body.notes or "").strip() or None,
        "logged_by": player["id"],
    }).execute().data[0]


@app.delete("/drill-results/{result_id}")
def delete_drill_result(result_id: UUID, player=Depends(get_current_player)):
    row = supabase.table("drill_results").select("player_id").eq("id", str(result_id)).execute().data
    if not row:
        raise HTTPException(404, "Result not found")
    if row[0]["player_id"] != player["id"] and player["role"] != "coach":
        raise HTTPException(403, "Not your result")
    supabase.table("drill_results").delete().eq("id", str(result_id)).execute()
    return {"deleted": True}


class DrillAssignmentIn(BaseModel):
    drill_id: UUID
    player_id: Optional[UUID] = None
    team: Optional[str] = None  # 'men', 'women' or 'all'
    due_date: Optional[str] = None  # YYYY-MM-DD
    note: Optional[str] = None


@app.post("/drill-assignments")
def assign_drill(body: DrillAssignmentIn, player=Depends(get_current_player)):
    _require_coach(player)
    if (body.player_id is None) == (body.team is None):
        raise HTTPException(400, "Assign to one player OR a team")
    if body.team and body.team not in ("men", "women", "all"):
        raise HTTPException(400, "Team must be men, women or all")
    return supabase.table("drill_assignments").insert({
        "drill_id": str(body.drill_id),
        "player_id": str(body.player_id) if body.player_id else None,
        "team": body.team,
        "due_date": body.due_date or None,
        "note": (body.note or "").strip() or None,
        "assigned_by": player["id"],
    }).execute().data[0]


@app.get("/drill-assignments/mine")
def my_drill_assignments(player=Depends(get_current_player)):
    """Drills assigned to me directly or to my team, newest first, flagged
    done once I've logged a result for that drill after it was assigned."""
    teams = ["all"] + ([player["team"]] if player.get("team") else [])
    direct = supabase.table("drill_assignments").select("*, drills(id, title, category, metric_label)").eq("player_id", player["id"]).execute().data
    by_team = supabase.table("drill_assignments").select("*, drills(id, title, category, metric_label)").in_("team", teams).execute().data
    rows = sorted(direct + by_team, key=lambda r: r["created_at"], reverse=True)
    results = supabase.table("drill_results").select("drill_id, created_at").eq("player_id", player["id"]).execute().data
    out = []
    for r in rows:
        if not r.get("drills"):
            continue
        done = any(x["drill_id"] == r["drill_id"] and x["created_at"] >= r["created_at"] for x in results)
        out.append({
            "id": r["id"], "drill_id": r["drill_id"], "title": r["drills"]["title"],
            "category": r["drills"]["category"], "due_date": r["due_date"], "note": r["note"], "done": done,
        })
    return out


@app.get("/drill-assignments")
def list_drill_assignments(player=Depends(get_current_player)):
    _require_coach(player)
    rows = (
        supabase.table("drill_assignments")
        .select("id, drill_id, player_id, team, due_date, note, created_at, drills(title), players!player_id(full_name)")
        .order("created_at", desc=True)
        .limit(50)
        .execute()
        .data
    )
    return [{
        "id": r["id"], "drill_id": r["drill_id"], "title": (r.get("drills") or {}).get("title"),
        "target": (r.get("players") or {}).get("full_name") or {"men": "Men's team", "women": "Women's team", "all": "Whole team"}.get(r["team"]),
        "due_date": r["due_date"], "note": r["note"],
    } for r in rows]


@app.delete("/drill-assignments/{assignment_id}")
def delete_drill_assignment(assignment_id: UUID, player=Depends(get_current_player)):
    _require_coach(player)
    supabase.table("drill_assignments").delete().eq("id", str(assignment_id)).execute()
    return {"deleted": True}


@app.post("/drills/load-starter-library")
def load_starter_library(player=Depends(get_current_player)):
    """Adds the built-in starter drills that aren't in the library yet (matched
    by title). Safe to run again — it never overwrites or duplicates."""
    _require_coach(player)
    from drill_seed import DRILLS

    have = {d["title"].lower() for d in supabase.table("drills").select("title").execute().data}
    fresh = [
        {**_clean_drill(DrillIn(**d).model_dump()), "created_by": player["id"]}
        for d in DRILLS if d["title"].lower() not in have
    ]
    if fresh:
        supabase.table("drills").insert(fresh).execute()
    return {"added": len(fresh), "already_there": len(DRILLS) - len(fresh)}


# Player profiles, private notes, swing videos and the athletic department
# link. Included last because profiles.py uses the functions defined above.
import sim  # noqa: E402

app.include_router(sim.router)

import profiles  # noqa: E402

app.include_router(profiles.router)

# Tournament scores filled in from the athletics site's recaps.
import tournament_scores  # noqa: E402

app.include_router(tournament_scores.router)
app.router.on_startup.append(tournament_scores.start_checking)

# The fundraiser page and the coach's donor books.
import fundraiser  # noqa: E402

app.include_router(fundraiser.router)

# The recruiting assistant. It stays idle until ANTHROPIC_API_KEY is set.
import recruiting  # noqa: E402

app.include_router(recruiting.router)
app.router.on_startup.append(recruiting.start_checking)

# The assistant coach and the prospect list. The numbers need no AI. The written
# reports stay off until the shared AI connection has a key.
import assistant_coach  # noqa: E402
import coach_ai  # noqa: E402
import scouting  # noqa: E402

app.include_router(assistant_coach.router)
app.include_router(coach_ai.router)
app.include_router(scouting.router)
app.router.on_startup.append(coach_ai.start_writing)
