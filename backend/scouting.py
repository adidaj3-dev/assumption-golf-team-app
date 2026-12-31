"""The prospect list: players the coach is looking for, as opposed to the ones
who email (recruiting.py).

Lists come in by pasting or uploading a spreadsheet. Nothing here signs in to
or reads any ranking site. Each list is kept with its date, so a climb shows
up, and every player is measured the same way: strokes a round they would save
the team in the year they arrive."""
import csv
import io
import re
import unicodedata
from datetime import date, datetime, timedelta
from statistics import mean
from typing import Annotated, Literal, Optional
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

import main
import team_math as tm
from assistant_coach import QuoteIn, Team, coach_only, everything, lineup_for, quote, school_year, settings, table, team_facts, today

router = APIRouter(prefix="/prospects", dependencies=[Depends(coach_only)])

Kind = Literal["junior", "transfer", "watch"]
Status = Literal["new", "yes", "maybe", "no"]
RECENT = timedelta(days=365)
CLIMB_WINDOW = timedelta(days=100)
IMPROVED_BY = 1.5       # strokes better than when the coach said no
MAX_ROWS = 5000
PAGE = 100              # the list is best first, so more than this is what search is for

CONTACT = {
    "watch": "Watch only. NCAA rules don't allow contact until they are in the transfer portal.",
    "transfer": "Check with compliance before the first contact.",
}


# ---------------------------------------------------------------------------
# What is worked out about each player
# ---------------------------------------------------------------------------

def _average(p: dict, results: list, extra: float) -> dict:
    """Their scoring to par, and where it came from."""
    since = (today() - RECENT).isoformat()
    rounds = [s - r["course_par"] for r in sorted(results, key=lambda r: r["played_on"]) if r["played_on"] >= since for s in r["scores"]]
    if len(rounds) >= tm.MIN_ROUNDS:
        value, source = mean(rounds), f"{len(rounds)} rounds in the last year"
    elif p["scoring_average"] is not None:
        value, source = p["scoring_average"] - 72, "typed or imported average, taken as par 72"
    else:
        return {"average": None, "source": None, "rounds": rounds}
    return {"average": round(value + (extra if p["kind"] == "junior" else 0), 2), "source": source, "rounds": rounds}


def _climb(rankings: list) -> Optional[dict]:
    """Where they stand on the list seen most recently, and how that has moved."""
    if not rankings:
        return None
    latest = max(rankings, key=lambda r: r["as_of"])
    since = (date.fromisoformat(latest["as_of"]) - CLIMB_WINDOW).isoformat()
    first = min((r for r in rankings if r["source"] == latest["source"] and r["as_of"] >= since), key=lambda r: r["as_of"])
    up = first["rank"] - latest["rank"]
    return {"source": latest["source"], "rank": latest["rank"], "as_of": latest["as_of"], "up": up, "since": first["as_of"],
            "climbing": up >= 10 and up >= 0.25 * first["rank"]}


def arrives(p: dict) -> int:
    """The school year they would start."""
    return max(p["start_year"] or (p["grad_year"] if p["kind"] == "junior" else None) or 0, school_year() + 1)


def _grouped(rows: list) -> dict:
    groups = {}
    for r in rows:
        groups.setdefault(r["prospect_id"], []).append(r)
    return groups


def with_numbers(prospects: list) -> list:
    """Adds the worked out numbers to each prospect, best for the team first."""
    def about(name: str) -> list:
        if len(prospects) > 50:
            return everything(name)
        return main._fetch_all_by_ids(name, "*", "prospect_id", [p["id"] for p in prospects])

    s, awards = settings(), everything("aid_awards")
    results, rankings = _grouped(about("prospect_results")), _grouped(about("prospect_rankings"))
    passed = {}
    for d in sorted(about("prospect_decisions"), key=lambda d: d["created_at"]):
        passed[d["prospect_id"]] = d
    teams = {t: team_facts(t) for t in {p["team"] for p in prospects}}
    lineups, worth = {}, {}

    for p in prospects:
        facts, start = teams[p["team"]], arrives(p)
        key = (p["team"], start)
        if key not in lineups:
            lineups[key] = lineup_for(facts["players"], facts["usual_spread"], start)
        own = _average(p, results.get(p["id"], []), getattr(s, p["team"]).junior_strokes)
        p["start"], p["average"], p["average_source"] = start, own["average"], own["source"]
        p["strokes_saved"] = None
        if own["average"] is not None and lineups[key]:
            golfers = lineups[key][0]
            spread = round(tm.spread_of(own["rounds"], facts["usual_spread"]), 1)
            known = (*key, own["average"], spread)
            if known not in worth:  # a long list has many players with the same numbers
                worth[known] = tm.strokes_saved(golfers, tm.Golfer(p["id"], own["average"], spread))
            p["strokes_saved"] = round(worth[known], 1)
        p["ranking"] = _climb(rankings.get(p["id"], []))
        p["contact"] = CONTACT.get(p["kind"])
        p["aid"] = quote(QuoteIn(team=p["team"], year=start, gpa=p["gpa"], need_aid=p["need_aid"] or 0,
                                 athletic_aid=p["athletic_aid"] or 0), s, awards)
        p["strokes_per_1000"] = (round(1000 * p["strokes_saved"] / p["athletic_aid"], 2)
                                 if p["athletic_aid"] and p["strokes_saved"] is not None else None)
        last = passed.get(p["id"])
        then = last["known"].get("average") if last else None
        p["improved"] = (round(then - own["average"], 1) if p["status"] == "no" and then is not None
                         and own["average"] is not None and then - own["average"] >= IMPROVED_BY else None)
        p["last_reasons"] = last["reasons"] if last else []

    prospects.sort(key=lambda p: (
        p["improved"] is None, {"new": 0, "yes": 0, "maybe": 1, "no": 2}[p["status"]],
        -(p["strokes_saved"] if p["strokes_saved"] is not None else -1),
        not (p["ranking"] and p["ranking"]["climbing"]), p["ranking"]["rank"] if p["ranking"] else 10**6, p["full_name"]))
    return prospects


def learned(decisions: list) -> dict:
    """What the coach's answers have in common, by counting. One answer per
    player: the latest."""
    latest = {}
    for d in sorted(decisions, key=lambda d: d["created_at"]):
        latest[d["prospect_id"]] = d
    out = {"decided": 0, "notes": []}
    for team, name in (("men", "Men"), ("women", "Women")):
        yes, no = ([d for d in latest.values() if d["team"] == team and d["status"] == want] for want in ("yes", "no"))
        out["decided"] += len(yes) + len(no)
        averages = [[d["known"]["average"] for d in group if d["known"].get("average") is not None] for group in (yes, no)]
        if all(len(a) >= 5 for a in averages):
            out["notes"].append(f"{name}: you say yes around {mean(averages[0]):+.1f} and no around {mean(averages[1]):+.1f}.")
        why = {}
        for d in no:
            for reason in d["reasons"]:
                why[reason] = why.get(reason, 0) + 1
        if len(no) >= 5 and why:
            top = max(why, key=why.get)
            out["notes"].append(f"{name}: your most common reason for no is \"{top}\" ({why[top]} of {len(no)}).")
    return out


@router.get("")
def list_prospects(team: Team, show: Literal["open", "climbing", "yes", "no", "all"] = "open", search: str = ""):
    everyone = [p for p in everything("prospects") if p["team"] == team]
    keep = {
        "open": lambda p: p["status"] in ("new", "maybe") or p["improved"] is not None,
        "climbing": lambda p: bool(p["ranking"] and p["ranking"]["climbing"]) and p["status"] != "no",
        "yes": lambda p: p["status"] == "yes", "no": lambda p: p["status"] == "no", "all": lambda p: True,
    }[show]
    shown = [p for p in with_numbers(everyone) if keep(p) and _plain(search) in _plain(p["full_name"])]
    return {"prospects": shown[:PAGE], "matching": len(shown), "total": len(everyone),
            "learned": learned(everything("prospect_decisions"))}


# ---------------------------------------------------------------------------
# One player
# ---------------------------------------------------------------------------

class ProspectIn(BaseModel):
    team: Team
    kind: Kind = "junior"
    full_name: str = Field(min_length=2, max_length=120)
    grad_year: Optional[int] = Field(default=None, ge=2010, le=2050)
    start_year: Optional[int] = Field(default=None, ge=2020, le=2050)
    hometown: Optional[str] = Field(default=None, max_length=120)
    school: Optional[str] = Field(default=None, max_length=120)
    link: Optional[str] = Field(default=None, max_length=500, pattern=r"^https?://")
    gpa: Optional[float] = Field(default=None, ge=0, le=5)
    scoring_average: Optional[float] = Field(default=None, ge=55, le=130)
    notes: Optional[str] = Field(default=None, max_length=5000)
    need_aid: Optional[float] = Field(default=None, ge=0, le=500_000)
    athletic_aid: Optional[float] = Field(default=None, ge=0, le=500_000)


def _one(prospect_id) -> dict:
    rows = table("prospects").select("*").eq("id", str(prospect_id)).limit(1).execute().data
    if not rows:
        raise HTTPException(404, "That player isn't on the list any more.")
    return rows[0]


def _detail(prospect_id) -> dict:
    p = with_numbers([_one(prospect_id)])[0]
    of = lambda name, newest: (table(name).select("*").eq("prospect_id", p["id"]).order(newest, desc=True).execute().data)  # noqa: E731
    return {**p, "results": of("prospect_results", "played_on"), "rankings": of("prospect_rankings", "as_of"),
            "decisions": of("prospect_decisions", "created_at")}


@router.post("")
def add_prospect(body: ProspectIn):
    row = table("prospects").insert({**body.model_dump(), "status": "new"}).execute().data[0]
    return _detail(row["id"])


@router.get("/{prospect_id}")
def prospect_detail(prospect_id: UUID):
    return _detail(prospect_id)


@router.put("/{prospect_id}")
def change_prospect(prospect_id: UUID, body: ProspectIn):
    _one(prospect_id)
    table("prospects").update({**body.model_dump(), "updated_at": _now()}).eq("id", str(prospect_id)).execute()
    return _detail(prospect_id)


@router.delete("/{prospect_id}")
def delete_prospect(prospect_id: UUID):
    table("prospects").delete().eq("id", str(prospect_id)).execute()
    return {"deleted": True}


def _now() -> str:
    return datetime.now(main.TEAM_TIMEZONE).isoformat()


class DecisionIn(BaseModel):
    status: Literal["yes", "maybe", "no"]
    reasons: list[Annotated[str, Field(min_length=1, max_length=60)]] = Field(default=[], max_length=10)
    note: Optional[str] = Field(default=None, max_length=1000)


@router.post("/{prospect_id}/decision")
def decide(prospect_id: UUID, body: DecisionIn):
    p = _detail(prospect_id)
    # What was known that day, so a later look back is fair.
    known = {k: p[k] for k in ("average", "strokes_saved", "gpa", "grad_year", "kind", "start")}
    known["rank"] = p["ranking"]["rank"] if p["ranking"] else None
    table("prospect_decisions").insert({
        "prospect_id": p["id"], "team": p["team"], "known": known, "created_at": _now(), **body.model_dump()}).execute()
    table("prospects").update({"status": body.status, "updated_at": _now()}).eq("id", p["id"]).execute()
    return _detail(prospect_id)


Score = Annotated[int, Field(ge=55, le=130)]


class ResultIn(BaseModel):
    event: str = Field(min_length=2, max_length=160)
    played_on: date
    scores: list[Score] = Field(min_length=1, max_length=6)
    course_par: int = Field(ge=54, le=80)
    finish: Optional[str] = Field(default=None, max_length=40)


@router.post("/{prospect_id}/results")
def add_result(prospect_id: UUID, body: ResultIn):
    _one(prospect_id)
    table("prospect_results").upsert(
        {"prospect_id": str(prospect_id), "source": "typed", **body.model_dump(mode="json")},
        on_conflict="prospect_id,event,played_on").execute()
    return _detail(prospect_id)


@router.delete("/{prospect_id}/results/{result_id}")
def delete_result(prospect_id: UUID, result_id: UUID):
    table("prospect_results").delete().eq("id", str(result_id)).eq("prospect_id", str(prospect_id)).execute()
    return _detail(prospect_id)


# ---------------------------------------------------------------------------
# Bringing in a list
# ---------------------------------------------------------------------------

# What each column might be called, with everything but letters and numbers taken out.
COLUMNS = {
    "name": ("name", "player", "playername", "fullname", "golfer", "studentathlete"),
    "first": ("first", "firstname"), "last": ("last", "lastname", "surname"),
    "rank": ("rank", "ranking", "currentrank", "nationalrank", "overallrank", "classrank", "position", "pos"),
    "grad_year": ("class", "gradyear", "graduationyear", "graduation", "grad", "classof", "gradclass", "hsgradyear", "year"),
    "hometown": ("hometown", "city", "citystate", "location"), "state": ("state", "st", "stateprovince"),
    "school": ("school", "highschool", "college", "institution", "currentschool", "university"),
    "average": ("average", "avg", "scoringaverage", "scoringavg", "strokeaverage"),
    "gpa": ("gpa",),
    "event": ("event", "tournament", "eventname", "tournamentname"),
    "date": ("date", "eventdate", "enddate", "startdate"),
    "par": ("par", "coursepar"), "finish": ("finish", "place"),
}
ROUND = re.compile(r"(?:r|rd|round)([1-6])")


class ImportIn(BaseModel):
    team: Team
    kind: Kind = "junior"
    source: str = Field(min_length=2, max_length=80)
    as_of: date
    text: str = Field(min_length=5, max_length=2_000_000)
    only_wanted: bool = False       # leave out classes the coach isn't recruiting
    save: bool = False              # false = just show what would happen


def _plain(value: str) -> str:
    """Letters and numbers only, no accents: "Nuñez-Ortiz Jr." is "nunezortizjr"."""
    text = unicodedata.normalize("NFKD", value or "").encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]", "", text.lower())


def _city(place: Optional[str]) -> str:
    return _plain((place or "").split(",")[0])


def _whole(value: str) -> Optional[int]:
    found = re.search(r"\d+", (value or "").replace(",", ""))
    return int(found.group()) if found else None


def _decimal(value: str) -> Optional[float]:
    found = re.search(r"\d+(?:\.\d+)?", value or "")
    return float(found.group()) if found else None


def _day(value: str) -> Optional[str]:
    for form in ("%Y-%m-%d", "%m/%d/%Y", "%m/%d/%y", "%b %d, %Y", "%B %d, %Y"):
        try:
            return datetime.strptime(value.strip(), form).date().isoformat()
        except ValueError:
            pass
    return None


def _between(value, low, high):
    return value if value is not None and low <= value <= high else None


def read_list(text: str) -> tuple[list, list]:
    """The rows of a pasted or uploaded spreadsheet, and the lines left out."""
    lines = [line for line in text.lstrip("\ufeff").splitlines() if line.strip()]
    if not lines:
        raise HTTPException(400, "There is nothing in that list.")
    table_rows = list(csv.reader(io.StringIO("\n".join(lines)), delimiter="\t" if "\t" in lines[0] else ","))
    header, where, rounds = [_plain(h) for h in table_rows[0]], {}, []
    for i, title in enumerate(header):
        if ROUND.fullmatch(title):
            rounds.append(i)
        for field, names in COLUMNS.items():
            if title in names:
                where.setdefault(field, i)
    if "name" not in where and not {"first", "last"} <= where.keys():
        raise HTTPException(400, "The first line has to name the columns, and one of them has to be Name.")
    if len(table_rows) - 1 > MAX_ROWS:
        raise HTTPException(400, f"That's more than {MAX_ROWS} rows. Bring it in as smaller pieces.")

    rows, skipped = [], []
    for number, cells in enumerate(table_rows[1:], start=2):
        def cell(field: str) -> str:
            i = where.get(field)
            return cells[i].strip() if i is not None and i < len(cells) else ""
        name = cell("name") or f"{cell('first')} {cell('last')}".strip()
        if name.count(",") == 1 and not re.search(r",\s*(jr|sr|i+v?)\.?$", name, re.I):
            name = " ".join(part.strip() for part in reversed(name.split(",")))
        if len(_plain(name)) < 3:
            skipped.append(f"Row {number}: no name")
            continue
        year = _whole(cell("grad_year"))
        if year is not None and year < 100:
            year += 2000
        place = ", ".join(x for x in (cell("hometown"), cell("state")) if x)
        row = {
            "name": name[:120], "rank": _between(_whole(cell("rank")), 1, 100_000), "grad_year": _between(year, 2010, 2050),
            "hometown": place[:120] or None, "school": cell("school")[:120] or None,
            "average": _between(_decimal(cell("average")), 55, 130), "gpa": _between(_decimal(cell("gpa")), 0, 5), "result": None,
        }
        if cell("event"):
            scores = [_between(_whole(cells[i]), 55, 130) for i in rounds if i < len(cells) and cells[i].strip()]
            day, course_par = _day(cell("date")), _between(_whole(cell("par")), 54, 80)
            if scores and None not in scores and day and course_par:
                row["result"] = {"event": cell("event")[:160], "played_on": day, "scores": scores, "course_par": course_par,
                                 "finish": cell("finish")[:40] or None}
            else:
                skipped.append(f"Row {number}: {name}'s result needs a date, a par and round scores (R1, R2)")
        rows.append(row)
    return rows, skipped


def _same_player(row: dict, p: dict) -> bool:
    """Same name isn't enough: juniors share names. A class or town that
    differs means someone else."""
    if row["grad_year"] and p["grad_year"] and row["grad_year"] != p["grad_year"]:
        return False
    return not (row["hometown"] and p["hometown"] and _city(row["hometown"]) != _city(p["hometown"]))


@router.post("/import")
def import_list(body: ImportIn):
    rows, skipped = read_list(body.text)
    wanted = {t.year for t in getattr(settings(), body.team).targets if t.count}
    if body.only_wanted:
        if not wanted:
            raise HTTPException(400, "Set how many players you want in each class first, under Assistant Coach > Settings.")
        before = len(rows)
        rows = [r for r in rows if r["grad_year"] in wanted]
        if before > len(rows):
            skipped.append(f"{before - len(rows)} players aren't in a class you're recruiting")

    by_name = {}
    for p in everything("prospects"):
        if p["team"] == body.team:
            by_name.setdefault(_plain(p["full_name"]), []).append(p)
    new, changed, rankings, results, seen = {}, {}, {}, {}, set()
    for row in rows:
        found = [p for p in by_name.get(_plain(row["name"]), []) if _same_player(row, p)]
        if len(found) > 1:
            skipped.append(f"{row['name']}: more than one player on your list fits, so this row was left out")
            continue
        facts = {"grad_year": row["grad_year"], "hometown": row["hometown"], "school": row["school"],
                 "gpa": row["gpa"], "scoring_average": row["average"]}
        if found:
            p = found[0]
            # Fill in blanks, and keep the average current. Nothing the coach typed is replaced.
            update = {k: v for k, v in facts.items() if v is not None and (p.get(k) is None or (k == "scoring_average" and p[k] != v))}
            if update:
                p.update(update)
                if p["id"] not in new:
                    changed[p["id"]] = p
        else:
            p = {"id": str(uuid4()), "team": body.team, "kind": body.kind, "full_name": row["name"], "status": "new",
                 "start_year": None, "need_aid": None, "athletic_aid": None, "notes": None, "link": None, **facts}
            new[p["id"]] = p
            by_name.setdefault(_plain(row["name"]), []).append(p)
        seen.add(p["id"])
        if row["rank"]:
            rankings[p["id"]] = {"prospect_id": p["id"], "source": body.source, "as_of": body.as_of.isoformat(), "rank": row["rank"]}
        if row["result"]:
            results[(p["id"], row["result"]["event"], row["result"]["played_on"])] = {
                "prospect_id": p["id"], "source": body.source, **row["result"]}

    if body.save:
        for name, items, key in (("prospects", list(new.values()), "id"), ("prospects", list(changed.values()), "id"),
                                 ("prospect_rankings", list(rankings.values()), "prospect_id,source,as_of"),
                                 ("prospect_results", list(results.values()), "prospect_id,event,played_on")):
            for i in range(0, len(items), 500):
                table(name).upsert(items[i:i + 500], on_conflict=key).execute()
    return {
        "saved": body.save, "new": len(new), "already_listed": len(seen - new.keys()),
        "rankings": len(rankings), "results": len(results),
        "skipped": skipped[:50], "skipped_count": len(skipped),
        "examples": [{k: r[k] for k in ("name", "grad_year", "rank", "average", "hometown")} for r in rows[:5]],
    }
