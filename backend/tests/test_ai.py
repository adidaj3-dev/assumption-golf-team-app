"""The shared AI connection: the monthly limit, the cost log, and switching companies."""
import json

import anthropic
import httpx
import httpx2
import pytest
from pydantic import BaseModel, Field

import ai


class Answer(BaseModel):
    name: str = Field(max_length=50)
    score: float | None = None


DONE = {"stop_reason": "end_turn", "content": [{"type": "text", "text": '{"name": "Sam", "score": null}'}]}


@pytest.fixture
def claude(db, monkeypatch):
    calls, answers = [], []

    def handle(request):
        calls.append(json.loads(request.content))
        answer = answers.pop(0)
        if isinstance(answer, (httpx2.Response, Exception)):
            if isinstance(answer, Exception):
                raise answer
            return answer
        return httpx2.Response(200, json={
            "id": "msg", "type": "message", "role": "assistant", "model": calls[-1]["model"], "stop_sequence": None,
            "usage": {"input_tokens": 100_000, "output_tokens": 10_000}, **answer})
    http = anthropic.DefaultHttpxClient(transport=httpx2.MockTransport(handle))
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    monkeypatch.setattr(ai, "_client", lambda: anthropic.Anthropic(api_key="test", http_client=http, max_retries=0))
    return calls, answers


def ask(tier="write"):
    return ai.ask("test_job", tier, "Do it.", [ai.data("Email", "Hi")], Answer)


@pytest.mark.parametrize("tier, model, cost", [
    ("read", "claude-haiku-5-5", 0.015), ("write", "claude-sonnet-5-6", 0.30), ("think", "claude-opus-5-6", 0.60)])
def test_each_kind_of_work_has_its_model_and_its_cost_is_saved(db, claude, tier, model, cost):
    claude[1].append(DONE)
    assert ask(tier).name == "Sam"
    row = db.tables["ai_usage"][0]
    assert (row["job"], row["model"], row["cost"]) == ("test_job", model, pytest.approx(cost))
    assert ai.spent_this_month() == pytest.approx(cost)
    assert ("fallbacks" in claude[0][0]) == (tier != "read")
    schema = claude[0][0]["output_config"]["format"]["schema"]
    assert schema["required"] == ["name", "score"] and schema["additionalProperties"] is False


def test_the_monthly_limit_stops_a_call_before_it_is_made(db, claude):
    db.add("ai_usage", {"id": 1, "job": "weekly_report", "cost": 24.99, "created_at": ai.datetime.now(ai.timezone.utc).isoformat()},
           {"id": 2, "job": "old", "cost": 99, "created_at": "2020-01-01T00:00:00+00:00"})
    with pytest.raises(ai.AiDown, match="limit of .25 is reached"):
        ask()
    assert claude[0] == [] and ai._held == 0
    assert ai.status()["spent"] == 24.99


def test_a_paid_for_answer_counts_even_when_it_is_no_use(db, claude):
    claude[1].append({"stop_reason": "max_tokens", "content": [{"type": "text", "text": '{"name'}]})
    with pytest.raises(ai.AiError):
        ask()
    claude[1].append(httpx2.ReadTimeout("slow"))
    with pytest.raises(ai.AiDown):
        ask()
    assert [r["cost"] > 0 for r in db.tables["ai_usage"]] == [True, True] and ai._held == 0


def test_a_refused_email_goes_to_the_next_model_up(db, claude):
    claude[1].extend([{"stop_reason": "refusal", "content": []}, DONE])
    assert ask("read").name == "Sam"
    assert [c["model"] for c in claude[0]] == ["claude-haiku-5-5", "claude-sonnet-5-6"]


@pytest.mark.parametrize("status, kind", [(401, ai.AiDown), (429, ai.AiDown), (529, ai.AiDown), (400, ai.AiError)])
def test_errors(db, claude, status, kind):
    claude[1].append(httpx2.Response(status, json={"type": "error", "error": {"type": "x", "message": "No"}}))
    with pytest.raises(ai.AiError) as caught:
        ask()
    assert type(caught.value) is kind and not db.tables.get("ai_usage")


def test_searches_are_paid_for_too(db, claude):
    usage = {"input_tokens": 0, "output_tokens": 0, "server_tool_use": {"web_search_requests": 3, "web_fetch_requests": 0}}
    claude[1].append({"stop_reason": "tool_use", "usage": usage, "content": [
        {"type": "tool_use", "id": "t", "name": "save_answer", "input": {"name": "Sam", "score": 1}}]})
    found, seen = ai.search("look", "read", "Look.", [ai.data("Who", "Sam")], Answer, 5, ["clippd.com"])
    assert found.score == 1 and seen == "" and db.tables["ai_usage"][0]["cost"] == pytest.approx(0.03)
    assert claude[0][0]["tools"][0]["blocked_domains"] == ["clippd.com"]


# --- another company's AI ---

@pytest.fixture
def school(db, monkeypatch):
    calls, answers = [], []

    def handle(request):
        calls.append(request)
        return answers.pop(0)
    monkeypatch.setattr(ai, "_http", lambda: httpx.Client(transport=httpx.MockTransport(handle)))
    for name, value in {
        "AI_PROVIDER": "openai", "AI_API_KEY": "k", "AI_BASE_URL": "https://school.openai.azure.com/openai/v1/",
        "AI_MODEL_READ": "small", "AI_MODEL_WRITE": "medium", "AI_MODEL_THINK": "large",
        "AI_PRICE_READ": "0.1/0.4", "AI_PRICE_WRITE": "2/8", "AI_PRICE_THINK": "5/20",
    }.items():
        monkeypatch.setenv(name, value)
    return calls, answers


def reply(content='{"name": "Sam", "score": 2}', **changes):
    return httpx.Response(200, json={"usage": {"prompt_tokens": 1_000_000, "completion_tokens": 0}, "choices": [
        {"finish_reason": "stop", "message": {"content": content, "refusal": None}, **changes}]})


def test_the_schools_ai(db, school):
    calls, answers = school
    answers.append(reply())
    pdf = ai.file("resume.pdf", "application/pdf", b"%PDF")
    assert ai.ask("j", "write", "Do it.", [pdf, ai.file("a.png", "image/png", b"x")], Answer).score == 2
    sent = json.loads(calls[0].content)
    assert str(calls[0].url) == "https://school.openai.azure.com/openai/v1/chat/completions" and calls[0].headers["api-key"] == "k"
    assert (sent["model"], sent["response_format"]["json_schema"]["strict"]) == ("medium", True)
    assert [p["type"] for p in sent["messages"][1]["content"]] == ["file", "image_url"]
    assert db.tables["ai_usage"][0]["cost"] == 2
    with pytest.raises(ai.AiError, match="can't search"):
        ai.search("j", "read", "", [], Answer, 5, [])


@pytest.mark.parametrize("answer, kind", [
    (httpx.Response(401), ai.AiDown), (httpx.Response(400, text="bad"), ai.AiError), (httpx.Response(200, text="<html>"), ai.AiError),
    (reply(finish_reason="length"), ai.AiError), (reply(message={"content": None, "refusal": "No"}), ai.AiError)])
def test_the_schools_ai_failing(db, school, answer, kind):
    school[1].append(answer)
    with pytest.raises(ai.AiError) as caught:
        ask()
    assert type(caught.value) is kind


def test_what_is_missing_is_said_plainly(db, school, monkeypatch):
    assert ai.configured() and ai.setup_problem() is None
    monkeypatch.delenv("AI_PRICE_THINK")
    assert "AI_PRICE_THINK" in ai.setup_problem()  # with no price, the limit would mean nothing
    monkeypatch.setenv("AI_PRICE_THINK", "0/0")
    assert ai.configured()
    monkeypatch.setenv("AI_PROVIDER", "other")
    with pytest.raises(ai.AiDown, match="claude or openai"):
        ask()
    monkeypatch.setenv("AI_MONTHLY_CAP", "nan")
    assert ai.monthly_cap() == 25
