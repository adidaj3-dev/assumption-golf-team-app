"""The recruiting assistant, with the AI and Outlook played by stand-ins."""
import io
import json
import zipfile

import anthropic
import httpx
import httpx2
import pytest

import ai as shared_ai
import main
import outlook
import recruiting
import recruiting_ai
import recruiting_samples

CRITERIA = recruiting.PLACEHOLDER


def reading(**facts):
    blank = {name: None for name in recruiting_ai.Reading.model_fields}
    return recruiting_ai.Reading(**{
        **blank, "kind": "recruit", "several_recruits": False, "rankings": [], "results": [], "links": [],
        "summary": "A golfer.", "questions": [], "concerns": [], "team": "men", "full_name": "Owen Marsh",
        "grad_year": 2028, "scoring_average": 73.8, "gpa": 3.6, "gpa_scale": 4.0, **facts,
    })


@pytest.fixture
def ai(monkeypatch):
    """Claude, answering whatever the test puts in here."""
    answers = {"reading": reading(), "checks": [], "reply": "Hi Owen,\n\nThanks for writing.", "asked": []}

    def play(name):
        def answer(*args):
            answers["asked"].append((name, args))
            if isinstance(answers[name], Exception):
                raise answers[name]
            return answers[name]
        return answer
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    monkeypatch.setattr(recruiting_ai, "read_email", lambda m, f: (play("reading")(m, f), []))
    monkeypatch.setattr(recruiting_ai, "check_online", play("checks"))
    monkeypatch.setattr(recruiting_ai, "draft_reply", play("reply"))
    return answers


@pytest.fixture
def inbox(db, monkeypatch):
    """Outlook, connected. Holds what arrives and records what is sent."""
    box = {"new": [], "sent": [], "error": None, "filed": []}
    monkeypatch.setattr(outlook, "configured", lambda: True)
    monkeypatch.setattr(outlook, "new_messages", lambda cursor: (box["new"], "next"))
    monkeypatch.setattr(outlook, "attachments", lambda _id: ([], []))

    def reply(outlook_id, text):
        if box["error"]:
            raise box["error"]
        box["sent"].append((outlook_id, text))

    def file_away(ids):
        if isinstance(box["filed"], Exception):
            raise box["filed"]
        box["filed"] += ids
        return ids
    monkeypatch.setattr(outlook, "reply", reply)
    monkeypatch.setattr(outlook, "file_away", file_away)
    db.add("recruiting_settings", {"id": 1, "paused": False, "criteria": None, "guidance": None, "signature": None,
                                   "mail_cursor": None, "checked_at": None, "check_error": None, "filing_error": None})
    return box


def email(n=1, **changes):
    return {"outlook_id": f"m{n}", "conversation_id": f"c{n}", "from_name": "Owen Marsh",
            "from_email": "owen@example.com", "reply_to": "owen@example.com", "subject": "2028 golfer",
            "body": "Hi coach", "sent_at": f"2026-01-0{n}T12:00:00+00:00", "has_files": False, **changes}


def only(rows):
    assert len(rows) == 1
    return rows[0]


# --- the coach's rules ---

@pytest.mark.parametrize("facts, fit", [
    ({}, "meets"),
    ({"scoring_average": 75}, "meets"),
    ({"scoring_average": 75.1}, "close"),
    ({"scoring_average": 77.1}, "below"),
    ({"scoring_average": 74, "handicap": 20}, "meets"),             # the average counts first
    ({"scoring_average": None, "handicap": -1.5}, "meets"),
    ({"scoring_average": None, "handicap": None}, "unknown"),
    ({"scoring_average": 90, "gpa": None}, "below"),
    ({"gpa": None}, "unknown"),
    ({"gpa": 2.9}, "below"),
    ({"gpa": 4.3}, "unknown"),                                      # weighted
    ({"gpa": 92, "gpa_scale": 100}, "unknown"),
    ({"team": None}, "unknown"),
    ({"team": "women", "scoring_average": 79}, "meets"),
])
def test_fit(facts, fit):
    recruit = {**reading().model_dump(), **facts}
    assert recruiting.judge(recruit, CRITERIA)[0] == fit


def test_fit_by_graduation_year():
    rules = {**CRITERIA, "men": {**CRITERIA["men"], "grad_years": [2027]}}
    assert recruiting.judge(reading().model_dump(), rules)[0] == "below"
    assert "+1.5" in recruiting.judge({**reading().model_dump(), "scoring_average": None, "handicap": -1.5}, CRITERIA)[1][0]


# --- one email, start to finish ---

def test_email_becomes_a_recruit_with_a_reply_that_waits(db, api, ai, inbox):
    inbox["new"] = [email()]
    recruiting.run_once()
    recruit = only(db.tables["recruits"])
    assert (recruit["full_name"], recruit["fit"], recruit["email"]) == ("Owen Marsh", "meets", "owen@example.com")
    assert only(db.tables["recruit_drafts"])["status"] == "waiting"
    assert inbox["sent"] == []

    recruiting.run_once()  # Outlook lists the same email again
    assert len(db.tables["recruit_messages"]) == 1
    assert len([a for a in ai["asked"] if a[0] == "reading"]) == 1


def test_only_the_coach_sends_and_only_once(db, api, ai, inbox):
    ai["reading"] = reading(questions=["Any openings?"])
    inbox["new"] = [email()]
    recruiting.run_once()
    assert only(db.tables["recruits"])["review_reasons"] == ["They ask: Any openings?"]
    draft = only(db.tables["recruit_drafts"])
    sent = api.post(f"/recruiting/drafts/{draft['id']}/send", json={"body": "My own words"})
    assert sent.status_code == 200 and sent.json()["draft"] is None
    assert inbox["sent"] == [("m1", "My own words")]
    assert draft["approved_by"] == "coach" and draft["body"] == "My own words"
    assert (only(db.tables["recruits"])["stage"], db.tables["recruits"][0]["review_reasons"]) == ("contacted", [])
    assert [m["direction"] for m in sent.json()["messages"]] == ["in", "out"]

    assert api.post(f"/recruiting/drafts/{draft['id']}/send", json={"body": "Again"}).status_code == 409
    assert len(inbox["sent"]) == 1


def test_every_page_is_coach_only(db, api, ai, inbox):
    main.app.dependency_overrides[main.get_current_player] = lambda: {"id": "p", "role": "captain", "team": "men"}
    some_id = "00000000-0000-0000-0000-000000000001"
    paths = [r for r in recruiting.router.routes]
    assert len(paths) > 15
    for route in paths:
        url = route.path.replace("{recruit_id}", some_id).replace("{message_id}", some_id).replace("{draft_id}", some_id)
        for method in route.methods:
            assert api.request(method, url, json={}).status_code == 403, url


def test_refused_send_goes_back_to_waiting(db, api, ai, inbox):
    inbox["new"], inbox["error"] = [email()], outlook.OutlookError("No.")
    recruiting.run_once()
    draft = only(db.tables["recruit_drafts"])
    assert api.post(f"/recruiting/drafts/{draft['id']}/send", json={"body": "Hi"}).status_code == 502
    assert draft["status"] == "waiting"


def test_unconfirmed_send_is_never_repeated_by_itself(db, api, ai, inbox):
    inbox["new"], inbox["error"] = [email()], outlook.MaybeSent("?")
    recruiting.run_once()
    draft = only(db.tables["recruit_drafts"])
    api.post(f"/recruiting/drafts/{draft['id']}/send", json={"body": "Hi"})
    assert draft["status"] == "unsure"
    assert api.post(f"/recruiting/drafts/{draft['id']}/send", json={"body": "Hi"}).status_code == 409
    assert api.post(f"/recruiting/recruits/{draft['recruit_id']}/draft", json={}).status_code == 409
    assert api.post(f"/recruiting/drafts/{draft['id']}/not-sent").status_code == 200
    assert draft["status"] == "waiting"


def test_second_email_updates_the_same_recruit(db, api, ai, inbox):
    inbox["new"] = [email()]
    recruiting.run_once()
    recruit = only(db.tables["recruits"])
    api.patch(f"/recruiting/recruits/{recruit['id']}", json={"gpa": 3.9})  # the coach knows better

    ai["reading"] = reading(scoring_average=72.5, gpa=3.1, hometown="Fernwick, MA",
                            results=[{"tournament": "Pinebrook", "date": "2026", "scores": "70", "finish": None}])
    inbox["new"] = [email(2)]
    recruiting.run_once()
    recruit = only(db.tables["recruits"])
    assert (recruit["scoring_average"], recruit["gpa"], recruit["hometown"]) == (72.5, 3.9, "Fernwick, MA")
    assert sorted(d["status"] for d in db.tables["recruit_drafts"]) == ["discarded", "waiting"]


def test_same_name_is_flagged_not_merged(db, api, ai, inbox):
    inbox["new"] = [email(), email(2, from_email="other@example.com")]
    recruiting.run_once()
    assert len(db.tables["recruits"]) == 2
    assert any("same name" in n for r in db.tables["recruits"] for n in r["review_reasons"])


def test_parents_address_is_not_the_recruits(db, api, ai, inbox):
    ai["reading"] = reading(kind="parent")
    inbox["new"] = [email(from_email="dad@example.com")]
    recruiting.run_once()
    assert only(db.tables["recruits"])["email"] is None


def test_other_email_is_not_kept(db, api, ai, inbox):
    ai["reading"] = reading(kind="not_recruiting")
    inbox["new"] = [email()]
    recruiting.run_once()
    message = only(db.tables["recruit_messages"])
    assert (message["status"], message["body"]) == ("ignored", None)
    assert not db.tables.get("recruits")


@pytest.mark.parametrize("facts, changes, why", [
    ({"current_college": "Stonegate"}, {}, "compliance"),
    ({}, {"reply_to": "no-reply@service.example"}, "can't take a reply"),
])
def test_no_reply_is_drafted(db, api, ai, inbox, facts, changes, why):
    ai["reading"] = reading(**facts)
    inbox["new"] = [email(**changes)]
    recruiting.run_once()
    assert not db.tables.get("recruit_drafts")
    assert why in only(db.tables["recruits"])["review_reasons"][0]


def test_impossible_numbers_are_left_out(db, api, ai, inbox):
    ai["reading"] = reading(scoring_average=7.38)
    inbox["new"] = [email()]
    recruiting.run_once()
    recruit = only(db.tables["recruits"])
    assert recruit["scoring_average"] is None and "can't be right" in recruit["review_reasons"][0]


def test_online_check(db, api, ai, inbox):
    ai["reading"] = reading(results=[{"tournament": "Pinebrook", "date": None, "scores": "70", "finish": None}])
    ai["checks"] = [{"claim": "Pinebrook 70", "status": "different", "found": "It shows 78.", "source_url": "https://x.example"}]
    inbox["new"] = [email()]
    recruiting.run_once()
    assert "It shows 78." in " ".join(only(db.tables["recruits"])["review_reasons"])

    ai["checks"] = shared_ai.AiError("Too slow.")  # a check that fails doesn't stop the reply
    ai["reading"] = reading(results=[{"tournament": "Other", "date": None, "scores": "70", "finish": None}])
    inbox["new"] = [email(2)]
    recruiting.run_once()
    assert "didn't finish" in " ".join(only(db.tables["recruits"])["review_reasons"])
    assert len(db.tables["recruit_drafts"]) == 2


def test_promises_are_pointed_out(db, api, ai, inbox):
    ai["reply"] = "We can offer you a scholarship and a roster spot."
    inbox["new"] = [email()]
    recruiting.run_once()
    assert only(db.tables["recruit_drafts"])["warnings"] == ["offer", "roster spot", "scholarship"]
    assert recruiting._warnings("Thanks for writing. Good luck this spring!") == []


def test_only_those_who_pass_are_searched_for(db, api, ai, inbox):
    results = [{"tournament": "Pinebrook", "date": None, "scores": "70", "finish": None}]
    for n, average in enumerate((88, 76, None), 1):
        ai["reading"] = reading(scoring_average=average, results=results)
        inbox["new"] = [email(n, from_email=f"{n}@example.com")]
        recruiting.run_once()
    assert "checks" not in [name for name, _ in ai["asked"]]

    ai["checks"] = [{"claim": "a", "status": "different", "found": "It shows 78.", "source_url": "https://x.example"}]
    close = next(r for r in db.tables["recruits"] if r["fit"] == "close")
    after = api.post(f"/recruiting/recruits/{close['id']}/check-online").json()  # unless the coach asks
    assert after["checks"] and any("It shows 78." in n for n in after["review_reasons"])


# --- easy let-downs, approved as a group ---

def test_let_downs_leave_out_anything_that_needs_a_look(db, api, ai, inbox):
    cases = {"plain": {"questions": ["Any openings?"]}, "odd": {"concerns": ["Two different averages"]}, "good": {"scoring_average": 72}}
    for n, (name, facts) in enumerate(cases.items(), 1):
        ai["reading"] = reading(**{"scoring_average": 90, "full_name": name, **facts})
        inbox["new"] = [email(n, from_email=f"{n}@example.com")]
        recruiting.run_once()
    ai["reading"], ai["reply"] = reading(scoring_average=90, full_name="promise"), "We can offer a scholarship."
    inbox["new"] = [email(4, from_email="4@example.com")]
    recruiting.run_once()
    let_down = only(api.get("/recruiting/let-downs").json())
    assert (let_down["name"], let_down["questions"], let_down["can_send"]) == ("plain", ["Any openings?"], True)
    assert [r["full_name"] for r in api.get("/recruiting").json()["recruits"] if r["let_down"]] == ["plain"]


def test_new_rules_do_not_turn_an_interested_reply_into_a_let_down(db, api, ai, inbox):
    inbox["new"] = [email()]
    recruiting.run_once()
    strict = {**CRITERIA, "men": {**CRITERIA["men"], "scoring_meets": 65, "scoring_close": 66}}
    api.put("/recruiting/settings", json={"criteria": strict})
    assert only(db.tables["recruits"])["fit"] == "below"
    assert api.get("/recruiting/let-downs").json() == []


def test_answered_email_is_filed_away_and_a_better_golfer_comes_back(db, api, ai, inbox):
    ai["reading"] = reading(scoring_average=90)
    inbox["new"] = [email()]
    recruiting.run_once()
    recruiting.run_once()
    assert inbox["filed"] == []  # not until it's answered
    draft = only(db.tables["recruit_drafts"])
    api.post(f"/recruiting/drafts/{draft['id']}/send", json={"body": draft["body"]})
    recruiting.run_once()
    recruiting.run_once()
    assert inbox["filed"] == ["m1"] and only(db.tables["recruits"])["stage"] == "closed"

    ai["reading"], inbox["new"] = reading(scoring_average=73), [email(2)]
    recruiting.run_once()
    recruit = only(db.tables["recruits"])
    assert recruit["stage"] == "new" and "turned them down before" in recruit["review_reasons"][0]


def test_no_permission_to_move_email_stops_nothing(db, api, ai, inbox):
    inbox["new"], inbox["filed"] = [email()], outlook.NotAllowed("Ask IT.")
    recruiting.run_once()
    draft = only(db.tables["recruit_drafts"])
    api.post(f"/recruiting/drafts/{draft['id']}/send", json={"body": "Hi"})
    inbox["new"] = [email(2, from_email="b@example.com")]
    recruiting.run_once()
    status = api.get("/recruiting").json()["status"]
    assert (status["filing_error"], status["check_error"]) == ("Ask IT.", None)
    assert len(db.tables["recruits"]) == 2
    inbox["filed"] = []
    recruiting.run_once()
    assert inbox["filed"] == ["m1"]
    assert api.get("/recruiting").json()["status"]["filing_error"] is None


# --- with no AI at all ---

@pytest.fixture
def no_ai(ai, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    return ai


def test_everything_else_works_without_an_ai(db, api, no_ai, inbox):
    inbox["new"] = [email(), email(2, from_email="b@example.com")]
    recruiting.run_once()
    page = api.get("/recruiting").json()
    assert [m["status"] for m in page["inbox"]] == ["new", "new"] and page["status"]["check_error"] is None
    assert not page["status"]["ai"]["configured"]

    first, second = sorted(db.tables["recruit_messages"], key=lambda m: m["sent_at"])
    assert api.get(f"/recruiting/emails/{first['id']}").json()["body"] == "Hi coach"
    facts = {"full_name": "Owen Marsh", "team": "men", "email": "owen@example.com", "scoring_average": 88, "gpa": 3.5, "grad_year": 2028}
    after = api.post(f"/recruiting/emails/{first['id']}/facts", json=facts).json()
    assert after["fit"] == "below" and after["draft"]["body"].startswith("Hi Owen,")
    assert api.post(f"/recruiting/emails/{first['id']}/facts", json=facts).status_code == 409
    let_down = only(api.get("/recruiting/let-downs").json())
    assert api.post(f"/recruiting/drafts/{let_down['id']}/send", json={"body": let_down["body"]}).status_code == 200
    assert inbox["sent"] == [("m1", let_down["body"])]
    assert api.delete(f"/recruiting/emails/{second['id']}").status_code == 200
    assert api.post("/recruiting/samples").status_code == 409
    assert no_ai["asked"] == []


def test_a_second_email_typed_in_updates_the_same_recruit(db, api, no_ai, inbox):
    api.post("/recruiting/recruits", json={"full_name": "Owen Marsh", "email": "Owen@example.com", "gpa": 3.5})
    assert only(db.tables["recruits"])["fit"] == "unknown"
    inbox["new"] = [email()]
    recruiting.run_once()
    message = only(db.tables["recruit_messages"])
    after = api.post(f"/recruiting/emails/{message['id']}/facts", json={
        "full_name": "Owen Marsh", "email": "owen@example.com", "team": "men", "scoring_average": 73, "grad_year": 2028}).json()
    assert (only(db.tables["recruits"])["gpa"], after["fit"]) == (3.5, "meets")
    assert "scoring_average" in after["coach_set"] and api.post("/recruiting/recruits", json={"full_name": " "}).status_code == 400


@pytest.mark.parametrize("fit", ["meets", "close", "below", "unknown"])
@pytest.mark.parametrize("writer", ["Owen Marsh", "Dana Marsh", None])
def test_plain_replies(fit, writer):
    recruit = {**reading(gpa=None).model_dump(), "fit": fit}
    text = recruiting_ai.template_reply(recruit, {"from_name": writer}, "Coach")
    assert text.startswith("Hi Dana," if writer == "Dana Marsh" else "Hi Owen,") and text.endswith("\n\nCoach")
    assert ("about Owen" in text) == (writer == "Dana Marsh")
    assert recruiting._warnings(text) == [] and "None" not in text


# --- when things go wrong ---

def test_bad_email_is_given_up_on_after_three_tries(db, api, ai, inbox):
    ai["reading"] = shared_ai.AiError("No good.")
    inbox["new"] = [email()]
    for _ in range(5):
        recruiting.run_once()
    message = only(db.tables["recruit_messages"])
    assert (message["status"], message["error"], len(ai["asked"])) == ("failed", "No good.", 3)
    ai["reading"] = reading()
    api.post(f"/recruiting/emails/{message['id']}/retry")
    recruiting.run_once()
    assert message["status"] == "done"


def test_outage_does_not_use_up_tries(db, api, ai, inbox):
    ai["reading"] = shared_ai.AiDown("Claude is down.")
    inbox["new"] = [email()]
    for _ in range(5):
        recruiting.run_once()
    assert only(db.tables["recruit_messages"])["status"] == "new"
    assert api.get("/recruiting").json()["status"]["check_error"] == "Claude is down."
    ai["reading"] = reading()
    recruiting.run_once()
    assert only(db.tables["recruit_messages"])["status"] == "done"


def test_pause_and_daily_limit(db, api, ai, inbox, monkeypatch):
    inbox["new"] = [email(1), email(2)]
    api.post("/recruiting/pause", json={"paused": True})
    recruiting.run_once()
    assert not db.tables.get("recruit_messages")
    api.post("/recruiting/pause", json={"paused": False})
    monkeypatch.setattr(recruiting, "MAX_READS_A_DAY", 1)
    recruiting.run_once()
    assert sorted(m["status"] for m in db.tables["recruit_messages"]) == ["done", "new"]
    assert "limit" in db.tables["recruiting_settings"][0]["check_error"]


def test_restart_in_the_middle(db, api, ai, inbox):
    inbox["new"] = [email()]
    recruiting.run_once()
    old = "2027-01-01T00:00:00+00:00"
    message, draft = db.tables["recruit_messages"][0], db.tables["recruit_drafts"][0]
    message.update(status="reading", status_at=old, attempts=1)
    draft.update(status="sending", approved_at="2026-01-01T00:00:00+00:00")
    message["status_at"] = "2026-01-01T00:00:00+00:00"
    recruiting.run_once()
    assert (message["status"], draft["status"]) == ("done", "unsure")
    assert len(db.tables["recruit_drafts"]) == 1


def test_deleted_recruit_does_not_come_back(db, api, ai, inbox):
    inbox["new"] = [email()]
    recruiting.run_once()
    api.delete(f"/recruiting/recruits/{db.tables['recruits'][0]['id']}")
    recruiting.run_once()
    message = only(db.tables["recruit_messages"])
    assert db.tables["recruits"] == [] and message["body"] is None and message["from_email"] is None


# --- without Outlook ---

def test_pasted_email_is_sent_by_hand(db, api, ai, inbox, monkeypatch):
    monkeypatch.setattr(outlook, "configured", lambda: False)
    api.post("/recruiting/emails", json={"from_email": "Owen@Example.com", "body": "Hi coach, I'm a 2028 golfer."})
    recruiting.run_once()
    draft = only(db.tables["recruit_drafts"])
    assert api.post(f"/recruiting/drafts/{draft['id']}/send", json={"body": "Hi"}).status_code == 409
    assert draft["status"] == "waiting"
    assert api.post(f"/recruiting/drafts/{draft['id']}/sent-by-hand", json={"body": "Hi"}).status_code == 200
    assert (draft["status"], inbox["sent"]) == ("sent", [])


def test_samples_never_reach_outlook(db, api, ai, inbox):
    api.post("/recruiting/samples")
    api.post("/recruiting/samples")
    assert len(db.tables["recruit_messages"]) == len(recruiting_samples.emails())
    recruiting.run_once()
    tess = next(a for n, a in ai["asked"] if n == "reading" and a[1])
    assert b"TESS HOLLOWAY" in tess[1][0][2]
    draft = next(d for d in db.tables["recruit_drafts"] if d["status"] == "waiting")
    assert api.post(f"/recruiting/drafts/{draft['id']}/send", json={"body": "Hi"}).status_code == 200
    assert inbox["sent"] == []
    api.delete("/recruiting/samples")
    assert db.tables["recruits"] == [] and db.tables["recruit_messages"] == []


def test_saving_rules_regrades_everyone(db, api, ai, inbox):
    inbox["new"] = [email()]
    recruiting.run_once()
    assert api.get("/recruiting").json()["settings"]["is_placeholder"]
    strict = {**CRITERIA, "men": {**CRITERIA["men"], "scoring_meets": 70, "scoring_close": 71}}
    after = api.put("/recruiting/settings", json={"criteria": strict, "signature": "Coach"}).json()
    assert after["recruits"][0]["fit"] == "below" and not after["settings"]["is_placeholder"]
    upside_down = {**CRITERIA, "men": {**CRITERIA["men"], "scoring_close": 70}}
    assert api.put("/recruiting/settings", json={"criteria": upside_down}).status_code == 400


# --- the Claude calls themselves, against a pretend Claude server ---

@pytest.fixture
def claude(db, monkeypatch):
    calls, answers = [], []

    def handle(request):
        calls.append(json.loads(request.content))
        return httpx2.Response(200, json={
            "id": "msg", "type": "message", "role": "assistant", "model": calls[-1]["model"],
            "usage": {"input_tokens": 1000, "output_tokens": 200}, "stop_sequence": None, **answers.pop(0)})
    http = anthropic.DefaultHttpxClient(transport=httpx2.MockTransport(handle))
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    monkeypatch.setattr(shared_ai, "_client", lambda: anthropic.Anthropic(api_key="test", http_client=http, max_retries=0))
    return calls, answers


def test_reading_call(claude):
    calls, answers = claude
    answers.append({"stop_reason": "end_turn", "content": [{"type": "text", "text": reading().model_dump_json()}]})
    files = [("resume.pdf", "application/pdf", b"%PDF-1.4"), ("notes.xyz", "", b"??")]
    found, unopened = recruiting_ai.read_email({**email(), "body": "Hi"}, files)
    assert found.full_name == "Owen Marsh" and unopened == ["notes.xyz"]
    assert calls[0]["output_config"]["format"]["type"] == "json_schema" and calls[0]["output_config"]["effort"] == "medium"
    assert "document" in [b["type"] for b in calls[0]["messages"][0]["content"]]
    assert "tools" not in calls[0]
    assert calls[0]["model"] == "claude-haiku-5-5" and "fallbacks" not in calls[0]


def test_cut_off_answer_is_an_error(claude):
    claude[1].append({"stop_reason": "max_tokens", "content": [{"type": "text", "text": '{"kind": "rec'}]})
    with pytest.raises(shared_ai.AiError):
        recruiting_ai.read_email(email(), [])


def test_online_check_needs_a_real_page(claude):
    calls, answers = claude
    page = "https://golf.example/results/pinebrook"
    search = [
        {"type": "server_tool_use", "id": "s1", "name": "web_search", "input": {"query": "https://made-up.example/x"}},
        {"type": "web_search_tool_result", "tool_use_id": "s1", "content": [
            {"type": "web_search_result", "url": page, "title": "Results", "encrypted_content": "x", "page_age": None}]},
    ]
    findings = [
        {"claim": "a", "status": "confirmed", "same_person": "Class of 2028", "found": "Yes", "source_url": page},
        {"claim": "b", "status": "confirmed", "same_person": "Class of 2028", "found": "Yes", "source_url": "https://made-up.example/x"},
        {"claim": "c", "status": "different", "same_person": "Fernwick MA", "found": "No", "source_url": "https://golf.example"},
        {"claim": "d", "status": "not_found", "found": "Nothing", "source_url": None, "same_person": None},
        {"claim": "e", "status": "confirmed", "same_person": None, "found": "Same name", "source_url": page},
    ]
    answers += [
        {"stop_reason": "pause_turn", "content": search},
        {"stop_reason": "tool_use", "content": [
            {"type": "tool_use", "id": "t1", "name": "save_answer", "input": {"findings": findings}}]},
    ]
    recruit = {**reading().model_dump(), "results": [], "rankings": [], "gpa": 3.6, "phone": "555-0142"}
    found = recruiting_ai.check_online(recruit)
    assert [f["status"] for f in found] == ["confirmed", "not_found", "not_found", "not_found", "not_found"]
    assert "555-0142" not in json.dumps(calls[0]) and "3.6" not in json.dumps(calls[0]["messages"])


def test_word_file():
    def docx(xml):
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w") as z:
            z.writestr("word/document.xml", xml)
        return out.getvalue()
    w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    good = f"<w:document {w}><w:p><w:r><w:t>GPA </w:t></w:r><w:r><w:t>3.8</w:t></w:r></w:p></w:document>"
    assert recruiting_ai._docx_text(docx(good)) == "GPA 3.8"
    assert recruiting_ai._docx_text(docx("<!DOCTYPE x>" + good)) is None
    assert recruiting_ai._docx_text(b"not a zip") is None


# --- Outlook itself, against a pretend Microsoft ---

@pytest.fixture
def graph(monkeypatch):
    for name in outlook.SETTINGS:
        monkeypatch.setenv(name, "x")
    outlook._token.update(value=None, expires=0)
    seen, routes = [], {}

    def handle(request):
        seen.append(request)
        if "oauth2" in request.url.path:
            return httpx.Response(200, json={"access_token": "t", "expires_in": 3600})
        answer = next(a for part, a in routes.items() if part in str(request.url))
        if isinstance(answer, Exception):
            raise answer
        return answer
    monkeypatch.setattr(outlook, "_client", lambda: httpx.Client(transport=httpx.MockTransport(handle)))
    yield seen, routes
    outlook._token.update(value=None, expires=0)


def test_reads_only_the_recruiting_folder(graph):
    seen, routes = graph
    item = {"id": "A", "conversationId": "C", "subject": "Hi", "receivedDateTime": "2027-01-01T00:00:00Z",
            "from": {"emailAddress": {"name": "Owen", "address": "Owen@Example.com"}}, "replyTo": [],
            "body": {"content": "Hello"}, "hasAttachments": True, "isDraft": False}
    routes.update({
        "page2": httpx.Response(200, json={"value": [{"id": "B", "@removed": {}}, {"id": "A", "isRead": True}],
                                           "@odata.deltaLink": f"{outlook.GRAPH}/done"}),
        "/delta": httpx.Response(200, json={"value": [item], "@odata.nextLink": f"{outlook.GRAPH}/page2"}),
        "/mailFolders": httpx.Response(200, json={"value": [{"id": "F"}]}),
    })
    found, cursor = outlook.new_messages(None)
    assert cursor == f"{outlook.GRAPH}/done"
    assert (only(found)["from_email"], only(found)["reply_to"], only(found)["has_files"]) == ("owen@example.com", "Owen@Example.com", True)
    assert "/mailFolders/F/messages/delta" in str(seen[2].url)


@pytest.mark.parametrize("answer, error", [
    (httpx.Response(202), None),
    (httpx.Response(403), outlook.OutlookError),
    (httpx.Response(503), outlook.MaybeSent),
    (httpx.ReadTimeout("slow"), outlook.MaybeSent),
])
def test_reply(graph, answer, error):
    seen, routes = graph
    routes["/reply"] = answer
    if not error:
        outlook.reply("A", "Hello")
        assert json.loads(seen[-1].content) == {"message": {"body": {"contentType": "Text", "content": "Hello"}}}
        return
    with pytest.raises(outlook.OutlookError) as caught:
        outlook.reply("A", "Hello")
    assert type(caught.value) is error


def test_filing_away(graph):
    seen, routes = graph
    routes.update({
        "/move": httpx.Response(201, json={}),
        "childFolders": httpx.Response(200, json={"value": []}),
        "/mailFolders?": httpx.Response(200, json={"value": []}),
        "/mailFolders": httpx.Response(201, json={"id": "NEW"}),
    })
    assert outlook.file_away(["A", "B"]) == ["A", "B"]
    assert json.loads(seen[-1].content) == {"destinationId": "NEW"} and "/messages/B/move" in str(seen[-1].url)
    assert outlook.file_away([]) == []
    routes["/move"] = httpx.Response(403)
    with pytest.raises(outlook.NotAllowed):
        outlook.file_away(["A"])
