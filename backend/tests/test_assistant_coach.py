"""The assistant coach's pages, with made-up players."""
from datetime import date, datetime

import pytest

import ai_stub  # noqa: F401  (a stand-in for the shared AI connection)
import assistant_coach
import coach_ai
import main
import scouting

TODAY = date(2026, 12, 31)


@pytest.fixture(autouse=True)
def new_years_eve(monkeypatch):
    monkeypatch.setattr(assistant_coach, "today", lambda: TODAY)
    monkeypatch.setattr(scouting, "today", lambda: TODAY)


def add_team(db, team="men", averages=(1, 3, 4, 6, 9, 12), classes=("Senior", "Jr.", "So.", "Freshman", None, "Senior")):
    """Six players, each with 4 rounds that sit evenly around their average."""
    for i, name in enumerate(("Penmen", "Saint Anselm")):
        db.add("schedule_tournaments", {
            "id": f"{team}-t{i}", "name": name, "team": team, "start_date": f"2026-10-0{i + 1}", "end_date": f"2026-10-0{i + 2}",
            "status": "scheduled", "finish_position": 5, "finish_tied": False, "field_size": 8, "team_to_par": 20})
    for i, average in enumerate(averages):
        pid = f"{team}-p{i}"
        db.add("players", {"id": pid, "full_name": f"{team.title()} Golfer{i}", "role": "player", "team": team})
        db.add("player_profiles", {"player_id": pid, "class_year": classes[i]})
        for n, off in enumerate((-2, 2, 2, -2)):
            db.add("rounds", {
                "id": f"{pid}-{n}", "player_id": pid, "schedule_tournament_id": f"{team}-t{n // 2}", "tournament_round": n % 2 + 1,
                "round_type": "tournament", "course_id": None, "completed_at": f"2026-10-0{n + 1}T12:00:00+00:00",
                "is_qualifying": True, "lineup_entry_id": None, "summary_strokes": 72 + average + off, "summary_par": 72,
                "summary_putts": None, "summary_fairways_hit": None, "summary_fairways_total": None,
                "summary_gir_hit": None, "summary_gir_total": None})


# --- The team ---------------------------------------------------------------

def test_team_numbers(db, api):
    add_team(db)
    team = api.get("/assistant/team/men").json()
    best = team["players"][0]
    assert (best["name"], best["average"], best["rounds"], best["counted_pct"]) == ("Men Golfer0", 1, 4, 100)
    assert team["players"][-1]["counted_pct"] == 0
    assert best["worth"] > team["players"][3]["worth"] > 0
    assert 8 < team["team_score"] < 14
    assert team["tournaments"][0]["best_four"] == [6, 22]


def test_seniors_leave_and_unknown_classes_stay(db, api):
    add_team(db)
    team = api.get("/assistant/team/men").json()
    soon, later = team["next_years"][0], team["next_years"][1]
    assert soon["leaving"] == ["Men Golfer0", "Men Golfer5"]
    assert (soon["year_name"], soon["open_spots"], later["open_spots"]) == ("2027-28", 1, 2)
    assert soon["team_score"] > team["team_score"]
    assert soon["needed"][0]["average"] > soon["needed"][1]["average"]
    assert any("Men Golfer4" in line and "class" in line.lower() for line in team["headlines"])


def test_last_years_rounds_are_left_out(db, api):
    add_team(db)
    for t in db.tables["schedule_tournaments"]:
        t["start_date"] = "2025-10-01"
    team = api.get("/assistant/team/men").json()
    assert team["team_score"] is None and team["tournaments"] == []
    assert "Only 0 players" in team["headlines"][0]


@pytest.mark.parametrize("written,left", [
    ("Freshman", 3), ("So.", 2), ("Jr.", 1), ("Junior", 1), ("R-Fr.", 3), ("Redshirt Senior", 0), ("Graduate", 0),
    ("5th", 0), (None, None), ("", None)])
def test_class_years(written, left):
    assert assistant_coach.years_left(written) == left


@pytest.mark.parametrize("path", ["/assistant/team/men", "/assistant/aid", "/assistant/settings", "/assistant/budget",
                                  "/assistant/reports", "/prospects?team=men"])
def test_only_the_coach_gets_in(api, path):
    main.app.dependency_overrides[main.get_current_player] = lambda: {"id": "p", "role": "captain", "team": "men"}
    assert api.get(path).status_code == 403


# --- Aid and budget ---------------------------------------------------------

def save_settings(api, **changes):
    body = {**api.get("/assistant/settings").json(), **changes}
    assert api.put("/assistant/settings", json=body).status_code == 200


def test_what_a_family_pays(db, api):
    save_settings(api, cost=80_000, cost_year=2027, cost_growth=5, men={"athletic_budget": 50_000, "scholarship_limit": 3.6})
    api.post("/assistant/aid/awards", json={"team": "men", "name": "A", "amount": 12_000, "first_year": 2026, "last_year": 2028})
    quote = api.post("/assistant/aid/quote", json={"team": "men", "year": 2028, "need_aid": 35_000, "athletic_aid": 10_000}).json()
    assert (quote["cost"], quote["family_pays"], quote["budget_left"]) == (84_000, 39_000, 28_000)
    assert quote["scholarships_used"] == 0.26


def test_no_family_cost_until_the_school_gives_its_aid(db, api):
    asked = {"team": "men", "year": 2027, "athletic_aid": 10_000}
    save_settings(api, men={"athletic_budget": 50_000, "scholarship_limit": 3.6})
    quote = api.post("/assistant/aid/quote", json=asked).json()
    assert quote["family_pays"] is None and quote["budget_left"] == 40_000
    none = api.post("/assistant/aid/quote", json={**asked, "need_aid": 0}).json()
    assert none["family_pays"] == 68_650  # the school said no other aid, which isn't the same as not knowing


def test_an_award_cannot_end_before_it_starts(db, api):
    bad = {"team": "men", "name": "A", "amount": 1, "first_year": 2028, "last_year": 2027}
    assert api.post("/assistant/aid/awards", json=bad).status_code == 422


def test_budget_expects_real_costs_where_there_are_some(db, api):
    line = {"team": "men", "year": 2026, "category": "travel", "label": "Van"}
    api.post("/assistant/budget", json={**line, "planned": 500, "actual": 650})
    page = api.post("/assistant/budget", json={**line, "label": "Flights", "planned": 1000}).json()
    assert page["total"] == {"name": "Total", "planned": 1500, "actual": 650, "expected": 1650}
    page = api.delete(f"/assistant/budget/{page['items'][0]['id']}?year=2026").json()
    assert len(page["items"]) == 1


# --- Written reports --------------------------------------------------------

@pytest.fixture
def writer(monkeypatch):
    """The AI, connected. Keeps what it was sent."""
    sent = []

    def ask(job, tier, system, content, shape, **_):
        sent.append({"job": job, "tier": tier, "text": system + str(content)})
        return shape(summary="Player 1 is the one to build around.", points=[{"title": "Work with Player 2", "detail": "Player 99."}])
    monkeypatch.setattr(coach_ai, "ai", ai_stub)
    monkeypatch.setattr(ai_stub, "configured", lambda: True)
    monkeypatch.setattr(ai_stub, "ask", ask)
    coach_ai._tries.clear()
    return sent


def test_without_ai_it_says_so_and_the_numbers_still_work(db, api, monkeypatch):
    monkeypatch.setattr(coach_ai, "ai", None)
    add_team(db)
    assert api.get("/assistant/reports").json() == {"connected": False, "reports": []}
    answer = api.post("/assistant/reports/men")
    assert answer.status_code == 503 and "No AI is connected" in answer.json()["detail"]
    assert api.get("/assistant/team/men").status_code == 200
    coach_ai.write_due()
    assert "coach_reports" not in db.tables or db.tables["coach_reports"] == []


def test_names_stay_here_and_come_back(db, api, writer):
    add_team(db)
    page = api.post("/assistant/reports/men").json()
    assert "Golfer" not in writer[0]["text"] and writer[0]["tier"] == "think"
    report = page["reports"][0]
    assert report["summary"] == "Men Golfer0 is the one to build around."
    assert report["points"][0] == {"title": "Work with Men Golfer1", "detail": "Player 99."}


def test_names_in_a_question_are_hidden_too(db, api, writer):
    add_team(db)
    add_team(db, "women")
    api.post("/assistant/reports/ask", json={"question": "Will men golfer2 beat Golfer3?"})
    assert "golfer2" not in writer[0]["text"].lower()
    names = coach_ai.Names()
    names.hide("Will Adams"), names.hide("Sam Adams")
    assert names.hide_in("Will Will will play with sam adams or Adams?") == "Player 1 Player 1 will play with Player 2 or Adams?"


def test_monday_reports_are_written_once(db, api, writer, monkeypatch):
    add_team(db)
    add_team(db, "women")
    monday = datetime(2027, 1, 11, 7, tzinfo=main.TEAM_TIMEZONE)

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return monday
    monkeypatch.setattr(coach_ai, "datetime", Clock)
    coach_ai.write_due()
    coach_ai.write_due()
    assert [s["job"] for s in writer] == ["men_report", "women_report"]
    assert coach_ai.due(monday.replace(hour=5)) == []


def test_a_report_that_keeps_failing_is_not_tried_all_week(db, api, writer, monkeypatch):
    add_team(db)
    asked = []

    def fail(*_, **__):
        asked.append(1)
        raise ai_stub.AiError("no")
    monkeypatch.setattr(ai_stub, "ask", fail)
    for _ in range(10):
        coach_ai.write_due()
    assert len(asked) == 2 * coach_ai.MAX_TRIES
