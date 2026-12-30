"""
The backup course source: OpenGolfAPI (https://opengolfapi.org), free and open.

Used only when the main course service is out of lookups for the day (the
coach's rule). Its cards are community data and some are wrong, so a course we
already have is never offered, and a new one is only accepted whole: every hole
of every tee is there, and the pars and yards add up to each tee's own totals.

The data is ODbL 1.0: keep CREDIT visible wherever these courses are shown.
A key is optional (OPEN_GOLF_API_KEY); without one it allows 1,000 requests a day.
"""
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from typing import Optional

from fastapi import HTTPException

BASE = os.environ.get("OPEN_GOLF_API_BASE", "https://api.opengolfapi.org").rstrip("/")
KEY = os.environ.get("OPEN_GOLF_API_KEY")
PREFIX = "ogapi:"  # marks these courses in courses.external_id
YARDS_OFF = 10     # how far the holes may be from the tee's total


def get(path: str, params: Optional[dict] = None) -> dict:
    url = f"{BASE}{path}" + (f"?{urllib.parse.urlencode(params)}" if params else "")
    headers = {"Accept": "application/json", "User-Agent": "golf-scorecard/1.0"}
    if KEY:
        headers["X-API-Key"] = KEY
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code == 404:
            raise HTTPException(404, "That course wasn't found in the backup course source.")
        if e.code == 429:
            raise HTTPException(429, "The backup course source's daily limit was reached. Try again tomorrow.")
        raise HTTPException(502, f"The backup course source returned an error ({e.code}).")
    except Exception:
        raise HTTPException(502, "Couldn't reach the backup course source.")
    return data if isinstance(data, dict) else {}


def _plain(name: Optional[str]) -> str:
    words = re.findall(r"[a-z0-9]+", (name or "").lower())
    return " ".join(w for w in words if w not in ("the", "golf", "country", "club", "course", "links", "at", "and", "cc", "gc"))


def _same(name: str, city: Optional[str], state: Optional[str], ours: dict) -> bool:
    """Whether we already have this course. One course of a club we have, such as
    "Pinehills Jones" next to "Pinehills", counts too when the town matches."""
    if ours.get("state") != state:
        return False
    have, new = _plain(ours.get("club_name") or str(ours.get("name") or "").split(" · ")[0]), _plain(name)
    return bool(have) and (have == new or (ours.get("city") == city and set(have.split()) <= set(new.split())))


def search(q: str, known: list) -> list:
    """Matches for q, without the courses we already have."""
    found = []
    for c in get("/api/v1/courses/search", {"q": q, "limit": 15}).get("courses") or []:
        name = c.get("course_name") or c.get("name")
        if c.get("id") and name and not any(_same(name, c.get("city"), c.get("state"), k) for k in known):
            found.append({
                "external_id": f"{PREFIX}{c['id']}", "club_name": name, "course_name": None,
                "city": c.get("city"), "state": c.get("state"),
            })
    return found


def _whole(value) -> Optional[int]:
    return int(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and value == int(value) else None


def _card(tee: dict, holes: list) -> Optional[list]:
    """The tee's holes, or None if anything is missing or doesn't add up."""
    pars = [_whole(h.get("par")) for h in holes]
    strokes = [_whole(h.get("handicap_index")) for h in holes]
    total = _whole(tee.get("yardage"))
    if None in pars or None in strokes or not total:
        return None
    if any(not 3 <= p <= 6 for p in pars) or sum(pars) != _whole(tee.get("par")) or len(set(strokes)) != len(strokes):
        return None

    def yards(key):
        row = [_whole((h.get("yardages") or {}).get(key)) for h in holes]
        return row if all(y and y > 0 for y in row) and abs(sum(row) - total) <= YARDS_OFF else None

    # Yards are listed by tee, usually under its color or name. When neither is
    # there, take the one list that adds up to this tee's total.
    names = {str(tee.get(k) or "").lower() for k in ("tee_name", "tee_color")}
    names.add(re.sub(r"-(male|female)$", "", str(tee.get("tee_key") or "").lower()))
    keys = {k for h in holes for k in (h.get("yardages") or {})}
    named = [k for k in keys if k.lower() in names]
    fits = [row for row in map(yards, named or keys) if row]
    if len(fits) != 1:
        return None
    return [{"par": p, "handicap": s, "yardage": y} for p, s, y in zip(pars, strokes, fits[0])]


def fetch(external_id: str) -> dict:
    """One course in the main service's shape. No tees if any of them is incomplete."""
    c = get(f"/api/v1/courses/{urllib.parse.quote(external_id.removeprefix(PREFIX), safe='')}")
    holes = sorted((h for h in c.get("holes_data") or [] if _whole(h.get("number"))), key=lambda h: h["number"])
    tees = {"male": [], "female": []}
    if len(holes) in (9, 18) and [h["number"] for h in holes] == list(range(1, len(holes) + 1)):
        for t in c.get("tees") or []:
            card = _card(t, holes)
            gender = str(t.get("gender") or "").lower()
            if not card or gender not in tees or not t.get("tee_name"):
                tees = {"male": [], "female": []}
                break
            tees[gender].append({
                "tee_name": t["tee_name"], "total_yards": t["yardage"], "par_total": t["par"],
                "course_rating": t.get("course_rating"), "slope_rating": t.get("slope"), "holes": card,
            })
    return {
        "club_name": c.get("club_name") or c.get("course_name"), "course_name": c.get("course_name"),
        "location": {"city": c.get("city"), "state": c.get("state")}, "tees": tees,
    }
