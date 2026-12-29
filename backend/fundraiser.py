"""
The fundraiser: one public page per campaign, and the coach's private books
behind it (donations, pledges and birdies).

Three rules everything here follows:
  1. The public page never learns who gave or what any one person gave.
     public_page() builds its answer field by field; never return a donation
     or pledge row from it.
  2. This app never takes money. The page links to Assumption's own giving
     page, and the coach records what arrived there.
  3. "Raised" is money received: donations plus paid pledges. A pledge that
     isn't paid yet is only ever shown as pledged. Both teams share one
     running total with no target: only players have goals.
"""
import base64
import binascii
import re
import secrets
import unicodedata
from collections import defaultdict
from datetime import date
from decimal import Decimal
from typing import Annotated, Literal, Optional
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

import main
import roster_site

PHOTO_BUCKET = "fundraiser-photos"
PHOTO_MAX_BYTES = 2 * 1024 * 1024  # matches the bucket's limit
EAGLE_COUNTS_AS = 2


def _coach_only(player=Depends(main.get_current_player)) -> dict:
    main._require_coach(player)
    return player


# Every coach route hangs off this router, so none can forget the check.
coach = APIRouter(prefix="/campaigns", dependencies=[Depends(_coach_only)])
router = APIRouter()

Money = Annotated[Decimal, Field(gt=0, le=1_000_000, max_digits=9, decimal_places=2)]
Text = Annotated[str, Field(max_length=4000)]
Line = Annotated[str, Field(max_length=300)]


# ---------------------------------------------------------------------------
# The arithmetic
# ---------------------------------------------------------------------------

def _money(value) -> Decimal:
    return Decimal(str(value or 0))


def _birdie_count(rows: list) -> int:
    """Birdies for pledge purposes: an eagle counts double."""
    return sum(r["birdies"] + EAGLE_COUNTS_AS * r["eagles"] for r in rows)


def _pledged(pledge: dict, birdies_by_person: dict) -> Decimal:
    """What a pledge comes to so far."""
    if pledge["kind"] == "flat":
        return _money(pledge["flat_amount"])
    if pledge["kind"] == "team":
        count = sum(birdies_by_person.values())
    else:
        count = birdies_by_person.get(pledge["person_id"], 0)
    amount = _money(pledge["per_birdie"]) * count
    return min(amount, _money(pledge["cap"])) if pledge["cap"] else amount


def _books(campaign_id: str) -> dict:
    """Everything recorded for a campaign, with the totals worked out."""
    def rows(table):
        return main._fetch_all(
            lambda: main.supabase.table(table).select("*").eq("campaign_id", campaign_id).order("id"))

    people = sorted(rows("campaign_people"), key=lambda p: (p["position"], p["name"]))
    donations, pledges, birdies = rows("donations"), rows("pledges"), rows("birdie_events")

    birdie_rows = defaultdict(list)
    for r in birdies:
        birdie_rows[r["person_id"]].append(r)
    counts = {person_id: _birdie_count(r) for person_id, r in birdie_rows.items()}

    raised, pledged = defaultdict(Decimal), defaultdict(Decimal)  # keyed by person; None is the team
    still_owed = Decimal(0)
    for d in donations:
        raised[d["person_id"]] += _money(d["amount"])
    for p in pledges:
        p["pledged"] = _pledged(p, counts)
        pledged[p["person_id"]] += p["pledged"]
        if p.get("paid_on"):
            raised[p["person_id"]] += _money(p["amount_paid"])
        else:
            still_owed += p["pledged"]

    for person in people:
        mine = birdie_rows[person["id"]]
        person.update(
            raised=float(raised[person["id"]]),
            pledged=float(pledged[person["id"]]),
            birdies=sum(r["birdies"] for r in mine),
            eagles=sum(r["eagles"] for r in mine),
            birdie_count=counts.get(person["id"], 0),
        )
    for p in pledges:
        p["pledged"] = float(p["pledged"])
    return {
        "people": people,
        "donations": sorted(donations, key=lambda d: d["donated_on"], reverse=True),
        "pledges": sorted(pledges, key=lambda p: (p["pledged_on"], p["donor_name"]), reverse=True),
        "birdies": birdies,
        "totals": {
            "raised": float(sum(raised.values(), Decimal(0))),
            "team_raised": float(raised[None]),
            "still_owed": float(still_owed),
        },
        "has_sample": any(r.get("is_sample") for r in donations + pledges + birdies),
    }


# ---------------------------------------------------------------------------
# The public page
# ---------------------------------------------------------------------------

PUBLIC_CAMPAIGN = ("slug", "title", "tagline", "mottos", "status", "ask_levels", "deadline", "giving_url", "giving_param",
                   "birdie_challenge", "sponsor_email", "story", "sponsor_levels", "sponsors", "results", "schedule", "funds")
PUBLIC_PERSON = ("slug", "name", "kind", "team", "title", "class_year", "hometown", "bio", "headshot_url",
                 "video_url", "goal", "raised", "pledged", "birdies", "eagles", "birdie_count")


@router.get("/public/campaigns/{slug}")
def public_page(slug: str, preview: str = ""):
    rows = main.supabase.table("campaigns").select("*").eq("slug", slug).limit(1).execute().data
    # A draft answers exactly like a page that doesn't exist, unless the
    # visitor came through the coach's preview link.
    if not rows or (rows[0]["status"] == "draft"
                    and not secrets.compare_digest(preview.encode(), rows[0]["preview_key"].encode())):
        raise HTTPException(404, "This page isn't open")
    books = _books(rows[0]["id"])
    return {
        **{f: rows[0].get(f) for f in PUBLIC_CAMPAIGN},
        "raised": books["totals"]["raised"],
        "still_owed": books["totals"]["still_owed"],
        "has_sample": books["has_sample"],
        "people": [{f: p.get(f) for f in PUBLIC_PERSON} for p in books["people"] if not p["hidden"]],
    }


# ---------------------------------------------------------------------------
# Coach: the campaign
# ---------------------------------------------------------------------------

def _campaign(campaign_id) -> dict:
    rows = main.supabase.table("campaigns").select("*").eq("id", str(campaign_id)).limit(1).execute().data
    if not rows:
        raise HTTPException(404, "Fundraiser not found")
    return rows[0]


def _owned(table: str, row_id, campaign_id) -> dict:
    """One row of this campaign's, or a 404."""
    rows = (main.supabase.table(table).select("*")
            .eq("id", str(row_id)).eq("campaign_id", str(campaign_id)).limit(1).execute().data)
    if not rows:
        raise HTTPException(404, "Not found. It may have been deleted already.")
    return rows[0]


def _row(body: BaseModel) -> dict:
    """What to store: plain JSON values, trimmed, with blanks as null."""
    data = body.model_dump(mode="json", exclude_unset=True)
    return {k: (v.strip() or None) if isinstance(v, str) else v for k, v in data.items()}


def _needs_https(data: dict, *fields):
    for field in fields:
        if data.get(field) and not data[field].lower().startswith("https://"):
            raise HTTPException(400, "Links must start with https://")


def _before_live(campaign: dict, has_sample: bool) -> list:
    """What still stands between this page and the public."""
    checks = [
        (not campaign["giving_url"], "Add Assumption's official giving link"),
        (not campaign["deadline"], "Set the deadline"),
        (not campaign["approved_by_athletics"], "Get Athletics' approval, then tick the box"),
        (has_sample, "Clear the sample numbers"),
    ]
    return [text for missing, text in checks if missing]


@coach.get("")
def list_campaigns():
    return (main.supabase.table("campaigns").select("id, slug, title, status, created_at")
            .order("created_at", desc=True).execute().data)


@coach.get("/{campaign_id}")
def get_campaign(campaign_id: UUID):
    campaign, books = _campaign(campaign_id), _books(str(campaign_id))
    return {**campaign, **books, "before_live": _before_live(campaign, books["has_sample"])}


class CampaignIn(BaseModel):
    title: Optional[Annotated[str, Field(min_length=1, max_length=120)]] = None
    tagline: Optional[Line] = None
    mottos: Optional[Text] = None
    deadline: Optional[date] = None
    giving_url: Optional[Text] = None
    giving_param: Optional[Annotated[str, Field(pattern=r"^[\w.\-\[\]]*$", max_length=80)]] = None
    approved_by_athletics: Optional[bool] = None
    birdie_challenge: Optional[bool] = None
    sponsor_email: Optional[Annotated[str, Field(pattern=r"^([^@\s?&]+@[^@\s?&]+)?$", max_length=200)]] = None
    story: Optional[Text] = None
    sponsor_levels: Optional[Text] = None
    sponsors: Optional[Text] = None
    results: Optional[Text] = None
    schedule: Optional[Text] = None
    funds: Optional[Text] = None


@coach.patch("/{campaign_id}")
def save_campaign(campaign_id: UUID, body: CampaignIn):
    campaign, data = _campaign(campaign_id), _row(body)
    _needs_https(data, "giving_url")
    for field in ("title", "approved_by_athletics", "birdie_challenge"):
        if field in data and data[field] is None:
            raise HTTPException(400, f"The {field.replace('_', ' ')} can't be blank")
    if campaign["status"] == "live" and _before_live({**campaign, **data}, False):
        raise HTTPException(400, "The page is live, so it needs its giving link, deadline and approval. "
                                 "Take it down first.")
    if data:
        main.supabase.table("campaigns").update(data).eq("id", str(campaign_id)).execute()
    return get_campaign(campaign_id)


class StatusIn(BaseModel):
    status: Literal["draft", "live", "closed"]


@coach.post("/{campaign_id}/status")
def set_status(campaign_id: UUID, body: StatusIn):
    campaign = get_campaign(campaign_id)
    if body.status == "live" and campaign["before_live"]:
        raise HTTPException(409, "Not ready to go live yet. " + ". ".join(campaign["before_live"]) + ".")
    if body.status == "closed" and campaign["status"] == "draft":
        raise HTTPException(409, "Only a live page can be closed.")
    main.supabase.table("campaigns").update({"status": body.status}).eq("id", str(campaign_id)).execute()
    return get_campaign(campaign_id)


@coach.post("/{campaign_id}/preview-key")
def replace_preview_link(campaign_id: UUID):
    """A new preview link. The old one stops working straight away."""
    _campaign(campaign_id)
    main.supabase.table("campaigns").update({"preview_key": secrets.token_hex(16)}).eq("id", str(campaign_id)).execute()
    return get_campaign(campaign_id)


# ---------------------------------------------------------------------------
# Coach: donations and pledges
# ---------------------------------------------------------------------------

class DonationIn(BaseModel):
    person_id: Optional[UUID] = None  # none = given to the team
    amount: Money
    donated_on: date
    donor_name: Optional[Line] = None
    notes: Optional[Text] = None


@coach.post("/{campaign_id}/donations")
def add_donation(campaign_id: UUID, body: DonationIn):
    _campaign(campaign_id)
    if body.person_id:
        _owned("campaign_people", body.person_id, campaign_id)
    main.supabase.table("donations").insert({**_row(body), "campaign_id": str(campaign_id)}).execute()
    return get_campaign(campaign_id)


@coach.put("/{campaign_id}/donations/{donation_id}")
def save_donation(campaign_id: UUID, donation_id: UUID, body: DonationIn):
    _owned("donations", donation_id, campaign_id)
    if body.person_id:
        _owned("campaign_people", body.person_id, campaign_id)
    main.supabase.table("donations").update({"person_id": None, **_row(body)}).eq("id", str(donation_id)).execute()
    return get_campaign(campaign_id)


@coach.delete("/{campaign_id}/donations/{donation_id}")
def delete_donation(campaign_id: UUID, donation_id: UUID):
    _owned("donations", donation_id, campaign_id)
    main.supabase.table("donations").delete().eq("id", str(donation_id)).execute()
    return get_campaign(campaign_id)


class PledgeIn(BaseModel):
    kind: Literal["per_birdie", "flat", "team"]
    person_id: Optional[UUID] = None
    per_birdie: Optional[Money] = None
    cap: Optional[Money] = None
    flat_amount: Optional[Money] = None
    donor_name: Annotated[str, Field(max_length=300)]
    contact: Optional[Line] = None
    pledged_on: date
    thanked: bool = False
    paid_on: Optional[date] = None
    amount_paid: Optional[Money] = None
    notes: Optional[Text] = None


def _pledge_row(campaign_id, body: PledgeIn) -> dict:
    data = {k: (v.strip() or None) if isinstance(v, str) else v for k, v in body.model_dump(mode="json").items()}
    if not data["donor_name"]:
        raise HTTPException(400, "Who made the pledge?")
    if body.kind == "flat":
        if not body.flat_amount:
            raise HTTPException(400, "How much is the flat pledge?")
        data.update(per_birdie=None, cap=None)
    else:
        if not body.per_birdie:
            raise HTTPException(400, "How much per birdie?")
        data["flat_amount"] = None
    if body.kind == "per_birdie" and not body.person_id:
        raise HTTPException(400, "Which player is the pledge for?")
    if body.kind == "team":
        data["person_id"] = None
    if data["person_id"]:
        _owned("campaign_people", data["person_id"], campaign_id)
    if bool(body.paid_on) != bool(body.amount_paid):
        raise HTTPException(400, "A paid pledge needs both the amount and the date it was paid")
    return data


@coach.post("/{campaign_id}/pledges")
def add_pledge(campaign_id: UUID, body: PledgeIn):
    _campaign(campaign_id)
    main.supabase.table("pledges").insert({**_pledge_row(campaign_id, body), "campaign_id": str(campaign_id)}).execute()
    return get_campaign(campaign_id)


@coach.put("/{campaign_id}/pledges/{pledge_id}")
def save_pledge(campaign_id: UUID, pledge_id: UUID, body: PledgeIn):
    _owned("pledges", pledge_id, campaign_id)
    main.supabase.table("pledges").update(_pledge_row(campaign_id, body)).eq("id", str(pledge_id)).execute()
    return get_campaign(campaign_id)


@coach.delete("/{campaign_id}/pledges/{pledge_id}")
def delete_pledge(campaign_id: UUID, pledge_id: UUID):
    _owned("pledges", pledge_id, campaign_id)
    main.supabase.table("pledges").delete().eq("id", str(pledge_id)).execute()
    return get_campaign(campaign_id)


# ---------------------------------------------------------------------------
# Coach: birdies
# ---------------------------------------------------------------------------

class BirdieEntry(BaseModel):
    person_id: UUID
    birdies: int = Field(ge=0, le=72)
    eagles: int = Field(ge=0, le=36)


class BirdiesIn(BaseModel):
    tournament: Annotated[str, Field(min_length=1, max_length=200)]
    played_on: date
    entries: list[BirdieEntry] = Field(max_length=100)


@coach.put("/{campaign_id}/birdies")
def save_birdies(campaign_id: UUID, body: BirdiesIn):
    """One tournament's birdies. Saving the same tournament again replaces a
    player's numbers rather than adding to them."""
    _campaign(campaign_id)
    tournament = body.tournament.strip()
    if not tournament:
        raise HTTPException(400, "Which tournament?")
    people = {p["id"] for p in main.supabase.table("campaign_people").select("id")
              .eq("campaign_id", str(campaign_id)).execute().data}
    entries = {str(e.person_id): e for e in body.entries}
    if not entries.keys() <= people:
        raise HTTPException(404, "One of those players isn't on this page")
    if entries:
        main.supabase.table("birdie_events").upsert([
            {"campaign_id": str(campaign_id), "person_id": person_id, "tournament": tournament,
             "played_on": body.played_on.isoformat(), "birdies": e.birdies, "eagles": e.eagles, "is_sample": False}
            for person_id, e in entries.items()
        ], on_conflict="campaign_id,person_id,tournament,played_on").execute()
    return get_campaign(campaign_id)


@coach.delete("/{campaign_id}/birdies")
def delete_birdies(campaign_id: UUID, tournament: str, played_on: date):
    _campaign(campaign_id)
    (main.supabase.table("birdie_events").delete().eq("campaign_id", str(campaign_id))
     .eq("tournament", tournament).eq("played_on", played_on.isoformat()).execute())
    return get_campaign(campaign_id)


# ---------------------------------------------------------------------------
# Coach: the people on the page
# ---------------------------------------------------------------------------

class PersonIn(BaseModel):
    name: Optional[Annotated[str, Field(min_length=1, max_length=120)]] = None
    kind: Optional[Literal["coach", "player"]] = None
    team: Optional[Literal["men", "women"]] = None
    title: Optional[Line] = None
    class_year: Optional[Line] = None
    hometown: Optional[Line] = None
    bio: Optional[Text] = None
    headshot_url: Optional[Text] = None
    video_url: Optional[Text] = None
    goal: Optional[Money] = None
    position: Optional[Annotated[int, Field(ge=1, le=999)]] = None
    hidden: Optional[bool] = None


def _slug(name: str, taken: set) -> str:
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    base = re.sub(r"[^a-z0-9]+", "-", plain).strip("-") or "player"
    slug, n = base, 2
    while slug in taken:
        slug, n = f"{base}-{n}", n + 1
    return slug


def _people(campaign_id) -> list:
    rows = main.supabase.table("campaign_people").select("*").eq("campaign_id", str(campaign_id)).execute().data
    return sorted(rows, key=lambda p: (p["position"], p["name"]))


def _person_row(body: PersonIn) -> dict:
    data = _row(body)
    _needs_https(data, "headshot_url", "video_url")
    for field in ("name", "kind", "position", "hidden"):
        if field in data and data[field] is None:
            raise HTTPException(400, f"The {field} can't be blank")
    return data


def _move(campaign_id, person_id: str, position: int):
    """Puts someone at this place and renumbers whoever that shifts."""
    people = _people(campaign_id)
    moving = next(p for p in people if p["id"] == person_id)
    people.remove(moving)
    people.insert(position - 1, moving)
    for place, p in enumerate(people, 1):
        if p["position"] != place:
            main.supabase.table("campaign_people").update({"position": place}).eq("id", p["id"]).execute()


@coach.post("/{campaign_id}/people")
def add_person(campaign_id: UUID, body: PersonIn):
    _campaign(campaign_id)
    data = _person_row(body)
    if not data.get("name"):
        raise HTTPException(400, "What's their name?")
    position = data.pop("position", 999)
    person_id = str(uuid4())
    main.supabase.table("campaign_people").insert({
        "kind": "player", "hidden": False, **data, "id": person_id, "campaign_id": str(campaign_id), "position": 999,
        "slug": _slug(data["name"], {p["slug"] for p in _people(campaign_id)}),
    }).execute()
    _move(campaign_id, person_id, position)
    return get_campaign(campaign_id)


@coach.patch("/{campaign_id}/people/{person_id}")
def save_person(campaign_id: UUID, person_id: UUID, body: PersonIn):
    """The web address keeps its first form even if the name changes, so links
    already shared keep working. Someone leaving the team is hidden, never
    deleted, so gifts made in their name still count for the team."""
    _owned("campaign_people", person_id, campaign_id)
    data = _person_row(body)
    position = data.pop("position", None)
    if data:
        main.supabase.table("campaign_people").update(data).eq("id", str(person_id)).execute()
    if position:
        _move(campaign_id, str(person_id), position)
    return get_campaign(campaign_id)


class PhotoIn(BaseModel):
    jpeg_base64: str = Field(max_length=PHOTO_MAX_BYTES * 4 // 3 + 4)  # shrunk by the app before sending


@coach.post("/{campaign_id}/people/{person_id}/photo")
def upload_photo(campaign_id: UUID, person_id: UUID, body: PhotoIn):
    _owned("campaign_people", person_id, campaign_id)
    try:
        photo = base64.b64decode(body.jpeg_base64, validate=True)
    except binascii.Error:
        photo = b""
    if not photo.startswith(b"\xff\xd8\xff") or len(photo) > PHOTO_MAX_BYTES:
        raise HTTPException(400, "That photo couldn't be read. Try a different one.")
    path = f"{campaign_id}/{uuid4()}.jpg"  # a new name each time, so phones don't show the old one
    bucket = main.supabase.storage.from_(PHOTO_BUCKET)
    bucket.upload(path, photo, {"content-type": "image/jpeg", "cache-control": "31536000"})
    main.supabase.table("campaign_people").update(
        {"headshot_url": bucket.get_public_url(path).rstrip("?")}).eq("id", str(person_id)).execute()
    return get_campaign(campaign_id)


@coach.post("/{campaign_id}/sync")
def fill_from_athletics_site(campaign_id: UUID):
    """Fills in blanks from the official rosters. Never replaces what's there,
    and never adds anyone: names it can't place are only listed."""
    _campaign(campaign_id)
    try:
        site = roster_site.fetch_rosters()
    except OSError:
        raise HTTPException(502, "Couldn't reach the Assumption athletics site. Try again in a few minutes.")
    if not site:
        raise HTTPException(502, "The Assumption roster pages have changed and can't be read right now.")
    players = [{**p, "full_name": p["name"]} for p in _people(campaign_id) if p["kind"] == "player"]
    pairs = roster_site.match_players(players, site)
    filled = []
    for person, found in pairs:
        new = {f: found["info"][f] for f in ("headshot_url", "class_year", "hometown")
               if found["info"][f] and not person[f]}
        if new:
            main.supabase.table("campaign_people").update(new).eq("id", person["id"]).execute()
            filled.append(person["name"])
    matched_people = {p["id"] for p, _ in pairs}
    matched_site = {(s["team"], s["name"]) for _, s in pairs}
    return {
        "filled": filled,
        "not_on_site": [p["name"] for p in players if p["id"] not in matched_people and not p["hidden"]],
        "not_on_page": [s["name"] for s in site if (s["team"], s["name"]) not in matched_site],
        "campaign": get_campaign(campaign_id),
    }


# ---------------------------------------------------------------------------
# Coach: sample numbers, for showing the page before real money exists
# ---------------------------------------------------------------------------

# Share of a player's goal, down the page: most partway, some at zero, a few past it.
SAMPLE_PROGRESS = (1.24, 0.62, 0.35, 1.05, 0.48, 0, 0.78, 0.15, 0.52, 0, 0.9, 0.29, 0.44, 0.07, 0.66, 0, 0.38)
SAMPLE_BIRDIES = ((9, 1), (7, 0), (4, 0), (11, 0), (6, 1), (2, 0), (8, 0), (5, 0), (3, 0), (0, 0), (6, 0))


@coach.post("/{campaign_id}/sample")
def add_sample_numbers(campaign_id: UUID):
    campaign, books = _campaign(campaign_id), _books(str(campaign_id))
    if campaign["status"] != "draft":
        raise HTTPException(409, "Sample numbers can only go on a page that isn't live")
    if books["donations"] or books["pledges"] or books["birdies"]:
        raise HTTPException(409, "There are already numbers on this page")
    today, players = date.today().isoformat(), [p for p in books["people"] if p["kind"] == "player" and not p["hidden"]]
    base = {"campaign_id": str(campaign_id), "is_sample": True}
    donations = [{**base, "person_id": None, "amount": 222, "donated_on": today, "donor_name": "Sample donor"}]
    pledges = [{**base, "kind": "team", "person_id": None, "per_birdie": 1, "cap": 122, "flat_amount": None,
                "donor_name": "Sample team backer", "pledged_on": today}]
    birdies = []
    for i, person in enumerate(players):
        amount = round(float(person["goal"] or 750) * SAMPLE_PROGRESS[i % len(SAMPLE_PROGRESS)])
        if amount:
            donations.append({**base, "person_id": person["id"], "amount": amount, "donated_on": today,
                              "donor_name": "Sample donor"})
        made, eagles = SAMPLE_BIRDIES[i % len(SAMPLE_BIRDIES)]
        birdies.append({**base, "person_id": person["id"], "tournament": "Sample tournament", "played_on": today,
                        "birdies": made, "eagles": eagles})
        if i % 4 != 3:
            pledges.append({**base, "kind": "per_birdie", "person_id": person["id"], "per_birdie": (1, 2, 5, 22)[i % 4],
                            "cap": 100 if i % 4 == 2 else None, "flat_amount": None, "donor_name": "Sample backer",
                            "pledged_on": today})
    for table, rows in (("donations", donations), ("pledges", pledges), ("birdie_events", birdies)):
        if rows:
            main.supabase.table(table).insert(rows).execute()
    return get_campaign(campaign_id)


@coach.delete("/{campaign_id}/sample")
def clear_sample_numbers(campaign_id: UUID):
    _campaign(campaign_id)
    for table in ("donations", "pledges", "birdie_events"):
        (main.supabase.table(table).delete().eq("campaign_id", str(campaign_id))
         .eq("is_sample", "true").execute())
    return get_campaign(campaign_id)


router.include_router(coach)
