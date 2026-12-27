"""Checks every drill in the library is complete and would be accepted by the
API. Needs no project, keys or network."""
import os
import re
import sys
from pathlib import Path

os.environ["SUPABASE_URL"] = "http://supabase.test"
os.environ["SUPABASE_SERVICE_KEY"] = "test.test.test"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import main  # noqa: E402
from drill_seed import DRILLS  # noqa: E402


def test_every_drill_names_a_problem_a_goal_and_a_video():
    for drill in DRILLS:
        assert drill["problem"] and drill["goal"], drill["title"]
        assert re.fullmatch(r"https://www\.youtube\.com/watch\?v=[\w-]{11}(&t=\d+s)?", drill["video_url"]), drill["title"]


def test_the_api_accepts_every_drill_without_dropping_a_field():
    for drill in DRILLS:
        saved = main._clean_drill(main.DrillIn(**drill).model_dump())
        assert {k: saved[k] for k in drill} == drill, drill["title"]


def test_every_section_has_drills_and_titles_are_unique():
    assert {d["category"] for d in DRILLS} == set(main.DRILL_CATEGORIES)
    titles = [d["title"].lower() for d in DRILLS]
    assert len(titles) == len(set(titles))


def test_a_scored_test_always_has_something_to_log():
    for drill in DRILLS:
        if drill["is_test"]:
            assert drill["metric_label"], drill["title"]
