"""What each test score is worth, from a D3 team to the Tour.

Every score turns into level points that mean the same thing on every test, for
men and women: 40 makes a D3 team and 100 is the Tour average (PGA Tour for
men, LPGA for women).

program_tests.json holds the 61 tests, with the average score at each of the
LEVELS under "standards". Each test's "basis" says how solid they are:
  tour   the Tour score is published, the college scores are worked out from it
  calc   worked out from Tour, scratch and 5-handicap results for each shot
  est    a starting estimate
  round  from real college team averages (the Tour and D3 scores are estimates)
No one publishes these tests by college division. Replace the numbers as real
team results come in.
"""
import json
from pathlib import Path
from typing import Optional

LEVELS = [
    ("D3", "team", 40), ("D3", "lineup", 50), ("D2", "team", 60), ("D2", "lineup", 70),
    ("D1", "team", 80), ("D1", "lineup", 90), ("Tour", None, 100),
]
MAX_LEVEL_POINTS = 120  # one hot day says little about how far past the Tour someone is

CATALOG = json.loads((Path(__file__).parent / "program_tests.json").read_text(encoding="utf-8"))
TESTS = {t["slug"]: t for t in CATALOG["tests"]}


def tries_for_a_level(slug: str) -> int:
    """A level is the average of this many, because one try is partly luck."""
    return TESTS[slug]["tries"]


def standards(slug: str, team: Optional[str] = None) -> dict:
    """The targets to show: one team's, or both when the team isn't known."""
    found = TESTS[slug]["standards"]
    return {t: [
        {"level": level, "for": spot, "points": points, "score": score}
        for (level, spot, points), score in zip(LEVELS, scores)
    ] for t, scores in found.items() if team not in found or t == team}


def level_points(slug: str, team: Optional[str], score: float) -> Optional[int]:
    """Level points for a score, in between the two nearest standards. Outside
    them it keeps going at the same rate, from 0 to MAX_LEVEL_POINTS."""
    test = TESTS[slug]
    scores = test["standards"].get(team)
    if not scores:
        return None
    if test["lower_is_better"]:
        score, scores = -score, [-s for s in scores]
    i = next((i for i in range(1, len(scores) - 1) if score < scores[i]), len(scores) - 1)
    low, high = scores[i - 1], scores[i]
    points = LEVELS[i - 1][2] + (score - low) / (high - low) * (LEVELS[i][2] - LEVELS[i - 1][2])
    # Cut down, not rounded: 89.6 is not yet 90.
    return int(max(0, min(MAX_LEVEL_POINTS, points)) + 1e-6)


def level_name(points: Optional[int]) -> Optional[str]:
    if points is None:
        return None
    met = [(level, spot) for level, spot, needed in LEVELS if points >= needed]
    if not met:
        return "Not at D3 team level yet"
    level, spot = met[-1]
    return f"{level} {spot} level" if spot else "Tour level"


def rating(slug: str, team: Optional[str], score: float) -> dict:
    points = level_points(slug, team, score)
    return {"level_points": points, "level": level_name(points)}
