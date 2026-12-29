"""The fundraiser: the money adds up, nothing private reaches the public page,
and it can't go live half-finished."""
import json

import pytest
from fastapi.testclient import TestClient

import fundraiser
import main
import roster_site

C = "00000000-0000-0000-0000-0000000000c1"
OTHER = "00000000-0000-0000-0000-0000000000c2"
COACH, ANN, BOB = (f"00000000-0000-0000-0000-00000000000{n}" for n in "abc")
KEY = "secret-preview"
SECRETS = ("Dana Donor", "dana@example.com", "thank her at the match")


def person(id, slug, name, position, **extra):
    return {"id": id, "campaign_id": C, "slug": slug, "name": name, "position": position, "kind": "player",
            "team": "men", "title": None, "class_year": None, "hometown": None, "bio": None, "headshot_url": None,
            "video_url": None, "goal": 750, "hidden": False, "player_id": None, **extra}


@pytest.fixture
def page(db, api):
    db.add("campaigns", {
        "id": C, "slug": "22", "title": "22 for the Greyhounds", "status": "draft", "preview_key": KEY, "goal": 20000,
        "ask_levels": [22, 122, 222], "deadline": None, "giving_url": None, "giving_param": None,
        "approved_by_athletics": False, "birdie_challenge": True, "sponsor_email": "coach@example.com",
        "story": None, "sponsor_levels": None, "sponsors": None, "results": None, "schedule": None, "funds": None, "created_at": "2026",
    }, {"id": OTHER, "slug": "clinic", "title": "Clinic", "status": "draft", "preview_key": "x", "goal": 1, "created_at": "2025"})
    db.add("campaign_people",
           person(COACH, "coach", "Coach", 1, kind="coach", goal=None),
           person(ANN, "ann-lee", "Ann Lee", 2),
           person(BOB, "bob-ray", "Bob Ray", 3))
    return api


def see(slug="22", preview=KEY):
    return TestClient(main.app).get(f"/public/campaigns/{slug}", params={"preview": preview})


def on_page(slug):
    return next(p for p in see().json()["people"] if p["slug"] == slug)


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def donate(api, amount, person_id=None, **extra):
    return ok(api.post(f"/campaigns/{C}/donations", json={
        "person_id": person_id, "amount": amount, "donated_on": "2027-01-05", **extra}))


def pledge(api, **fields):
    return api.post(f"/campaigns/{C}/pledges", json={
        "donor_name": SECRETS[0], "contact": SECRETS[1], "notes": SECRETS[2], "pledged_on": "2027-01-05", **fields})


def birdies(api, tournament="Opener", day="2027-03-20", **counts):
    ids = {"ann": ANN, "bob": BOB}
    return ok(api.put(f"/campaigns/{C}/birdies", json={"tournament": tournament, "played_on": day, "entries": [
        {"person_id": ids[k], "birdies": b, "eagles": e} for k, (b, e) in counts.items()]}))


# --- the arithmetic --------------------------------------------------------

def test_donations_reach_the_player_and_the_team(page):
    donate(page, 122, ANN)
    donate(page, "22.50", ANN)
    donate(page, 222)
    donate(page, 22, COACH)
    data = see().json()
    assert data["raised"] == 388.5
    assert [p["raised"] for p in data["people"]] == [22, 144.5, 0]


def test_cents_add_up_exactly(page):
    for _ in range(10):
        donate(page, 0.1, ANN)
    assert see().json()["raised"] == 1.0


def test_a_player_can_pass_the_goal(page):
    donate(page, 1000, ANN)
    assert on_page("ann-lee")["raised"] == 1000


def test_per_birdie_pledge_grows_with_birdies_and_eagles_count_double(page):
    ok(pledge(page, kind="per_birdie", person_id=ANN, per_birdie=5))
    assert on_page("ann-lee")["pledged"] == 0
    birdies(page, ann=(3, 1))
    birdies(page, "Second", "2027-04-01", ann=(2, 0))
    ann = on_page("ann-lee")
    assert (ann["birdies"], ann["eagles"], ann["birdie_count"], ann["pledged"]) == (5, 1, 7, 35)


def test_a_cap_is_respected_and_a_flat_pledge_never_moves(page):
    ok(pledge(page, kind="per_birdie", person_id=ANN, per_birdie=22, cap=100))
    ok(pledge(page, kind="flat", person_id=BOB, flat_amount=122))
    birdies(page, ann=(4, 0), bob=(9, 0))
    assert (on_page("ann-lee")["pledged"], on_page("bob-ray")["pledged"]) == (88, 122)
    birdies(page, ann=(5, 0))
    assert on_page("ann-lee")["pledged"] == 100


def test_a_team_pledge_counts_everyones_birdies(page):
    ok(pledge(page, kind="team", per_birdie=2))
    birdies(page, ann=(3, 0), bob=(1, 1))
    data = see().json()
    assert data["still_owed"] == 12
    assert [p["pledged"] for p in data["people"]] == [0, 0, 0]


def test_a_pledge_is_raised_only_once_paid_and_then_stops_moving(page):
    pledged = ok(pledge(page, kind="per_birdie", person_id=ANN, per_birdie=10))["pledges"][0]
    birdies(page, ann=(3, 0))
    data = see().json()
    assert (data["raised"], data["still_owed"]) == (0, 30)

    ok(page.put(f"/campaigns/{C}/pledges/{pledged['id']}", json={
        "kind": "per_birdie", "person_id": ANN, "per_birdie": 10, "donor_name": "D", "pledged_on": "2027-01-05",
        "paid_on": "2027-05-20", "amount_paid": 30}))
    birdies(page, "Late", "2027-05-25", ann=(5, 0))
    data = see().json()
    assert (data["raised"], data["still_owed"], on_page("ann-lee")["raised"]) == (30, 0, 30)


def test_saving_a_tournament_again_replaces_its_numbers(page):
    birdies(page, ann=(3, 1))
    birdies(page, ann=(4, 0))
    assert on_page("ann-lee")["birdie_count"] == 4
    ok(page.delete(f"/campaigns/{C}/birdies", params={"tournament": "Opener", "played_on": "2027-03-20"}))
    assert on_page("ann-lee")["birdie_count"] == 0


def test_changing_and_deleting_a_donation_moves_the_totals(page):
    gift = donate(page, 122, ANN)["donations"][0]
    ok(page.put(f"/campaigns/{C}/donations/{gift['id']}", json={"person_id": BOB, "amount": 222, "donated_on": "2027-01-05"}))
    assert (on_page("ann-lee")["raised"], on_page("bob-ray")["raised"]) == (0, 222)
    ok(page.delete(f"/campaigns/{C}/donations/{gift['id']}"))
    assert see().json()["raised"] == 0


@pytest.mark.parametrize("fields", [
    {"kind": "per_birdie", "per_birdie": 5},                       # for nobody
    {"kind": "per_birdie", "person_id": ANN},                      # no amount
    {"kind": "flat", "person_id": ANN, "per_birdie": 5},           # no flat amount
    {"kind": "flat", "flat_amount": 22, "paid_on": "2027-05-01"},  # paid, but how much?
    {"kind": "flat", "flat_amount": 22, "donor_name": "  "},
])
def test_an_incomplete_pledge_is_refused(page, db, fields):
    assert pledge(page, **fields).status_code == 400
    assert not db.tables.get("pledges")


@pytest.mark.parametrize("amount", [0, -5, "abc", 22.555])
def test_a_bad_amount_is_refused(page, amount):
    assert page.post(f"/campaigns/{C}/donations", json={"amount": amount, "donated_on": "2027-01-05"}).status_code == 422


# --- privacy ---------------------------------------------------------------

def test_the_public_page_never_shows_donors_or_single_gifts(page):
    donate(page, 100.01, ANN, donor_name=SECRETS[0], notes=SECRETS[2])
    donate(page, 200.02, ANN, donor_name=SECRETS[0])
    ok(pledge(page, kind="per_birdie", person_id=ANN, per_birdie=7.77, cap=88.88))
    ok(pledge(page, kind="flat", person_id=ANN, flat_amount=33.33))
    birdies(page, ann=(3, 0))
    data = see().json()
    text = json.dumps(data)
    for private in (*SECRETS, "100.01", "200.02", "7.77", "88.88", "33.33", KEY, "donor", "contact", "notes", C, ANN):
        assert private not in text, private
    assert set(data) == {*fundraiser.PUBLIC_CAMPAIGN, "raised", "still_owed", "has_sample", "people"}
    assert all(set(p) == set(fundraiser.PUBLIC_PERSON) for p in data["people"])


def _coach_routes():
    routes = [r for r in main.app.routes if r.path.startswith("/campaigns")]
    assert len(routes) >= 15
    return routes


@pytest.mark.parametrize("role", ["player", "captain", None])
def test_only_the_coach_reaches_the_books(page, db, role):
    main.app.dependency_overrides.clear()
    if role:
        main.app.dependency_overrides[main.get_current_player] = lambda: {"id": ANN, "role": role, "team": "men"}
    before = json.dumps(db.tables)
    for route in _coach_routes():
        path = route.path
        for name in ("campaign_id", "person_id", "donation_id", "pledge_id"):
            path = path.replace("{%s}" % name, C)
        response = TestClient(main.app).request(*route.methods, path, json={})
        assert response.status_code == (403 if role else 401), (route.methods, path)
        assert "Coach access" in response.text or "auth token" in response.text
    assert json.dumps(db.tables) == before


def test_the_athletic_department_link_has_no_fundraiser_pages():
    assert not [r.path for r in main.app.routes if r.path.startswith("/public/athletics") and "campaign" in r.path]


# --- draft, live, closed ---------------------------------------------------

def test_a_draft_opens_only_with_the_preview_link(page):
    assert see().status_code == 200
    missing = see("no-such-page")
    for wrong in ("", "nope", "é"):
        assert (see(preview=wrong).status_code, see(preview=wrong).json()) == (404, missing.json())
    ok(page.post(f"/campaigns/{C}/preview-key"))
    assert see().status_code == 404


def test_it_cannot_go_live_until_everything_is_ready(page):
    def go():
        return page.post(f"/campaigns/{C}/status", json={"status": "live"})

    ok(page.post(f"/campaigns/{C}/sample"))
    assert go().status_code == 409
    for step in ({"giving_url": "https://give.example.edu"}, {"deadline": "2027-04-01"}, {"approved_by_athletics": True}):
        ok(page.patch(f"/campaigns/{C}", json=step))
        assert go().status_code == 409
    ok(page.delete(f"/campaigns/{C}/sample"))
    ok(go())
    assert see(preview="").json()["has_sample"] is False

    # Once live, the essentials can't be taken away, nor sample numbers added.
    assert page.patch(f"/campaigns/{C}", json={"giving_url": ""}).status_code == 400
    assert page.post(f"/campaigns/{C}/sample").status_code == 409
    ok(page.post(f"/campaigns/{C}/status", json={"status": "closed"}))
    assert see(preview="").json()["status"] == "closed"
    ok(page.post(f"/campaigns/{C}/status", json={"status": "draft"}))
    assert see(preview="").status_code == 404


def test_sample_numbers_look_right_and_clear_without_touching_real_ones(page, db):
    for i in range(18):
        ok(page.post(f"/campaigns/{C}/people", json={"name": f"Player {i}", "goal": 750}))
    ok(page.post(f"/campaigns/{C}/sample"))
    data = see().json()
    players = [p for p in data["people"] if p["kind"] == "player"]
    assert data["has_sample"] and 5000 < data["raised"] < 15000
    assert sum(p["raised"] >= float(p["goal"]) for p in players) >= 2 and sum(p["raised"] == 0 for p in players) >= 2
    donate(page, 122, ANN)
    birdies(page, ann=(1, 0))
    ok(page.delete(f"/campaigns/{C}/sample"))
    data = see().json()
    assert (data["raised"], data["still_owed"], data["has_sample"]) == (122, 0, False)
    assert on_page("ann-lee")["birdie_count"] == 1


@pytest.mark.parametrize("url", ["http://give.example.edu", "javascript:alert(1)", "give.example.edu"])
def test_links_must_be_https(page, url):
    assert page.patch(f"/campaigns/{C}", json={"giving_url": url}).status_code == 400
    assert page.patch(f"/campaigns/{C}/people/{ANN}", json={"video_url": url}).status_code == 400


# --- the people ------------------------------------------------------------

def test_moving_someone_renumbers_everyone(page):
    ok(page.patch(f"/campaigns/{C}/people/{BOB}", json={"position": 1}))
    assert [(p["slug"], p["position"]) for p in ok(page.get(f"/campaigns/{C}"))["people"]] == [
        ("bob-ray", 1), ("coach", 2), ("ann-lee", 3)]


def test_hiding_someone_keeps_their_gifts_in_the_team_total(page):
    donate(page, 122, BOB)
    ok(page.patch(f"/campaigns/{C}/people/{BOB}", json={"hidden": True}))
    data = see().json()
    assert "Bob" not in json.dumps(data) and data["raised"] == 122


def test_links_survive_a_rename_and_names_can_repeat(page):
    ok(page.patch(f"/campaigns/{C}/people/{ANN}", json={"name": "Annie Lee"}))
    assert on_page("ann-lee")["name"] == "Annie Lee"
    ok(page.post(f"/campaigns/{C}/people", json={"name": "Ann Lee"}))
    ok(page.post(f"/campaigns/{C}/people", json={"name": "Zoë O'Neil"}))
    assert [p["slug"] for p in see().json()["people"]][-2:] == ["ann-lee-2", "zoe-o-neil"]


def test_nothing_crosses_between_fundraisers(page):
    gift = donate(page, 22, ANN)["donations"][0]
    assert page.delete(f"/campaigns/{OTHER}/donations/{gift['id']}").status_code == 404
    assert page.patch(f"/campaigns/{OTHER}/people/{ANN}", json={"name": "X"}).status_code == 404
    body = {"person_id": ANN, "amount": 5, "donated_on": "2027-01-05"}
    assert page.post(f"/campaigns/{OTHER}/donations", json=body).status_code == 404
    entries = {"tournament": "T", "played_on": "2027-01-05", "entries": [{"person_id": ANN, "birdies": 1, "eagles": 0}]}
    assert page.put(f"/campaigns/{OTHER}/birdies", json=entries).status_code == 404


def test_filling_from_the_site_only_fills_blanks_and_never_adds_anyone(page, db, monkeypatch):
    def info(n):
        return {"headshot_url": f"https://site/{n}.jpg", "class_year": "Senior", "hometown": "Home", "bio_url": None}

    monkeypatch.setattr(roster_site, "fetch_rosters", lambda: [
        {"name": "Ann Lee", "team": "men", "info": info(1)}, {"name": "Former Player", "team": "men", "info": info(2)}])
    ok(page.patch(f"/campaigns/{C}/people/{ANN}", json={"headshot_url": "https://mine/new.jpg"}))
    result = ok(page.post(f"/campaigns/{C}/sync"))
    assert (result["filled"], result["not_on_site"], result["not_on_page"]) == (["Ann Lee"], ["Bob Ray"], ["Former Player"])
    ann = on_page("ann-lee")
    assert (ann["headshot_url"], ann["hometown"]) == ("https://mine/new.jpg", "Home")
    assert len(db.tables["campaign_people"]) == 3


def test_only_a_real_photo_is_accepted(page, monkeypatch):
    saved = {}

    class Bucket:
        def upload(self, path, data, options):
            saved[path] = data

        def get_public_url(self, path):
            return f"https://files.example/{path}?"

    monkeypatch.setattr(type(main.supabase.storage), "from_", lambda self, name: Bucket())
    url = f"/campaigns/{C}/people/{COACH}/photo"
    for bad in ("not base64!", "aGVsbG8="):
        assert page.post(url, json={"jpeg_base64": bad}).status_code == 400
    ok(page.post(url, json={"jpeg_base64": "/9j/4AAQ"}))
    [path] = saved
    assert on_page("coach")["headshot_url"] == f"https://files.example/{path}"
