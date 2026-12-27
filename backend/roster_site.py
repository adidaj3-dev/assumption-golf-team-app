"""Reads the official golf rosters, schedules and tournament recaps on
assumptiongreyhounds.com, and works out which site player is which app player."""
import html
import re
import urllib.request
from collections import Counter
from datetime import date, datetime

SITE = "https://assumptiongreyhounds.com"
SCHEDULES = {"men": f"{SITE}/sports/mens-golf/schedule", "women": f"{SITE}/sports/womens-golf/schedule"}
ROSTERS = {"men": f"{SITE}/sports/mens-golf/roster", "women": f"{SITE}/sports/womens-golf/roster"}


def _download(url: str) -> str:
    # The site turns away Python's default user agent on some pages.
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; golf-team-app)"})
    with urllib.request.urlopen(request, timeout=20) as response:
        return response.read().decode("utf-8", errors="replace")


def _find(pattern: str, text: str):
    match = re.search(pattern, text, re.S)
    return html.unescape(match.group(1)).strip() or None if match else None


def parse_roster(page: str, team: str) -> list:
    players = []
    for block in page.split('<li class="sidearm-roster-player"')[1:]:
        name = _find(r'aria-label="([^"]+?) - View', block)
        if not name:
            continue
        # Each class year appears twice, "Sr." for phones and then "Senior".
        years = re.findall(r'sidearm-roster-player-academic-year[^>]*>([^<]+)<', block)
        photo = _find(r'data-src="(/images/[^"?]+)', block)
        bio = _find(r'data-player-url="(/[^"]+)"', block)
        players.append({
            "name": name,
            "team": team,
            "info": {
                "headshot_url": f"{SITE}{photo}?width=300&quality=90" if photo else None,
                "class_year": html.unescape(years[-1]).strip() if years else None,
                "height": _find(r'sidearm-roster-player-height">([^<]+)<', block),
                "hometown": _find(r'sidearm-roster-player-hometown">([^<]+)<', block),
                "high_school": _find(r'sidearm-roster-player-highschool">([^<]+)<', block),
                "bio_url": f"{SITE}{bio}" if bio else None,
            },
        })
    return players


def fetch_rosters() -> list:
    return [p for team, url in ROSTERS.items() for p in parse_roster(_download(url), team)]


def _words(name: str) -> list:
    name = re.sub(r"\(.*?\)", " ", name.lower())
    return re.sub(r"[^a-z\s-]", "", name).split()


def _could_be(app_name: str, site_name: str) -> bool:
    """True for the same name, or a short form of it: "Mitch" for "Mitchell",
    or a last initial in place of a last name."""
    app, site = _words(app_name), _words(site_name)
    if app == site:
        return bool(app)
    if len(app) < 2 or len(site) < 2:
        return False
    same_last = app[-1] == site[-1] or (len(app[-1]) == 1 and site[-1].startswith(app[-1]))
    return same_last and app[0][:3] == site[0][:3]


def match_players(app_players: list, site_players: list) -> list:
    """(app player, site player) pairs. An exact name wins; a short form only
    counts when it points to exactly one person on both sides."""
    pairs = []
    app_left, site_left = list(app_players), list(site_players)
    for test in (lambda a, s: _words(a) == _words(s), _could_be):
        found = []
        for a in app_left:
            options = [s for s in site_left if test(a["full_name"], s["name"])]
            if len(options) == 1 and sum(test(b["full_name"], options[0]["name"]) for b in app_left) == 1:
                found.append((a, options[0]))
        pairs += found
        app_left = [a for a in app_left if all(a is not f[0] for f in found)]
        site_left = [s for s in site_left if all(s is not f[1] for f in found)]
    return pairs


def parse_schedule(page: str) -> list:
    """Each entry's day and links. A two-day tournament can be one entry, or
    one a day, each with its own recap."""
    entries = []
    for block in page.split('<li class="sidearm-schedule-game ')[1:]:
        day = _find(r'aria-label="[^"]* on (\w+ \d+, \d{4})', block)
        if day:
            recap = _find(r'href="(/news/[^"]+)"', block)
            entries.append({
                "date": datetime.strptime(day, "%B %d, %Y").date(),
                "recap_url": f"{SITE}{recap}" if recap else None,
                "results_url": _find(r'href="(https://scoreboard\.clippd\.com/tournaments/[^"]+)"', block),
            })
    return entries


def fetch_schedule(team: str) -> list:
    return parse_schedule(_download(SCHEDULES[team]))


def recap_date(url: str):
    """The day a recap was published, from its address."""
    match = re.match(re.escape(SITE) + r"/news/(\d{4})/(\d{1,2})/(\d{1,2})/", url or "")
    return date(*map(int, match.groups())) if match else None


def _to_par(text: str):
    text = re.sub(r"\s", "", text).replace("\u2212", "-").replace("\u2013", "-")
    return 0 if text.upper() in ("E", "EVEN") else int(text)


def parse_recap(page: str) -> dict:
    """The scores in a golf recap. They're listed one player to a line:
        T-12th - Pat Sample (+13 | 76/DNF/74)
    A round that isn't a number (DNF, SUB, WD) comes back as None. `par` is
    the course par most of the lines agree on, and `adds_up` says whether a
    player's own rounds and total fit it."""
    text = re.sub(r"(?s)<(script|style)\b.*?</\1>", " ", page)
    text = html.unescape(re.sub(r"<[^>]+>", "", re.sub(r"(?i)<br\s*/?>|</(?:li|p|div|tr|h\d)>", "\n", text)))
    score = r"[+\-\u2212\u2013]\s*\d+|E(?:ven)?"

    players, votes = [], Counter()
    for line in text.splitlines():
        match = re.search(rf"([^()|]+)\(\s*({score})\s*\|\s*(\w+(?:\s*/\s*\w+)*)\s*\)", line, re.I)
        if not match:
            continue
        name = re.sub(r"^\s*(?:T-?\s*)?(?:\d+(?:st|nd|rd|th)?|WD|DQ)?\s*[-\u2013\u2014]\s*", "", match.group(1))
        name = " ".join(name.split())
        if not name or any(p["name"] == name for p in players):
            continue
        rounds = [int(r) if r.strip().isdigit() else None for r in match.group(3).split("/")]
        played = [r for r in rounds if r]
        players.append({"name": name, "rounds": rounds, "to_par": _to_par(match.group(2))})
        if played and (sum(played) - players[-1]["to_par"]) % len(played) == 0:
            votes[(sum(played) - players[-1]["to_par"]) // len(played)] += 1

    par, agree = votes.most_common(1)[0] if votes else (None, 0)
    if agree * 2 <= len(players):
        par = None
    for p in players:
        played = [r for r in p["rounds"] if r]
        p["adds_up"] = par is not None and sum(played) - par * len(played) == p["to_par"]

    finish = re.search(rf"Finished:?\s*(T-?)?(\d+)(?:st|nd|rd|th)?\s*/\s*(\d+)\s*\(\s*({score})\s*\)", text, re.I)
    return {
        "par": par,
        "players": players,
        "finish": {
            "finish_position": int(finish.group(2)),
            "finish_tied": bool(finish.group(1)),
            "field_size": int(finish.group(3)),
            "team_to_par": _to_par(finish.group(4)),
        } if finish else None,
    }


def fetch_recap(url: str) -> dict:
    if not url.startswith(f"{SITE}/news/"):
        raise ValueError("Not a recap on the Assumption athletics site")
    return parse_recap(_download(url))
