# Oh Heck

Oh Heck (Oh Hell) for your family: a tablet scorekeeper for games played with real cards, plus
the card game itself — practice against computer players, or play online with everyone on their
own device. See [PLAN.md](PLAN.md) for the full design.

## Features

- Bids, tricks and scoring for Oh Heck (Oh Hell) with configurable house rules
- Tablet-sized scoreboard, full-screen while a hand is played, readable with up to 10 players
- Works on phones too (portrait and landscape)
- **Practice mode:** play the actual card game against 2–9 computer players
- **Online play:** everyone plays the card game on their own device — start a game, send the
  link, fill empty seats with computer players; no accounts needed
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
| `npm run server` | Local game server for online play (port 8787) |
| `npm run server:cloudflare` | Run the Cloudflare game server locally |
| `npm run deploy:server` | Deploy the game server to Cloudflare |

## Online play: the game server

Online games need a small game server (it deals the cards and keeps every hand secret).

**At home, no account needed.** On a computer on your Wi-Fi:
```bash
npm run server          # game server on port 8787 (prints its Wi-Fi address)
npm run dev -- --host   # the app, reachable from phones on the same Wi-Fi
```
Open the app's Wi-Fi address on each device; it finds the game server on the same computer
automatically. (The GitHub Pages site can't talk to a home server — browsers block a secure
page from using an insecure connection — so use the dev address for home games, or deploy the
server below.)

**On Cloudflare (free plan), for the GitHub Pages site:**
1. Create a free Cloudflare account.
2. Deploy, either from your computer — `npx wrangler login`, then `npm run deploy:server` —
   or from GitHub: add repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`,
   then run **Actions → Deploy game server (Cloudflare) → Run workflow**.
3. Wrangler prints the server address, like `https://oh-heck-game-server.<you>.workers.dev`.
   In the GitHub repository add a variable (**Settings → Secrets and variables → Actions →
   Variables**) named `GAME_SERVER_URL` with that address written as
   `wss://oh-heck-game-server.<you>.workers.dev`, then re-run the Pages deploy.

Anyone can also point their app at a different server under **Online → Game server**.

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
  online/       Online play: message protocol, the game room (server-side rules,
                hidden hands, bots for empty/abandoned seats, reconnecting),
                and the app's auto-reconnecting connection
server/         Game server hosts: Node (local/home) and Cloudflare Worker +
                Durable Object (production); both run the same game room
  state/        Reducer (all game actions + undo), localStorage persistence, wake lock
  components/   Setup, round panel (trump / turn order / bids / tricks),
                scoreboard, edit-round dialog, end screen, and the card table
                shared by practice and online play (round table on wide
                screens, play-order list on phones, ready pauses)
  App.tsx       Screen routing + confirm dialogs
public/         PWA manifest, icon, service worker
.github/        CI, GitHub Pages deploy, and game-server deploy (manual)
```

## Default house rules

2 decks · 10 cards down to 1 · exact bid = 10 + tricks · miss = 0 · no hook rule ·
identical cards cancel (highest remaining card wins) · all-cancelled trick is dead ·
ties share the win.
