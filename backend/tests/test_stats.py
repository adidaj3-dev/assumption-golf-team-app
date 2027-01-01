from uuid import UUID, uuid4

import pytest

import combine_levels
import main

PLAYER = str(UUID(int=1))
COURSE = str(UUID(int=2))


def add_player(db, player_id=PLAYER, name="Player One", team="men"):
    db.add("players", {"id": player_id, "full_name": name, "role": "player", "team": team})


def add_course(db, course_id=COURSE):
    db.add("holes", *({"id": str(uuid4()), "course_id": course_id, "hole_number": n, "par": 4} for n in range(1, 19)))


def add_round(db, player_id=PLAYER, course_id=COURSE, number=0, holes=18, strokes=5,
              gir=None, putts=None, completed=True, **columns):
    """A hole-by-hole round on par 4s. gir and putts are one value for every
    hole, or a list with one value per hole; None means not recorded."""
    round_id = str(uuid4())
    when = f"2026-{1 + number // 28 % 12:02}-{1 + number % 28:02}T12:00:00+00:00"
    db.add("rounds", {
        "id": round_id, "player_id": player_id, "course_id": course_id, "round_type": "team",
        "started_at": when, "completed_at": when if completed else None, "is_qualifying": False,
        "lineup_entry_id": None, "event_id": None, "event_team_id": None, "marked_by": None,
        "courses": {"name": "Home"}, "players": {"full_name": "Player One", "team": "men"},
        "summary_strokes": None, "summary_par": None, "summary_putts": None, "summary_course_name": None,
        "summary_gir_hit": None, "summary_gir_total": None,
        "summary_fairways_hit": None, "summary_fairways_total": None, **columns,
    })
    db.add("hole_scores", *({
        "id": str(uuid4()), "round_id": round_id, "strokes": strokes, "fairway_hit": None,
        "gir": gir[i] if isinstance(gir, list) else gir,
        "putts": putts[i] if isinstance(putts, list) else putts,
        "holes": {"hole_number": i + 1, "par": 4},
    } for i in range(holes)))
    return round_id


def add_quick_round(db, **columns):
    return add_round(db, holes=0, course_id=None, summary_strokes=76, summary_par=72, **columns)


@pytest.fixture(params=["player", "team"])
def get_stats(request, db, api):
    """One player's stats, read from the player page and from the coach's Team tab."""
    add_player(db)

    def read():
        if request.param == "player":
            return api.get(f"/players/{PLAYER}/stats").json()
        return api.get("/coach/team-stats").json()[0]
    return read


# --- Only holes and rounds with the stat recorded count ---------------------

def test_qualifier_without_stats_leaves_gir_and_putts_alone(db, get_stats):
    add_round(db, number=1, gir=[True] * 9 + [False] * 9, putts=2)
    add_round(db, number=2, round_type="qualifier", strokes=4)

    stats = get_stats()
    assert stats["gir_pct"] == 50.0
    assert stats["putts_per_round"] == 36
    # Scores still count from both rounds: +18 and even par.
    assert stats["rounds_played"] == 2
    assert stats["scoring_avg_to_par"] == 9
    assert stats["qualifying_avg_to_par"] == 0


def test_quick_round_without_putts_is_not_counted_as_zero_putts(db, get_stats):
    add_quick_round(db, number=1, summary_putts=30, summary_gir_hit=9, summary_gir_total=18)
    add_quick_round(db, number=2)

    stats = get_stats()
    assert stats["putts_per_round"] == 30
    assert stats["gir_pct"] == 50.0
    assert stats["rounds_played"] == 2
    assert stats["scoring_avg_to_par"] == 4


def test_blank_holes_inside_a_round_do_not_count_as_missed_greens(db, get_stats):
    add_round(db, gir=[True, False] + [None] * 16, putts=2)
    assert get_stats()["gir_pct"] == 50.0


def test_missed_greens_and_zero_putts_still_count(db, get_stats):
    add_round(db, number=1, gir=False, putts=2)
    add_round(db, number=2, gir=False, putts=0)
    stats = get_stats()
    assert stats["gir_pct"] == 0
    assert stats["putts_per_round"] == 18


def test_no_stats_recorded_shows_blank_not_zero(db, get_stats):
    add_round(db, round_type="qualifier")
    stats = get_stats()
    assert stats["gir_pct"] is None
    assert stats["putts_per_round"] is None


def test_round_summary_counts_only_recorded_holes(db, api):
    round_id = add_round(db, gir=[True, False] + [None] * 16, putts=[2, 1] + [None] * 16)
    summary = api.get(f"/rounds/{round_id}/summary").json()
    assert (summary["gir_count"], summary["gir_total"], summary["gir_pct"]) == (1, 2, 50.0)
    assert summary["putts"] == 3
    assert summary["holes_played"] == 18


def test_round_summary_without_stats_is_blank(db, api):
    round_id = add_round(db, round_type="qualifier")
    summary = api.get(f"/rounds/{round_id}/summary").json()
    assert summary["gir_total"] == 0
    assert summary["gir_pct"] is None
    assert summary["putts"] is None


# --- More rows than Supabase returns in one request -------------------------

@pytest.fixture
def full_season(db):
    """20 players with 12 full rounds each: 4,320 holes. Player n is always
    n over par on the season, with n greens hit per round."""
    add_course(db)
    players = {}
    for n in range(1, 21):
        pid = str(UUID(int=100 + n))
        add_player(db, pid, f"Player {n:02}")
        players[pid] = n
        for i in range(12):
            round_id = add_round(
                db, pid, number=i, strokes=4, putts=2,
                gir=[hole < min(n, 18) for hole in range(18)],
            )
            first_hole = next(s for s in db.tables["hole_scores"] if s["round_id"] == round_id)
            first_hole["strokes"] += n
    return players


def test_team_stats_cover_the_full_season(full_season, api):
    rows = api.get("/coach/team-stats").json()
    assert len(rows) == 20
    for row in rows:
        n = full_season[row["player_id"]]
        assert row["rounds_played"] == 12
        assert row["scoring_avg_to_par"] == n
        assert row["gir_pct"] == round(100 * min(n, 18) / 18, 1)
        assert row["putts_per_round"] == 36


@pytest.mark.parametrize("url", [
    "/standings?team=men",
    "/round-leaderboard?team=men&round_type=individual",
])
def test_standings_cover_the_full_season(full_season, api, url):
    rows = api.get(url).json()
    assert {r["player_id"]: r["scoring_avg_to_par"] for r in rows} == full_season
    assert [r["rank"] for r in rows] == list(range(1, 21))


def test_one_player_with_many_rounds(db, api):
    add_course(db)
    add_player(db)
    for i in range(300):
        add_round(db, number=i, gir=True, putts=2)

    stats = api.get(f"/players/{PLAYER}/stats").json()
    assert stats["rounds_played"] == 300
    assert stats["scoring_avg_to_par"] == 18
    history = api.get(f"/players/{PLAYER}/rounds").json()
    assert len(history) == 300
    assert all(r["holes_played"] == 18 and r["counts_for_standings"] for r in history)


def test_more_than_a_thousand_rounds(db, api):
    add_player(db)
    for i in range(1200):
        add_quick_round(db, number=i, summary_putts=30)
    assert api.get("/coach/team-stats").json()[0]["rounds_played"] == 1200


def test_standings_with_many_courses(db, api):
    """Rounds only count if the course's hole count is known, so a cut-off
    hole list would drop rounds."""
    add_player(db)
    for i in range(70):
        course_id = str(UUID(int=1000 + i))
        add_course(db, course_id)
        add_round(db, course_id=course_id, number=i, strokes=4 + i % 2)
    assert api.get("/standings?team=men").json()[0]["scoring_avg_to_par"] == 9


def test_live_rounds_cover_every_open_round(db, api):
    for i in range(70):
        add_round(db, number=i, completed=False)
    assert [r["holes_played"] for r in api.get("/coach/live-rounds").json()] == [18] * 70


def test_combine_standings_cover_every_session(db, api):
    add_player(db)
    db.add("combine_sessions", *({
        "id": str(uuid4()), "player_id": PLAYER, "combine_type": "tour_level_driver",
        "total_points": 30 if i < 750 else 0, "completed_at": "2026-10-01T12:00:00+00:00",
    } for i in range(1500)))
    assert api.get("/combine-standings?team=men").json()[0]["combine_score_pct"] == 50
    summary = api.get(f"/players/{PLAYER}/combines/summary").json()
    assert next(c for c in summary if c["slug"] == "tour_level_driver")["attempts_count"] == 1500


def test_combine_targets_are_reachable():
    for slug, combine in main.COMBINE_DEFINITIONS.items():
        shots = combine.get("attempts") or len(combine["groups"])
        assert combine["max_points"] == shots * max(r["points"] for r in combine["results"]), slug
        assert all(float(b["range"].split("-")[1]) <= combine["max_points"] for b in combine["benchmarks"]), slug
        labels = combine.get("attempt_labels")
        assert not labels or len(labels) == shots, slug
        assert combine["benchmarks"] or slug in combine_levels.STANDARDS, slug


def test_combine_standards_rise_level_by_level():
    for slug, teams in combine_levels.STANDARDS.items():
        for team, scores in teams.items():
            assert len(scores) == len(combine_levels.LEVELS), (slug, team)
            assert scores[-1] <= main.COMBINE_DEFINITIONS[slug]["max_points"], (slug, team)
            assert scores == sorted(scores), (slug, team)
            if slug not in combine_levels.TARGETS_ONLY:
                assert len(set(scores)) == len(scores), (slug, team)
                points = [combine_levels.level_points(slug, team, s) for s in scores]
                assert points == [needed for _, _, needed in combine_levels.LEVELS], (slug, team)


@pytest.mark.parametrize("team, score, points, level", [
    ("men", 0, 0, "Not at D3 team level yet"),
    ("men", 23, 65, "D2 team level"),
    ("women", 23, 90, "D1 lineup level"),
    ("men", 27.9, 89, "D1 team level"),
    ("men", 90, 120, "Tour level"),
    (None, 23, None, None),
])
def test_level_points(team, score, points, level):
    assert combine_levels.rating("wedge_combine", team, score) == {"level_points": points, "level": level}


def test_a_logged_combine_is_rated_for_the_player_it_is_for(db, api):
    add_player(db, team="women")
    shots = ["inside5"] * 7 + ["inside20"] * 2 + ["outside20"] * 21
    body = {"attempts": shots, "player_id": PLAYER}
    done = api.post("/combines/wedge_combine/submit", json=body).json()
    assert (done["total_points"], done["level_points"], done["level"]) == (23, 90, "D1 lineup level")
    assert list(done["standards"]) == ["women"]
    ladder = api.post("/combines/pressure_ladder/submit", json={**body, "attempts": ["make"] * 10}).json()
    assert ladder["level_points"] is None and ladder["standards"]["women"][-1]["score"] == 1.5


def test_level_is_the_average_of_the_last_five_tries(db, api):
    add_player(db)
    for day, points in enumerate([90, 90, 22, 24, 26, 28, 20], start=1):  # logged out of order on purpose
        db.add("combine_sessions", {
            "id": str(UUID(int=99 - day)), "player_id": PLAYER, "combine_type": "wedge_combine",
            "attempts": ["miss"] * 30, "total_points": points, "completed_at": f"2026-10-0{day}T12:00:00+00:00",
        })
    summary = api.get(f"/players/{PLAYER}/combines/summary").json()
    wedge = next(c for c in summary if c["slug"] == "wedge_combine")
    assert (wedge["recent_count"], wedge["level_points"], wedge["level"]) == (5, 70, "D2 lineup level")
    assert list(wedge["standards"]) == ["men"]


def test_speed_ladder_from_when_it_was_5_drives_keeps_its_percentage(db, api):
    add_player(db)
    for drives in (5, 15):
        db.add("combine_sessions", {
            "id": str(uuid4()), "player_id": PLAYER, "combine_type": "speed_accuracy_ladder",
            "attempts": ["near"] * drives, "total_points": drives, "completed_at": "2026-10-01T12:00:00+00:00",
        })
    assert api.get("/combine-standings?team=men").json()[0]["combine_score_pct"] == 50
    summary = api.get(f"/players/{PLAYER}/combines/summary").json()
    ladder = next(c for c in summary if c["slug"] == "speed_accuracy_ladder")
    assert (ladder["average"], ladder["best"], ladder["max_points"]) == (15, 15, 30)


def test_drill_board_covers_every_result(db, api):
    drill_id = str(uuid4())
    add_player(db)
    db.add("drills", {"id": drill_id, "published": True, "higher_is_better": True, "title": "Drill"})
    db.add("drill_results", *({
        "id": str(uuid4()), "drill_id": drill_id, "player_id": PLAYER, "value": 1, "notes": None,
        "created_at": "2026-10-01T12:00:00+00:00",
    } for _ in range(1500)))
    assert api.get(f"/drills/{drill_id}").json()["team_board"][0]["attempts"] == 1500
