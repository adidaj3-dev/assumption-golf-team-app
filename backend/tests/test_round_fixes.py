"""Rounds entered as totals, and who can record Wolf picks."""
from uuid import uuid4

import pytest

import main
from test_stats import PLAYER, add_player, add_quick_round, add_round

TOTALS = {"course_name": "Pleasant Valley", "course_par": 71, "strokes": 74, "putts": 30, "gir_hit": 9, "gir_total": 18}


def sign_in(player_id, role="player"):
    main.app.dependency_overrides[main.get_current_player] = lambda: {"id": player_id, "role": role, "team": "men"}


# --- Rounds entered as totals -------------------------------------------------

def test_a_round_entered_as_totals_opens(db, api):
    round_id = add_quick_round(db, summary_course_name="Home", summary_putts=31)
    card = api.get(f"/rounds/{round_id}/scorecard").json()
    assert card["course_name"] == "Home"
    assert card["holes"] == []
    assert card["can_edit"] is True
    assert (card["totals"]["strokes"], card["totals"]["course_par"], card["totals"]["putts"]) == (76, 72, 31)


def test_the_coach_fixes_and_deletes_a_round_entered_as_totals(db, api):
    add_player(db)
    round_id = add_quick_round(db, summary_putts=31)
    assert api.put(f"/rounds/{round_id}/totals", json=TOTALS).status_code == 200
    assert api.get(f"/players/{PLAYER}/stats").json()["scoring_avg_to_par"] == 3
    totals = api.get(f"/rounds/{round_id}/scorecard").json()["totals"]
    assert totals == {**TOTALS, "fairways_hit": None, "fairways_total": None}

    assert api.delete(f"/rounds/{round_id}").status_code == 200
    assert db.tables["rounds"] == []


def test_a_qualifier_entered_as_totals_keeps_the_score_only(db, api):
    round_id = add_quick_round(db, round_type="qualifier")
    api.put(f"/rounds/{round_id}/totals", json=TOTALS)
    totals = api.get(f"/rounds/{round_id}/scorecard").json()["totals"]
    assert totals["strokes"] == 74
    assert totals["putts"] is None and totals["gir_hit"] is None


def test_what_cannot_be_changed_as_totals(db, api):
    by_hole = add_round(db)
    tournament = add_quick_round(db, schedule_tournament_id=str(uuid4()))
    quick = add_quick_round(db)
    assert api.put(f"/rounds/{by_hole}/totals", json=TOTALS).status_code == 400
    assert api.put(f"/rounds/{tournament}/totals", json=TOTALS).status_code == 400
    assert api.get(f"/rounds/{tournament}/scorecard").json()["can_edit"] is False
    assert api.put(f"/rounds/{quick}/totals", json={**TOTALS, "gir_hit": 19}).status_code == 400
    assert api.put(f"/rounds/{uuid4()}/totals", json=TOTALS).status_code == 404

    sign_in(PLAYER)
    assert api.put(f"/rounds/{quick}/totals", json=TOTALS).status_code == 403
    assert api.get(f"/rounds/{quick}/scorecard").json()["can_edit"] is False


# --- Wolf picks ---------------------------------------------------------------

@pytest.fixture
def wolf(db):
    event, group = str(uuid4()), str(uuid4())
    players = [str(uuid4()) for _ in range(3)]
    db.add("event_teams", {"id": group, "event_id": event, "team_name": "Team 1"})
    db.add("event_team_members", *({"event_team_id": group, "player_id": p} for p in players))
    return event, group, players


def pick(api, wolf, wolf_player, partner, hole=1, event=None):
    return api.post(f"/events/{event or wolf[0]}/wolf-decision", json={
        "event_team_id": wolf[1], "hole_number": hole, "wolf_player_id": wolf_player, "partner_player_id": partner,
    })


def test_the_coach_records_picks_without_being_in_the_group(db, api, wolf):
    a, b, _ = wolf[2]
    assert pick(api, wolf, a, b).status_code == 200
    assert pick(api, wolf, a, None).status_code == 200  # changed to a lone wolf
    saved = api.get(f"/events/{wolf[0]}/wolf-decisions").json()
    assert [d["partner_player_id"] for d in saved] == [None]


def test_a_player_records_picks_for_their_own_group_only(db, api, wolf):
    a, b, _ = wolf[2]
    sign_in(b)
    assert pick(api, wolf, a, b).status_code == 200
    sign_in(str(uuid4()), "captain")
    assert pick(api, wolf, a, b).status_code == 403


def test_a_pick_has_to_make_sense(db, api, wolf):
    a, b, _ = wolf[2]
    assert pick(api, wolf, a, str(uuid4())).status_code == 400
    assert pick(api, wolf, a, a).status_code == 400
    assert pick(api, wolf, a, b, event=str(uuid4())).status_code == 404
