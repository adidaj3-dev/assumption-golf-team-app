"""Backup course source: it answers when the main one can't, and only cards that add up get in."""
import pytest
from fastapi import HTTPException

import main
import open_golf

PARS = [4, 5, 3, 5, 3, 4, 4, 4, 4, 5, 3, 4, 4, 4, 3, 4, 4, 5]


def _hole(n, **yards):
    return {"number": n, "par": PARS[n - 1], "handicap_index": n, "yardages": yards or {"black": 400, "green": 300}}


def _tee(name, gender, yards, **extra):
    return {"tee_key": f"{name.lower()}-{gender.lower()}", "tee_name": name, "tee_color": name.lower(), "gender": gender,
            "course_rating": 72.7, "slope": 135, "par": 72, "yardage": yards, **extra}


def _course(**extra):
    return {"id": "rt", "course_name": "Red Tail Golf Club", "club_name": None, "city": "Devens", "state": "MA",
            "tees": [_tee("Black", "Male", 7200), _tee("Green", "Male", 5400), _tee("Green", "Female", 5400)],
            "holes_data": [_hole(n) for n in range(1, 19)], **extra}


def _backup(monkeypatch, course=None, found=()):
    monkeypatch.setattr(open_golf, "get", lambda path, params=None: {"courses": list(found)} if path.endswith("search") else course or _course())


def _main(monkeypatch, result):
    monkeypatch.setattr(main, "GOLF_COURSE_API_KEY", "k")

    def answer(path, params=None):
        if isinstance(result, Exception):
            raise result
        return {"courses": result}
    monkeypatch.setattr(main, "_course_api_get", answer)


def _tees(monkeypatch, course):
    _backup(monkeypatch, course)
    got = open_golf.fetch("ogapi:rt")["tees"]
    return [(t["tee_name"], g) for g in ("male", "female") for t in got[g]]


def test_import_saves_every_good_tee(api, db, monkeypatch):
    _backup(monkeypatch)
    r = api.post("/course-import", json={"external_id": "ogapi:rt", "tee_name": "Green", "gender": "female"})
    assert r.json()["name"] == "Red Tail Golf Club · Green (Women)"
    assert len(db.tables["courses"]) == 3 and len(db.tables["holes"]) == 54
    assert {h["yardage"] for h in db.tables["holes"]} == {400, 300}


def test_cards_that_do_not_add_up_are_left_out(monkeypatch):
    good = _course()
    assert len(_tees(monkeypatch, good)) == 3
    # Los Prados: pars that don't match the course. Worcester: women's par differs from the holes.
    assert _tees(monkeypatch, _course(holes_data=[{**_hole(n), "par": 5} for n in range(1, 19)])) == []
    assert _tees(monkeypatch, _course(tees=[_tee("Black", "Female", 7200, par=73)])) == []
    # Aliante: the holes are 140 yards short of the total. A few yards is only rounding.
    assert _tees(monkeypatch, _course(tees=[_tee("Black", "Male", 7340), _tee("Green", "Male", 5405)])) == [("Green", "male")]
    # Bethpage: a tee with no yards for its holes, and one hole missing.
    assert _tees(monkeypatch, _course(tees=[_tee("Regulation", "Male", 6704)])) == []
    assert _tees(monkeypatch, _course(holes_data=[_hole(n) for n in range(1, 18)])) == []
    assert _tees(monkeypatch, _course(holes_data=[_hole(n) if n != 9 else {**_hole(n), "yardages": {}} for n in range(1, 19)])) == []


def test_yards_listed_under_another_name_match_by_total(monkeypatch):
    holes = [_hole(n, web=400, gold=350) for n in range(1, 19)]
    assert _tees(monkeypatch, _course(tees=[_tee("Blue", "Male", 7200)], holes_data=holes)) == [("Blue", "male")]


FOUND = [{"id": "rt", "course_name": "Red Tail Golf Club", "city": "Devens", "state": "MA"}]


@pytest.mark.parametrize("result", [[], HTTPException(429, "limit"), HTTPException(502, "down")])
def test_search_falls_back(api, db, monkeypatch, result):
    _main(monkeypatch, result)
    _backup(monkeypatch, found=FOUND)
    got = api.get("/course-search?q=red tail&online=true").json()
    assert got["from_backup"] and got["online_error"] is None
    assert got["online"][0]["external_id"] == "ogapi:rt"


def test_main_source_comes_first_unless_the_backup_is_asked_for(api, db, monkeypatch):
    _main(monkeypatch, [{"id": "m1", "club_name": "Red Tail Golf Club", "location": {"state": "OH"}}])
    _backup(monkeypatch, found=FOUND)
    assert api.get("/course-search?q=red tail&online=true").json()["online"][0]["external_id"] == "m1"
    assert api.get("/course-search?q=red tail&online=true&backup=true").json()["online"][0]["external_id"] == "ogapi:rt"
    db.add("courses", {"id": "s", "name": "Red Tail Golf Course · Black (Men)", "state": "MA", "external_id": "m2"})
    assert api.get("/course-search?q=red tail&online=true&backup=true").json()["online"] == []  # already saved


def test_both_down_says_why(api, db, monkeypatch):
    _main(monkeypatch, HTTPException(429, "The daily limit was reached"))

    def down(path, params=None):
        raise HTTPException(502, "down")
    monkeypatch.setattr(open_golf, "get", down)
    assert api.get("/course-search?q=red tail&online=true").json()["online_error"] == "The daily limit was reached"
