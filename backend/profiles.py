"""
Player profiles, private player/coach notes and swing videos, and the
no-login athletic department link.

main.py includes this module's router at the very bottom, once everything
used here (the Supabase client, sign-in check, stats functions) exists. They
are looked up through `main.` at call time for that reason.

Two rules everything here follows:
  1. Notes and swing videos are private to the player and the coach. Not
     teammates, not captains, and never the athletic department link.
  2. The athletic department link is an explicit list of pages, read-only
     apart from booking open bay time (see "Athletic department link" below).
     New features are invisible to it until someone adds them there on purpose.
"""
import os
import secrets
from datetime import date, datetime, timedelta, timezone
from typing import Optional
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

import main
import roster_site
import sim

router = APIRouter()

VIDEO_BUCKET = "swing-videos"
MB = 1024 * 1024
# Defaults match Supabase's Free plan: 50 MB per file and 1 GB in total, less
# a little headroom. After upgrading, raise these AND the bucket's own limit.
VIDEO_MAX_BYTES = int(os.environ.get("VIDEO_MAX_MB", "50")) * MB
VIDEO_STORAGE_BYTES = int(os.environ.get("VIDEO_STORAGE_MB", "950")) * MB
VIDEO_LINK_SECONDS = 60 * 60       # how long a playback link works
UPLOAD_LINK_LIFETIME = timedelta(hours=2)  # set by Supabase

PROFILE_FIELDS = ("headshot_url", "class_year", "hometown", "high_school", "height", "bio_url")


# ---------------------------------------------------------------------------
# Who may see what
# ---------------------------------------------------------------------------

def _can_see_private(viewer: dict, player_id) -> bool:
    return viewer["role"] == "coach" or viewer["id"] == str(player_id)


def _require_private_access(viewer: dict, player_id):
    if not _can_see_private(viewer, player_id):
        raise HTTPException(403, "Notes and swing videos are private to the player and the coach")


def _roster_player(player_id) -> dict:
    """A player or captain. The coach has no profile, and players never see
    the coach in the roster."""
    rows = (
        main.supabase.table("players")
        .select("id, full_name, role, team")
        .eq("id", str(player_id))
        .neq("role", "coach")
        .limit(1)
        .execute()
        .data
    )
    if not rows:
        raise HTTPException(404, "Player not found")
    return rows[0]


def _roster_with_profiles() -> list:
    players = (
        main.supabase.table("players")
        .select("id, full_name, role, team")
        .neq("role", "coach")
        .order("full_name")
        .execute()
        .data
    )
    profiles = {p["player_id"]: p for p in main.supabase.table("player_profiles").select("*").execute().data}
    return [
        {**p, **{f: (profiles.get(p["id"]) or {}).get(f) for f in PROFILE_FIELDS}}
        for p in players
    ]


def _profile(player_id) -> dict:
    player = _roster_player(player_id)
    rows = main.supabase.table("player_profiles").select("*").eq("player_id", player["id"]).limit(1).execute().data
    info = rows[0] if rows else {}
    return {**player, **{f: info.get(f) for f in PROFILE_FIELDS}}


# ---------------------------------------------------------------------------
# Profiles
# ---------------------------------------------------------------------------

class ProfileIn(BaseModel):
    headshot_url: Optional[str] = None
    class_year: Optional[str] = None
    hometown: Optional[str] = None
    high_school: Optional[str] = None
    height: Optional[str] = None
    bio_url: Optional[str] = None
    team: Optional[str] = None  # left as is when not sent


def _unread_counts(viewer: dict, player_ids: list) -> dict:
    """New notes and videos from the other side since this person last opened
    each player's private section."""
    if not player_ids:
        return {}
    reads = {
        r["player_id"]: datetime.fromisoformat(r["read_at"])
        for r in main.supabase.table("player_inbox_reads").select("player_id, read_at").eq("reader_id", viewer["id"]).execute().data
    }
    notes = (
        main.supabase.table("player_notes").select("player_id, created_at")
        .in_("player_id", player_ids).neq("author_id", viewer["id"])
        .order("created_at", desc=True).limit(500).execute().data
    )
    videos = (
        main.supabase.table("player_videos").select("player_id, created_at")
        .in_("player_id", player_ids).neq("uploaded_by", viewer["id"]).eq("status", "ready")
        .order("created_at", desc=True).limit(500).execute().data
    )
    counts: dict = {}
    for item in notes + videos:
        read_at = reads.get(item["player_id"])
        if read_at is None or datetime.fromisoformat(item["created_at"]) > read_at:
            counts[item["player_id"]] = counts.get(item["player_id"], 0) + 1
    return counts


@router.get("/profiles")
def list_profiles(player=Depends(main.get_current_player)):
    roster = _roster_with_profiles()
    visible = [p["id"] for p in roster if _can_see_private(player, p["id"])]
    unread = _unread_counts(player, visible)
    return [{**p, "unread": unread.get(p["id"], 0)} for p in roster]


@router.get("/players/{player_id}/profile")
def get_profile(player_id: UUID, player=Depends(main.get_current_player)):
    return {**_profile(player_id), "can_see_private": _can_see_private(player, player_id)}


@router.put("/players/{player_id}/profile")
def save_profile(player_id: UUID, body: ProfileIn, player=Depends(main.get_current_player)):
    main._require_coach(player)
    _roster_player(player_id)
    data = {k: (v or "").strip() or None for k, v in body.model_dump().items()}
    team = data.pop("team")
    if team and team not in ("men", "women"):
        raise HTTPException(400, "Team must be men or women")
    for field in ("headshot_url", "bio_url"):
        if data[field] and not data[field].lower().startswith("https://"):
            raise HTTPException(400, "Photo and bio links must start with https://")
    main.supabase.table("player_profiles").upsert({"player_id": str(player_id), **data}).execute()
    if team:
        main.supabase.table("players").update({"team": team}).eq("id", str(player_id)).execute()
    return get_profile(player_id, player)


@router.post("/profiles/sync")
def sync_from_athletics_site(player=Depends(main.get_current_player)):
    """Fills in headshots and info from the official roster pages, and reports
    anything that doesn't line up. Never adds, removes or moves a player."""
    main._require_coach(player)
    try:
        site_players = roster_site.fetch_rosters()
    except OSError:
        raise HTTPException(502, "Couldn't reach the Assumption athletics site. Try again in a few minutes.")
    if not site_players:
        raise HTTPException(502, "The Assumption roster pages have changed and can't be read right now.")

    roster = _roster_with_profiles()
    pairs = roster_site.match_players(roster, site_players)
    if pairs:
        # Anything the site leaves blank keeps what the coach typed in.
        main.supabase.table("player_profiles").upsert([
            {"player_id": a["id"], **{f: s["info"][f] or a[f] for f in PROFILE_FIELDS}} for a, s in pairs
        ]).execute()
    matched_app = {a["id"] for a, _ in pairs}
    matched_site = {(s["team"], s["name"]) for _, s in pairs}
    return {
        "updated": [{"app_name": a["full_name"], "site_name": s["name"]} for a, s in pairs],
        "team_differs": [{"name": a["full_name"], "site_team": s["team"]} for a, s in pairs if a["team"] != s["team"]],
        "not_on_site": [a["full_name"] for a in roster if a["id"] not in matched_app],
        "not_in_app": [s["name"] for s in site_players if (s["team"], s["name"]) not in matched_site],
    }


# ---------------------------------------------------------------------------
# Notes between a player and the coach
# ---------------------------------------------------------------------------

class NoteIn(BaseModel):
    body: str = Field(max_length=4000)
    video_id: Optional[UUID] = None  # set when the note is about one swing video


@router.get("/players/{player_id}/notes")
def list_notes(player_id: UUID, player=Depends(main.get_current_player)):
    _require_private_access(player, player_id)
    rows = (
        main.supabase.table("player_notes")
        .select("id, body, video_id, author_id, created_at, players!author_id(full_name, role)")
        .eq("player_id", str(player_id))
        .order("created_at", desc=True)
        .limit(300)
        .execute()
        .data
    )
    return [{
        "id": r["id"],
        "body": r["body"],
        "video_id": r["video_id"],
        "created_at": r["created_at"],
        "author_name": r["players"]["full_name"],
        "from_coach": r["players"]["role"] == "coach",
        "can_delete": r["author_id"] == player["id"] or player["role"] == "coach",
    } for r in rows]


@router.post("/players/{player_id}/notes")
def add_note(player_id: UUID, body: NoteIn, player=Depends(main.get_current_player)):
    _require_private_access(player, player_id)
    _roster_player(player_id)
    text = body.body.strip()
    if not text:
        raise HTTPException(400, "Write something first")
    if body.video_id:
        video = _video(body.video_id)
        if video["player_id"] != str(player_id):
            raise HTTPException(404, "Video not found")
    main.supabase.table("player_notes").insert({
        "player_id": str(player_id),
        "author_id": player["id"],
        "body": text,
        "video_id": str(body.video_id) if body.video_id else None,
    }).execute()
    return list_notes(player_id, player)


@router.delete("/notes/{note_id}")
def delete_note(note_id: UUID, player=Depends(main.get_current_player)):
    rows = main.supabase.table("player_notes").select("author_id").eq("id", str(note_id)).execute().data
    # Same answer whether it doesn't exist or isn't yours to know about.
    if not rows or (rows[0]["author_id"] != player["id"] and player["role"] != "coach"):
        raise HTTPException(404, "Note not found")
    main.supabase.table("player_notes").delete().eq("id", str(note_id)).execute()
    return {"deleted": True}


@router.post("/players/{player_id}/inbox/read")
def mark_inbox_read(player_id: UUID, player=Depends(main.get_current_player)):
    _require_private_access(player, player_id)
    _roster_player(player_id)
    main.supabase.table("player_inbox_reads").upsert({
        "player_id": str(player_id),
        "reader_id": player["id"],
        "read_at": datetime.now(timezone.utc).isoformat(),
    }).execute()
    return {"ok": True}


# ---------------------------------------------------------------------------
# Swing videos
#
# The file goes straight from the phone to Supabase Storage using a one-time
# upload link, so large videos never pass through this server. The bucket is
# private: playing a video needs a link made here, which expires in an hour.
# ---------------------------------------------------------------------------

class VideoIn(BaseModel):
    file_name: str
    content_type: str
    size_bytes: int = Field(gt=0)
    description: Optional[str] = Field(default=None, max_length=1000)


def _video(video_id) -> dict:
    rows = main.supabase.table("player_videos").select("*").eq("id", str(video_id)).limit(1).execute().data
    if not rows:
        raise HTTPException(404, "Video not found")
    return rows[0]


def _bucket():
    return main.supabase.storage.from_(VIDEO_BUCKET)


def _remove_videos(videos: list):
    if not videos:
        return
    _bucket().remove([v["storage_path"] for v in videos])
    main.supabase.table("player_videos").delete().in_("id", [v["id"] for v in videos]).execute()


def _video_bytes_used() -> int:
    rows = main.supabase.table("player_videos").select("size_bytes").execute().data
    return sum(r["size_bytes"] for r in rows)


@router.get("/players/{player_id}/videos")
def list_videos(player_id: UUID, player=Depends(main.get_current_player)):
    _require_private_access(player, player_id)
    rows = (
        main.supabase.table("player_videos")
        .select("id, storage_path, description, size_bytes, created_at")
        .eq("player_id", str(player_id))
        .eq("status", "ready")
        .order("created_at", desc=True)
        .execute()
        .data
    )
    urls = {}
    if rows:
        signed = _bucket().create_signed_urls([r["storage_path"] for r in rows], VIDEO_LINK_SECONDS)
        urls = {s["path"]: s["signedURL"] for s in signed}
    out = {
        "videos": [{
            "id": r["id"],
            "description": r["description"],
            "size_bytes": r["size_bytes"],
            "created_at": r["created_at"],
            "url": urls.get(r["storage_path"]),
        } for r in rows],
        "max_bytes": VIDEO_MAX_BYTES,
    }
    if player["role"] == "coach":
        out["storage"] = {"used_bytes": _video_bytes_used(), "limit_bytes": VIDEO_STORAGE_BYTES}
    return out


@router.post("/players/{player_id}/videos")
def start_video_upload(player_id: UUID, body: VideoIn, player=Depends(main.get_current_player)):
    _require_private_access(player, player_id)
    _roster_player(player_id)
    if not body.content_type.startswith("video/"):
        raise HTTPException(400, "That file isn't a video")
    if body.size_bytes > VIDEO_MAX_BYTES:
        raise HTTPException(413, f"Videos can be up to {VIDEO_MAX_BYTES // MB} MB. Trim it to just the swing and try again.")

    # Clear out uploads that were started but never finished.
    cutoff = (datetime.now(timezone.utc) - UPLOAD_LINK_LIFETIME).isoformat()
    _remove_videos(
        main.supabase.table("player_videos").select("id, storage_path")
        .eq("status", "uploading").lt("created_at", cutoff).execute().data
    )
    if _video_bytes_used() + body.size_bytes > VIDEO_STORAGE_BYTES:
        raise HTTPException(507, "Video storage is full. Delete some older videos, or ask Coach to.")

    extension = os.path.splitext(body.file_name)[1].lower()
    if not extension[1:].isalnum() or len(extension) > 6:
        extension = ".mp4"
    video_id = str(uuid4())
    path = f"{player_id}/{video_id}{extension}"
    main.supabase.table("player_videos").insert({
        "id": video_id,
        "player_id": str(player_id),
        "uploaded_by": player["id"],
        "storage_path": path,
        "description": (body.description or "").strip() or None,
        "size_bytes": body.size_bytes,
    }).execute()
    try:
        upload = _bucket().create_signed_upload_url(path)
    except Exception:
        main.supabase.table("player_videos").delete().eq("id", video_id).execute()
        raise
    return {"id": video_id, "upload_url": upload["signed_url"]}


@router.post("/videos/{video_id}/complete")
def finish_video_upload(video_id: UUID, player=Depends(main.get_current_player)):
    """Called once the file is up. Checks that it really arrived and records
    its true size, so the storage total can't be fooled."""
    video = _video(video_id)
    _require_private_access(player, video["player_id"])
    folder, name = video["storage_path"].split("/")
    found = [f for f in _bucket().list(folder, {"search": name}) if f["name"] == name]
    if not found:
        raise HTTPException(409, "The video didn't finish uploading. Please try again.")
    main.supabase.table("player_videos").update(
        {"status": "ready", "size_bytes": found[0]["metadata"]["size"]}
    ).eq("id", str(video_id)).execute()
    return {"ok": True}


@router.delete("/videos/{video_id}")
def delete_video(video_id: UUID, player=Depends(main.get_current_player)):
    video = _video(video_id)
    if not _can_see_private(player, video["player_id"]):
        raise HTTPException(404, "Video not found")
    _remove_videos([video])
    return {"deleted": True}


# ---------------------------------------------------------------------------
# Athletic department link: coach controls
# ---------------------------------------------------------------------------

@router.get("/athletics-link")
def get_athletics_link(player=Depends(main.get_current_player)):
    main._require_coach(player)
    rows = main.supabase.table("athletics_link").select("token").execute().data
    return {"token": rows[0]["token"] if rows else None}


@router.post("/athletics-link")
def create_athletics_link(player=Depends(main.get_current_player)):
    """Turns the link on, or replaces it. There is only ever one, so the old
    one stops working the moment this runs."""
    main._require_coach(player)
    token = secrets.token_urlsafe(24)
    main.supabase.table("athletics_link").upsert({"id": True, "token": token}).execute()
    return {"token": token}


@router.delete("/athletics-link")
def turn_off_athletics_link(player=Depends(main.get_current_player)):
    main._require_coach(player)
    main.supabase.table("athletics_link").delete().eq("id", True).execute()
    return {"token": None}


# ---------------------------------------------------------------------------
# Athletic department link: what it can see
#
# Checked against the token on every request. Each page picks out the fields
# it returns. Everything is GET except booking open bay time, which the coach
# asked for, and cancelling that same booking. Do not add notes, videos, or
# anything else that writes.
# ---------------------------------------------------------------------------

# Passed to the app's own page functions. Matches no player and has no role
# that is allowed to change or manage anything.
VIEWER = {"id": "athletics-department", "role": "viewer", "team": None}


def _check_token(token: str):
    if not main.supabase.table("athletics_link").select("id").eq("token", token).limit(1).execute().data:
        raise HTTPException(404, "This link isn't active")


public = APIRouter(prefix="/public/athletics/{token}", dependencies=[Depends(_check_token)])


def _pick(row: dict, *fields) -> dict:
    return {f: row.get(f) for f in fields}


@public.get("/profiles")
def public_profiles():
    return _roster_with_profiles()


@public.get("/players/{player_id}/profile")
def public_profile(player_id: UUID):
    return {**_profile(player_id), "can_see_private": False}


@public.get("/players/{player_id}/stats")
def public_player_stats(player_id: UUID):
    _roster_player(player_id)
    return main.player_stats(player_id, VIEWER)


@public.get("/players/{player_id}/rounds")
def public_player_rounds(player_id: UUID):
    _roster_player(player_id)
    return [
        _pick(r, "id", "course_name", "started_at", "completed_at", "round_type", "is_qualifying",
              "is_summary", "holes_played", "score_to_par", "completed")
        for r in main.player_rounds(player_id, VIEWER)
    ]


@public.get("/players/{player_id}/combines/summary")
def public_player_combines(player_id: UUID):
    _roster_player(player_id)
    return main.player_combines_summary(player_id, VIEWER)


@public.get("/rounds/{round_id}/scorecard")
def public_scorecard(round_id: UUID):
    rows = main.supabase.table("rounds").select("course_id").eq("id", str(round_id)).limit(1).execute().data
    if not rows or not rows[0]["course_id"]:
        raise HTTPException(404, "Scorecard not found")
    return {**main.round_scorecard(round_id, VIEWER), "can_edit": False}


@public.get("/round-leaderboard")
def public_round_leaderboard(team: str, round_type: str):
    return main.round_leaderboard(team, round_type, VIEWER)


@public.get("/combine-standings")
def public_combine_standings(team: str):
    return main.combine_standings(team, VIEWER)


@public.get("/lineups")
def public_lineups(team: str):
    return [_pick(l, "id", "name", "course_name") for l in main.list_lineups(team, VIEWER)]


@public.get("/lineups/{lineup_id}")
def public_lineup(lineup_id: UUID):
    if not main.supabase.table("lineup_events").select("id").eq("id", str(lineup_id)).limit(1).execute().data:
        raise HTTPException(404, "Lineup not found")
    return main.get_lineup(lineup_id, VIEWER)


@public.get("/schedule/tournaments")
def public_schedule_tournaments():
    return [
        _pick(t, "id", "team", "name", "host", "course_name", "location", "start_date", "end_date", "status",
              "finish_position", "finish_tied", "field_size", "team_to_par", "team_strokes", "result_notes",
              "recap_url", "results_url")
        for t in main.list_schedule_tournaments(player=VIEWER)
    ]


@public.get("/events")
def public_events():
    return [
        {**_pick(e, "id", "name", "event_date", "format_type", "num_holes", "status"),
         "format_label": main.FORMAT_LABELS.get(e["format_type"], e["format_type"]),
         "course_name": (e.get("courses") or {}).get("name")}
        for e in main.list_events(VIEWER)
    ]


@public.get("/events/{event_id}/leaderboard")
def public_event_leaderboard(event_id: UUID):
    if not main.supabase.table("events").select("id").eq("id", str(event_id)).limit(1).execute().data:
        raise HTTPException(404, "Event not found")
    return main.event_leaderboard(event_id, VIEWER)


@public.get("/drills")
def public_drills():
    return [
        _pick(d, "id", "title", "category", "level", "problem", "goal", "duration_minutes", "video_url")
        for d in main.list_drills(player=VIEWER)
    ]


@public.get("/players/{player_id}/season-averages")
def public_season_averages(player_id: UUID):
    return sim.player_season_averages(player_id, VIEWER)


@public.get("/sim/bay")
def public_bay(start: date, days: int = 7):
    sim._check_days(days)
    return sim._bay_week(start, days, None)


@public.post("/sim/bay")
def public_book_bay(body: sim.GuestBookingIn):
    return sim.book_as_guest(body)


@public.post("/sim/bay/{booking_id}/cancel")
def public_cancel_bay(booking_id: UUID, body: sim.GuestCancelIn):
    return sim.cancel_as_guest(booking_id, body)


@public.get("/sim/standings")
def public_sim_standings():
    return sim.sim_standings(VIEWER)


@public.get("/sim/tournaments")
def public_sim_tournaments():
    return sim.list_sim_tournaments(None, VIEWER)


@public.get("/sim/tournaments/{tournament_id}")
def public_sim_tournament(tournament_id: UUID):
    return sim.get_sim_tournament(tournament_id, VIEWER)


router.include_router(public)
