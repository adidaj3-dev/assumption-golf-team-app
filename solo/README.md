# High Roller Golf

A Vegas-themed golf app for one player, kept apart from the Assumption team app: hole-by-hole
scoring, scorecards, stats, a handicap estimate, scored practice tests, the drill library, private
messages and swing videos.

- **Who gets in.** Two access codes: one for the player, and one for a coach who can read the golf,
  send messages and comment on swings, but not change scores. The database keeps only a hash of
  each code. To set or replace one, hash the code in capitals without dashes and save it:
  `insert into people (role, code_hash) values ('player', '<sha256 hex>') on conflict (role) do update set code_hash = excluded.code_hash;`
- **Where data lives.** On the phone first, so scoring works with no signal, then synced to its own
  Supabase project (`supabase/migrations`) through one edge function (`supabase/functions/golf`,
  deployed with JWT checks off because it checks the access code itself). Browser keys have no access.
- **Course library.** Read from the team app's public course list (`src/library.js`). Nothing else is
  read from the team app, and nothing is sent to it. Searching every course online turns on when the
  function has a `GOLF_COURSE_API_KEY` secret from golfcourseapi.com.
- **Videos.** Up to 50 MB each and 250 MB in all, because the free plan's 1 GB is shared with the
  team app.
- `src/combines.json` and `src/drills.json` are copies of the team app's tests and drills. Changes
  there do not carry over.

- **Pictures.** `public/vegas-strip.webp` is "Bellagio Fountain and Center Strip View" by Eric Kilby
  (CC BY-SA 2.0, resized); keep the credit in Settings. The tie-dye ball, fish and toy bricks are
  original art: no album covers, band logos or brick-maker logos.

```bash
npm install
npm run dev
npm test
```
