"""Reading the athletics site's roster page and matching names to the app.
All names here are made up."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from roster_site import match_players, parse_roster  # noqa: E402

PAGE = """<ul>
<li class="sidearm-roster-player" data-player-id="1" data-player-url="/sports/mens-golf/roster/pat-sample/1">
<a href="#" aria-label="Pat O&#39;Sample - View Profile"><img data-src="/images/2026/1/1/Pat.jpg?width=80&quality=90"></a>
<span class="sidearm-roster-player-height">5'10&quot;</span>
<span class="sidearm-roster-player-academic-year hide-on-large">Sr.</span>
<span class="sidearm-roster-player-hometown">Somewhere, Mass.</span>
<span class="sidearm-roster-player-highschool">Sample High</span>
<span class="sidearm-roster-player-academic-year">Senior</span>
</li>
<li class="sidearm-roster-player" data-player-id="2"><a aria-label="No Details - View Profile"></a></li>
</ul>"""


def test_reads_every_field_and_copes_with_missing_ones():
    pat, bare = parse_roster(PAGE, "men")
    assert (pat["name"], pat["team"]) == ("Pat O'Sample", "men")
    assert pat["info"] == {
        "headshot_url": "https://assumptiongreyhounds.com/images/2026/1/1/Pat.jpg?width=300&quality=90",
        "class_year": "Senior",
        "height": "5'10\"",
        "hometown": "Somewhere, Mass.",
        "high_school": "Sample High",
        "bio_url": "https://assumptiongreyhounds.com/sports/mens-golf/roster/pat-sample/1",
    }
    assert set(bare["info"].values()) == {None}


def _pairs(app, site):
    found = match_players([{"full_name": n} for n in app], [{"name": n} for n in site])
    return {a["full_name"]: s["name"] for a, s in found}


def test_matches_exact_names_nicknames_and_last_initials():
    assert _pairs(["Pat Sample ", "Mitch Example", "Sammy Q"], ["Mitchell Example", "Pat Sample", "Samantha Quill"]) == {
        "Pat Sample ": "Pat Sample", "Mitch Example": "Mitchell Example", "Sammy Q": "Samantha Quill",
    }


def test_never_guesses_between_two_people():
    assert _pairs(["Sam Q"], ["Samuel Quill", "Samantha Quest"]) == {}
    assert _pairs(["Chris Sample", "Christy Sample"], ["Christopher Sample"]) == {}
    assert _pairs(["Pat Sample"], ["Alex Sample"]) == {}
