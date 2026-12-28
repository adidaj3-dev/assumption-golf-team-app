"""Course library: importing saves every tee box, and the list isn't cut off."""
import main


def _holes(par=4):
    return [{"par": par, "yardage": 400, "handicap": i + 1} for i in range(18)]


def _tee(name, **extra):
    return {"tee_name": name, "course_rating": 72.1, "slope_rating": 130, "holes": _holes(), **extra}


COURSE = {
    "id": "pv1", "club_name": "Pleasant Valley Country Club", "course_name": "Pleasant Valley Country Club",
    "location": {"city": "Sutton", "state": "MA", "country": "United States"},
    "tees": {"male": [_tee("Black"), _tee("Blue")], "female": [_tee("Blue")]},
}


def _service(monkeypatch, course=COURSE):
    calls = []
    monkeypatch.setattr(main, "_course_api_get", lambda path, params=None: calls.append(path) or {"course": course})
    return calls


def _import(api, tee, gender="male"):
    return api.post("/course-import", json={"external_id": "pv1", "tee_name": tee, "gender": gender})


def test_picking_one_tee_saves_them_all_for_one_request(api, db, monkeypatch):
    calls = _service(monkeypatch)
    picked = _import(api, "Blue", "female").json()
    assert picked["name"] == "Pleasant Valley Country Club · Blue (Women)"
    assert {(c["tee_name"], c["gender"]) for c in db.tables["courses"]} == {("Black", "male"), ("Blue", "male"), ("Blue", "female")}
    assert len(db.tables["holes"]) == 54
    assert _import(api, "Black").status_code == 200 and len(calls) == 1


def test_a_course_saved_with_one_tee_is_completed_without_changing_that_tee(api, db, monkeypatch):
    _service(monkeypatch)
    old = {"id": "old", "name": "PV · Blue (Men)", "external_id": "pv1", "tee_name": "Blue", "gender": "male"}
    db.add("courses", dict(old))
    assert _import(api, "Black").status_code == 200
    assert len(db.tables["courses"]) == 3 and old in db.tables["courses"]


def test_a_bad_tee_does_not_block_the_one_picked(api, db, monkeypatch):
    bad = {**COURSE, "tees": {"male": [_tee("Black"), _tee("Junior", holes=_holes(par=9))]}}
    _service(monkeypatch, bad)
    assert _import(api, "Black").status_code == 200
    assert [c["tee_name"] for c in db.tables["courses"]] == ["Black"]
    assert _import(api, "Junior").status_code == 422
    assert [c["tee_name"] for c in db.tables["courses"]] == ["Black"]


def test_the_course_list_goes_past_one_page(api, db):
    db.add("courses", *({"id": f"{i:05}", "name": f"Course {i:05}"} for i in range(1200)))
    assert len(api.get("/courses").json()) == 1200
