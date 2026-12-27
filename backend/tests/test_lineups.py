from uuid import UUID, uuid4

import pytest

LINEUP = str(UUID(int=500))
COURSE = str(UUID(int=2))


@pytest.fixture
def lineup(db, api):
    """Returns read(), with a lineup whose qualifier is September 5-6."""
    event = {
        "id": LINEUP, "team": "men", "name": "Fall Invite", "course_name": "Home", "course_par": 72,
        "qualifier_start": "2026-09-05", "qualifier_end": "2026-09-06", "qualifier_rounds": 1,
        "cut_line": 5, "coach_set": False,
    }
    db.add("lineup_events", event)
    db.add("holes", *({"id": str(uuid4()), "course_id": COURSE, "hole_number": n, "par": 4} for n in range(1, 19)))

    def read(**changes):
        event.update(changes)
        response = api.get(f"/lineups/{LINEUP}")
        assert response.status_code == 200, response.text
        return response.json()
    return read


def add_player(db, name, team="men", role="player"):
    player_id = str(uuid4())
    db.add("players", {"id": player_id, "full_name": name, "team": team, "role": role})
    return player_id


def add_card(db, player_id, holes=None, total=None, when="2026-09-05T14:00:00+00:00", **columns):
    """A signed qualifier card: a list of strokes per hole, or a typed-in total on a par 72."""
    round_id = str(uuid4())
    db.add("rounds", {
        "id": round_id, "player_id": player_id, "round_type": "qualifier", "started_at": when, "completed_at": when,
        "course_id": COURSE if holes else None, "summary_strokes": total, "summary_par": 72 if total else None, **columns,
    })
    db.add("hole_scores", *(
        {"id": str(uuid4()), "round_id": round_id, "strokes": s, "holes": {"hole_number": i + 1, "par": 4}} for i, s in enumerate(holes or [])
    ))


def names(rows):
    return [r["full_name"] for r in rows]


def test_best_eight_fill_the_spots_and_the_cut_line_moves(db, lineup):
    for i in range(10):
        add_card(db, add_player(db, f"Player {i}"), total=80 - i)
    add_card(db, add_player(db, "Other team", team="women"), total=60)
    add_card(db, add_player(db, "Coach", role="coach"), total=60)

    result = lineup(cut_line=6)
    assert names(result["entries"]) == [f"Player {i}" for i in range(9, 1, -1)]
    assert [e["category"] for e in result["entries"]] == (
        ["Starting Lineup"] * 5 + ["Individual"] + ["Below Cut Line"] * 2
    )
    assert [e["category"] for e in lineup(cut_line=8)["entries"]][5:] == ["Individual"] * 3
    assert names(result["qualifier"])[8:] == ["Player 1", "Player 0"]


def test_only_finished_qualifier_rounds_on_the_dates_count(db, lineup):
    for name, columns in {
        "First evening": {"when": "2026-09-05T04:00:00+00:00"},   # midnight in Massachusetts
        "Last evening": {"when": "2026-09-07T03:59:00+00:00"},    # 11:59 pm on the 6th
        "Too early": {"when": "2026-09-05T03:59:00+00:00"},
        "Too late": {"when": "2026-09-07T04:00:00+00:00"},
        "Unsigned": {"completed_at": None},
        "Practice": {"round_type": "individual", "is_qualifying": True},
    }.items():
        add_card(db, add_player(db, name), total=75, **columns)
    add_card(db, add_player(db, "Walked off"), holes=[4] * 12)

    result = lineup()
    assert sorted(names(result["entries"])) == ["First evening", "Last evening"]
    assert {r["rank"] for r in result["qualifier"] if r["to_par"] is None} == {None}


def test_rounds_add_up_and_missing_a_round_ranks_below(db, lineup):
    both, better, one = (add_player(db, n) for n in ("Both", "Better", "One round"))
    for player, totals in ((both, (76, 78, 60)), (better, (77, 75)), (one, (70,))):
        for day, total in enumerate(totals):
            add_card(db, player, total=total, when=f"2026-09-05T1{day}:00:00+00:00")

    result = lineup(qualifier_rounds=2)
    assert [(e["full_name"], e["qualifier_to_par"]) for e in result["entries"]] == [
        ("Better", 8), ("Both", 10), ("One round", -2),  # the third round (60) is extra and doesn't count
    ]


def test_ties_go_to_the_final_round_then_the_last_holes(db, lineup):
    a, b = add_player(db, "A"), add_player(db, "B")
    add_card(db, a, total=74, when="2026-09-05T12:00:00+00:00")
    add_card(db, a, total=76, when="2026-09-06T12:00:00+00:00")
    add_card(db, b, total=76, when="2026-09-05T12:00:00+00:00")
    add_card(db, b, total=74, when="2026-09-06T12:00:00+00:00")
    assert names(lineup(qualifier_rounds=2)["entries"]) == ["B", "A"]

    db.tables["rounds"].clear()
    add_card(db, a, holes=[4] * 17 + [5])
    add_card(db, b, holes=[5] + [4] * 17)
    result = lineup(qualifier_rounds=1)
    assert names(result["entries"]) == ["B", "A"]
    assert [p["tiebreak"] for p in result["qualifier"]] == ["scorecard", "scorecard"]


@pytest.mark.parametrize("cards", [
    ({"holes": [5] + [4] * 17}, {"holes": [5] + [4] * 17}),
    ({"holes": [5] + [4] * 17}, {"total": 73}),  # one has no holes to compare
])
def test_a_tie_the_scorecard_cannot_settle_is_left_to_the_coach(db, lineup, cards):
    for name, card in zip(("A", "B"), cards):
        add_card(db, add_player(db, name), **card)
    assert [p["tiebreak"] for p in lineup()["qualifier"]] == ["coach", "coach"]


def test_a_lineup_set_by_the_coach_ignores_new_scores(db, lineup):
    picked, best = add_player(db, "Picked"), add_player(db, "Best")
    add_card(db, best, total=65)
    db.add("lineup_entries", {
        "id": "entry", "slot": 1, "player_id": picked, "lineup_event_id": LINEUP,
        "players": {"id": picked, "full_name": "Picked"},
    })
    result = lineup(coach_set=True)
    assert names(result["entries"]) == ["Picked"]
    assert names(result["qualifier"]) == ["Best", "Picked"]


def test_players_cannot_change_a_lineup(db, api):
    import main
    main.app.dependency_overrides[main.get_current_player] = lambda: {"id": "p", "role": "player", "team": "men"}
    assert api.post("/lineups", json={"team": "men", "name": "X"}).status_code == 403
    assert api.patch(f"/lineups/{LINEUP}", json={"cut_line": 8}).status_code == 403
    assert api.put(f"/lineups/{LINEUP}/players", json={"player_ids": []}).status_code == 403
    assert api.post(f"/lineups/{LINEUP}/follow-qualifier").status_code == 403


@pytest.mark.parametrize("cut_line", [4, 9])
def test_cut_line_stays_between_five_and_eight(api, cut_line):
    assert api.patch(f"/lineups/{LINEUP}", json={"cut_line": cut_line}).status_code == 422
