"""Tournament scores filled in from recaps. All names here are made up."""
from datetime import datetime
from uuid import UUID

import pytest

import main
import roster_site
import tournament_scores

T = str(UUID(int=900))
RECAP = f"{roster_site.SITE}/news/2026/10/20/mens-golf-finishes.aspx"

PAGE = """<script>var x = "Nobody Real (+1 | 73)";</script>
<p>SOMEWHERE &ndash; Pat Sample (+4) led the way.</p>
<p>Finished T-4th/7 (+53)</p><ul>
<li>T-6<sup>th</sup>&nbsp;- Pat <b>Sample</b> (+7 | 73/69/78)</li><li>16th &ndash;Mitchell Example (+17 | 75/78/77)</li>
<li>32nd &ndash; Quinn Quill (+15 | 81/DNF/76)</li><li>39th - Sub Player (+11 | SUB/82/SUB)</li>
<li>40th - Typo Person (+30 | 75/75/75)</li><li>41st - Not Inapp (E | 71/71/71)</li></ul>"""


def test_reads_a_recap():
    recap = roster_site.parse_recap(PAGE)
    assert recap["par"] == 71
    assert recap["finish"] == {"finish_position": 4, "finish_tied": True, "field_size": 7, "team_to_par": 53}
    assert {p["name"]: p["rounds"] for p in recap["players"]} == {
        "Pat Sample": [73, 69, 78], "Mitchell Example": [75, 78, 77], "Quinn Quill": [81, None, 76],
        "Sub Player": [None, 82, None], "Typo Person": [75, 75, 75], "Not Inapp": [71, 71, 71],
    }
    assert [p["name"] for p in recap["players"] if not p["adds_up"]] == ["Typo Person"]


def test_one_round_and_other_dashes():
    recap = roster_site.parse_recap("9th - Pat Sample (\u22121 | 69)<br>10th - Bo Example (+19 |88/ 71)<br>T-2nd \u2013 Al Quill (E | 70)")
    assert [(p["name"], p["to_par"], p["rounds"]) for p in recap["players"]] == [
        ("Pat Sample", -1, [69]), ("Bo Example", 19, [88, 71]), ("Al Quill", 0, [70]),
    ]
    assert recap["par"] == 70


def test_no_par_when_the_lines_disagree():
    assert roster_site.parse_recap("1st - A B (+1 | 71)<br>2nd - C D (+1 | 73)")["par"] is None
    assert roster_site.parse_recap("<p>Nothing here</p>") == {"par": None, "players": [], "finish": None}


def test_reads_the_schedule_and_only_links_to_scoreboard():
    entry = roster_site.parse_schedule(
        '<li class="sidearm-schedule-game x"><a aria-label="Results for Fall Invite on October 19, 2026 at " '
        'href="https://scoreboard.clippd.com/tournaments/1/scoring/team">Results</a>'
        '<li class="sidearm-schedule-game-links-recap"><a href="/news/2026/10/20/x.aspx">Recap</a>'
    )
    assert [(str(e["date"]), e["recap_url"], e["results_url"]) for e in entry] == [
        ("2026-10-19", f"{roster_site.SITE}/news/2026/10/20/x.aspx", "https://scoreboard.clippd.com/tournaments/1/scoring/team"),
    ]
    with pytest.raises(ValueError):
        roster_site.fetch_recap("https://scoreboard.clippd.com/tournaments/1/scoring/team")


@pytest.fixture
def world(db, monkeypatch):
    """A finished tournament with its recap up, checked on October 21."""
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls.fromisoformat("2026-10-21T12:00:00+00:00").astimezone(tz)
    monkeypatch.setattr(tournament_scores, "datetime", Clock)
    monkeypatch.setattr(roster_site, "_download", lambda url: PAGE if "/news/" in url else "")
    db.add("players", *(
        {"id": str(UUID(int=i)), "full_name": n, "team": t, "role": "player"}
        for i, (n, t) in enumerate([("Pat Sample", "men"), ("Mitch Example", "men"), ("Quinn Q", "women"),
                                    ("Sub Player", "men"), ("Typo Person", "men"), ("Bench Warmer", "men")], 1)
    ))
    tournament = {
        "id": T, "team": "men", "name": "Fall Invite", "course_name": "Hills", "course_par": None,
        "start_date": "2026-10-19", "end_date": "2026-10-20", "status": "scheduled", "recap_url": RECAP,
        "results_url": "https://example.com", "finish_position": None, "finish_tied": False, "field_size": None,
        "team_to_par": None, "scores_checked_at": None, "scores_note": None, "scores_by_coach": False,
    }
    db.add("schedule_tournaments", tournament)
    db.add("rounds")
    return tournament


def saved(db):
    names = {p["id"]: p["full_name"] for p in db.tables["players"]}
    return sorted((names[r["player_id"]], r["tournament_round"], r["summary_strokes"])
                  for r in db.tables["rounds"] if r.get("schedule_tournament_id"))


def pid(i):
    return str(UUID(int=i))


def test_fills_in_players_stats_and_result(db, api, world):
    tournament_scores.check_tournaments()
    assert saved(db) == [
        ("Mitch Example", 1, 75), ("Mitch Example", 2, 78), ("Mitch Example", 3, 77),
        ("Pat Sample", 1, 73), ("Pat Sample", 2, 69), ("Pat Sample", 3, 78),
        ("Quinn Q", 1, 81), ("Quinn Q", 3, 76), ("Sub Player", 2, 82),
    ]
    assert (world["course_par"], world["finish_position"], world["team_to_par"]) == (71, 4, 53)
    for expected in ("Not Inapp isn't in the app", "Typo Person's rounds don't add up", "Quinn Q is on the women's team"):
        assert expected in world["scores_note"]

    rows = api.get(f"/schedule/tournaments/{T}").json()["player_scores"]
    assert [(r["player_name"], r["rounds"], r["to_par"]) for r in rows] == [
        ("Pat Sample", [73, 69, 78], 7), ("Mitch Example", [75, 78, 77], 17),
        ("Quinn Q", [81, None, 76], 15), ("Sub Player", [None, 82], 11),
    ]
    stats = api.get(f"/players/{pid(1)}/stats").json()
    assert stats["rounds_played"] == 3
    assert stats["tournament_avg_to_par"] == stats["scoring_avg_to_par"] == stats["qualifying_avg_to_par"] == 2.33
    assert stats["last_round"]["total_to_par"] == 7


def test_checking_again_or_after_the_coach_changes_nothing(db, api, world):
    tournament_scores.check_tournaments()
    first = saved(db)
    tournament_scores.check_tournaments()
    assert saved(db) == first

    body = {"course_par": 71, "players": [{"player_id": pid(1), "rounds": [73, 70, None]}]}
    assert api.put(f"/schedule/tournaments/{T}/scores", json=body).status_code == 200
    assert saved(db) == [("Pat Sample", 1, 73), ("Pat Sample", 2, 70)]
    assert world["scores_note"] is None
    api.put(f"/schedule/tournaments/{T}/scores", json={"course_par": 71, "players": []})
    tournament_scores.check_tournaments()
    assert saved(db) == []


def test_a_round_already_typed_in_is_not_counted_twice(db, world):
    def typed(i, strokes, when="2026-10-21T01:00:00+00:00"):
        db.add("rounds", {"id": f"typed-{i}-{strokes}", "player_id": pid(i), "round_type": "tournament", "completed_at": when,
                          "schedule_tournament_id": None, "summary_strokes": strokes, "summary_par": 71})
    typed(1, 69)
    typed(2, 99)
    typed(4, 82, when="2026-09-01T01:00:00+00:00")  # another tournament
    tournament_scores.check_tournaments()
    rounds = db.tables["rounds"]
    assert len([r for r in rounds if r["player_id"] == pid(1)]) == 3
    assert len([r for r in rounds if r["player_id"] == pid(4)]) == 2
    assert "Mitch Example also has a 99" in world["scores_note"]


def test_waits_for_the_final_recap(db, world):
    world.update(recap_url=f"{roster_site.SITE}/news/2026/10/19/day-one.aspx")
    tournament_scores.check_tournaments()
    assert saved(db) == []


def test_finds_the_links_on_the_schools_schedule(db, world, monkeypatch):
    world.update(recap_url=None, results_url=None)
    board = "https://scoreboard.clippd.com/tournaments/1/scoring/team"
    entries = [
        {"date": datetime(2026, 10, 19).date(), "recap_url": f"{roster_site.SITE}/news/2026/10/19/one.aspx", "results_url": board},
        {"date": datetime(2026, 10, 20).date(), "recap_url": RECAP, "results_url": board},
    ]
    monkeypatch.setattr(roster_site, "fetch_schedule", lambda team: entries)
    tournament_scores.check_tournaments()
    assert (world["recap_url"], world["results_url"], len(saved(db))) == (RECAP, board, 9)


def test_one_unreachable_page_is_tried_again_later(db, world, monkeypatch):
    def down(url):
        raise OSError("down")
    monkeypatch.setattr(roster_site, "_download", down)
    tournament_scores.check_tournaments()
    assert saved(db) == [] and world["scores_checked_at"] is None


def test_review_sheet(db, api, world):
    sheet = api.get(f"/schedule/tournaments/{T}/scores", params={"from_recap": True}).json()
    assert saved(db) == []  # reading the recap saves nothing
    assert sheet["course_par"] == 71 and len(sheet["notes"]) == 3
    assert {p["name"]: p["rounds"] for p in sheet["players"]}["Quinn Q"] == [81, None, 76]
    tournament_scores.check_tournaments()
    sheet = api.get(f"/schedule/tournaments/{T}/scores").json()
    assert {p["name"]: p["rounds"] for p in sheet["players"]} == {
        "Pat Sample": [73, 69, 78], "Mitch Example": [75, 78, 77], "Quinn Q": [81, None, 76],
        "Sub Player": [None, 82], "Typo Person": [], "Bench Warmer": [],
    }


def test_only_the_coach_can_see_or_save_the_sheet(db, api, world):
    main.app.dependency_overrides[main.get_current_player] = lambda: {"id": pid(1), "role": "captain", "team": "men"}
    assert api.get(f"/schedule/tournaments/{T}/scores").status_code == 403
    assert api.put(f"/schedule/tournaments/{T}/scores", json={"course_par": 71, "players": []}).status_code == 403


def test_a_lineup_for_the_tournament_shows_the_same_scores(db, api, world):
    db.add("lineup_events", {
        "id": T, "team": "men", "name": "Fall Invite", "course_name": "Hills", "course_par": 71, "cut_line": 5,
        "coach_set": True, "qualifier_start": None, "qualifier_end": None, "qualifier_rounds": 1, "schedule_tournament_id": T,
    })
    for slot, i in enumerate((1, 6), 1):
        db.add("lineup_entries", {"id": pid(100 + i), "slot": slot, "player_id": pid(i), "lineup_event_id": T,
                                  "players": {"id": pid(i), "full_name": f"P{i}"}})
    tournament_scores.check_tournaments()
    entries = api.get(f"/lineups/{T}").json()["entries"]
    assert [[r["strokes"] for r in e["rounds"]] for e in entries] == [[73, 69, 78], []]
    path = f"/lineups/{T}/entries/{{}}/rounds"
    assert api.post(path.format(pid(101)), json={"strokes": 70}).status_code == 400  # all three are in
    assert api.post(path.format(pid(106)), json={"strokes": 80}).status_code == 200
    assert ("Bench Warmer", 1, 80) in saved(db)
