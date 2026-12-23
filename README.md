# Oh Heck Companion

A tablet-first scorekeeper for the card game Oh Heck. One tablet sits on the table and handles
trump, bids, tricks, scoring, and the scoreboard. See [PLAN.md](PLAN.md) for the full design.

## Features

- Bids, tricks and scoring for Oh Heck (Oh Hell) with configurable house rules
- Tablet-sized scoreboard, full-screen while a hand is played, readable with up to 10 players
- Works on phones too (portrait and landscape)
- **Practice mode:** play the actual card game against 2–9 computer players
- Saved players, automatic game history, and per-player stats (wins, scores, bids made by
  hand size, streaks), with backup export / import
- Works offline and installs to the home screen (PWA)

## Getting started

Requires Node.js 22+.

```bash
npm install
npm run dev        # open the printed URL (use --host to open it from a tablet on your Wi-Fi)
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload |
| `npm test` | Run all tests once |
| `npm run test:watch` | Tests in watch mode |
| `npm run coverage` | Tests + coverage report (fails below thresholds) |
| `npm run lint` / `npm run typecheck` | ESLint / TypeScript |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Serve the production build |

## Hosting on GitHub Pages

Every push to `main` runs the tests, builds the app, and publishes it with
`.github/workflows/deploy.yml`. One-time setup: in the repository on GitHub, go to
**Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
The app is then at `https://<your-username>.github.io/<repo-name>/`. On the tablet,
open that address and use **Add to Home Screen** to install it; it keeps working offline.

## Project layout

```
src/
  engine/       Pure rules engine (no React): round sequence, turn order,
                validation, scoring, standings. 100% test coverage.
  history/      Saved players and finished games: IndexedDB storage, merge rule
                (shared by backup import and future sync), backup export/import
  stats/        Pure functions: per-player stats and leaderboard
  cards/        Card-play rules for online play: deck, shuffle, deal, legal plays,
                tricks (cancelling, dead tricks, trump broken), bots
  practice/     Single-player practice game against bots
  state/        Reducer (all game actions + undo), localStorage persistence, wake lock
  components/   Setup, round panel (trump / turn order / bids / tricks),
                scoreboard, edit-round dialog, end screen
  App.tsx       Screen routing + confirm dialogs
public/         PWA manifest, icon, service worker
.github/        CI (lint, typecheck, coverage, build) and GitHub Pages deploy
```

## Default house rules

2 decks · 10 cards down to 1 · exact bid = 10 + tricks · miss = 0 · no hook rule ·
identical cards cancel (highest remaining card wins) · all-cancelled trick is dead ·
ties share the win.
