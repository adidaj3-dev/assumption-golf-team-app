# Assumption Golf Team App

A phone-first team platform for a college golf program: live hole-by-hole scoring,
practice combines, qualifiers, lineups, team events, and a coach dashboard that sees
every round and practice session as it happens.

Built by the head men's golf coach at Assumption University (NCAA Division II) for a
21-player roster, to replace scattered scorecards, group texts, and spreadsheets.

> **Status:** in active development. Built with AI-assisted development; designed,
> directed, and tested by the coach who runs the program.

## The problem

A college coach needs to know how every player is trending: scoring, greens in regulation,
putting, short game, and how they perform when it counts in qualifiers. That data usually
lives in paper scorecards and memory. Families want to follow tournaments live, and players
want to see where they stand. This app puts all of it in one place.

## What it does

**For players** (installs to the phone home screen like a native app)
- Enter scores hole by hole, with fairways, greens in regulation, and putts
- Resume a round, save and exit, and review full scorecards afterward
- Personal stats: scoring average, GIR %, fairway %, putting, broken out by round type
- Log practice combines and see their results over time

**For the coach**
- Live dashboard of every active round and practice session as players finish holes
- Team-wide stats and standings across rounds and combines
- Qualifier rounds with assigned groups, cross-signed scorecards, and qualifying standings
- Tournament lineups that fill from qualifier scores, with a movable cut line and coach override
- Course setup and round corrections

**Practice combines:** 13 built-in tests across driver, irons, wedges, short game, and
putting, each with scoring rules and benchmark ranges (e.g. Division I and tour level).

**Drill library:** 74 advanced drills in 10 sections. Each one names the specific problem it fixes,
what it should accomplish, and links to a video of that drill.

**Team events:** 12 formats for intrasquad competition, including stroke play, best ball,
scrambles, alternate shot, Chapman, skins, Stableford, Wolf, and the team's own
"Greyhound Cup." Teams can be auto-generated. The coach sets each one up for a day; it then
shows on every player's calendar, where they open it to enter scores.

**Seasons:** Fall and Spring each have their own dates and one month calendar for the men's and
women's tournaments, team events, practices, practice rounds, weight training, travel, off days and
meetings. Players see it read-only under Schedule. The coach sets it up under Edit Calendar, one
event at a time or as a weekly repeat; captains can add and edit events there, but not tournaments
or season dates. The coach posts tournament results, which everyone sees for the whole year.

**Winter / Sim:** the coach sets the sim bay's schedule, then opens booking so players and
administrators can take the open time. Each team has weekly combines and a weekly sim tournament,
with running leaderboards for the men and women. Sim scores become outdoor scores by adding strokes
the coach can change (4 for men and 2 for women to start), and the app checks those numbers against
fall tournament scores. Each player's winter average opens their spring, counting as 3 rounds.

**Tournament scores:** once a tournament is over and the school posts its recap on
assumptiongreyhounds.com, each player's rounds fill in on their own and count in their stats and
rankings. The coach can review, fix or type them in from the tournament's page. Scoreboard's terms
don't allow software to read its site, so the app links to it instead.

**For families:** one public, no-login live leaderboard link per team event. Open the event in
the Tournaments tab, tap **Create family link**, then **Copy link**. Turn it off there any time.

**Player profiles:** headshot, bio and every stat in one place, plus private notes between the
player and the coach and swing videos uploaded from the range. Only that player and the coach can
see the notes and videos.

**Fundraiser:** a public page with a card, goal and share link for every player, a birdie pledge
leaderboard, and the coach's private donor and pledge books. See [FUNDRAISER.md](FUNDRAISER.md).

**For the athletic department:** one no-login link to every player's profile, rounds and standings,
view-only except for booking open time in the sim bay. The coach creates, replaces or turns it off from Player Profiles.

## Built with

| Layer | Tech |
|---|---|
| Frontend | React 18, Vite, installable PWA |
| Backend | Python, FastAPI |
| Database & auth | Supabase (Postgres, row-level security so players can only read their own scores; all score changes go through the backend) |
| Dev environment | GitHub Codespaces (works from any computer with a browser) |

## Roadmap

- Scorecard photo → automatic course setup (OCR)
- Real-time push updates instead of polling
- An unbranded version other college programs can use

## Run it yourself

Requires a free Supabase project, Python 3.10+, and Node 18+. The repo includes a
`.devcontainer`, so **Code → Codespaces → Create codespace** installs everything automatically.

1. **Database:** in your Supabase project's SQL Editor, run `backend/schema.sql`.
   (Already have a database? Run the newest file in `backend/migrations/` instead.)
   Enable email sign-in, and give each player a row in `players` (set your own `role` to `coach`).
2. **Backend:**
   ```bash
   cd backend
   python -m venv venv && source venv/bin/activate
   pip install -r requirements.txt
   # create backend/.env with SUPABASE_URL and SUPABASE_SERVICE_KEY
   uvicorn main:app --reload        # API docs at http://localhost:8000/docs
   ```
3. **Frontend:**
   ```bash
   cd frontend
   npm install
   # create frontend/.env.local with VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_API_BASE
   npm run dev                      # http://localhost:5173
   ```
4. **Backend tests** (optional; no Supabase project needed):
   ```bash
   cd backend
   pip install -r requirements-dev.txt
   python -m pytest
   ```

Never commit `.env` files. The service key bypasses row-level security.
