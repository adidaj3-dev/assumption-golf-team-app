"""Rules behind the season calendar and team event results. No database needed."""
import os
import sys
from datetime import datetime
from pathlib import Path

import pytest

os.environ["SUPABASE_URL"] = "http://supabase.test"
os.environ["SUPABASE_SERVICE_KEY"] = "test.test.test"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import main  # noqa: E402

FALL = {"id": "fall", "start_date": "2026-09-01", "end_date": "2026-10-31"}
SPRING = {"id": "spring", "start_date": "2027-03-01", "end_date": "2027-05-31"}


@pytest.mark.parametrize("today, expected", [
    ("2026-08-01", "fall"),    # before the year starts
    ("2026-10-31", "fall"),    # last day still counts
    ("2026-12-27", "spring"),  # between seasons: the next one
    ("2027-07-01", "spring"),  # after the last one: the most recent
])
def test_current_season(monkeypatch, today, expected):
    class FixedClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls.fromisoformat(f"{today}T12:00:00").replace(tzinfo=tz)

    monkeypatch.setattr(main, "datetime", FixedClock)
    assert main._current_season_id([SPRING, FALL]) == expected


def summary(monkeypatch, fmt, rows):
    monkeypatch.setattr(main, "_compute_event_leaderboard", lambda event: {"leaderboard": rows})
    return main._event_result_summary({"id": "e", "format_type": fmt, "course_id": "c"})


def test_result_names_the_winner(monkeypatch):
    rows = [{"player_name": "Ann", "score_to_par": -2}, {"player_name": "Bob", "score_to_par": 0}]
    assert summary(monkeypatch, "stroke_individual", rows) == "Ann wins at -2"


def test_result_names_everyone_tied(monkeypatch):
    rows = [{"team_name": n, "team_score_to_par": 0} for n in ("Blue", "White", "Gray")]
    assert summary(monkeypatch, "best_ball", rows) == "Blue, White and Gray tied at even par"


def test_no_winner_before_anyone_scores(monkeypatch):
    assert summary(monkeypatch, "skins", [{"player_name": "Ann", "skins": 0}]) is None
    assert summary(monkeypatch, "scramble_2", [{"team_name": "Blue", "team_score_to_par": None}]) is None
