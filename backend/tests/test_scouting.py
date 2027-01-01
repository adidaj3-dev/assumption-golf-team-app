"""The prospect list, with made-up players."""
import pytest
from test_assistant_coach import add_team, new_years_eve, save_settings  # noqa: F401

import scouting

LIST = {"team": "men", "source": "Junior list", "as_of": "2026-12-28", "save": True}


def bring_in(api, text, **changes):
    answer = api.post("/prospects/import", json={**LIST, "text": text, **changes})
    assert answer.status_code == 200, answer.text
    return answer.json()


def listed(api, **query):
    return api.get("/prospects", params={"team": "men", **query}).json()["prospects"]


def add(api, **facts):
    return api.post("/prospects", json={"team": "men", "full_name": "Owen Marsh", "grad_year": 2028, **facts}).json()


# --- Lists ------------------------------------------------------------------

def test_reads_a_pasted_spreadsheet(db, api):
    done = bring_in(api, "Rank\tPlayer\tGrad Year\tCity\tState\tScoring Avg\n1\tMarsh, Owen\t'28\tNatick\tMA\t73.4\n2\tBen Ito Jr.\t2029\tReno\tNV\t74\n")
    assert (done["new"], done["rankings"], done["skipped"]) == (2, 2, [])
    owen = next(p for p in listed(api) if p["full_name"] == "Owen Marsh")
    assert (owen["grad_year"], owen["hometown"], owen["average"], owen["ranking"]["rank"]) == (2028, "Natick, MA", 1.4, 1)


def test_a_preview_saves_nothing(db, api):
    done = bring_in(api, "name,rank\nOwen Marsh,4\n", save=False)
    assert done["new"] == 1 and listed(api) == []


def test_a_second_list_shows_the_climb(db, api):
    bring_in(api, "name,class,rank\nOwen Marsh,2028,200\nBen Ito,2028,50\n", as_of="2026-10-05")
    again = bring_in(api, "name,class,rank\nOwen Marsh,2028,90\nBen Ito,2028,48\n")
    assert (again["new"], again["already_listed"]) == (0, 2)
    climbing = listed(api, show="climbing")
    assert [p["full_name"] for p in climbing] == ["Owen Marsh"] and climbing[0]["ranking"]["up"] == 110


def test_the_same_list_twice_changes_nothing(db, api):
    for _ in range(2):
        bring_in(api, "name,class,rank\nOwen Marsh,2028,90\n")
    assert len(db.tables["prospects"]) == len(db.tables["prospect_rankings"]) == 1


def test_people_who_share_a_name_stay_apart(db, api):
    bring_in(api, "name,class,city\nJohn Smith,2028,Boston\nJohn Smith,2029,Boston\nJohn Smith,2028,Miami\n")
    assert len(db.tables["prospects"]) == 3
    unclear = bring_in(api, "name,rank\nJohn Smith,7\n")
    assert unclear["new"] == 0 and "more than one player" in unclear["skipped"][0]


def test_a_list_never_replaces_what_the_coach_typed(db, api):
    add(api, gpa=3.9, hometown="Natick, MA")
    bring_in(api, "name,class,gpa,city,average\nOwen Marsh,2028,2.0,Natick,74.1\n")
    row = db.tables["prospects"][0]
    assert (row["gpa"], row["hometown"], row["scoring_average"]) == (3.9, "Natick, MA", 74.1)


def test_results_come_in_with_their_rounds(db, api):
    done = bring_in(api, "Player,Class,Tournament,Date,Par,R1,R2,R3,Finish\nOwen Marsh,2028,Fall Classic,10/04/2026,71,73,72,74,T5\n"
                         "Ben Ito,2028,Fall Classic,sometime,71,73,72,74,2\n")
    assert done["results"] == 1 and "needs a date" in done["skipped"][0]
    owen = next(p for p in listed(api) if p["full_name"] == "Owen Marsh")
    assert owen["average"] == 2 and owen["average_source"] == "3 rounds in the last year"


def test_only_wanted_classes(db, api):
    text = "name,class\nOwen Marsh,2028\nBen Ito,2030\n"
    assert api.post("/prospects/import", json={**LIST, "text": text, "only_wanted": True}).status_code == 400
    save_settings(api, men={"scholarship_limit": 3.6, "targets": [{"year": 2030, "count": 2}]})
    assert bring_in(api, text, only_wanted=True)["new"] == 1


@pytest.mark.parametrize("text", ["just some words here", "rank,class\n1,2028\n"])
def test_a_list_without_names_is_turned_away(db, api, text):
    assert api.post("/prospects/import", json={**LIST, "text": text}).status_code == 400


# --- What a player is worth -------------------------------------------------

def test_strokes_saved_is_for_the_year_they_arrive(db, api):
    add_team(db)
    good = add(api, scoring_average=74)
    assert good["start"] == 2028 and good["strokes_saved"] > 0
    assert add(api, full_name="Too High", scoring_average=95)["strokes_saved"] == 0
    assert add(api, full_name="No Scores")["strokes_saved"] is None
    assert [p["full_name"] for p in listed(api)][0] == "Owen Marsh"


def test_junior_scores_can_be_marked_up(db, api):
    save_settings(api, men={"scholarship_limit": 3.6, "junior_strokes": 2})
    assert add(api, scoring_average=74)["average"] == 4
    assert add(api, kind="transfer", scoring_average=74)["average"] == 2


def test_a_prospect_has_no_family_cost_until_the_school_says(db, api):
    p = add(api, gpa=3.9, athletic_aid=10_000)
    assert p["aid"]["family_pays"] is None and p["aid"]["athletic_aid"] == 10_000
    assert add(api, full_name="Ben Ito", athletic_aid=10_000, need_aid=30_000)["aid"]["family_pays"] > 0


def test_value_for_the_aid(db, api):
    add_team(db)
    p = add(api, scoring_average=73, athletic_aid=10_000)
    assert p["strokes_per_1000"] == pytest.approx(p["strokes_saved"] / 10, abs=0.01)


def test_players_at_a_college_are_watch_only(db, api):
    assert "transfer portal" in add(api, kind="watch", grad_year=None)["contact"]


# --- Decisions --------------------------------------------------------------

def test_someone_passed_on_comes_back_when_they_improve(db, api):
    p = add(api, scoring_average=79)
    api.post(f"/prospects/{p['id']}/decision", json={"status": "no", "reasons": ["Scoring"]})
    assert listed(api) == []
    bring_in(api, "name,class,average\nOwen Marsh,2028,76.5\n")
    assert [(q["full_name"], q["improved"]) for q in listed(api)] == [("Owen Marsh", 2.5)]


def test_what_it_learns_waits_for_enough_answers(db, api):
    def answer(n, status, average):
        p = add(api, full_name=f"Player {n}", scoring_average=average)
        api.post(f"/prospects/{p['id']}/decision", json={"status": status, "reasons": ["Grades"] if status == "no" else []})
    for n in range(4):
        answer(n, "yes", 74)
        answer(n + 10, "no", 79)
    assert api.get("/prospects?team=men").json()["learned"]["notes"] == []
    answer(5, "yes", 74)
    answer(15, "no", 79)
    assert api.get("/prospects?team=men").json()["learned"]["notes"] == [
        "Men: you say yes around +2.0 and no around +7.0.", 'Men: your most common reason for no is "Grades" (5 of 5).']


def test_changing_your_mind_counts_once():
    decisions = [{"prospect_id": 1, "team": "men", "status": s, "reasons": [], "known": {}, "created_at": str(i)}
                 for i, s in enumerate(("no", "yes", "no"))]
    assert scouting.learned(decisions)["decided"] == 1


def test_removing_a_player(db, api):
    p = add(api)
    assert api.delete(f"/prospects/{p['id']}").status_code == 200
    assert api.get(f"/prospects/{p['id']}").status_code == 404
