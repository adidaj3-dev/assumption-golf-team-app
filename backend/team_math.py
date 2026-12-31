"""The arithmetic behind the assistant coach. No database, no AI: numbers in,
numbers out, so every figure the coach sees can be checked by hand.

All scores are strokes over or under par for 18 holes.

A team counts its best 4 of 5 scores. A steady 75 and a wild 75 are not worth
the same there, so each player is treated as a bell curve (average and spread),
and the expected team score is

    the five averages added up  -  the average of whichever score is worst

which is worked out exactly rather than by rolling dice, so the same players
always give the same answer."""
import math
from statistics import mean, stdev
from typing import NamedTuple, Optional

LINEUP = 5
MIN_ROUNDS = 3          # fewer than this says little about a player
USUAL_SPREAD = 3.5      # strokes. Only used until the team has rounds of its own
SPREAD_WEIGHT = 4       # a player's own spread counts for more as their rounds pass this


class Golfer(NamedTuple):
    name: str
    average: float
    spread: float


def spread_of(rounds: list, usual: float) -> float:
    """How much a player's scores move around. Pulled toward the team's usual
    spread when there are few rounds, since two lucky 74s don't make a machine."""
    if len(rounds) < 2:
        return usual
    own = stdev(rounds) ** 2
    extra = len(rounds) - 1
    return math.sqrt((extra * own + SPREAD_WEIGHT * usual ** 2) / (extra + SPREAD_WEIGHT))


def usual_spread(everyone: list) -> float:
    """The typical spread across players, each given as a list of rounds."""
    squares = [(len(r) - 1, stdev(r) ** 2) for r in everyone if len(r) >= 2]
    counted = sum(n for n, _ in squares)
    return math.sqrt(sum(n * v for n, v in squares) / counted) if counted >= 5 else USUAL_SPREAD


def expected_worst(golfers: list) -> float:
    """The average of the highest score among these golfers."""
    low = min(g.average - 6 * g.spread for g in golfers)
    high = max(g.average + 6 * g.spread for g in golfers)
    steps = 400
    width = (high - low) / steps
    below = 0.0
    for i in range(steps):
        x = low + (i + 0.5) * width
        chance = 1.0
        for g in golfers:
            chance *= 0.5 * (1 + math.erf((x - g.average) / (g.spread * math.sqrt(2))))
        below += chance * width
    return high - below


def lineup(golfers: list) -> list:
    return sorted(golfers, key=lambda g: g.average)[:LINEUP]


def team_score(golfers: list) -> Optional[float]:
    """Expected team score to par for one round. None without a full five."""
    five = lineup(golfers)
    if len(five) < LINEUP:
        return None
    return sum(g.average for g in five) - expected_worst(five)


def strokes_saved(golfers: list, newcomer: Golfer) -> Optional[float]:
    """How many strokes a round the team drops when this player joins. Zero for
    someone who wouldn't make the five."""
    before = team_score(golfers)
    if before is None:
        return None
    return max(0.0, before - team_score([*golfers, newcomer]))


def average_needed(golfers: list, saving: float, spread: float) -> Optional[float]:
    """The highest average that still saves the team this many strokes."""
    if team_score(golfers) is None:
        return None
    low, high = -20.0, lineup(golfers)[-1].average
    if strokes_saved(golfers, Golfer("", low, spread)) < saving:
        return None
    for _ in range(30):
        middle = (low + high) / 2
        if strokes_saved(golfers, Golfer("", middle, spread)) >= saving:
            low = middle
        else:
            high = middle
    return low


def fill(golfers: list, stand_in: float, spread: float) -> tuple[list, int]:
    """A full five, with stand-ins for places nobody has yet, and how many."""
    empty = max(0, LINEUP - len(golfers))
    return [*golfers, *(Golfer("Open spot", stand_in, spread) for _ in range(empty))], empty


def trend(rounds: list) -> Optional[float]:
    """The last 4 rounds against the ones before. Negative is improving. Rounds
    are oldest first."""
    if len(rounds) < 8:
        return None
    return mean(rounds[-4:]) - mean(rounds[:-4])


def is_real_trend(rounds: list, spread: float) -> bool:
    """Whether a trend is bigger than ordinary round to round luck."""
    change = trend(rounds)
    if change is None:
        return False
    return abs(change) > 1.5 * spread * math.sqrt(1 / 4 + 1 / (len(rounds) - 4))
