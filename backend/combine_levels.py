"""What each practice combine score is worth, from a D3 team to the Tour.

Every score turns into level points that mean the same thing on every combine,
for men and women: 40 makes a D3 team and 100 is the Tour average (PGA Tour for
men, LPGA for women). STANDARDS holds the average score at each of the LEVELS.

The Tour scores come from published Tour numbers. The college scores are
estimates: no one publishes them by division, so they are worked out from how
many strokes each level plays behind the Tour, using Tour, scratch and
5-handicap results for each skill. Replace them as real team results come in.
"""

from typing import Optional

LEVELS = [
    ("D3", "team", 40), ("D3", "lineup", 50), ("D2", "team", 60), ("D2", "lineup", 70),
    ("D1", "team", 80), ("D1", "lineup", 90), ("Tour", None, 100),
]
MAX_LEVEL_POINTS = 120  # one hot day says little about how far past the Tour someone is
TRIES_FOR_A_LEVEL = 5  # a level is the average of this many, because one try is partly luck

# Average score at each of LEVELS, in order.
STANDARDS = {
    "tour_level_driver": {
        "men": [12.3, 13.6, 15.0, 17.0, 18.7, 20.3, 22.8],
        "women": [13.1, 14.4, 15.9, 17.8, 19.0, 20.0, 22.6],
    },
    "three_six_nine_circle": {
        "men": [19.5, 19.7, 19.9, 20.1, 20.4, 20.8, 21.6],
        "women": [18.6, 19.0, 19.4, 19.7, 19.9, 20.2, 21.6],
    },
    "lag_putting": {
        "men": [56, 58, 59, 62, 63, 65, 70],
        "women": [51, 53, 55, 57, 59, 62, 70],
    },
    "pressure_ladder": {
        "men": [1.0, 1.1, 1.1, 1.2, 1.2, 1.3, 1.5],
        "women": [0.9, 1.0, 1.0, 1.1, 1.1, 1.2, 1.5],
    },
    "make_percentage_test": {
        "men": [23.0, 23.5, 23.8, 24.2, 24.7, 25.4, 26.7],
        "women": [21.4, 22.2, 22.9, 23.4, 23.8, 24.3, 26.7],
    },
    "ladder_distance_control": {
        "men": [9.0, 9.7, 10.3, 11.2, 11.9, 13.1, 16.0],
        "women": [6.7, 7.5, 8.3, 9.1, 9.7, 10.6, 13.7],
    },
    "up_and_down_gauntlet": {
        "men": [4.2, 4.5, 4.6, 4.9, 5.1, 5.4, 6.0],
        "women": [3.4, 3.7, 4.0, 4.3, 4.5, 4.7, 5.5],
    },
    "wedge_combine": {
        "men": [20, 21, 22, 24, 26, 28, 33],
        "women": [15, 17, 18, 20, 21, 23, 29],
    },
    "mid_iron_college_combine": {
        "men": [9.0, 9.7, 10.3, 11.2, 12.0, 13.2, 16.1],
        "women": [9.7, 10.8, 11.9, 13.1, 13.8, 15.0, 19.0],
    },
    "fairway_finder_challenge": {
        "men": [11.8, 12.4, 12.8, 13.4, 13.8, 14.5, 16.0],
        "women": [13.7, 14.2, 14.6, 15.0, 15.1, 15.4, 16.9],
    },
}

# Too few results to tell levels apart: a D3 team and a Tour player are half a
# completion apart. It shows its targets but earns no level points.
TARGETS_ONLY = {"pressure_ladder"}


def standards(slug: str, team: Optional[str] = None) -> Optional[dict]:
    """The targets to show: both teams', or only one team's. None if this
    combine has no standards yet."""
    found = STANDARDS.get(slug)
    if not found:
        return None
    return {t: [
        {"level": level, "for": spot, "points": points, "score": score}
        for (level, spot, points), score in zip(LEVELS, scores)
    ] for t, scores in found.items() if team not in found or t == team}


def level_points(slug: str, team: Optional[str], score: float) -> Optional[int]:
    """Level points for a score, in between the two nearest standards. Outside
    them it keeps going at the same rate, from 0 to MAX_LEVEL_POINTS."""
    scores = STANDARDS.get(slug, {}).get(team)
    if not scores or slug in TARGETS_ONLY:
        return None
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
