# High Roller Golf

A Vegas-themed golf app for a few friends, kept apart from the Assumption team app: hole-by-hole
scoring, scorecards, gross and net stats, an outdoor handicap, live matches, scored practice tests,
the drill library, private notes between player and coach (Golf Notes, `messages` in the code) and swing videos. Each player has their own code and private data.

How to use every feature is in [GUIDE.md](GUIDE.md). Update it when a screen changes.

- **Who gets in.** Each player has an access code. One coach's code opens every player and can
  do anything they can, plus delete any note, video or match. The database keeps only a hash of
  each code. To set or replace one, hash the code in capitals without dashes and save it:
  `insert into people (player_id, role, code_hash) values ('p1', 'player', '<sha256 hex>') on conflict (player_id, role) do update set code_hash = excluded.code_hash;`
  A new player also needs a row in `players` (`p2`, `p3` and so on). Rows marked `test` are made-up
  players for checking the live app, and real players never see them.
- **Outdoor handicap** (`src/handicap.js`). Follows the public Rules of Handicapping, or uses a GHIN
  number the player types in. Unofficial: no playing conditions adjustment, and the expected score for
  a missing nine is an approximation.
- **Groups and matches.** People added in Play are erased when the round ends. Matches
  (`src/match.js` for the rules, `src/matches.js` for syncing) are shared by the players in them,
  who see each other's name and handicap and nothing else. When a match ends, the server adds the
  round to each app player's own rounds, unless a team shared a ball or a drive.
- **Where data lives.** On the phone first, so scoring works with no signal, then synced to its own
  Supabase project (`supabase/migrations`) through one edge function (`supabase/functions/golf`,
  deployed with JWT checks off because it checks the access code itself). Browser keys have no access.
- **Course library.** Read from the team app's public course list (`src/library.js`). Nothing else is
  read from the team app, and nothing is sent to it. Searching every course online turns on when the
  function has a `GOLF_COURSE_API_KEY` secret from golfcourseapi.com.
- **Videos.** Up to 50 MB each and 250 MB in all, split evenly between players, because the free plan's 1 GB is shared with the
  team app.
- `src/combines.json` and `src/drills.json` are copies of the team app's tests and drills. Changes
  there do not carry over.

- **Private pictures and words.** This code and the sites are public, so nothing personal goes in them.
  A player's family photos and names are one item on the server (id `family`, kind `settings`; its shape
  is in `src/family.js`). It is sent only after sign-in, kept on the phone, and wiped on sign-out.
- **The coach.** One code opens every player: each call names the player it is about. A family app opens
  its own player (`player` in the theme); `themes/house` is the coach's own app, with a switch on Home.
- **Looks.** Each player's copy is the same app with its own look and its own web address. A look is a
  folder in `themes/`: `theme.jsx` (art, words, photos, credits), `theme.css`, `look.json` (icon and
  color) and `public/`. `VITE_THEME` picks one when the app is built (`strip` if not set), and each look
  is its own Vercel project built from this folder. To add one, copy a folder and add a project.
- **Pictures.** The skyline (`src/assets/vegas-strip.webp`) is "Bellagio Fountain and Center Strip View"
  by Eric Kilby (CC BY-SA 2.0, resized). The photos in `themes/links/public` and
  `themes/summit/public` are from Wikimedia Commons and are listed in each theme's `credits`. Keep every credit in Settings. The rest is original
  art: no album covers, band logos, brick-maker logos or team logos. The bear in `themes/strip` is a nod
  to Chicago football and not the team's logo.

```bash
npm install
npm run dev                    # or VITE_THEME=links npm run dev
npm test
```
