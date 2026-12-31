"""The arithmetic, checked against answers worked out another way."""
import random

import pytest

import team_math as tm

FIVE = [tm.Golfer(n, a, 3.0) for n, a in (("a", 1), ("b", 3), ("c", 4), ("d", 6), ("e", 9))]


def by_dice(golfers, rounds=60_000):
    dice = random.Random(1)
    total = 0
    for _ in range(rounds):
        total += sum(sorted(dice.gauss(g.average, g.spread) for g in golfers)[:4])
    return total / rounds


def test_team_score_matches_playing_it_out():
    assert tm.team_score(FIVE) == pytest.approx(by_dice(FIVE), abs=0.1)
    uneven = [g._replace(spread=s) for g, s in zip(FIVE, (1, 2, 6, 3, 5))]
    assert tm.team_score(uneven) == pytest.approx(by_dice(uneven), abs=0.1)


def test_with_no_luck_involved_it_is_the_best_four_added_up():
    assert tm.team_score([g._replace(spread=0.01) for g in FIVE]) == pytest.approx(1 + 3 + 4 + 6, abs=0.05)


def test_a_newcomer_only_helps_by_making_the_five():
    assert tm.strokes_saved(FIVE, tm.Golfer("x", 12, 3)) == 0
    small, big = (tm.strokes_saved(FIVE, tm.Golfer("x", a, 3)) for a in (7, 0))
    assert 0 < small < big


def test_average_needed_gives_back_the_saving_asked_for():
    for saving in (1, 2, 3):
        average = tm.average_needed(FIVE, saving, 3)
        assert tm.strokes_saved(FIVE, tm.Golfer("x", average, 3)) == pytest.approx(saving, abs=0.01)


def test_no_lineup_without_five():
    assert tm.team_score(FIVE[:4]) is None
    assert tm.strokes_saved(FIVE[:4], FIVE[4]) is None
    full, empty = tm.fill(FIVE[:3], 9, 3)
    assert (len(full), empty) == (5, 2)


def test_two_matching_rounds_do_not_make_someone_steady():
    assert tm.spread_of([4, 4], 3.5) > 3
    assert tm.spread_of([4] * 40, 3.5) < 1.2


def test_ordinary_ups_and_downs_are_not_called_a_trend():
    assert not tm.is_real_trend([3, 5, 4, 6, 2, 4, 5, 3], 3.5)
    assert tm.is_real_trend([10, 9, 11, 10, 2, 3, 2, 3], 3.5)
    assert tm.trend([1, 2, 3]) is None
