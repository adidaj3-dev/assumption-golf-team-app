"""Reads the official golf rosters on assumptiongreyhounds.com, and works out
which site player is which app player."""
import html
import re
import urllib.request

SITE = "https://assumptiongreyhounds.com"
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
