# High Roller Golf

A Vegas-themed golf app for one player, based on the Assumption team app but separate from it:
hole-by-hole scoring, scorecards, stats, scored practice tests and the drill library.

- There is no sign-in, server or database. Everything is saved on the player's own device, and
  Settings can save and restore a backup file. It never touches the team app's data.
- It works without a signal once opened (drill videos need one).
- A green in regulation is worked out from strokes and putts, so nobody has to log it.
- `src/combines.json` and `src/drills.json` are copies of the team app's tests and drills.
  Changes there do not carry over.

```bash
npm install
npm run dev
npm test
```
