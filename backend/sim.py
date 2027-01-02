"""
Off Season Training (kind 'winter'): the bay schedule, weekly skills tests, weekly tournaments, and the
formula that turns a sim score into an outdoor one.

Included at the bottom of main.py, like profiles.py, and for the same reason
everything shared is looked up through `main.` at call time.

Bay times travel as local campus time without a zone ("2027-01-12T18:00"), so
every phone shows the same time whatever its own zone is.
"""
import secrets
from datetime import date, datetime, time, timedelta, timezone
from typing import Literal, Optional
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException
from postgrest.exceptions import APIError
from pydantic import BaseModel, Field

import main
import program
from combine_levels import TESTS

router = APIRouter()

WINTER_COUNTS_AS = 3      # the winter average opens spring as this many rounds
WARM_UP_ROUNDS = 3        # each player's first sim rounds, left out of the fall check
MIN_CHECK_ROUNDS = 8      # sim rounds needed before the fall check suggests anything
MIN_CHECK_PLAYERS = 3
MAX_BOOKING = timedelta(hours=24)
MAX_REPEAT_WEEKS = 30
TEAMS = ("men", "women")


def _today() -> date:
    return datetime.now(main.TEAM_TIMEZONE).date()


def _settings() -> dict:
    rows = main.supabase.table("sim_settings").select("*").limit(1).execute().data
    return rows[0] if rows else {
        "men_strokes": 4, "women_strokes": 2, "strokes_locked": False, "booking_open_through": None, "conditions": None,
    }


def _strokes_added(settings: dict, team: str) -> float:
    return float(settings[f"{team}_strokes"])


def _roster(team: Optional[str] = None) -> list:
    query = main.supabase.table("players").select("id, full_name, role, team").neq("role", "coach").order("full_name")
    return (query.eq("team", team) if team else query).execute().data


def _average(values: list) -> Optional[float]:
    return sum(values) / len(values) if values else None


def _rounded(value: Optional[float]) -> Optional[float]:
    return None if value is None else round(value, 1)


# ---------------------------------------------------------------------------
# Bay schedule
# ---------------------------------------------------------------------------

class BayTimeIn(BaseModel):
    start: datetime
    end: datetime
    notes: Optional[str] = Field(default=None, max_length=500)


class BookingIn(BayTimeIn):
    player_ids: list[UUID] = Field(default=[], max_length=40)
    # Coach only: a group's name, a whole team, and repeating it every week.
    title: Optional[str] = Field(default=None, max_length=80)
    team: Optional[Literal["men", "women", "all"]] = None
    repeat_until: Optional[date] = None


class GuestBookingIn(BayTimeIn):
    name: str = Field(max_length=80)


class GuestCancelIn(BaseModel):
    key: str


def _to_utc(local: datetime) -> str:
    return local.replace(tzinfo=main.TEAM_TIMEZONE).astimezone(timezone.utc).isoformat()


def _to_local(stored: str) -> str:
    return datetime.fromisoformat(stored).astimezone(main.TEAM_TIMEZONE).strftime("%Y-%m-%dT%H:%M")


def _day_start(day: date) -> str:
    return _to_utc(datetime.combine(day, time.min))


def _bay_open_through(settings: dict) -> Optional[str]:
    through = settings["booking_open_through"]
    return through if through and through >= _today().isoformat() else None


def _check_bay_time(body: BayTimeIn):
    if body.start.tzinfo or body.end.tzinfo:
        raise HTTPException(400, "Bay times are campus times, without a time zone")
    if body.end <= body.start:
        raise HTTPException(400, "The end time has to be after the start time")
    if body.end - body.start > MAX_BOOKING:
        raise HTTPException(400, "A booking can be up to 24 hours")


def _check_open_booking(body: BayTimeIn):
    """What everyone but the coach has to stay inside."""
    through = _bay_open_through(_settings())
    if not through:
        raise HTTPException(403, "Bay booking isn't open yet. The coach opens it once the schedule is set.")
    if body.start.date().isoformat() > through:
        raise HTTPException(403, f"Booking is only open through {_short_day(through)} so far")
    if _to_utc(body.end) <= datetime.now(timezone.utc).isoformat():
        raise HTTPException(400, "That time has already passed")


def _short_day(iso: str) -> str:
    day = date.fromisoformat(iso[:10])
    return f"{day:%b} {day.day}"


def _check_free(times: list, ignore: Optional[str] = None):
    """A readable message when a time is taken. The database rule behind it
    still has the last word if two people book at the same moment."""
    taken = []
    for start, end in times:
        rows = (
            main.supabase.table("bay_bookings").select("id, starts_at")
            .lt("starts_at", _to_utc(end)).gt("ends_at", _to_utc(start)).execute().data
        )
        if any(r["id"] != ignore for r in rows):
            taken.append(_short_day(start.isoformat()))
    if taken:
        raise HTTPException(409, f"The bay is already booked during that time on {', '.join(taken)}")


def _save_booking(query):
    try:
        return query.execute().data
    except APIError as err:
        if err.code == "23P01":  # the no-overlap rule
            raise HTTPException(409, "Someone just booked that time. Pick another.")
        raise


def _booking(booking_id: UUID) -> dict:
    rows = main.supabase.table("bay_bookings").select("*").eq("id", str(booking_id)).limit(1).execute().data
    if not rows:
        raise HTTPException(404, "That booking is no longer on the schedule")
    return rows[0]


def _clean(text: Optional[str]) -> Optional[str]:
    return (text or "").strip() or None


def _booking_fields(body: BookingIn, player: dict) -> dict:
    is_coach = player["role"] == "coach"
    ids = list(dict.fromkeys(str(i) for i in body.player_ids))
    known = {p["id"] for p in _roster()}
    if any(i not in known for i in ids):
        raise HTTPException(400, "One of those players isn't on the roster")
    fields = {"player_ids": ids, "notes": _clean(body.notes), "title": None, "team": None}
    if is_coach:
        fields.update(title=_clean(body.title), team=body.team)
        if not (ids or fields["title"] or fields["team"]):
            raise HTTPException(400, "Pick players or a team, or name the group")
    elif not ids:
        raise HTTPException(400, "Pick who is using the bay")
    return fields


def _is_for(booking: dict, player: dict) -> bool:
    return bool(
        player["id"] in booking["player_ids"] or booking["booked_by"] == player["id"]
        or (booking["team"] and booking["team"] in ("all", player["team"]))
    )


def _bay_week(start: date, days: int, viewer: Optional[dict]) -> dict:
    """The schedule for a run of days. `viewer` is None on the no-login link."""
    rows = (
        main.supabase.table("bay_bookings").select("*")
        .lt("starts_at", _day_start(start + timedelta(days=days))).gt("ends_at", _day_start(start))
        .order("starts_at").execute().data
    )
    names = {p["id"]: p["full_name"] for p in _roster()}
    is_coach = bool(viewer) and viewer["role"] == "coach"
    settings = _settings()
    bookings = []
    for r in rows:
        mine = bool(viewer) and not is_coach and _is_for(r, viewer)
        bookings.append({
            "id": r["id"],
            "start": _to_local(r["starts_at"]),
            "end": _to_local(r["ends_at"]),
            "title": r["title"],
            "team": r["team"],
            "players": [{"id": i, "full_name": names[i]} for i in r["player_ids"] if i in names],
            "guest_name": r["guest_name"],
            "notes": r["notes"],
            "set_by_coach": r["set_by_coach"],
            "repeats": bool(r["series_id"]),
            "mine": mine,
            "can_edit": is_coach or (bool(viewer) and r["booked_by"] == viewer["id"]),
        })
    return {
        "bookings": bookings,
        "open_through": _bay_open_through(settings),
        "can_book": is_coach or bool(_bay_open_through(settings)),
        "now": datetime.now(main.TEAM_TIMEZONE).strftime("%Y-%m-%dT%H:%M"),
    }


def _check_days(days: int):
    if not 1 <= days <= 42:
        raise HTTPException(400, "Ask for 1 to 42 days")


@router.get("/sim/bay")
def get_bay(start: date, days: int = 7, player=Depends(main.get_current_player)):
    _check_days(days)
    return _bay_week(start, days, player)


@router.post("/sim/bay")
def book_bay(body: BookingIn, player=Depends(main.get_current_player)):
    is_coach = player["role"] == "coach"
    _check_bay_time(body)
    if not is_coach:
        _check_open_booking(body)
    fields = _booking_fields(body, player)

    times = [(body.start, body.end)]
    if is_coach and body.repeat_until:
        if body.repeat_until < body.start.date():
            raise HTTPException(400, "The repeat has to end on or after the first day")
        weeks = (body.repeat_until - body.start.date()).days // 7
        if weeks >= MAX_REPEAT_WEEKS:
            raise HTTPException(400, f"Repeat for up to {MAX_REPEAT_WEEKS} weeks at a time")
        times = [(body.start + timedelta(weeks=n), body.end + timedelta(weeks=n)) for n in range(weeks + 1)]
    _check_free(times)

    shared = {
        **fields, "booked_by": player["id"], "set_by_coach": is_coach,
        "series_id": str(uuid4()) if len(times) > 1 else None,
        "guest_name": None, "guest_key": None,
    }
    rows = [{**shared, "starts_at": _to_utc(s), "ends_at": _to_utc(e)} for s, e in times]
    return {"booked": len(_save_booking(main.supabase.table("bay_bookings").insert(rows)))}


@router.put("/sim/bay/{booking_id}")
def change_booking(booking_id: UUID, body: BookingIn, player=Depends(main.get_current_player)):
    """Changes one booking. Others in the same weekly set stay as they are."""
    booking = _booking(booking_id)
    is_coach = player["role"] == "coach"
    if not is_coach and booking["booked_by"] != player["id"]:
        raise HTTPException(403, "Only the coach or whoever booked it can change this")
    _check_bay_time(body)
    if not is_coach:
        _check_open_booking(body)
    fields = _booking_fields(body, player)
    if booking["guest_name"]:
        fields.pop("player_ids")
    _check_free([(body.start, body.end)], ignore=booking["id"])
    _save_booking(
        main.supabase.table("bay_bookings")
        .update({**fields, "starts_at": _to_utc(body.start), "ends_at": _to_utc(body.end)})
        .eq("id", booking["id"])
    )
    return {"booked": 1}


@router.delete("/sim/bay/{booking_id}")
def cancel_booking(booking_id: UUID, following: bool = False, player=Depends(main.get_current_player)):
    booking = _booking(booking_id)
    if player["role"] != "coach" and booking["booked_by"] != player["id"]:
        raise HTTPException(403, "Only the coach or whoever booked it can cancel this")
    query = main.supabase.table("bay_bookings").delete()
    if following and booking["series_id"]:
        query = query.eq("series_id", booking["series_id"]).gte("starts_at", booking["starts_at"])
    else:
        query = query.eq("id", booking["id"])
    return {"cancelled": len(query.execute().data)}


def book_as_guest(body: GuestBookingIn) -> dict:
    """An administrator booking from the athletic department link. There is no
    login there, so they give a name, and get a key only their browser keeps."""
    name = body.name.strip()
    if not name:
        raise HTTPException(400, "Enter your name")
    _check_bay_time(body)
    _check_open_booking(body)
    _check_free([(body.start, body.end)])
    key = secrets.token_urlsafe(18)
    row = _save_booking(main.supabase.table("bay_bookings").insert({
        "starts_at": _to_utc(body.start), "ends_at": _to_utc(body.end),
        "guest_name": name, "guest_key": key, "notes": _clean(body.notes),
        "player_ids": [], "set_by_coach": False, "booked_by": None, "title": None, "team": None, "series_id": None,
    }))[0]
    return {"id": row["id"], "key": key}


def cancel_as_guest(booking_id: UUID, body: GuestCancelIn) -> dict:
    booking = _booking(booking_id)
    if not booking["guest_key"] or not secrets.compare_digest(booking["guest_key"].encode(), body.key.encode()):
        raise HTTPException(403, "This booking can only be cancelled from where it was made, or by the coach")
    main.supabase.table("bay_bookings").delete().eq("id", booking["id"]).execute()
    return {"cancelled": 1}


# ---------------------------------------------------------------------------
# Weekly skills tests ("combines" in the database)
# ---------------------------------------------------------------------------

class CombineWeekIn(BaseModel):
    team: Literal["men", "women"]
    week_start: date
    combines: list[str] = Field(max_length=61)
    through: Optional[date] = None  # also give the weeks up to here the same list


def _monday(day: date) -> date:
    return day - timedelta(days=day.weekday())


def _combine_week(week_start: date) -> dict:
    """What each team has to do that week, and each player's best score at it.
    Any session logged Monday to Sunday counts; players don't tag it."""
    assigned = (
        main.supabase.table("sim_combines").select("team, combine_type")
        .eq("week_start", week_start.isoformat()).execute().data
    )
    order = list(TESTS)
    week = lambda query: (
        query.gte("completed_at", _day_start(week_start))
        .lt("completed_at", _day_start(week_start + timedelta(days=7)))
        .order("id")
    )
    done = [(s["player_id"], s["combine_type"], s["total_points"]) for s in main._fetch_all(lambda: week(
        main.supabase.table("combine_sessions").select("id, player_id, combine_type, total_points")))] if assigned else []
    done += [(r["player_id"], r["test"], float(r["score"])) for r in program._or_empty(lambda: main._fetch_all(lambda: week(
        main.supabase.table("program_results").select("id, player_id, test, score"))))] if assigned else []
    best: dict = {}
    for who, slug, score in done:
        if slug in TESTS:
            better = min if TESTS[slug]["lower_is_better"] else max
            best[who, slug] = better(best.get((who, slug), score), score)

    roster = _roster()
    teams = {}
    for team in TEAMS:
        slugs = sorted(
            (a["combine_type"] for a in assigned if a["team"] == team and a["combine_type"] in TESTS),
            key=order.index,
        )
        teams[team] = {
            "combines": [
                {"slug": s, "name": TESTS[s]["name"], "category": TESTS[s]["skill"], "unit": TESTS[s]["unit"],
                 "signed": TESTS[s]["signed"], "max_points": main.COMBINE_DEFINITIONS.get(s, {}).get("max_points")}
                for s in slugs
            ],
            "players": [
                {"player_id": p["id"], "full_name": p["full_name"],
                 "scores": {s: best[(p["id"], s)] for s in slugs if (p["id"], s) in best}}
                for p in roster if p["team"] == team
            ],
        }
    return {"week_start": week_start.isoformat(), "this_week": _monday(_today()).isoformat(), "teams": teams}


@router.get("/sim/combines")
def get_combine_week(week: Optional[date] = None, player=Depends(main.get_current_player)):
    return _combine_week(_monday(week or _today()))


@router.put("/sim/combines")
def set_combine_week(body: CombineWeekIn, player=Depends(main.get_current_player)):
    main._require_coach(player)
    if any(slug not in TESTS for slug in body.combines):
        raise HTTPException(400, "One of those tests doesn't exist")
    first = _monday(body.week_start)
    last = max(_monday(body.through or first), first)
    count = (last - first).days // 7 + 1
    if count > MAX_REPEAT_WEEKS:
        raise HTTPException(400, f"Set up to {MAX_REPEAT_WEEKS} weeks at a time")
    weeks = [(first + timedelta(weeks=n)).isoformat() for n in range(count)]
    slugs = list(dict.fromkeys(body.combines))

    # Add before removing, so a failure in between never leaves a week empty.
    if slugs:
        main.supabase.table("sim_combines").upsert(
            [{"team": body.team, "week_start": w, "combine_type": s} for w in weeks for s in slugs],
            on_conflict="team,week_start,combine_type",
        ).execute()
    dropped = [s for s in TESTS if s not in slugs]
    if dropped:
        (
            main.supabase.table("sim_combines").delete()
            .eq("team", body.team).in_("week_start", weeks).in_("combine_type", dropped).execute()
        )
    return _combine_week(first)


# ---------------------------------------------------------------------------
# Weekly tournaments and the running leaderboards
# ---------------------------------------------------------------------------

class SimTournamentIn(BaseModel):
    season_id: UUID
    name: str = Field(min_length=1, max_length=80)
    course_name: str = Field(min_length=1, max_length=120)
    start_date: date
    end_date: date
    num_rounds: int = Field(default=1, ge=1, le=4)
    men_par: int = Field(default=72, ge=54, le=80)
    women_par: int = Field(default=72, ge=54, le=80)
    men_rating: Optional[float] = Field(default=None, ge=50, le=90)
    women_rating: Optional[float] = Field(default=None, ge=50, le=90)
    notes: Optional[str] = Field(default=None, max_length=500)


class SimRoundIn(BaseModel):
    player_id: Optional[UUID] = None  # left out = whoever is signed in
    round_number: int = Field(default=1, ge=1, le=4)
    strokes: int = Field(ge=45, le=180)
    fairways_hit: Optional[int] = Field(default=None, ge=0, le=18)
    fairways_total: Optional[int] = Field(default=None, ge=1, le=18)
    greens_hit: Optional[int] = Field(default=None, ge=0, le=18)


def _sim_tournament(tournament_id: UUID) -> dict:
    rows = main.supabase.table("sim_tournaments").select("*").eq("id", str(tournament_id)).limit(1).execute().data
    if not rows:
        raise HTTPException(404, "Tournament not found")
    return rows[0]


def _sim_rounds(tournaments: list) -> list:
    return main._fetch_all_by_ids("sim_rounds", "*", "sim_tournament_id", [t["id"] for t in tournaments])


def _tournament_status(t: dict) -> str:
    today = _today().isoformat()
    return "upcoming" if today < t["start_date"] else "finished" if today > t["end_date"] else "live"


def _with_ranks(rows: list, key) -> list:
    """Adds rank to rows already in order. Equal scores share a rank."""
    for i, row in enumerate(rows):
        row["rank"] = rows[i - 1]["rank"] if i and key(rows[i - 1]) == key(row) else i + 1
    return rows


def _tournament_board(t: dict, rounds: list, team: str, settings: dict) -> list:
    """One team's leaderboard, by outdoor score to par. Players who finished
    more of the rounds come first, because a lower total with a round missing
    isn't a better score."""
    added = _strokes_added(settings, team)
    rows = []
    for p in _roster(team):
        mine = {r["round_number"]: r for r in rounds if r["player_id"] == p["id"]}
        if not mine:
            continue
        total = sum(r["strokes"] for r in mine.values())
        rows.append({
            "player_id": p["id"], "full_name": p["full_name"],
            "rounds": [mine[n]["strokes"] if n in mine else None for n in range(1, t["num_rounds"] + 1)],
            "played": len(mine),
            "sim_total": total,
            "outdoor_total": _rounded(total + added * len(mine)),
            "outdoor_to_par": _rounded(total + (added - t[f"{team}_par"]) * len(mine)),
        })
    rows.sort(key=lambda r: (-r["played"], r["outdoor_to_par"], r["full_name"]))
    return _with_ranks(rows, lambda r: (r["played"], r["outdoor_to_par"]))


def _winter_season(season_id: Optional[UUID] = None) -> Optional[dict]:
    if season_id:
        return main._get_season(season_id)
    return _year_seasons().get("winter")


def _year_seasons() -> dict:
    """This school year's seasons, by kind."""
    seasons = main.supabase.table("seasons").select("*").execute().data
    current = next((s for s in seasons if s["id"] == main._current_season_id(seasons)), None)
    return {s["kind"]: s for s in seasons if current and s["academic_year"] == current["academic_year"]}


@router.get("/sim/tournaments")
def list_sim_tournaments(season_id: Optional[UUID] = None, player=Depends(main.get_current_player)):
    season = _winter_season(season_id)
    if not season:
        return {"season": None, "tournaments": []}
    rows = (
        main.supabase.table("sim_tournaments").select("*")
        .eq("season_id", season["id"]).order("start_date", desc=True).execute().data
    )
    return {"season": season, "tournaments": [{**t, "status": _tournament_status(t)} for t in rows]}


@router.get("/sim/tournaments/{tournament_id}")
def get_sim_tournament(tournament_id: UUID, player=Depends(main.get_current_player)):
    t = _sim_tournament(tournament_id)
    settings = _settings()
    rounds = _sim_rounds([t])
    return {
        **t,
        "status": _tournament_status(t),
        "conditions": settings["conditions"],
        "boards": {team: _tournament_board(t, rounds, team, settings) for team in TEAMS},
        "scores": [
            {k: r[k] for k in ("player_id", "round_number", "strokes", "fairways_hit", "fairways_total", "greens_hit")}
            for r in rounds
        ],
    }


def _sim_tournament_payload(body: SimTournamentIn) -> dict:
    season = main._get_season(body.season_id)
    if season["kind"] != "winter":
        raise HTTPException(400, "Sim tournaments belong to the off season")
    if body.end_date < body.start_date:
        raise HTTPException(400, "The tournament can't end before it starts")
    main._check_in_season(season, body.start_date, body.end_date)
    return {**body.model_dump(mode="json"), "name": body.name.strip(), "course_name": body.course_name.strip(),
            "notes": _clean(body.notes)}


@router.post("/sim/tournaments")
def create_sim_tournament(body: SimTournamentIn, player=Depends(main.get_current_player)):
    main._require_coach(player)
    return main.supabase.table("sim_tournaments").insert(_sim_tournament_payload(body)).execute().data[0]


@router.put("/sim/tournaments/{tournament_id}")
def update_sim_tournament(tournament_id: UUID, body: SimTournamentIn, player=Depends(main.get_current_player)):
    main._require_coach(player)
    t = _sim_tournament(tournament_id)
    payload = _sim_tournament_payload(body)
    if any(r["round_number"] > body.num_rounds for r in _sim_rounds([t])):
        raise HTTPException(400, "Scores are already in for a later round. Remove those first.")
    return main.supabase.table("sim_tournaments").update(payload).eq("id", t["id"]).execute().data[0]


@router.delete("/sim/tournaments/{tournament_id}")
def delete_sim_tournament(tournament_id: UUID, player=Depends(main.get_current_player)):
    main._require_coach(player)
    main.supabase.table("sim_tournaments").delete().eq("id", str(tournament_id)).execute()
    return {"deleted": True}


def _score_target(t: dict, player: dict, player_id: Optional[UUID]) -> str:
    """Whose score this is. Players post their own while the tournament is on;
    the coach can post or fix anyone's at any time."""
    if player["role"] == "coach":
        if not player_id or str(player_id) not in {p["id"] for p in _roster()}:
            raise HTTPException(400, "Pick a player")
        return str(player_id)
    if player_id and str(player_id) != player["id"]:
        raise HTTPException(403, "Only the coach can post a score for someone else")
    status = _tournament_status(t)
    if status == "upcoming":
        raise HTTPException(400, f"This tournament starts {_short_day(t['start_date'])}")
    if status == "finished":
        raise HTTPException(400, "This tournament is over. Ask the coach to add or fix a score.")
    return player["id"]


@router.put("/sim/tournaments/{tournament_id}/scores")
def save_sim_round(tournament_id: UUID, body: SimRoundIn, player=Depends(main.get_current_player)):
    t = _sim_tournament(tournament_id)
    target = _score_target(t, player, body.player_id)
    if body.round_number > t["num_rounds"]:
        raise HTTPException(400, f"This tournament has {t['num_rounds']} round{'s' if t['num_rounds'] > 1 else ''}")
    if (body.fairways_hit is None) != (body.fairways_total is None):
        raise HTTPException(400, "Enter both fairway numbers, or leave both blank")
    if body.fairways_hit is not None and body.fairways_hit > body.fairways_total:
        raise HTTPException(400, "Fairways hit can't be more than the number of fairways")
    main.supabase.table("sim_rounds").upsert({
        "sim_tournament_id": t["id"], "player_id": target, "round_number": body.round_number,
        "strokes": body.strokes, "fairways_hit": body.fairways_hit, "fairways_total": body.fairways_total,
        "greens_hit": body.greens_hit, "entered_by": player["id"],
    }, on_conflict="sim_tournament_id,player_id,round_number").execute()
    return get_sim_tournament(tournament_id, player)


@router.delete("/sim/tournaments/{tournament_id}/scores")
def delete_sim_round(
    tournament_id: UUID, round_number: int, player_id: Optional[UUID] = None, player=Depends(main.get_current_player),
):
    t = _sim_tournament(tournament_id)
    target = _score_target(t, player, player_id)
    (
        main.supabase.table("sim_rounds").delete()
        .eq("sim_tournament_id", t["id"]).eq("player_id", target).eq("round_number", round_number).execute()
    )
    return get_sim_tournament(tournament_id, player)


# ---------------------------------------------------------------------------
# Season averages: fall tournaments, winter sim, and spring opening from winter
# ---------------------------------------------------------------------------

def _outdoor_rounds(season: Optional[dict], team: str) -> dict:
    """Each player's scores to par in one season's tournaments on the schedule."""
    if not season:
        return {}
    tournaments = (
        main.supabase.table("schedule_tournaments").select("id")
        .eq("season_id", season["id"]).eq("team", team).execute().data
    )
    rounds = main._fetch_all_by_ids(
        "rounds", "id, player_id, summary_strokes, summary_par", "schedule_tournament_id", [t["id"] for t in tournaments],
    )
    out: dict = {}
    for r in rounds:
        if r["summary_strokes"] is not None and r["summary_par"]:
            out.setdefault(r["player_id"], []).append(r["summary_strokes"] - r["summary_par"])
    return out


def _winter_rounds(season: Optional[dict]) -> list:
    """Every sim round of the winter, oldest first, with its tournament."""
    if not season:
        return []
    tournaments = main.supabase.table("sim_tournaments").select("*").eq("season_id", season["id"]).execute().data
    by_id = {t["id"]: t for t in tournaments}
    rounds = [{**r, "tournament": by_id[r["sim_tournament_id"]]} for r in _sim_rounds(tournaments)]
    return sorted(rounds, key=lambda r: (r["tournament"]["start_date"], r["sim_tournament_id"], r["round_number"]))


def _percent(hit: int, total: int) -> Optional[float]:
    return round(100 * hit / total, 1) if total else None


def _spring_average(winter: Optional[float], scores: list) -> Optional[float]:
    if winter is None:
        return _average(scores)
    return (WINTER_COUNTS_AS * winter + sum(scores)) / (WINTER_COUNTS_AS + len(scores))


def _season_averages(team: str) -> list:
    seasons = _year_seasons()
    fall, spring = _outdoor_rounds(seasons.get("fall"), team), _outdoor_rounds(seasons.get("spring"), team)
    added = _strokes_added(_settings(), team)
    winter: dict = {}
    for r in _winter_rounds(seasons.get("winter")):
        winter.setdefault(r["player_id"], []).append(r)

    rows = []
    for p in _roster(team):
        sim = winter.get(p["id"], [])
        sim_scores = [r["strokes"] - r["tournament"][f"{team}_par"] for r in sim]
        outdoor = _average([s + added for s in sim_scores])
        fairways = [r for r in sim if r["fairways_total"]]
        greens = [r["greens_hit"] for r in sim if r["greens_hit"] is not None]
        fall_scores, spring_scores = fall.get(p["id"], []), spring.get(p["id"], [])
        rows.append({
            "player_id": p["id"], "full_name": p["full_name"],
            "fall": {"rounds": len(fall_scores), "to_par": _rounded(_average(fall_scores))},
            "winter": {
                "rounds": len(sim), "sim_to_par": _rounded(_average(sim_scores)), "outdoor_to_par": _rounded(outdoor),
                "best_to_par": _rounded(min(sim_scores) + added) if sim_scores else None,
                "fairway_pct": _percent(sum(r["fairways_hit"] for r in fairways), sum(r["fairways_total"] for r in fairways)),
                "green_pct": _percent(sum(greens), 18 * len(greens)),
            },
            "spring": {
                "rounds": len(spring_scores),
                "to_par": _rounded(_spring_average(outdoor, spring_scores)),
                "from_winter": outdoor is not None,
            },
        })
    return rows


def _team_or_400(team: str) -> str:
    if team not in TEAMS:
        raise HTTPException(400, "Team must be men or women")
    return team


@router.get("/season-averages")
def season_averages(team: str, player=Depends(main.get_current_player)):
    return _season_averages(_team_or_400(team))


@router.get("/players/{player_id}/season-averages")
def player_season_averages(player_id: UUID, player=Depends(main.get_current_player)):
    """One player's, or null for someone who isn't on a team."""
    rows = main.supabase.table("players").select("id, team, role").eq("id", str(player_id)).limit(1).execute().data
    if not rows or rows[0]["team"] not in TEAMS or rows[0]["role"] == "coach":
        return None
    return next(r for r in _season_averages(rows[0]["team"]) if r["player_id"] == str(player_id))


def _sim_standings() -> dict:
    """The winter's running leaderboard for each team, best average first."""
    boards = {}
    for team in TEAMS:
        rows = [
            {"player_id": r["player_id"], "full_name": r["full_name"], **r["winter"]}
            for r in _season_averages(team) if r["winter"]["rounds"]
        ]
        rows.sort(key=lambda r: (r["outdoor_to_par"], -r["rounds"], r["full_name"]))
        boards[team] = _with_ranks(rows, lambda r: r["outdoor_to_par"])
    return boards


@router.get("/sim/standings")
def sim_standings(player=Depends(main.get_current_player)):
    return _sim_standings()


# ---------------------------------------------------------------------------
# Winter home and coach settings
# ---------------------------------------------------------------------------

@router.get("/sim/home")
def sim_home(player=Depends(main.get_current_player)):
    """The few facts the Winter home screen shows under each section."""
    now = datetime.now(timezone.utc).isoformat()
    upcoming = (
        main.supabase.table("bay_bookings").select("starts_at, ends_at, team, player_ids, booked_by")
        .gt("ends_at", now).order("starts_at").limit(300).execute().data
    )
    mine = None if player["role"] == "coach" else next((b for b in upcoming if _is_for(b, player)), None)
    live = [t for t in list_sim_tournaments(None, player)["tournaments"] if t["status"] == "live"]
    tournament = live[0] if live else None
    if tournament:
        posted = [r for r in _sim_rounds([tournament]) if r["player_id"] == player["id"]]
        tournament = {"id": tournament["id"], "name": tournament["name"], "course_name": tournament["course_name"],
                      "end_date": tournament["end_date"], "posted": len(posted), "num_rounds": tournament["num_rounds"]}
    combines = None
    if player["role"] != "coach" and player["team"] in TEAMS:
        week = _combine_week(_monday(_today()))["teams"][player["team"]]
        me = next((p for p in week["players"] if p["player_id"] == player["id"]), {"scores": {}})
        combines = {"assigned": len(week["combines"]), "done": len(me["scores"])}
    return {
        "in_use_now": bool(upcoming) and upcoming[0]["starts_at"] <= now,
        "open_through": _bay_open_through(_settings()),
        "my_next": {"start": _to_local(mine["starts_at"]), "end": _to_local(mine["ends_at"])} if mine else None,
        "tournament": tournament,
        "combines": combines,
    }


class SimSettingsIn(BaseModel):
    """Only what is sent changes."""
    men_strokes: Optional[float] = Field(default=None, ge=-5, le=15)
    women_strokes: Optional[float] = Field(default=None, ge=-5, le=15)
    strokes_locked: Optional[bool] = None
    booking_open_through: Optional[date] = None  # sent as null = close booking
    conditions: Optional[str] = Field(default=None, max_length=500)


def _fall_check(team: str, settings: dict) -> dict:
    """Compares the sim with fall tournaments for players who have both, so a
    different mix of players can't look like a gap. Each player's average
    weighs the same. Uses course ratings only when every round has one."""
    seasons = _year_seasons()
    fall_tournaments = {
        t["id"]: t for t in (
            main.supabase.table("schedule_tournaments").select("id, course_rating")
            .eq("season_id", seasons["fall"]["id"]).eq("team", team).execute().data
        )
    } if "fall" in seasons else {}
    fall_rows = [
        r for r in main._fetch_all_by_ids(
            "rounds", "id, player_id, schedule_tournament_id, summary_strokes, summary_par",
            "schedule_tournament_id", list(fall_tournaments),
        ) if r["summary_strokes"] is not None and r["summary_par"]
    ]
    on_team = {p["id"] for p in _roster(team)}
    seen: dict = {}
    sim_rows = []
    for r in _winter_rounds(seasons.get("winter")):
        seen[r["player_id"]] = seen.get(r["player_id"], 0) + 1
        if r["player_id"] in on_team and seen[r["player_id"]] > WARM_UP_ROUNDS:
            sim_rows.append(r)
    both = {r["player_id"] for r in fall_rows} & {r["player_id"] for r in sim_rows}
    fall_rows = [r for r in fall_rows if r["player_id"] in both]
    sim_rows = [r for r in sim_rows if r["player_id"] in both]

    result = {
        "strokes": _strokes_added(settings, team), "players": len(both), "sim_rounds": len(sim_rows),
        "needs_players": MIN_CHECK_PLAYERS, "needs_rounds": MIN_CHECK_ROUNDS, "suggested": None,
    }
    if len(both) < MIN_CHECK_PLAYERS or len(sim_rows) < MIN_CHECK_ROUNDS:
        return result

    rated = (all(r["tournament"][f"{team}_rating"] for r in sim_rows)
             and all(fall_tournaments[r["schedule_tournament_id"]]["course_rating"] for r in fall_rows))
    fall_base = lambda r: float(fall_tournaments[r["schedule_tournament_id"]]["course_rating"]) if rated else r["summary_par"]  # noqa: E731
    sim_base = lambda r: float(r["tournament"][f"{team}_rating"]) if rated else r["tournament"][f"{team}_par"]  # noqa: E731

    def team_average(rows, score):
        return _average([_average([score(r) for r in rows if r["player_id"] == p]) for p in both])

    fall_avg = team_average(fall_rows, lambda r: r["summary_strokes"] - fall_base(r))
    sim_avg = team_average(sim_rows, lambda r: r["strokes"] - sim_base(r))
    return {
        **result, "compared_to": "rating" if rated else "par",
        "fall_avg": _rounded(fall_avg), "sim_avg": _rounded(sim_avg),
        "suggested": round((fall_avg - sim_avg) * 2) / 2,  # to the nearest half stroke
    }


@router.get("/sim/settings")
def get_sim_settings(player=Depends(main.get_current_player)):
    main._require_coach(player)
    settings = _settings()
    return {
        "men_strokes": _strokes_added(settings, "men"), "women_strokes": _strokes_added(settings, "women"),
        **{k: settings[k] for k in ("strokes_locked", "booking_open_through", "conditions")},
        "season": _winter_season(),
        "check": {team: _fall_check(team, settings) for team in TEAMS},
        "warm_up_rounds": WARM_UP_ROUNDS,
    }


@router.patch("/sim/settings")
def save_sim_settings(body: SimSettingsIn, player=Depends(main.get_current_player)):
    main._require_coach(player)
    changes = body.model_dump(mode="json", exclude_unset=True)
    for field in ("men_strokes", "women_strokes", "strokes_locked"):
        if field in changes and changes[field] is None:
            raise HTTPException(400, "Enter a number of strokes")
    if "conditions" in changes:
        changes["conditions"] = _clean(changes["conditions"])
    if {"men_strokes", "women_strokes"} & changes.keys() and _settings()["strokes_locked"] and changes.get("strokes_locked") is not False:
        raise HTTPException(400, "The strokes added are locked. Unlock them first.")
    if changes:
        main.supabase.table("sim_settings").upsert({"id": True, **changes}).execute()
    return get_sim_settings(player)
