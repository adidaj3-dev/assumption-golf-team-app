"""The recruiting assistant: reads recruiting emails, keeps the prospect list,
and leaves a reply for the coach to approve.

What happens to each email, in order:
  1. The AI reads it and pulls out the facts             (recruiting_ai.read_email)
  2. The facts go on the recruit's record                (_save_facts)
  3. The coach's rules are applied, by plain arithmetic  (judge)
  4. Only for those who pass, the AI checks their
     results on public web pages                         (recruiting_ai.check_online)
  5. The AI drafts a reply                               (recruiting_ai.draft_reply)
  6. The coach reads it, changes it, and presses Send    (send_draft)
  7. The answered email is filed away in Outlook         (_file_away)

With no AI connected, the coach types the facts in (enter_facts), step 4 is
skipped, and step 5 starts from a plain template. Everything else is the same.

Three rules everything here follows:
  1. Nothing is sent unless the coach presses Send on that exact reply.
  2. Whether someone meets the standard is worked out here, never by the AI.
  3. Only the coach can see any of it, and the real standards are kept in the
     database, because this code is public.
"""
import logging
import re
import threading
from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal, Optional
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

import ai
import main
import outlook
import recruiting_ai
import recruiting_samples

log = logging.getLogger("uvicorn.error")

CHECK_EVERY_MINUTES = 5
MAX_ATTEMPTS = 3
MAX_READS_A_DAY = 60        # each one costs money, so a flood of email can't run up a bill
STUCK_AFTER = timedelta(minutes=20)
MAX_BODY = 60_000           # characters. Far longer than any real email


def _coach_only(player=Depends(main.get_current_player)) -> dict:
    main._require_coach(player)
    return player


# Every route hangs off this router, so none can forget the check.
router = APIRouter(prefix="/recruiting", dependencies=[Depends(_coach_only)])


def _table(name: str):
    return main.supabase.table(name)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _one(table: str, row_id) -> dict:
    rows = _table(table).select("*").eq("id", str(row_id)).limit(1).execute().data
    if not rows:
        raise HTTPException(404, "Not found. It may have been deleted already.")
    return rows[0]


def _settings() -> dict:
    return _table("recruiting_settings").select("*").eq("id", 1).single().execute().data


def _save_settings(**changes):
    _table("recruiting_settings").update(changes).eq("id", 1).execute()


# ---------------------------------------------------------------------------
# The coach's rules
# ---------------------------------------------------------------------------

class TeamCriteria(BaseModel):
    """`meets` and `close` are the highest score that still counts as each."""
    scoring_meets: float = Field(ge=60, le=120)
    scoring_close: float = Field(ge=60, le=120)
    handicap_meets: float = Field(ge=-10, le=40)
    handicap_close: float = Field(ge=-10, le=40)
    gpa_min: float = Field(ge=0, le=4)
    grad_years: list[Annotated[int, Field(ge=2020, le=2050)]] = Field(default=[], max_length=10)  # empty = any


class Criteria(BaseModel):
    men: TeamCriteria
    women: TeamCriteria


# Made-up numbers to get started with, NOT the team's real standards.
PLACEHOLDER = Criteria(
    men=TeamCriteria(scoring_meets=75, scoring_close=77, handicap_meets=2, handicap_close=4, gpa_min=3.0),
    women=TeamCriteria(scoring_meets=80, scoring_close=83, handicap_meets=6, handicap_close=9, gpa_min=3.0),
).model_dump()


def _number(value: float) -> str:
    return f"{value:g}"


def _handicap(value: float) -> str:
    return f"+{-value:g}" if value < 0 else f"{value:g}"


def judge(recruit: dict, criteria: dict) -> tuple[str, list]:
    """How a recruit compares with the coach's rules, and why. Scoring average
    counts first; a handicap is only used when there is no average."""
    if not recruit["team"]:
        return "unknown", ["Men's or women's team isn't known yet"]
    rules = criteria[recruit["team"]]
    grades, reasons = [], []

    def grade(result: str, reason: str):
        grades.append(result)
        reasons.append(reason)

    for field, label, show in (("scoring_average", "Scoring average", _number), ("handicap", "Handicap", _handicap)):
        value = recruit[field]
        if value is None:
            continue
        key = field.split("_")[0]
        meets, close = rules[f"{key}_meets"], rules[f"{key}_close"]
        result = "meets" if value <= meets else "close" if value <= close else "below"
        grade(result, f"{label} {show(value)}, your standard is {show(meets)}")
        break
    else:
        grade("unknown", "No scoring average or handicap given")

    gpa, scale = recruit["gpa"], recruit["gpa_scale"]
    if gpa is None:
        grade("unknown", "No GPA given")
    elif scale not in (None, 4) or gpa > 4:
        grade("unknown", f"GPA {_number(gpa)} isn't on a 4.0 scale, so compare it yourself")
    else:
        grade("meets" if gpa >= rules["gpa_min"] else "below", f"GPA {_number(gpa)}, your minimum is {_number(rules['gpa_min'])}")

    if recruit["grad_year"] is None:
        grade("unknown", "No graduation year given")
    elif rules["grad_years"] and recruit["grad_year"] not in rules["grad_years"]:
        grade("below", f"You aren't recruiting {recruit['grad_year']} for this team")

    # The weakest part decides. "below" beats "unknown": more facts wouldn't change it.
    return next(g for g in ("below", "unknown", "close", "meets") if g in grades), reasons


# ---------------------------------------------------------------------------
# From an email to a recruit's record
# ---------------------------------------------------------------------------

FACTS = ("team", "full_name", "email", "phone", "grad_year", "hometown", "high_school", "current_college", "gpa",
         "gpa_scale", "test_scores", "intended_major", "scoring_average", "handicap")
LIMITS = {"grad_year": (2020, 2050), "gpa": (0, 100), "gpa_scale": (1, 100), "scoring_average": (55, 150), "handicap": (-10, 54)}
NO_REPLY = re.compile(r"no-?_?reply|do-?_?not-?_?reply", re.I)

# Words that could commit the school to something. The coach is warned before sending.
PROMISES = re.compile(
    r"scholarship|financial aid|\boffer(?:ed|ing|s)?\b|guarantee|roster spot|spot on (?:the|our) (?:team|roster)"
    r"|commit(?:ted|ment)?\b|admitted|admission|acceptance|official visit|full ride|\$\s?\d", re.I)


def _clean(reading: recruiting_ai.Reading) -> tuple[dict, list]:
    """The facts worth saving. A number that can't be right is left out."""
    facts, notes = {}, []
    for field in FACTS:
        value = getattr(reading, field)
        if isinstance(value, str):
            value = value.strip()[:300] or None
        if value is not None and field in LIMITS and not LIMITS[field][0] <= value <= LIMITS[field][1]:
            notes.append(f"The {field.replace('_', ' ')} was read as {value}, which can't be right")
            value = None
        if value is not None:
            facts[field] = value
    if "email" in facts:
        facts["email"] = facts["email"].lower()
    return facts, notes


def _find_recruit(message: dict, reading, facts: dict) -> Optional[dict]:
    """The recruit this email is about, if they're already on the list. Only a
    matching conversation or email address counts: a shared name doesn't."""
    if message["recruit_id"]:  # a second try at the same email
        return _one("recruits", message["recruit_id"])
    return _known_sender(message, facts.get("email") or (message["from_email"] if reading.kind == "recruit" else None))


def _known_sender(message: dict, address: Optional[str]) -> Optional[dict]:
    if message["conversation_id"]:
        earlier = (_table("recruit_messages").select("recruit_id").eq("conversation_id", message["conversation_id"])
                   .not_.is_("recruit_id", "null").limit(1).execute().data)
        if earlier:
            return _one("recruits", earlier[0]["recruit_id"])
    if address:
        found = (_table("recruits").select("*").eq("email", address)
                 .eq("is_sample", message["is_sample"]).limit(1).execute().data)
        if found:
            return found[0]
    return None


def _add_new(old: list, new: list, key) -> list:
    """`new` joined onto `old`, with a repeat replacing the earlier one."""
    merged = {key(item): item for item in old}
    merged.update({key(item): item for item in new})
    return list(merged.values())


def _add_recruit(**facts) -> tuple[dict, list]:
    """A new record, and what to tell the coach about it."""
    # Every column is set, so the record reads the same here as from the database.
    recruit = {**dict.fromkeys(FACTS), "id": str(uuid4()), "coach_set": [], "checks": [], "checked_at": None,
               "results": [], "rankings": [], "links": [], "summary": None, "fit": "unknown", "fit_reasons": [],
               "review_reasons": [], "stage": "new", "coach_notes": None, "is_sample": False,
               "created_at": _now().isoformat(), "updated_at": _now().isoformat(), **facts}
    _table("recruits").insert(recruit).execute()
    same_name = (_table("recruits").select("id").eq("full_name", recruit["full_name"])
                 .eq("is_sample", recruit["is_sample"]).neq("id", recruit["id"]).limit(1).execute().data)
    return recruit, ["Someone with the same name is already on your list"] if same_name else []


def _save_facts(message: dict, reading) -> tuple[dict, list, bool]:
    """Creates or updates the recruit. Returns the record, what to tell the
    coach, and whether there is anything new to check online."""
    facts, notes = _clean(reading)
    recruit = _find_recruit(message, reading, facts)
    if reading.kind == "recruit":
        facts.setdefault("email", message["from_email"])
    before = recruit or {"results": [], "rankings": [], "links": [], "coach_set": []}
    claims = {
        "results": _add_new(before["results"], [r.model_dump() for r in reading.results],
                            lambda r: (r["tournament"].lower(), r["date"])),
        "rankings": _add_new(before["rankings"], [r.model_dump() for r in reading.rankings], lambda r: r["source"].lower()),
    }
    changes = {k: v for k, v in facts.items() if k not in before["coach_set"]}
    changes.update(
        claims, summary=reading.summary, updated_at=_now().isoformat(),
        links=_add_new(before["links"], [u for u in reading.links if u.lower().startswith(("http://", "https://"))], str),
    )
    if recruit:
        _table("recruits").update(changes).eq("id", recruit["id"]).execute()
    else:
        changes.setdefault("full_name", f"Unknown ({message['from_name'] or message['from_email'] or 'no sender'})")
        recruit, same_name = _add_recruit(is_sample=message["is_sample"], **changes)
        notes += same_name
    _table("recruit_messages").update({"recruit_id": recruit["id"]}).eq("id", message["id"]).execute()
    saved = {**recruit, **changes}
    has_claims = bool(claims["results"] or claims["rankings"])
    new_claims = not saved["checked_at"] or any(claims[k] != before[k] for k in claims)
    return saved, notes, has_claims and new_claims


def _process(message: dict):
    """Everything that happens to one email. Can safely be run again."""
    if message["is_sample"]:
        files, skipped = recruiting_samples.files(message), []
    elif message["outlook_id"] and message["attachments"]:
        files, skipped = outlook.attachments(message["outlook_id"])
        _table("recruit_messages").update({"attachments": [f[0] for f in files] + skipped}).eq("id", message["id"]).execute()
    else:
        files, skipped = [], []
    reading, unopened = recruiting_ai.read_email(message, files)

    if reading.kind == "not_recruiting":
        # Not ours to keep. The sender and subject stay, so the coach can catch a mistake.
        _finish(message, "ignored", body=None)
        return
    if reading.several_recruits:
        _finish(message, "failed", error="This email is about several recruits, so read this one yourself.")
        return

    recruit, notes, new_claims = _save_facts(message, reading)
    notes += reading.concerns
    notes += [f"Couldn't open the attachment {name}" for name in skipped + unopened]
    if len(message["body"] or "") >= MAX_BODY:
        notes.append("The email was very long, so only the first part was read")

    settings = _settings()
    changes = {}
    changes["fit"], changes["fit_reasons"] = judge(recruit, settings["criteria"] or PLACEHOLDER)
    if changes["fit"] == "close":
        notes.append("Close to your standard, so it's your call")
    if recruit["stage"] == "closed" and changes["fit"] in ("meets", "close"):
        notes.insert(0, "You turned them down before, and they look better now")
        changes["stage"] = "new"
    if changes["fit"] == "meets" and new_claims:  # searching costs the most, so only for those who pass
        try:
            changes.update(checks=recruiting_ai.check_online(recruit), checked_at=_now().isoformat())
        except ai.AiError as e:
            notes.append(f"The online check didn't finish. {e}")
    recruit.update(changes)
    notes += _differences(recruit)
    notes += [ASKS + q for q in reading.questions]
    _answer(message, recruit, settings, notes, reading.questions)
    _table("recruits").update({**changes, "review_reasons": notes}).eq("id", recruit["id"]).execute()
    _finish(message, "done")


ASKS = "They ask: "


def _differences(recruit: dict) -> list:
    return [f"Online check: {c['claim']}. {c['found']}" for c in recruit["checks"] if c["status"] == "different"]


def _answer(message: dict, recruit: dict, settings: dict, notes: list, questions: list):
    """Leaves a reply for the coach, or adds to `notes` why there isn't one."""
    if recruit["current_college"]:
        notes.insert(0, f"Enrolled at {recruit['current_college']}. Check with compliance and the transfer portal before "
                        "you answer. No reply was drafted")
    elif NO_REPLY.search(message["reply_to"] or "") or not message["reply_to"]:
        notes.insert(0, "This came from an address that can't take a reply. No reply was drafted")
    else:
        problem = _write_draft(recruit, message, settings, questions)
        if problem:
            notes.insert(0, problem)


# An email with everything personal taken out.
EMPTY = dict.fromkeys(("from_name", "from_email", "reply_to", "subject", "body"))


def _finish(message: dict, status: str, **changes):
    _table("recruit_messages").update(
        {"status": status, "status_at": _now().isoformat(), "error": None, **changes}).eq("id", message["id"]).execute()


def _write_draft(recruit: dict, message: dict, settings: dict, questions: list, note: str = "") -> Optional[str]:
    """Leaves a reply for the coach. It replaces one that was still waiting.
    Returns why not, if a reply couldn't be left."""
    busy = (_table("recruit_drafts").select("id").eq("recruit_id", recruit["id"])
            .in_("status", ["sending", "unsure"]).limit(1).execute().data)
    if busy:
        return "Sort out the last reply first: Outlook never confirmed it. Then write a new one"
    if ai.configured():
        history = [m for m in _messages(recruit["id"]) if m["id"] != message["id"] and m["sent_at"] < message["sent_at"]]
        body = recruiting_ai.draft_reply(recruit, message, history, settings["guidance"], questions, note)
        if settings["signature"]:
            body = f"{body}\n\n{settings['signature']}"
    else:
        body = recruiting_ai.template_reply(recruit, message, settings["signature"])
    (_table("recruit_drafts").update({"status": "discarded"})
     .eq("recruit_id", recruit["id"]).eq("status", "waiting").execute())
    _table("recruit_drafts").insert({
        "recruit_id": recruit["id"], "message_id": message["id"], "body": body, "warnings": _warnings(body), "fit": recruit["fit"],
        "status": "waiting", "is_sample": recruit["is_sample"], "created_at": _now().isoformat(),
    }).execute()
    return None


def _warnings(body: str) -> list:
    """Words in a reply that could sound like a promise."""
    return sorted({m.group(0).lower() for m in PROMISES.finditer(body)})


def _messages(recruit_id: str) -> list:
    return main._fetch_all(
        lambda: _table("recruit_messages").select("*").eq("recruit_id", recruit_id).order("sent_at").order("id"))


# ---------------------------------------------------------------------------
# Running around the clock
# ---------------------------------------------------------------------------

_wake = threading.Event()
_working = threading.Lock()


def _collect():
    """Saves new Outlook emails, to be read next."""
    found, cursor = outlook.new_messages(_settings()["mail_cursor"])
    for m in {m["outlook_id"]: m for m in found}.values():
        if _table("recruit_messages").select("id").eq("outlook_id", m["outlook_id"]).limit(1).execute().data:
            continue
        _add_message(**m)
    # Only moved on once every email is saved, so a crash can't lose one.
    _save_settings(mail_cursor=cursor)


def _add_message(has_files: bool = False, **fields):
    fields["body"] = (fields["body"] or "")[:MAX_BODY]
    _table("recruit_messages").insert({
        "id": str(uuid4()), "recruit_id": None, "direction": "in", "status": "new", "attempts": 0, "error": None,
        "outlook_id": None, "conversation_id": None, "is_sample": False, "attachments": ["(not opened yet)"] if has_files else [],
        "status_at": _now().isoformat(), "filing": None, **fields,
    }).execute()


def _tidy_up():
    """Picks up after a restart in the middle of something."""
    long_ago = (_now() - STUCK_AFTER).isoformat()
    _table("recruit_messages").update({"status": "new"}).eq("status", "reading").lt("status_at", long_ago).execute()
    _table("recruit_drafts").update({"status": "unsure"}).eq("status", "sending").lt("approved_at", long_ago).execute()


def _reads_today() -> int:
    midnight = datetime.now(main.TEAM_TIMEZONE).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
    return len(_table("recruit_messages").select("id").eq("direction", "in").gt("attempts", 0)
               .gte("status_at", midnight.isoformat()).limit(MAX_READS_A_DAY).execute().data)


def _read_next() -> bool:
    """Reads the oldest waiting email. False when there is nothing to do."""
    waiting = (_table("recruit_messages").select("*").eq("status", "new").order("sent_at").order("id")
               .limit(1).execute().data)
    if not waiting or _reads_today() >= MAX_READS_A_DAY:
        return False
    message = waiting[0]
    attempts = message["attempts"] + 1
    # Taking it only works while it's still 'new', so two copies of the server can't both read it.
    taken = (_table("recruit_messages")
             .update({"status": "reading", "attempts": attempts, "status_at": _now().isoformat()})
             .eq("id", message["id"]).eq("status", "new").execute().data)
    if not taken:
        return True
    try:
        _process(message)
    except ai.AiDown:
        # Not this email's fault, so it doesn't use up a try. It waits until the AI is back.
        _finish(message, "new", attempts=message["attempts"])
        raise
    except Exception as e:
        log.exception("Couldn't read recruiting email %s", message["id"])
        known = isinstance(e, (ai.AiError, outlook.OutlookError))
        why = str(e) if known else "Something went wrong while reading this email."
        _finish(message, "failed" if attempts >= MAX_ATTEMPTS else "new", error=why)
        return attempts >= MAX_ATTEMPTS  # otherwise wait for the next round before trying again
    return True


def run_once():
    if not _working.acquire(blocking=False):
        return
    try:
        if _settings()["paused"]:
            return
        _tidy_up()
        problem = None
        if outlook.configured():
            try:
                _collect()
            except outlook.OutlookError as e:
                problem = str(e)
            except Exception:
                log.exception("Couldn't check Outlook")
                problem = "Couldn't reach Outlook. It will be tried again."
            _file_away()
        try:
            while ai.configured() and _read_next():
                if _settings()["paused"]:
                    break
        except ai.AiDown as e:
            problem = str(e)
        if ai.configured() and _reads_today() >= MAX_READS_A_DAY:
            problem = problem or f"Today's limit of {MAX_READS_A_DAY} emails is reached. The rest will be read tomorrow."
        _save_settings(checked_at=_now().isoformat(), check_error=problem)
    finally:
        _working.release()


def _file_away():
    """Moves answered emails out of the coach's recruiting folder."""
    waiting = (_table("recruit_messages").select("id, outlook_id").eq("filing", "waiting").order("sent_at").order("id")
               .limit(50).execute().data)
    problem = None
    try:
        for outlook_id in outlook.file_away([m["outlook_id"] for m in waiting]):
            _table("recruit_messages").update({"filing": "done"}).eq("outlook_id", outlook_id).execute()
    except outlook.OutlookError as e:
        problem = str(e)
    except Exception:
        log.exception("Couldn't file away answered emails")
        problem = "Couldn't move answered emails in Outlook. It will be tried again."
    _save_settings(filing_error=problem)


def start_checking():
    """Runs for as long as the server does. Does nothing until there is an AI or a mailbox."""
    if not (ai.configured() or outlook.configured()):
        return

    def loop():
        while True:
            _wake.clear()
            try:
                run_once()
            except Exception:
                log.exception("Recruiting check failed")
            _wake.wait(CHECK_EVERY_MINUTES * 60)

    threading.Thread(target=loop, daemon=True, name="recruiting").start()


# ---------------------------------------------------------------------------
# What the coach's page uses
# ---------------------------------------------------------------------------

def _everything(table: str, columns: str = "*") -> list:
    return main._fetch_all(lambda: _table(table).select(columns).order("id"))


@router.get("")
def overview():
    settings = _settings()
    open_drafts = main._fetch_all(
        lambda: _table("recruit_drafts").select("id, recruit_id, status")
        .in_("status", ["waiting", "sending", "unsure"]).order("id"))
    status_of = {d["recruit_id"]: d["status"] for d in open_drafts}
    let_downs = {d["recruit_id"] for d in _let_downs()}
    inbox = main._fetch_all(
        lambda: _table("recruit_messages").select("id, from_name, from_email, subject, sent_at, status, error")
        .in_("status", ["new", "reading", "failed", "ignored"]).order("sent_at", desc=True).order("id"))
    return {
        "recruits": [{**r, "draft_status": status_of.get(r["id"]), "let_down": r["id"] in let_downs}
                     for r in _everything("recruits")],
        "inbox": inbox,
        "settings": {
            "criteria": settings["criteria"] or PLACEHOLDER, "is_placeholder": not settings["criteria"],
            "guidance": settings["guidance"], "signature": settings["signature"],
        },
        "status": {
            "paused": settings["paused"], "checked_at": settings["checked_at"], "check_error": settings["check_error"],
            "filing_error": settings["filing_error"], "ai": ai.status(), "outlook": outlook.configured(),
            "folder": outlook.folder_name(), "done_folder": outlook.done_folder_name(),
        },
    }


def _let_downs() -> list:
    """Replies to people below the standard that are safe to approve as a group:
    nothing about the email needs a look, and nothing in the reply could sound
    like a promise. Anyone else goes through the normal list. The reply itself
    has to be a let-down too: saving new rules can turn a "meets" into a "below"
    after an interested reply was written."""
    drafts = main._fetch_all(lambda: _table("recruit_drafts").select("*").eq("status", "waiting").eq("fit", "below")
                             .order("created_at").order("id"))
    below = {r["id"]: r for r in main._fetch_all(
        lambda: _table("recruits").select("id, full_name, fit_reasons, review_reasons").eq("fit", "below").order("id"))}
    return [{**d, "recruit": below[d["recruit_id"]]} for d in drafts if d["recruit_id"] in below and not d["warnings"]
            and all(n.startswith(ASKS) for n in below[d["recruit_id"]]["review_reasons"])]


@router.get("/let-downs")
def let_downs():
    """The group, with every word that would be sent. The coach's page sends each
    one through send_draft, so each is still exactly what the coach approved."""
    found = []
    for d in _let_downs():
        message = _one("recruit_messages", d["message_id"])
        recruit = d["recruit"]
        found.append({
            "id": d["id"], "recruit_id": d["recruit_id"], "name": recruit["full_name"], "body": d["body"],
            "to": message["reply_to"], "fit_reasons": recruit["fit_reasons"], "is_sample": d["is_sample"],
            "questions": [n.removeprefix(ASKS) for n in recruit["review_reasons"]],
            "can_send": d["is_sample"] or bool(message["outlook_id"]) and outlook.configured(),
        })
    return found


@router.get("/recruits/{recruit_id}")
def recruit_detail(recruit_id: UUID):
    drafts = (_table("recruit_drafts").select("*").eq("recruit_id", str(recruit_id))
              .in_("status", ["waiting", "sending", "unsure"]).limit(1).execute().data)
    draft = drafts[0] if drafts else None
    messages = _messages(str(recruit_id))
    if draft:
        answering = next(m for m in messages if m["id"] == draft["message_id"])
        draft.update(to=answering["reply_to"], subject=_reply_subject(answering),
                     by_outlook=bool(answering["outlook_id"]) and outlook.configured())
    return {**_one("recruits", recruit_id), "messages": messages, "draft": draft, "ai": ai.configured(),
            "can_check_online": ai.configured() and ai.can_search()}


def _reply_subject(message: dict) -> str:
    subject = message["subject"] or ""
    return subject if subject.lower().startswith("re:") else f"Re: {subject}"


Short = Annotated[str, Field(max_length=300)]


class RecruitIn(BaseModel):
    """Only the fields actually sent are changed."""
    team: Optional[Literal["men", "women"]] = None
    full_name: Annotated[str, Field(min_length=1, max_length=300)] = ""
    email: Optional[Short] = None
    phone: Optional[Short] = None
    grad_year: Optional[Annotated[int, Field(ge=2020, le=2050)]] = None
    hometown: Optional[Short] = None
    high_school: Optional[Short] = None
    current_college: Optional[Short] = None
    gpa: Optional[Annotated[float, Field(ge=0, le=100)]] = None
    gpa_scale: Optional[Annotated[float, Field(ge=1, le=100)]] = None
    test_scores: Optional[Short] = None
    intended_major: Optional[Short] = None
    scoring_average: Optional[Annotated[float, Field(ge=55, le=150)]] = None
    handicap: Optional[Annotated[float, Field(ge=-10, le=54)]] = None
    stage: Literal["new", "watching", "contacted", "visit", "offered", "committed", "closed"] = "new"
    coach_notes: Optional[Annotated[str, Field(max_length=4000)]] = None


@router.patch("/recruits/{recruit_id}")
def save_recruit(recruit_id: UUID, body: RecruitIn):
    recruit = _one("recruits", recruit_id)
    sent = {k: (v.strip() or None) if isinstance(v, str) else v for k, v in body.model_dump(exclude_unset=True).items()}
    if "full_name" in sent and not sent["full_name"]:
        raise HTTPException(400, "The name can't be blank")
    if sent.get("email"):
        sent["email"] = sent["email"].lower()
    changed = {k: v for k, v in sent.items() if v != recruit[k]}
    if not changed:
        return recruit_detail(recruit_id)
    fit, reasons = judge({**recruit, **changed}, _settings()["criteria"] or PLACEHOLDER)
    _table("recruits").update({
        **changed, "fit": fit, "fit_reasons": reasons, "updated_at": _now().isoformat(),
        "coach_set": sorted({*recruit["coach_set"], *(k for k in changed if k in FACTS)}),
    }).eq("id", str(recruit_id)).execute()
    return recruit_detail(recruit_id)


class NewRecruitIn(RecruitIn):
    full_name: Annotated[str, Field(min_length=1, max_length=300)]


def _typed(body: RecruitIn) -> dict:
    """What the coach filled in. Blanks are left out."""
    typed = {k: v.strip() if isinstance(v, str) else v for k, v in body.model_dump(exclude_unset=True).items()}
    typed = {k: v for k, v in typed.items() if v not in (None, "")}
    if "full_name" not in typed:
        raise HTTPException(400, "The name can't be blank")
    if "email" in typed:
        typed["email"] = typed["email"].lower()
    return typed


def _judged(facts: dict) -> dict:
    fit, reasons = judge({**dict.fromkeys(FACTS), **facts}, _settings()["criteria"] or PLACEHOLDER)
    return {"fit": fit, "fit_reasons": reasons}


@router.post("/recruits")
def add_recruit(body: NewRecruitIn):
    """Someone the coach met or heard about. No email and no AI needed."""
    typed = _typed(body)
    recruit, notes = _add_recruit(**typed, **_judged(typed), coach_set=sorted(set(typed) & set(FACTS)))
    if notes:
        _table("recruits").update({"review_reasons": notes}).eq("id", recruit["id"]).execute()
    return recruit_detail(recruit["id"])


@router.post("/recruits/{recruit_id}/check-online")
def check_recruit_online(recruit_id: UUID):
    """For someone close, or added by hand: those aren't searched for unless the coach asks."""
    recruit = _one("recruits", recruit_id)
    if not (recruit["results"] or recruit["rankings"]):
        raise HTTPException(400, "They haven't given any results or rankings to check")
    try:
        recruit["checks"] = recruiting_ai.check_online(recruit)
    except ai.AiError as e:
        raise HTTPException(502, str(e))
    notes = [n for n in recruit["review_reasons"] if not n.startswith("Online check: ")] + _differences(recruit)
    _table("recruits").update({"checks": recruit["checks"], "checked_at": _now().isoformat(), "review_reasons": notes}
                              ).eq("id", str(recruit_id)).execute()
    return recruit_detail(recruit_id)


@router.post("/recruits/{recruit_id}/reviewed")
def mark_reviewed(recruit_id: UUID):
    _table("recruits").update({"review_reasons": []}).eq("id", str(recruit_id)).execute()
    return recruit_detail(recruit_id)


@router.delete("/recruits/{recruit_id}")
def delete_recruit(recruit_id: UUID):
    """Removes a recruit and every email and reply kept here. Outlook isn't touched."""
    _one("recruits", recruit_id)
    # An empty row per Outlook email stays behind, so it isn't read in again as new.
    (_table("recruit_messages").update({**EMPTY, "recruit_id": None, "conversation_id": None, "attachments": []})
     .eq("recruit_id", str(recruit_id)).not_.is_("outlook_id", "null").execute())
    _table("recruits").delete().eq("id", str(recruit_id)).execute()
    return overview()


class NoteIn(BaseModel):
    note: Annotated[str, Field(max_length=2000)] = ""


@router.post("/recruits/{recruit_id}/draft")
def new_draft(recruit_id: UUID, body: NoteIn):
    """Writes the reply again, following the coach's note."""
    recruit = _one("recruits", recruit_id)
    received = [m for m in _messages(str(recruit_id)) if m["direction"] == "in"]
    if not received:
        raise HTTPException(400, "There is no email to answer")
    if not received[-1]["reply_to"]:
        raise HTTPException(400, "That email has no address to answer")
    try:
        problem = _write_draft(recruit, received[-1], _settings(), [], body.note.strip())
    except ai.AiError as e:
        raise HTTPException(502, str(e))
    if problem:
        raise HTTPException(409, problem)
    return recruit_detail(recruit_id)


class SettingsIn(BaseModel):
    criteria: Criteria
    guidance: Annotated[str, Field(max_length=4000)] = ""
    signature: Annotated[str, Field(max_length=1000)] = ""


@router.put("/settings")
def save_rules(body: SettingsIn):
    criteria = body.criteria.model_dump()
    for team, rules in criteria.items():
        if rules["scoring_close"] < rules["scoring_meets"] or rules["handicap_close"] < rules["handicap_meets"]:
            raise HTTPException(400, f"For the {team}, \"close\" can't be a better score than \"meets\"")
    _save_settings(criteria=criteria, guidance=body.guidance.strip() or None, signature=body.signature.strip() or None)
    for r in _everything("recruits"):
        fit, reasons = judge(r, criteria)
        if (fit, reasons) != (r["fit"], r["fit_reasons"]):
            _table("recruits").update({"fit": fit, "fit_reasons": reasons}).eq("id", r["id"]).execute()
    return overview()


class PauseIn(BaseModel):
    paused: bool


@router.post("/pause")
def pause(body: PauseIn):
    _save_settings(paused=body.paused)
    _wake.set()
    return overview()


@router.post("/check")
def check_now():
    """Doesn't wait for the answer: reading an email takes a minute or two."""
    if not outlook.configured():
        _needs_ai()
    _wake.set()
    return {"started": True}


def _needs_ai():
    if not ai.configured():
        raise HTTPException(409, ai.setup_problem())


# --- emails ---

class EmailIn(BaseModel):
    from_name: Annotated[str, Field(max_length=200)] = ""
    from_email: Annotated[str, Field(pattern=r"^\s*[^@\s,]+@[^@\s,]+\.[^@\s,]+\s*$", max_length=200)]
    subject: Annotated[str, Field(max_length=500)] = ""
    body: Annotated[str, Field(min_length=20, max_length=MAX_BODY)]


@router.post("/emails")
def paste_email(body: EmailIn):
    """An email the coach copies in by hand, for before Outlook is connected.
    With no AI it waits for the coach to type in the facts."""
    address = body.from_email.strip().lower()
    _add_message(from_name=body.from_name.strip() or None, from_email=address, reply_to=address,
                 subject=body.subject.strip() or None, body=body.body, sent_at=_now().isoformat())
    _wake.set()
    return overview()


@router.get("/emails/{message_id}")
def read_waiting_email(message_id: UUID):
    return _one("recruit_messages", message_id)


@router.post("/emails/{message_id}/facts")
def enter_facts(message_id: UUID, body: NewRecruitIn):
    """The coach reads an email and types the facts in, in place of the AI."""
    typed = _typed(body)
    taken = (_table("recruit_messages").update({"status": "reading", "status_at": _now().isoformat()})
             .eq("id", str(message_id)).in_("status", ["new", "failed"]).execute().data)
    if not taken:
        raise HTTPException(409, "That email was already dealt with. Reload the page.")
    message = taken[0]
    try:
        recruit, notes = _known_sender(message, typed.get("email")), []
        if recruit:
            changes = {**typed, **_judged({**recruit, **typed}), "updated_at": _now().isoformat(),
                       "coach_set": sorted({*recruit["coach_set"], *(set(typed) & set(FACTS))})}
            _table("recruits").update(changes).eq("id", recruit["id"]).execute()
            recruit = {**recruit, **changes}
        else:
            recruit, notes = _add_recruit(**typed, **_judged(typed), is_sample=message["is_sample"],
                                          coach_set=sorted(set(typed) & set(FACTS)))
        _table("recruit_messages").update({"recruit_id": recruit["id"]}).eq("id", message["id"]).execute()
        try:
            _answer(message, recruit, _settings(), notes, [])
        except ai.AiError as e:
            notes.insert(0, f"No reply was drafted. {e}")
        _table("recruits").update({"review_reasons": notes}).eq("id", recruit["id"]).execute()
    except Exception:
        _finish(message, "failed", error="Something went wrong while saving this. Try again.")
        raise
    _finish(message, "done")
    return recruit_detail(recruit["id"])


@router.post("/emails/{message_id}/retry")
def retry_email(message_id: UUID):
    message = _one("recruit_messages", message_id)
    if message["status"] != "failed":
        raise HTTPException(409, "That email isn't waiting to be tried again")
    _finish(message, "new", attempts=0)
    _wake.set()
    return overview()


@router.delete("/emails/{message_id}")
def dismiss_email(message_id: UUID):
    """Clears an email off the list. The row stays, empty, so it isn't read again."""
    message = _one("recruit_messages", message_id)
    if message["status"] == "reading" or message["status"] == "new" and ai.configured():
        raise HTTPException(409, "That email is still being read")
    _finish(message, "done", **EMPTY)
    return overview()


@router.post("/samples")
def add_samples():
    """Made-up emails, read by the real assistant. Their replies never leave the app."""
    _needs_ai()
    remove_samples()
    for m in recruiting_samples.emails():
        _add_message(**m, is_sample=True)
    _wake.set()
    return overview()


@router.delete("/samples")
def remove_samples():
    _table("recruits").delete().eq("is_sample", True).execute()
    _table("recruit_messages").delete().eq("is_sample", True).execute()
    return overview()


# --- replies ---

class ReplyIn(BaseModel):
    body: Annotated[str, Field(min_length=1, max_length=10_000)]


def _take(draft_id: UUID, was: list, now: str, **changes) -> dict:
    """Moves a reply from one state to the next. Only one press of a button can win."""
    rows = (_table("recruit_drafts").update({"status": now, **changes})
            .eq("id", str(draft_id)).in_("status", was).execute().data)
    if not rows:
        raise HTTPException(409, "This reply was already dealt with. Reload the page to see where it stands.")
    return rows[0]


@router.post("/drafts/{draft_id}/send")
def send_draft(draft_id: UUID, body: ReplyIn, player=Depends(_coach_only)):
    """The only way an email goes out: exactly the words the coach is looking at."""
    text = body.body.strip()
    if not text:
        raise HTTPException(400, "The reply is empty")
    draft = _one("recruit_drafts", draft_id)
    message = _one("recruit_messages", draft["message_id"])
    if not draft["is_sample"] and not (message["outlook_id"] and outlook.configured()):
        raise HTTPException(409, "Outlook isn't connected for this email. Copy the reply and send it yourself.")
    _take(draft_id, ["waiting"], "sending", body=text, approved_by=player["id"], approved_at=_now().isoformat())
    if not draft["is_sample"]:
        try:
            outlook.reply(message["outlook_id"], text)
        except outlook.MaybeSent:
            _take(draft_id, ["sending"], "unsure")
            raise HTTPException(502, "Outlook didn't confirm this one. Look in Sent Items before you do anything else.")
        except Exception as e:
            _take(draft_id, ["sending"], "waiting")
            why = str(e) if isinstance(e, outlook.OutlookError) else "Something went wrong. Nothing was sent."
            raise HTTPException(502, why)
    return _sent(draft_id, ["sending"], draft, message, text)


@router.post("/drafts/{draft_id}/sent-by-hand")
def sent_by_hand(draft_id: UUID, body: ReplyIn, player=Depends(_coach_only)):
    """The coach sent it from Outlook, or found it in Sent Items."""
    draft = _one("recruit_drafts", draft_id)
    message = _one("recruit_messages", draft["message_id"])
    return _sent(draft_id, ["waiting", "unsure"], draft, message, body.body.strip(),
                 body=body.body.strip(), approved_by=player["id"], approved_at=_now().isoformat())


def _sent(draft_id: UUID, was: list, draft: dict, message: dict, text: str, **changes) -> dict:
    _take(draft_id, was, "sent", **changes)
    _table("recruit_messages").insert({
        "recruit_id": draft["recruit_id"], "direction": "out", "status": "done", "subject": _reply_subject(message),
        "conversation_id": message["conversation_id"], "body": text, "sent_at": _now().isoformat(),
        "attachments": [], "is_sample": draft["is_sample"],
    }).execute()
    _table("recruits").update({"review_reasons": []}).eq("id", draft["recruit_id"]).execute()  # answered
    turned_down = _one("recruits", draft["recruit_id"])["fit"] == "below"
    (_table("recruits").update({"stage": "closed" if turned_down else "contacted"})
     .eq("id", draft["recruit_id"]).in_("stage", ["new", "watching"]).execute())
    # Outlook files these away on the next check, so a slow mailbox can't hold up the button.
    (_table("recruit_messages").update({"filing": "waiting"}).eq("recruit_id", draft["recruit_id"]).eq("direction", "in")
     .eq("status", "done").not_.is_("outlook_id", "null").is_("filing", "null").lte("sent_at", message["sent_at"]).execute())
    _wake.set()
    return recruit_detail(draft["recruit_id"])


@router.post("/drafts/{draft_id}/not-sent")
def not_sent(draft_id: UUID):
    """The coach looked in Sent Items and it isn't there, so it can be sent again."""
    return recruit_detail(_take(draft_id, ["unsure"], "waiting")["recruit_id"])


@router.post("/drafts/{draft_id}/discard")
def discard_draft(draft_id: UUID):
    return recruit_detail(_take(draft_id, ["waiting"], "discarded")["recruit_id"])
