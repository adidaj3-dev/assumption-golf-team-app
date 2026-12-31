"""The one place this app talks to an AI. Everything that needs one calls
ask() or search() here, so three things hold everywhere:

  1. The AI company can be changed with settings on Railway, not new code.
  2. Every call's cost is written down in the ai_usage table.
  3. All of it together stops at one monthly limit ($25 unless changed).

An AI here only ever returns information. It has no way to send an email or
change a record, whatever it reads.

Settings (RECRUITING.md explains them):
  AI_PROVIDER     "claude" (the default), or "openai" for OpenAI and the many
                  services that speak its format, such as Azure OpenAI
  ANTHROPIC_API_KEY                     the key for "claude"
  AI_API_KEY, AI_BASE_URL               the key and address for "openai"
  AI_MODEL_READ, _WRITE, _THINK         a different model for a kind of work
  AI_PRICE_READ, _WRITE, _THINK         its price, as "in/out" dollars per million tokens
  AI_MONTHLY_CAP                        dollars
"""
import base64
import json
import logging
import os
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from urllib.parse import urlparse

import anthropic
import httpx
from pydantic import BaseModel

import main

log = logging.getLogger("uvicorn.error")

# Cheap for the many small jobs, stronger where the words or the thinking matter.
# "read" sorts and pulls out facts, "write" writes to people, "think" gives advice.
CLAUDE = {"read": "claude-haiku-5-5", "write": "claude-sonnet-5-6", "think": "claude-opus-5-6"}

# Dollars per million tokens, in and out. A token is about three quarters of a word.
# From https://platform.claude.com/docs/en/about-claude/pricing in December 2026.
PRICES = {
    "claude-haiku-5-5": (0.10, 0.50), "claude-sonnet-5-6": (2, 10), "claude-opus-5-6": (4, 20),
    "claude-sonnet-5": (2, 10), "claude-opus-4-8": (5, 25),  # these two step in when a safety filter misfires
}
LONG_PROMPT = {"claude-haiku-5-5": (100_000, (0.50, 2.50))}  # it costs more past this many tokens
SEARCH_PRICE = 0.01

# If Claude's safety filter declines something by mistake, another Claude model tries it. Haiku doesn't have this.
FALLBACK = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
TIMEOUT = 240


class AiError(Exception):
    """The AI couldn't do this job. The message is written for the coach."""


class AiDown(AiError):
    """No AI right now: no key, an outage, or the monthly limit. Try again later."""


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------

def _setting(name: str) -> str:
    return (os.environ.get(name) or "").strip()


def _provider() -> str:
    return _setting("AI_PROVIDER").lower() or "claude"


def _model(tier: str) -> str:
    return _setting(f"AI_MODEL_{tier.upper()}") or (CLAUDE[tier] if _provider() == "claude" else "")


def _price(tier: str) -> tuple | None:
    """Dollars per million tokens, in and out. None when nobody has said."""
    typed = _setting(f"AI_PRICE_{tier.upper()}")
    if not typed:
        return PRICES.get(_model(tier))
    try:
        cost_in, cost_out = (float(p) for p in typed.split("/"))
    except ValueError:
        return None
    return (cost_in, cost_out) if cost_in >= 0 and cost_out >= 0 else None


def setup_problem() -> str | None:
    """What is missing before any AI can be used, in plain words."""
    provider = _provider()
    if provider == "claude":
        if not _setting("ANTHROPIC_API_KEY"):
            return "No AI is connected. Add ANTHROPIC_API_KEY on Railway, or the settings for the school's AI."
    elif provider == "openai":
        if not (_setting("AI_API_KEY") and _setting("AI_BASE_URL").startswith("https://")):
            return "The school's AI needs AI_API_KEY and AI_BASE_URL (starting with https) on Railway."
    else:
        return f'AI_PROVIDER is "{provider}". It has to be claude or openai.'
    for tier in CLAUDE:
        if not _model(tier):
            return f"Add AI_MODEL_{tier.upper()} on Railway, the name of the model to use."
        if not _price(tier):  # the monthly limit can't work without it
            return f'Add AI_PRICE_{tier.upper()} on Railway, such as "2/10". Use "0/0" if the school pays.'
    return None


def configured() -> bool:
    return setup_problem() is None


def can_search() -> bool:
    """Only Claude's own web search is connected."""
    return _provider() == "claude"


def monthly_cap() -> float:
    try:
        cap = float(_setting("AI_MONTHLY_CAP") or 25)
    except ValueError:
        return 25.0
    return cap if cap >= 0 else 25.0  # false for "nan" too


# ---------------------------------------------------------------------------
# The monthly limit
# ---------------------------------------------------------------------------

_lock = threading.Lock()
_held = 0.0  # set aside for calls that haven't come back yet


def _usage_this_month() -> list:
    start = datetime.now(main.TEAM_TIMEZONE).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    return main._fetch_all(lambda: main.supabase.table("ai_usage").select("id, job, cost")
                           .gte("created_at", start.astimezone(timezone.utc).isoformat()).order("id"))


def spent_this_month() -> float:
    return sum(float(r["cost"]) for r in _usage_this_month())


def status() -> dict:
    """For the coach's screens."""
    jobs = {}
    for r in _usage_this_month():
        jobs[r["job"]] = jobs.get(r["job"], 0) + float(r["cost"])
    return {"configured": configured(), "problem": setup_problem(), "provider": _provider(), "can_search": can_search(),
            "spent": round(sum(jobs.values()), 2), "cap": monthly_cap(),
            "jobs": [{"job": j, "cost": round(c, 2)} for j, c in sorted(jobs.items(), key=lambda x: -x[1])]}


@contextmanager
def _room_for(most: float):
    """Sets aside the most a call could cost before it is made, so a big one
    can't start with only a few cents left, and two at once can't both take
    the last of the money."""
    global _held
    with _lock:
        try:
            spent = spent_this_month()
        except Exception:
            log.exception("Couldn't add up this month's AI cost")
            raise AiDown("Couldn't check this month's AI spending, so nothing was asked.")
        if most and spent + _held + most > monthly_cap():
            raise AiDown(f"This month's AI limit of ${monthly_cap():g} is reached (${spent:.2f} used). "
                         "AI work starts again next month, or when you raise the limit.")
        _held += most
    try:
        yield
    finally:
        with _lock:
            _held -= most


def _record(job: str, model: str, tokens_in: int, tokens_out: int, searches: int, cost: float):
    try:
        main.supabase.table("ai_usage").insert({
            "job": job, "model": model, "tokens_in": tokens_in, "tokens_out": tokens_out, "searches": searches,
            "cost": round(cost, 6), "created_at": datetime.now(timezone.utc).isoformat(),
        }).execute()
    except Exception:  # the answer is already paid for, so don't lose it too
        log.exception("Couldn't save an AI cost of $%.4f", cost)


def _cost(prices: tuple, tokens_in: int, tokens_out: int) -> float:
    return (tokens_in * prices[0] + tokens_out * prices[1]) / 1_000_000


def _most(tier: str, content: list, max_tokens: int, searches: int = 0) -> float:
    """The most a call is likely to cost. Generous, because it is only set aside."""
    tokens = 4_000 + 30_000 * searches
    for block in content:
        size = len(json.dumps(block))
        # A picture is at most a few thousand tokens. A PDF is about 3,000 a page, and its size says little.
        tokens += {"image": 5_000, "document": 60_000}.get(block["type"], size // 3)
    return _cost(_price(tier), tokens, max_tokens) + searches * SEARCH_PRICE


# ---------------------------------------------------------------------------
# What the rest of the app uses
# ---------------------------------------------------------------------------

def data(label: str, value) -> dict:
    """Information handed to the AI. JSON, so nothing in it can pass for the
    end of the information and the start of new instructions."""
    return {"type": "text", "text": f"{label}:\n{json.dumps(value, ensure_ascii=False, default=str)}"}


def file(name: str, media_type: str, contents: bytes) -> dict:
    """A PDF, PNG or JPEG for the AI to look at."""
    return {"type": "document" if media_type == "application/pdf" else "image", "source": {
        "type": "base64", "media_type": media_type, "data": base64.b64encode(contents).decode()},
        **({"title": name[:200]} if media_type == "application/pdf" else {})}


def ask(job: str, tier: str, system: str, content: list, shape: type[BaseModel], effort: str = "medium",
        max_tokens: int = 16000) -> BaseModel:
    """Asks once and returns `shape`, filled in. `job` names the work in the cost
    log; `tier` is "read", "write" or "think"."""
    _needs_setup()
    with _room_for(_most(tier, content, max_tokens)):
        send = _ask_claude if _provider() == "claude" else _ask_openai
        text, stopped = send(job, tier, system, content, shape, effort, max_tokens)
    if stopped == "refusal" and tier == "read" and _provider() == "claude":
        # Haiku has no understudy of its own, so the next model up reads this one.
        return ask(job, "write", system, content, shape, effort, max_tokens)
    if stopped:
        raise AiError(f"The AI stopped before finishing ({stopped}).")
    try:
        return shape.model_validate_json(text)
    except ValueError:
        raise AiError("The AI's answer came back incomplete. It will be tried again.")


def _needs_setup():
    problem = setup_problem()
    if problem:
        raise AiDown(problem)


# ---------------------------------------------------------------------------
# Claude
# ---------------------------------------------------------------------------

def _client() -> anthropic.Anthropic:
    return anthropic.Anthropic(timeout=TIMEOUT)


def _send_claude(job: str, tier: str, most: float, **request):
    """One request, with its cost written down and its errors in plain words."""
    try:
        answer = _client().beta.messages.create(model=_model(tier), **({} if tier == "read" else FALLBACK), **request)
    except anthropic.AuthenticationError:
        raise AiDown("The AI didn't accept the key. Check ANTHROPIC_API_KEY on Railway.")
    except anthropic.RateLimitError:
        raise AiDown("The AI is over its usage limit right now. It will be tried again.")
    except anthropic.APITimeoutError:
        _record(job, _model(tier), 0, 0, 0, most)  # it may have been charged for, so count it
        raise AiDown("The AI took too long. It will be tried again.")
    except anthropic.APIConnectionError:
        raise AiDown("Couldn't reach the AI. It will be tried again.")
    except anthropic.APIStatusError as e:
        # 5xx is an outage; 402 and 403 are about billing or the key.
        if e.status_code >= 500 or e.status_code in (402, 403) or "credit balance" in str(e.message):
            raise AiDown(f"The AI isn't available ({e.status_code}): {e.message}"[:300])
        raise AiError(f"The AI answered with an error ({e.status_code}): {e.message}"[:300])
    used = answer.usage
    tokens_in = used.input_tokens + (used.cache_creation_input_tokens or 0) + (used.cache_read_input_tokens or 0)
    searches = used.server_tool_use.web_search_requests if used.server_tool_use else 0
    prices = _price(tier)
    if not _setting(f"AI_PRICE_{tier.upper()}"):
        prices = PRICES.get(answer.model, prices)
        limit, higher = LONG_PROMPT.get(answer.model, (None, None))
        if limit and tokens_in > limit:
            prices = higher
    _record(job, answer.model, tokens_in, used.output_tokens, searches,
            _cost(prices, tokens_in, used.output_tokens) + searches * SEARCH_PRICE)
    return answer


def _ask_claude(job, tier, system, content, shape, effort, max_tokens) -> tuple:
    answer = _send_claude(
        job, tier, _most(tier, content, max_tokens), max_tokens=max_tokens, system=system,
        messages=[{"role": "user", "content": content}],
        output_config={"effort": effort, "format": {"type": "json_schema", "schema": _schema(shape)}},
    )
    text = "".join(b.text for b in answer.content if b.type == "text")
    return text, None if answer.stop_reason == "end_turn" else answer.stop_reason


def _schema(shape: type[BaseModel]) -> dict:
    """The shape as JSON Schema, in the strict form both companies ask for:
    every field present, and none added. Pydantic still checks the limits."""
    schema = anthropic.transform_schema(shape)

    def tighten(node):
        if isinstance(node, dict):
            node.pop("default", None)
            if "enum" in node:
                node.setdefault("type", "string")
            if node.get("type") == "object" and isinstance(node.get("properties"), dict):
                node.update(required=list(node["properties"]), additionalProperties=False)
                for part in node["properties"].values():
                    tighten(part)
            for key in ("$defs", "items", "anyOf"):
                part = node.get(key)
                for item in part.values() if key == "$defs" and part else part if isinstance(part, list) else [part]:
                    tighten(item)
    tighten(schema)
    return schema


def search(job: str, tier: str, system: str, content: list, shape: type[BaseModel], max_searches: int,
           never: list) -> tuple[BaseModel, str]:
    """Lets the AI search the web, then fill in `shape`. Also returns everything
    the searches really found, so the caller can check the answer against it.
    Sites in `never` are left out."""
    _needs_setup()
    if not can_search():
        raise AiError("The AI you use can't search the web from here.")
    tools = [
        {"type": "web_search_20260318", "name": "web_search", "max_uses": max_searches, "blocked_domains": never},
        {"name": "save_answer", "description": "Saves the finished answer. Call it once, after searching.",
         "strict": True, "input_schema": _schema(shape)},
    ]
    messages, seen, container = [{"role": "user", "content": content}], "", {}
    most = _most(tier, content, 16000, max_searches)
    for _ in range(4):
        with _room_for(most):
            answer = _send_claude(job, tier, most, max_tokens=16000, system=system, tools=tools, messages=messages,
                                  output_config={"effort": "medium"}, **container)
        if answer.container:
            container = {"container": answer.container.id}
        # What the search tools returned, and nothing the AI wrote itself.
        seen += "\n".join(b.to_json() for b in answer.content if b.type.endswith("_tool_result"))
        messages.append({"role": "assistant", "content": answer.content})
        if answer.stop_reason == "pause_turn":  # a long search: ask it to carry on
            continue
        call = next((b for b in answer.content if b.type == "tool_use" and b.name == "save_answer"), None)
        if answer.stop_reason == "tool_use" and call:
            try:
                return shape.model_validate(call.input), seen
            except ValueError:
                break
        if answer.stop_reason != "end_turn":
            break
        messages.append({"role": "user", "content": "Now call save_answer."})
    raise AiError("The AI couldn't finish searching.")


# ---------------------------------------------------------------------------
# OpenAI, and services that speak its format
# https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/structured-outputs
# ---------------------------------------------------------------------------

def _http() -> httpx.Client:
    return httpx.Client(timeout=TIMEOUT)


def _openai_part(block: dict) -> dict:
    if block["type"] == "text":
        return block
    source = block["source"]
    url = f"data:{source['media_type']};base64,{source['data']}"
    if block["type"] == "document":
        return {"type": "file", "file": {"filename": block.get("title") or "attachment.pdf", "file_data": url}}
    return {"type": "image_url", "image_url": {"url": url}}


def _ask_openai(job, tier, system, content, shape, effort, max_tokens) -> tuple:
    """`effort` isn't passed on: not every model takes it."""
    base, model = _setting("AI_BASE_URL").rstrip("/"), _model(tier)
    headers = {"Authorization": f"Bearer {_setting('AI_API_KEY')}"}
    if (urlparse(base).hostname or "").endswith(".azure.com"):
        headers = {"api-key": _setting("AI_API_KEY")}
    try:
        with _http() as client:
            answer = client.post(f"{base}/chat/completions", headers=headers, json={
                "model": model, "max_completion_tokens": max_tokens,
                "messages": [{"role": "system", "content": system},
                             {"role": "user", "content": [_openai_part(b) for b in content]}],
                "response_format": {"type": "json_schema", "json_schema": {
                    "name": shape.__name__, "strict": True, "schema": _schema(shape)}},
            })
    except httpx.TimeoutException:
        _record(job, model, 0, 0, 0, _most(tier, content, max_tokens))
        raise AiDown("The AI took too long. It will be tried again.")
    except httpx.HTTPError:
        raise AiDown("Couldn't reach the AI. Check AI_BASE_URL on Railway if this keeps happening.")
    if answer.status_code in (401, 402, 403, 404, 429) or answer.status_code >= 500:
        raise AiDown(f"The AI isn't available ({answer.status_code}). Check the key, address and model names if this keeps happening.")
    try:
        if answer.status_code != 200:
            raise AiError(f"The AI answered with an error ({answer.status_code}): {answer.text}"[:300])
        body = answer.json()
        used, choice = body["usage"], body["choices"][0]
        tokens_in, tokens_out = used["prompt_tokens"], used["completion_tokens"]
        text, refused, why = choice["message"].get("content"), choice["message"].get("refusal"), choice["finish_reason"]
    except (ValueError, KeyError, IndexError, TypeError, AttributeError):
        # An answer with no token count can't be priced, so it is counted at the most it could be.
        _record(job, model, 0, 0, 0, _most(tier, content, max_tokens))
        raise AiError("The AI's answer wasn't in a form this app understands.")
    _record(job, model, tokens_in, tokens_out, 0, _cost(_price(tier), tokens_in, tokens_out))
    return text or "", "refusal" if refused else None if why == "stop" else why
