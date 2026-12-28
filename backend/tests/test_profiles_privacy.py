"""Who may see notes and swing videos, and what the no-login athletic
department link can reach. Needs no Supabase project or network:

    pip install -r requirements.txt pytest httpx && python -m pytest tests/test_profiles_privacy.py
"""
import os
import sys
from pathlib import Path

import pytest

os.environ["SUPABASE_URL"] = "http://supabase.test"
os.environ["SUPABASE_SERVICE_KEY"] = "test.test.test"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient  # noqa: E402

import main  # noqa: E402

ANN = "00000000-0000-0000-0000-00000000000a"
BOB = "00000000-0000-0000-0000-00000000000b"
SOME_ID = "00000000-0000-0000-0000-0000000000ff"
PUBLIC = "/public/athletics/{token}"


class NoDatabase:
    """Any database use means a request got further than it should have."""

    def __getattr__(self, name):
        raise AssertionError(f"request reached the database ({name})")


class EmptyDatabase:
    """Finds nothing, whatever is asked."""

    data: list = []

    def __getattr__(self, _name):
        return lambda *args, **kwargs: self


@pytest.fixture
def sign_in(monkeypatch):
    monkeypatch.setattr(main, "supabase", NoDatabase())

    def _sign_in(player_id, role):
        main.app.dependency_overrides[main.get_current_player] = lambda: {"id": player_id, "role": role, "team": None}
        return TestClient(main.app)

    yield _sign_in
    main.app.dependency_overrides.clear()


PRIVATE_CALLS = [
    ("GET", f"/players/{ANN}/notes", None),
    ("POST", f"/players/{ANN}/notes", {"body": "hi"}),
    ("GET", f"/players/{ANN}/videos", None),
    ("POST", f"/players/{ANN}/videos", {"file_name": "a.mov", "content_type": "video/quicktime", "size_bytes": 5}),
    ("POST", f"/players/{ANN}/inbox/read", None),
]


@pytest.mark.parametrize("role", ["player", "captain"])
@pytest.mark.parametrize("method,path,body", PRIVATE_CALLS)
def test_teammates_cannot_reach_notes_or_videos(sign_in, role, method, path, body):
    assert sign_in(BOB, role).request(method, path, json=body).status_code == 403


@pytest.mark.parametrize("role", ["player", "captain"])
@pytest.mark.parametrize("method", ["GET", "POST", "DELETE"])
def test_only_the_coach_manages_the_link(sign_in, role, method):
    assert sign_in(BOB, role).request(method, "/athletics-link").status_code == 403


def test_only_the_coach_edits_profile_info(sign_in):
    assert sign_in(ANN, "player").put(f"/players/{ANN}/profile", json={}).status_code == 403


def _public_routes():
    routes = [r for r in main.app.routes if r.path.startswith("/public/athletics")]
    assert routes
    return routes


# The only things anyone can change without a login: book open bay time, and
# cancel that same booking (sim.py checks the key).
WRITES = {("POST", PUBLIC + "/sim/bay"), ("POST", PUBLIC + "/sim/bay/{booking_id}/cancel")}


def test_link_is_read_only_and_never_offers_notes_or_videos():
    for route in _public_routes():
        assert route.path.startswith(PUBLIC + "/")
        [method] = route.methods
        assert method == "GET" or (method, route.path) in WRITES, route.path
        assert "note" not in route.path and "video" not in route.path


def test_every_page_behind_the_link_refuses_a_wrong_or_turned_off_link(monkeypatch):
    monkeypatch.setattr(main, "supabase", EmptyDatabase())
    client = TestClient(main.app)
    for route in _public_routes():
        path = route.path.replace("{token}", "wrong")
        for name in ("player_id", "round_id", "lineup_id", "event_id", "tournament_id", "booking_id"):
            path = path.replace("{%s}" % name, SOME_ID)
        response = client.request(
            *route.methods, path, params={"team": "men", "round_type": "individual", "start": "2027-01-11"},
            json={"start": "2027-01-11T09:00", "end": "2027-01-11T10:00", "name": "Pat", "key": "k"},
        )
        assert (response.status_code, response.json()["detail"]) == (404, "This link isn't active"), path
