"""Each player's scores in the tournaments on the season schedule.

Scores come from the recaps on the school's athletics site, which list every
Assumption player's rounds. They fill in on their own once a tournament is
over and its recap is posted, but only while the tournament has no scores, so
nothing the coach enters or corrects is ever overwritten.

Scoreboard (scoreboard.clippd.com) has the same scores, but its terms don't
allow software to read it, so the app only ever links to it.
"""
import logging
import threading
import time
from datetime import date, datetime, timedelta, timezone
from datetime import time as time_of_day
from typing import Annotated, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

import main
import roster_site

router = APIRouter()
log = logging.getLogger("uvicorn.error")

CHECK_EVERY_HOURS = 3
# A recap that isn't up three weeks after the tournament isn't coming.
GIVE_UP_AFTER = timedelta(days=21)

Strokes = Annotated[int, Field(ge=50, le=200)]


class PlayerScoresIn(BaseModel):
    player_id: UUID
    rounds: list[Optional[Strokes]] = Field(max_length=4)  # null = didn't play or finish that round


class TournamentScoresIn(BaseModel):
    course_par: int = Field(ge=54, le=80)
    players: list[PlayerScoresIn]


def _roster() -> list:
    return (
        main.supabase.table("players").select("id, full_name, team")
        .neq("role", "coach").order("full_name").execute().data
    )


def _saved_rounds(tournament_id: str) -> list:
    return (
        main.supabase.table("rounds").select("id, player_id, tournament_round, summary_strokes, summary_par")
        .eq("schedule_tournament_id", tournament_id).order("tournament_round").execute().data
    )


def _typed_in_rounds(tournament: dict, player_ids: list) -> list:
    """Tournament rounds the coach logged for these players around this
    tournament without saying which tournament they were from."""
    if not player_ids:
        return []
    start = date.fromisoformat(tournament["start_date"])
    return (
        main.supabase.table("rounds").select("id, player_id, summary_strokes")
        .in_("player_id", player_ids).eq("round_type", "tournament")
        .is_("schedule_tournament_id", "null").not_.is_("summary_strokes", "null")
        .gte("completed_at", _noon(start - timedelta(days=1)))
        .lt("completed_at", _noon(date.fromisoformat(tournament["end_date"]) + timedelta(days=14)))
        .order("completed_at").execute().data
    )


def _noon(day: date) -> str:
    return datetime.combine(day, time_of_day(12), main.TEAM_TIMEZONE).astimezone(timezone.utc).isoformat()


def _save_scores(tournament: dict, par: int, scores: dict) -> list:
    """Makes the tournament's saved rounds exactly `scores`, which maps a
    player id to their rounds in order. A matching round the coach had already
    typed in is taken over rather than counted a second time. Returns the
    typed-in rounds that didn't match anything."""
    wanted = {(pid, n): strokes for pid, rounds in scores.items() for n, strokes in enumerate(rounds, 1) if strokes}
    saved = {(r["player_id"], r["tournament_round"]): r["id"] for r in _saved_rounds(tournament["id"])}

    loose = _typed_in_rounds(tournament, list(scores))
    for (pid, n), strokes in wanted.items():
        same = next((r for r in loose if r["player_id"] == pid and r["summary_strokes"] == strokes), None)
        if same and (pid, n) not in saved:
            main.supabase.table("rounds").update(
                {"schedule_tournament_id": tournament["id"], "tournament_round": n}
            ).eq("id", same["id"]).execute()
            loose.remove(same)

    start, end = date.fromisoformat(tournament["start_date"]), date.fromisoformat(tournament["end_date"])
    last_round = max((n for _, n in wanted), default=0)
    rows = []
    for (pid, n), strokes in wanted.items():
        # The last round is on the last day. With more rounds than days, the
        # extra ones were played on the first.
        played_at = _noon(max(start, end - timedelta(days=last_round - n)))
        rows.append({
            "schedule_tournament_id": tournament["id"], "player_id": pid, "tournament_round": n,
            "round_type": "tournament", "is_qualifying": True,
            "started_at": played_at, "completed_at": played_at,
            "summary_course_name": tournament["course_name"] or tournament["name"],
            "summary_par": par, "summary_strokes": strokes,
        })
    if rows:
        main.supabase.table("rounds").upsert(
            rows, on_conflict="schedule_tournament_id,player_id,tournament_round"
        ).execute()
    gone = [round_id for key, round_id in saved.items() if key not in wanted]
    if gone:
        main.supabase.table("rounds").delete().in_("id", gone).execute()
    return loose


def _read_recap(tournament: dict, roster: list) -> dict:
    """The recap's scores matched to the app's players, with a line about
    anything the coach should look at."""
    recap = roster_site.fetch_recap(tournament["recap_url"])
    pairs = roster_site.match_players(roster, recap["players"])
    matched = {s["name"] for _, s in pairs}
    notes = [f"{p['name']} isn't in the app." for p in recap["players"] if p["name"] not in matched]
    scores = {}
    for person, line in pairs:
        if not line["adds_up"]:
            notes.append(f"{person['full_name']}'s rounds don't add up to the total in the recap.")
            continue
        scores[person["id"]] = line["rounds"]
        if person["team"] != tournament["team"]:
            listed = f"on the {person['team']}'s team" if person["team"] else "not on a team"
            notes.append(f"{person['full_name']} is {listed} in the app.")
    return {"par": recap["par"], "scores": scores, "finish": recap["finish"], "notes": notes}


def _look_up_links(tournament: dict, entries: list) -> dict:
    """The recap and Scoreboard links the school's schedule has and we don't."""
    mine = [e for e in entries if tournament["start_date"] <= e["date"].isoformat() <= tournament["end_date"]]
    # A recap from before the last day only covers part of the tournament.
    recaps = [
        e["recap_url"] for e in mine
        if e["recap_url"] and str(roster_site.recap_date(e["recap_url"]) or "") >= tournament["end_date"]
    ]
    found = {
        "recap_url": recaps[-1] if recaps else None,
        "results_url": next((e["results_url"] for e in mine if e["results_url"]), None),
    }
    return {k: v for k, v in found.items() if v and not tournament[k]}


def _fill_in(tournament: dict, roster: list) -> dict:
    """Fills in one finished tournament. Returns what changed on it."""
    published = roster_site.recap_date(tournament["recap_url"])
    if not published or published.isoformat() < tournament["end_date"]:
        return {}
    recap = _read_recap(tournament, roster)
    notes, changes = recap["notes"], {}
    if recap["scores"]:
        loose = _save_scores(tournament, recap["par"], recap["scores"])
        changes["course_par"] = recap["par"]
        names = {p["id"]: p["full_name"] for p in roster}
        notes += [
            f"{names[r['player_id']]} also has a {r['summary_strokes']} typed in around these dates. "
            "If it's from this tournament, delete it so it doesn't count twice."
            for r in loose
        ]
    if recap["finish"] and tournament["finish_position"] is None and tournament["team_to_par"] is None:
        changes.update(recap["finish"])
    return {**changes, "scores_note": " ".join(notes) or None}


def check_tournaments():
    """Fills in whatever the school has posted since the last check."""
    today = datetime.now(main.TEAM_TIMEZONE).date()
    started = (
        main.supabase.table("schedule_tournaments").select("*")
        .eq("status", "scheduled").lt("start_date", (today + timedelta(days=1)).isoformat()).execute().data
    )
    still_looking = (today - GIVE_UP_AFTER).isoformat()
    started = [t for t in started if not t["scores_checked_at"] or t["end_date"] >= still_looking]
    if not started:
        return
    have_scores = {
        r["schedule_tournament_id"] for r in main._fetch_all(
            lambda: main.supabase.table("rounds").select("id, schedule_tournament_id")
            .in_("schedule_tournament_id", [t["id"] for t in started]).order("id")
        )
    }
    # Once the coach has saved a tournament's scores, they're the coach's.
    done = {t["id"] for t in started if t["id"] in have_scores or t["scores_by_coach"]}
    todo = [t for t in started if t["id"] not in done or not t["results_url"]]
    roster = _roster() if todo else []
    schedules = {}
    for t in todo:
        try:
            if t["team"] not in schedules:
                schedules[t["team"]] = roster_site.fetch_schedule(t["team"])
            changes = _look_up_links(t, schedules[t["team"]])
            t = {**t, **changes}
            if t["id"] not in done and t["recap_url"] and t["end_date"] <= today.isoformat():
                changes.update(_fill_in(t, roster))
        except Exception:
            # One bad page shouldn't hold up the rest. It's tried again next time.
            log.exception("Couldn't check %s for scores", t["name"])
            continue
        changes["scores_checked_at"] = datetime.now(timezone.utc).isoformat()
        main.supabase.table("schedule_tournaments").update(changes).eq("id", t["id"]).execute()


def start_checking():
    def loop():
        while True:
            try:
                check_tournaments()
            except Exception:
                log.exception("Tournament score check failed")
            time.sleep(CHECK_EVERY_HOURS * 3600)

    threading.Thread(target=loop, daemon=True, name="tournament-scores").start()


@router.get("/schedule/tournaments/{tournament_id}/scores")
def scores_to_edit(tournament_id: UUID, from_recap: bool = False, player=Depends(main.get_current_player)):
    """Coach-only: the score sheet to review and correct. With from_recap,
    it's what the recap says now; nothing is saved until the coach saves it."""
    main._require_coach(player)
    tournament = main._get_schedule_tournament(tournament_id)
    roster = _roster()
    notes, scores, par = [], {}, tournament["course_par"]
    if from_recap:
        if not (tournament["recap_url"] or "").startswith(f"{roster_site.SITE}/news/"):
            raise HTTPException(400, "Add the link to the recap on assumptiongreyhounds.com first")
        try:
            recap = _read_recap(tournament, roster)
        except OSError:
            raise HTTPException(502, "Couldn't reach the Assumption athletics site. Try again in a few minutes.")
        if not recap["scores"]:
            raise HTTPException(400, "That recap doesn't list scores the app can read. Type them in instead.")
        notes, scores, par = recap["notes"], recap["scores"], recap["par"]
    else:
        for r in _saved_rounds(str(tournament_id)):
            mine = scores.setdefault(r["player_id"], [])
            mine += [None] * (r["tournament_round"] - 1 - len(mine)) + [r["summary_strokes"]]
            par = r["summary_par"]
    return {
        "course_par": par,
        "notes": notes,
        "players": [
            {"player_id": p["id"], "name": p["full_name"], "rounds": scores.get(p["id"], [])}
            for p in roster if p["team"] == tournament["team"] or p["id"] in scores
        ],
    }


@router.put("/schedule/tournaments/{tournament_id}/scores")
def save_scores(tournament_id: UUID, body: TournamentScoresIn, player=Depends(main.get_current_player)):
    """Coach-only: saves the whole score sheet. Anyone left off it, or left
    blank, has no score in this tournament."""
    main._require_coach(player)
    tournament = main._get_schedule_tournament(tournament_id)
    scores = {str(p.player_id): p.rounds for p in body.players}
    if len(scores) != len(body.players):
        raise HTTPException(400, "A player can only be listed once")
    if set(scores) - {p["id"] for p in _roster()}:
        raise HTTPException(400, "One of those players isn't on the roster any more. Reload and try again.")
    _save_scores(tournament, body.course_par, scores)
    # From here on the automatic check leaves the scores alone, even if the
    # coach cleared every one of them.
    main.supabase.table("schedule_tournaments").update({
        "course_par": body.course_par, "scores_note": None,
        "scores_checked_at": datetime.now(timezone.utc).isoformat(), "scores_by_coach": True,
    }).eq("id", str(tournament_id)).execute()
    return main.get_schedule_tournament(tournament_id, player)
