"""The assistant coach: what the team's scores say, next year's lineup, aid,
and the budget. All of it is plain arithmetic (team_math.py), so it works with
no AI connected. coach_ai.py turns the same numbers into written advice.

Only the coach can see any of it."""
from datetime import date, datetime
from statistics import mean
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, model_validator

import main
import team_math as tm

TEAMS = ("men", "women")
Team = Literal["men", "women"]


def coach_only(player=Depends(main.get_current_player)) -> dict:
    main._require_coach(player)
    return player


# Every route hangs off this router, so none can forget the check.
router = APIRouter(prefix="/assistant", dependencies=[Depends(coach_only)])


def table(name: str):
    return main.supabase.table(name)


def everything(name: str, columns: str = "*") -> list:
    return main._fetch_all(lambda: table(name).select(columns).order("id"))


def today() -> date:
    return datetime.now(main.TEAM_TIMEZONE).date()


def school_year(day: Optional[date] = None) -> int:
    """2026 means 2026-27. A new one starts in July."""
    day = day or today()
    return day.year if day.month >= 7 else day.year - 1


def year_name(year: int) -> str:
    return f"{year}-{(year + 1) % 100:02}"


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------

class ClassTarget(BaseModel):
    year: int = Field(ge=2020, le=2050)
    count: int = Field(ge=0, le=20)


class TeamSettings(BaseModel):
    athletic_budget: Optional[float] = Field(default=None, ge=0, le=5_000_000)     # one year's athletic aid
    scholarship_limit: float = Field(ge=0, le=20)                                  # full scholarships, by NCAA rule
    targets: list[ClassTarget] = Field(default=[], max_length=10)                  # players wanted in each class
    junior_strokes: float = Field(default=0, ge=0, le=15)                          # added to junior scores


class MeritLevel(BaseModel):
    gpa_min: float = Field(ge=0, le=5)
    amount: float = Field(ge=0, le=200_000)


class Settings(BaseModel):
    """The starting values are public: Assumption's published 2027-28 cost for a
    new student living on campus, its rise from the year before, and the NCAA
    Division II golf limits. The coach's own numbers are only in the database."""
    men: TeamSettings = TeamSettings(scholarship_limit=3.6)
    women: TeamSettings = TeamSettings(scholarship_limit=5.4)
    cost: float = Field(default=78_650, gt=0, le=500_000)
    cost_year: int = Field(default=2027, ge=2020, le=2050)
    cost_growth: float = Field(default=3.7, ge=0, le=20)        # percent a year
    merit: list[MeritLevel] = Field(default=[], max_length=12)


def settings() -> Settings:
    rows = table("coach_settings").select("settings").eq("id", 1).limit(1).execute().data
    return Settings(**(rows[0]["settings"] if rows else {}))


@router.get("/settings")
def read_settings():
    return settings()


@router.put("/settings")
def save_settings(body: Settings):
    table("coach_settings").upsert({"id": 1, "settings": body.model_dump()}, on_conflict="id").execute()
    return body


# ---------------------------------------------------------------------------
# The team's scores
# ---------------------------------------------------------------------------

# How many more school years someone is here after this one.
YEARS_LEFT = {"fr": 3, "so": 2, "ju": 1, "jr": 1, "se": 0, "sr": 0, "gr": 0, "5t": 0, "fi": 0}


def years_left(class_year: Optional[str]) -> Optional[int]:
    """From the roster's "Freshman", "So.", "R-Jr." and so on. None if it doesn't say."""
    words = (class_year or "").lower().replace("redshirt", "").removeprefix("r-").removeprefix("rs").strip(" -.")
    return YEARS_LEFT.get(words[:2])


def _load(team: str, year: int) -> tuple[list, list, list]:
    """The roster, this school year's tournaments, and their rounds."""
    roster = (table("players").select("id, full_name").eq("team", team).neq("role", "coach")
              .order("full_name").execute().data)
    classes = {p["player_id"]: p["class_year"] for p in
               main._fetch_all(lambda: table("player_profiles").select("player_id, class_year").order("player_id"))}
    for p in roster:
        p["class_year"] = classes.get(p["id"])
    tournaments = (table("schedule_tournaments")
                   .select("id, name, start_date, end_date, status, finish_position, finish_tied, field_size, team_to_par")
                   .eq("team", team).gte("start_date", f"{year}-07-01").lt("start_date", f"{year + 1}-07-01")
                   .order("start_date").execute().data)
    rounds = main._fetch_all_by_ids(
        "rounds", "id, player_id, schedule_tournament_id, tournament_round, summary_strokes, summary_par",
        "schedule_tournament_id", [t["id"] for t in tournaments])
    rounds = [r for r in rounds if r["summary_strokes"] and r["summary_par"] and r["tournament_round"]]
    return roster, tournaments, rounds


def team_facts(team: str, year: Optional[int] = None) -> dict:
    """Everything worked out from this year's tournament rounds."""
    year = year or school_year()
    roster, tournaments, rounds = _load(team, year)
    order = {t["id"]: i for i, t in enumerate(tournaments)}
    for r in rounds:
        r["to_par"] = r["summary_strokes"] - r["summary_par"]
    rounds.sort(key=lambda r: (order[r["schedule_tournament_id"]], r["tournament_round"], r["id"]))

    # Which scores were among the team's four best that round.
    by_day = {}
    for r in rounds:
        by_day.setdefault((r["schedule_tournament_id"], r["tournament_round"]), []).append(r)
    for day in by_day.values():
        fourth = sorted(r["to_par"] for r in day)[:4][-1]
        for r in day:
            r["counted"] = r["to_par"] <= fourth

    mine = {p["id"]: [r for r in rounds if r["player_id"] == p["id"]] for p in roster}
    usual = tm.usual_spread([[r["to_par"] for r in own] for own in mine.values()])
    skills = main._compute_bulk_stats([p["id"] for p in roster])

    players = []
    for p in roster:
        own, left = mine[p["id"]], years_left(p["class_year"])
        scores = [r["to_par"] for r in own]
        players.append({
            "id": p["id"], "name": p["full_name"], "class_year": p["class_year"],
            "last_year": None if left is None else year + left,
            "rounds": len(scores),
            "average": round(mean(scores), 2) if scores else None,
            "spread": round(tm.spread_of(scores, usual), 2) if scores else None,
            "best": min(scores, default=None), "worst": max(scores, default=None),
            "counted_pct": round(100 * sum(r["counted"] for r in own) / len(own)) if own else None,
            "trend": round(tm.trend(scores), 1) if tm.trend(scores) is not None else None,
            "trend_is_real": tm.is_real_trend(scores, tm.spread_of(scores, usual)),
            **{k: skills[p["id"]].get(k) for k in ("gir_pct", "fairway_pct", "putts_per_round")},
        })
    players.sort(key=lambda p: (p["average"] is None, p["average"], p["name"]))

    golfers = [tm.Golfer(p["id"], p["average"], p["spread"]) for p in players if p["rounds"] >= tm.MIN_ROUNDS]
    now = tm.team_score(golfers)
    for p in players:
        without = tm.team_score([g for g in golfers if g.name != p["id"]])
        in_it = any(g.name == p["id"] for g in golfers)
        p["worth"] = round(max(0.0, without - now), 1) if in_it and now is not None and without is not None else None

    # Round 1 against round 2, for the same player in the same tournament.
    pairs = {}
    for r in rounds:
        pairs.setdefault((r["schedule_tournament_id"], r["player_id"]), {})[r["tournament_round"]] = r["to_par"]
    second = [p[2] - p[1] for p in pairs.values() if 1 in p and 2 in p]

    events = []
    for t in tournaments:
        days = [sorted(r["to_par"] for r in day) for (tid, _), day in sorted(by_day.items(), key=lambda d: d[0][1])
                if tid == t["id"]]
        events.append({
            "name": t["name"], "date": t["start_date"], "finish": t["finish_position"], "tied": t["finish_tied"],
            "field": t["field_size"], "team_to_par": t["team_to_par"],
            "best_four": [sum(d[:4]) for d in days if len(d) >= 4],
            "fourth_minus_first": round(mean(d[3] - d[0] for d in days if len(d) >= 4), 1) if any(len(d) >= 4 for d in days) else None,
        })

    facts = {
        "team": team, "year": year, "year_name": year_name(year), "players": players, "tournaments": events,
        "team_score": round(now, 1) if now is not None else None,
        "second_round_change": round(mean(second), 1) if len(second) >= 8 else None,
        "usual_spread": round(usual, 2),
        "next_years": [future(players, usual, y) for y in range(year + 1, year + 5)] if golfers else [],
    }
    facts["headlines"] = headlines(facts)
    return facts


def golfers_in(players: list, year: int) -> list:
    """Players with enough rounds who are still here that school year. Someone
    whose class isn't known is taken to be staying."""
    return [tm.Golfer(p["name"], p["average"], p["spread"]) for p in players
            if p["rounds"] >= tm.MIN_ROUNDS and (p["last_year"] is None or p["last_year"] >= year)]


def lineup_for(players: list, usual: float, year: int) -> Optional[tuple[list, int]]:
    """Who the team would have that year, with open places filled by a stand-in
    who scores like this year's fifth player."""
    current = tm.lineup(golfers_in(players, 0))
    if not current:
        return None
    return tm.fill(golfers_in(players, year), current[-1].average, usual)


def future(players: list, usual: float, year: int) -> dict:
    golfers, empty = lineup_for(players, usual, year)
    score = tm.team_score(golfers)
    return {
        "year": year, "year_name": year_name(year), "team_score": round(score, 1), "open_spots": empty,
        "leaving": [p["name"] for p in players if p["last_year"] == year - 1],
        "needed": [{"saves": n, "average": round(a, 1)} for n in (1, 2, 3)
                   if (a := tm.average_needed(golfers, n, usual)) is not None],
    }


def par(value: float) -> str:
    value = round(value, 1)
    return "even par" if value == 0 else f"{value:+g}"


def headlines(facts: dict) -> list:
    """The few things worth saying out loud, most useful first."""
    said = []
    players = [p for p in facts["players"] if p["rounds"] >= tm.MIN_ROUNDS]
    if len(players) < tm.LINEUP:
        return [f"Only {len(players)} players have {tm.MIN_ROUNDS} or more tournament rounds this year. "
                f"It takes {tm.LINEUP} to work out a lineup."]
    said.append(f"With your best five, expect about {par(facts['team_score'])} a round as a team.")

    soon = facts["next_years"][0]
    change = soon["team_score"] - facts["team_score"]
    if soon["leaving"]:
        named = [p for p in players if p["name"] in soon["leaving"]]
        said.append(
            f"{len(soon['leaving'])} {'player leaves' if len(soon['leaving']) == 1 else 'players leave'} after this year"
            + (f". Without them the team is about {change:.1f} strokes a round worse." if named and change >= 0.1
               else ", and the lineup barely changes."))
    if soon["needed"]:
        first = soon["needed"][0]
        said.append(f"For {soon['year_name']}, a newcomer has to average {par(first['average'])} to save you 1 stroke a round.")

    for p in players:
        if p["trend_is_real"]:
            better = p["trend"] < 0
            said.append(f"{p['name']} is {abs(p['trend']):.1f} strokes {'better' if better else 'worse'} over the last 4 rounds.")
    wild = max(players[:tm.LINEUP], key=lambda p: p["worst"] - p["best"])
    if wild["worst"] - wild["best"] >= 10:
        said.append(f"{wild['name']} has the widest range in the top five: {par(wild['best'])} to {par(wild['worst'])}.")
    if facts["second_round_change"] is not None and abs(facts["second_round_change"]) >= 1:
        worse = facts["second_round_change"] > 0
        said.append(f"Players are {abs(facts['second_round_change'])} strokes {'worse' if worse else 'better'} in round 2 than round 1.")
    if not any(p["putts_per_round"] or p["gir_pct"] for p in players):
        said.append("No putts or greens are recorded, so it can't tell yet whether strokes are lost on or before the green.")
    unknown = [p["name"] for p in players if p["last_year"] is None]
    if unknown:
        said.append(f"Class year isn't known for {', '.join(unknown)}, so they are counted as staying.")
    return said


@router.get("/team/{team}")
def team_page(team: Team):
    return team_facts(team)


# ---------------------------------------------------------------------------
# Aid
# ---------------------------------------------------------------------------

def cost_in(s: Settings, year: int) -> float:
    return s.cost * (1 + s.cost_growth / 100) ** (year - s.cost_year)


def merit_for(s: Settings, gpa: Optional[float]) -> Optional[float]:
    """None when it can't be known: no levels entered yet, or no GPA."""
    if gpa is None or not s.merit:
        return None
    return max((m.amount for m in s.merit if gpa >= m.gpa_min), default=0)


class QuoteIn(BaseModel):
    team: Team
    year: int = Field(ge=2020, le=2050)
    gpa: Optional[float] = Field(default=None, ge=0, le=5)
    merit: Optional[float] = Field(default=None, ge=0, le=500_000)      # typed in: used instead of the levels
    need_aid: float = Field(default=0, ge=0, le=500_000)
    athletic_aid: float = Field(default=0, ge=0, le=500_000)


def quote(q: QuoteIn, s: Settings, awards: list) -> dict:
    cost = cost_in(s, q.year)
    merit = q.merit if q.merit is not None else merit_for(s, q.gpa)
    used = sum(a["amount"] for a in awards if a["team"] == q.team and a["first_year"] <= q.year <= a["last_year"])
    rules = getattr(s, q.team)
    left = None if rules.athletic_budget is None else rules.athletic_budget - used - q.athletic_aid
    family = cost - (merit or 0) - q.need_aid - q.athletic_aid
    return {
        "year_name": year_name(q.year), "cost": round(cost), "merit": merit, "merit_known": merit is not None,
        "need_aid": q.need_aid, "athletic_aid": q.athletic_aid,
        "family_pays": round(max(0, family)), "over_cost": family < 0,
        "budget_left": None if left is None else round(left),
        "scholarships_used": round((used + q.athletic_aid) / cost, 2), "scholarship_limit": rules.scholarship_limit,
    }


@router.post("/aid/quote")
def aid_quote(body: QuoteIn):
    return quote(body, settings(), everything("aid_awards"))


def _aid_page() -> dict:
    s, awards, this_year = settings(), everything("aid_awards"), school_year()
    years = []
    for year in range(this_year, this_year + 5):
        cost = cost_in(s, year)
        for team in TEAMS:
            rules = getattr(s, team)
            used = sum(a["amount"] for a in awards if a["team"] == team and a["first_year"] <= year <= a["last_year"])
            years.append({
                "year": year, "year_name": year_name(year), "team": team, "used": round(used), "budget": rules.athletic_budget,
                "left": None if rules.athletic_budget is None else round(rules.athletic_budget - used),
                "scholarships": round(used / cost, 2), "limit": rules.scholarship_limit,
            })
    awards.sort(key=lambda a: (a["team"], a["last_year"], a["name"]))
    return {"awards": awards, "years": years, "this_year": this_year}


@router.get("/aid")
def aid_page():
    return _aid_page()


class AwardIn(BaseModel):
    team: Team
    name: str = Field(min_length=1, max_length=120)
    amount: float = Field(ge=0, le=500_000)
    first_year: int = Field(ge=2020, le=2050)
    last_year: int = Field(ge=2020, le=2050)

    @model_validator(mode="after")
    def in_order(self):
        if self.last_year < self.first_year:
            raise ValueError("The last year can't be before the first year.")
        return self


@router.post("/aid/awards")
def add_award(body: AwardIn):
    table("aid_awards").insert(body.model_dump()).execute()
    return _aid_page()


@router.delete("/aid/awards/{award_id}")
def delete_award(award_id: UUID):
    table("aid_awards").delete().eq("id", str(award_id)).execute()
    return _aid_page()


# ---------------------------------------------------------------------------
# Budget
# ---------------------------------------------------------------------------

Category = Literal["travel", "lodging", "meals", "entry", "equipment", "recruiting", "other"]


class BudgetIn(BaseModel):
    team: Literal["men", "women", "both"]
    year: int = Field(ge=2020, le=2050)
    category: Category
    label: str = Field(min_length=1, max_length=120)
    planned: float = Field(default=0, ge=0, le=1_000_000)
    actual: Optional[float] = Field(default=None, ge=0, le=1_000_000)
    schedule_tournament_id: Optional[UUID] = None


def _budget_page(year: int) -> dict:
    items = main._fetch_all(lambda: table("budget_items").select("*").eq("year", year).order("id"))
    items.sort(key=lambda i: (i["category"], i["label"]))
    names = {t["id"]: t["name"] for t in main._fetch_all_by_ids(
        "schedule_tournaments", "id, name", "id",
        sorted({i["schedule_tournament_id"] for i in items if i.get("schedule_tournament_id")}))}

    def totals(key) -> list:
        groups = {}
        for i in items:
            if key(i):
                groups.setdefault(key(i), []).append(i)
        return [{"name": name, "planned": round(sum(i["planned"] for i in g), 2),
                 "actual": round(sum(i["actual"] or 0 for i in g), 2),
                 # What the year is heading for: the real figure where there is one.
                 "expected": round(sum(i["planned"] if i["actual"] is None else i["actual"] for i in g), 2)}
                for name, g in sorted(groups.items())]
    return {
        "year": year, "year_name": year_name(year), "items": items, "by_category": totals(lambda i: i["category"]),
        "by_tournament": totals(lambda i: names.get(i.get("schedule_tournament_id"))),
        "total": (totals(lambda i: "Total") or [{"name": "Total", "planned": 0, "actual": 0, "expected": 0}])[0],
        "tournaments": table("schedule_tournaments").select("id, name, team, start_date")
        .gte("start_date", f"{year}-07-01").lt("start_date", f"{year + 1}-07-01").order("start_date").execute().data,
    }


@router.get("/budget")
def budget_page(year: Optional[int] = None):
    return _budget_page(year or school_year())


@router.post("/budget")
def add_budget_item(body: BudgetIn):
    table("budget_items").insert(body.model_dump(mode="json")).execute()
    return _budget_page(body.year)


@router.put("/budget/{item_id}")
def change_budget_item(item_id: UUID, body: BudgetIn):
    if not table("budget_items").update(body.model_dump(mode="json")).eq("id", str(item_id)).execute().data:
        raise HTTPException(404, "That line isn't there any more.")
    return _budget_page(body.year)


@router.delete("/budget/{item_id}")
def delete_budget_item(item_id: UUID, year: int):
    table("budget_items").delete().eq("id", str(item_id)).execute()
    return _budget_page(year)
