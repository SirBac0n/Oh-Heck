# Oh Heck — Implementation Plan

*(Formerly "Oh Heck Companion". Saved-data names inside the app still say
`oh-heck-companion` on purpose, so existing games, history and backups keep working.)*

A tablet-first web app (PWA) that sits on the table during a game of Oh Heck and handles
bidding entry, trick entry, scoring, and the scoreboard. It does **not** track individual cards.

## 1. Goals

- Accurate scoring driven by a pure, fully tested rules engine
- Fast, hard-to-get-wrong data entry (bids, then tricks)
- Configurable house rules with a default preset for our group
- Readable-from-across-the-table scoreboard with leader, bids, turn order, and trump

## 2. Game rules (default preset)

| Setting | Value |
|---|---|
| Players | 3–10 |
| Decks | 2 (104 cards) |
| Rounds | 10, 9, 8 … 1 (10 rounds) |
| Made bid (exact) | 10 + tricks taken |
| Missed bid | 0 |
| Hook rule (dealer can't make bids total = cards) | Off |
| Trump | Card turned up, every round (no "no trump" rounds by default) |
| Duplicate identical cards in a trick | Cancel each other; highest remaining card wins |
| Every card in a trick cancelled | Dead trick — nobody wins it |
| Ties at end of game | Shared win |

Turn order:
- Deal rotates clockwise each round.
- The player left of the dealer bids first and leads the first trick; the dealer bids last.

Derived facts used in tests:
- Bid 0 and take 0 → 10 points.
- Perfect game maximum = 10 × 10 + (10+9+…+1) = 155.

## 3. Architecture

**Store only what happened; derive everything else.**

```
GameConfig  { players[], firstDealer, rules }
Round       { index, handSize, dealer, trump, bids[], tricks[], deadTricks, phase }
            phase: bidding → playing → tricks → complete
Game        { config, rounds[], currentRound, startedAt, finishedAt }
```

Scores, running totals, leaders, bidding order and the next dealer are pure functions of
`Game`. Editing a past round therefore recalculates everything with no stale totals.

### Rules engine (`src/engine/`, no React)

- `roundSequence(rules, playerCount)`
- `dealerFor(roundIndex, firstDealer, playerCount)`, `biddingOrder(dealer, playerCount)`
- `forbiddenDealerBid(...)` (only when the hook rule is on)
- `validateBids(...)`, `validateTricks(...)` (tricks must sum to handSize − deadTricks)
- `scoreHand(bid, tricks, handSize, rules)`, `scoreRound(...)`
- `standings(game)` with shared ranks (1, 1, 3), `leaders(game)`, `winners(game)`

### State (`src/state/`)

- Reducer with actions: start game, set trump, set bid, confirm bids, set tricks,
  set dead tricks, submit round, edit past round, undo, end/reset game
- Undo stack (history of prior states)
- Persistence to `localStorage` on every change; restore on load

## 4. House rules (one settings object, locked once a game starts)

| Setting | Options |
|---|---|
| Round sequence | Down (max→1), down-up, up-down, up |
| Starting hand size | 1 – max allowed by decks/players |
| Decks | 1 or 2 |
| Exact-bid points | base bonus + per-trick points (default 10 + 1/trick) |
| Miss scoring | zero, minus difference, minus N per trick off |
| Hook rule | on / off |
| Trump | turned-up card every round, or no trump when deck is exhausted |
| All-cancelled trick | dead trick (default) |
| Ties | shared win |

Presets: **House (default)**, Standard (hook on), Hard Penalty (−10 per trick off).

## 5. Data entry flow

1. **Trump** — tap the suit turned up (big suit buttons).
2. **Bids** — players listed in bidding order; current bidder highlighted; tap any player to
   enter or change their bid; large number
   buttons 0…handSize; running total "Bids 6 / 5 cards — overbid by 1" (info only).
   Dealer's forbidden bid greyed out only when the hook rule is on.
3. **Playing** — after bids are locked the entry panel hides and the scoreboard fills the
   screen (text scales to fit the players), with a compact bar showing trump, cards, dealer,
   who leads, and bids vs cards. "Hand done — enter tricks" moves on; "Change bids" goes back.
   With 7+ players the full-size board switches to one line per cell (total + bid/took side by
   side), so 9–10 players stay readable (≈21px text at 1024×768, ≈26px at 1280×800).
4. **Tricks** — each player's tricks pre-filled with their bid; fix the misses with −/+.
   "Dead trick" −/+ control. With 7+ players this step uses the full screen in two columns. Submit disabled until tricks = cards − dead tricks.

Safety: undo always visible, confirmations on destructive actions, any past round editable.

## 6. UI components (tablet landscape first)

- **Scoreboard grid** — rows = players, columns = rounds (header shows cards + trump), with a
  sticky Total column on the right; cell shows running total and bid/taken; made = green,
  missed = red; current round column shows bids as they come in; dead-trick marker.
- **Leader indicator** — crown on leader row(s), banner "Sam leads by 12" or
  "Sam & Alex tied for the lead".
- **Bid chips** — each player shows their current bid during play.
- **Turn order strip** — seat order, dealer chip, "leads" marker, current bidder highlight.
- **Trump indicator** — large coloured suit symbol in the round header.
- **Round header** — "Round 6 of 10 · 5 cards · Dealer: Alex".
- **End screen** — final standings, co-winners, exact-bid %.
- Screen Wake Lock so the tablet doesn't sleep; dark theme; ≥56px tap targets (48px on phones).
- **Phones:** below 600px wide the setup rows stack (name above its controls), the game's
  top buttons share one row, trick rows show the bid under the name with a ✓/✗ icon, the
  leaderboard hides Games/Avg columns, and the scoreboard scrolls sideways with names and
  totals pinned and the current round scrolled into view. Short (sideways) screens get a
  compact header. Content stays clear of notches (safe-area insets) and the game screen
  uses the dynamic viewport height so the browser bar never hides the buttons.

## 7. Testing

| Layer | Tool | Target |
|---|---|---|
| Rules engine | Vitest (+ fast-check property tests) | ~100% |
| Game state / reducer / persistence | Vitest | 90%+ |
| Components | React Testing Library | key interactions |
| End-to-end | Playwright (tablet viewport) | full game, reload mid-game |

Key cases: round sequence `[10…1]`; dealer rotation & bid order; scoring (3/3 → 13,
0/0 → 10, 3/2 → 0, 3/4 → 0); no blocking when hook off; dead tricks 0/1/2 validation;
perfect game = 155; shared winners incl. 3-way and all-zero ties; edit past round
recalculates; save/load round-trip.

CI (GitHub Actions): lint, type-check, tests with coverage thresholds, build.

## 8. Build order

1. Project setup: Vite + React + TS strict, Vitest, ESLint, CI — **done**
2. Rules engine + tests — **done** (100% coverage)
3. Game state + persistence + undo + tests — **done**
4. Setup screen (players, seat order, house rules, presets, rules reference) — **done**
5. Round screen (trump, turn order, bids, tricks, dead tricks) — **done**
6. Scoreboard + leader indicator + edit past rounds — **done**
7. End screen (co-winners, bid stats, rematch), wake lock, PWA manifest + service worker — **done**
8. GitHub Pages deploy (tests must pass before publishing) — **done**
9. Player history & shared stats — see section 9 (phase 1 done; phase 2 next)
10. Mobile-friendly layout (phones portrait and landscape, notch safe areas) — **done**
11. Playwright end-to-end tests
    - Online play (cards dealt to each player's device) — see section 10 (planned)
12. Polish ideas — larger-text mode, haptics/sound on submit

## 9. Player history and a shared history across devices

**Goal:** several people record games on their own devices (tablet, phones, laptops) into one
shared family history, and anyone in the group can see history and stats on any device.
Live multi-device editing of a single game is out of scope for now (see 9.8).

### 9.1 Principles

- **Local-first.** A game in progress never needs the network. Each device keeps a full local
  copy of the group's history (IndexedDB) and works offline.
- **Finished games are the unit of sync.** A game is recorded on one device; when finished it is
  saved locally and queued for upload. The live-scoring code is unchanged.
- **Stats are computed on the device** from the game list with pure functions (`src/stats/`).
  The server is plain storage with access rules; no server-side logic.
- **Built for multiple groups from day one.** Every record carries a `groupId`; nothing in the
  code assumes "the" group. One family group at launch; a group switcher later.
- **IDs are UUIDs made on the device**, so offline devices never collide.

### 9.2 Identity: players vs. users

- **Player** = a name on a scoreboard inside one group (no account needed — Grandma, kids).
  `{ id, groupId, name, emoji?, mergedInto, userId? }`
- **User** = a signed-in person (phase 2+). Roles per group: *owner*, *scorekeeper*, *viewer*.
- Games reference players by **id**; names are also stored on the game as a snapshot.
  Renaming or merging a player never breaks old games.
- **Guests** can play without a profile and are left out of stats.
- **Merging** duplicates (two devices both create "Grandma") sets `mergedInto`; stats follow it.
- Later: a user can **claim** players in several groups to get a personal cross-group profile.

### 9.3 Data model (same shape locally and in Supabase)

```
groups        id, name, house_rules (JSON), invite_code
memberships   group_id, user_id, role (owner | scorekeeper | viewer)
players       id, group_id, name, emoji, merged_into, user_id?, created_at,
              version, updated_at, deleted_at
games         id, group_id, recorded_by?, played_at, ended_early,
              data (Game JSON incl. playerIds), version, updated_at, deleted_at
```

`version` + `updated_at` + soft-delete `deleted_at` exist from phase 1 so sync needs no migration.

### 9.4 Sync design (phase 3)

- **Outbox** of local changes, each tagged with the version it was based on.
- **Push:** conditional update — accepted only if the server version still matches.
- **Pull:** "rows changed since my last sync" using server-assigned timestamps (immune to
  device clock skew).
- **Merge rule** (shared with backup import): higher version wins; same version → later
  `updated_at`; deletes are tombstones that sync like edits.
- **Conflicts** (two devices edited the same old game offline): the second push is rejected;
  the device shows both versions and the user chooses. Nothing is silently overwritten.

### 9.5 Accounts and access (phase 2)

- Supabase email magic-link sign-in; the owner shares an invite link / QR code.
- Row-level security: read requires membership; create game requires scorekeeper/owner; edit
  requires being the recorder or owner. The public anon key is then safe on GitHub Pages.
- Signed-out use still works locally; joining a group uploads the device's history.

### 9.6 Stats

- Per player: games, wins (shared wins counted separately), win %, average / best / worst
  score, exact-bid % (overall and by hand size), overbid vs underbid misses, zero-bid success,
  longest streak of made bids, recent scores.
- Leaderboard across players; head-to-head, records, ratings later.
- Games ended early count for bidding stats but not for wins/scores.
- Scores only compare under the same scoring rules (filter added later).

### 9.7 Testing

- Unit: stats, merge rule, player resolution (merges), backup import — pure functions.
- Repository tests against an in-memory store and IndexedDB (`fake-indexeddb`).
- Phase 3: outbox against a fake server; local Supabase for RLS policy tests; Playwright with
  two browser contexts as two devices (both offline → both online → identical history).

### 9.8 Phases

1. **Local foundation (no cloud)** — **done**
   - Player profiles with UUIDs; saved-player roster on the setup screen; guests — done
   - Finished games saved to IndexedDB automatically (undo takes them back out); history
     screen + game detail + delete — done
   - Stats module; players leaderboard + player profile page; rename and merge players — done
   - Backup export / import (JSON) using the shared merge rule — done
   - Note: until a group switcher exists, a restored backup goes into the device's group
2. **Supabase:** tables, RLS, magic-link sign-in, family group, invites, roles; RLS tests — *next*
   (first check that the networks you'll use can reach supabase.co)
3. **Sync:** outbox, pull changes, versioned push, conflict screen; sync indicator
4. **Multi-device polish:** owner tools (remove member, change roles), sync-now button
5. **Later:** claim players → personal cross-group profile; group switcher; live viewing of
   the game in progress; live shared games (every player bids from their phone)

## 10. Online play (planned)

**Goal:** play the actual card game online — every player gets their own hand on their own
device — while reusing the existing rules engine, scoring, scoreboard, history and stats.

### 10.1 Architecture

- **The server is in charge of the game (hidden information).** It shuffles, deals, and sends
  each player only their own hand. Clients send moves ("play 7♥"); the server checks them
  (your turn? holding that card? following suit?), applies them, and broadcasts the result.
  Clients only display — they never decide anything.
- **Hosting:** the app stays on GitHub Pages. Game rooms run on **Cloudflare Durable Objects
  (or PartyKit)** — one stateful object per room holding the deck and hands, with WebSockets.
  **Supabase** handles sign-in, groups and history (section 9). Alternatives considered:
  Colyseus on Fly.io/Render (more to operate), Supabase Realtime or Firebase alone (hidden hands
  would still need server functions for dealing and checking moves).
- **Shared rules code:** card-play rules are pure TypeScript used by the server (authoritative)
  and the client (to dim cards you can't legally play). Same scoring code as today.

### 10.2 Card-play rules (house rules)

| Rule | Decision | Setting |
|---|---|---|
| Deck | 2 decks (104 cards), shuffled with a seeded generator (replayable in tests) | `decks` |
| Deal / trump | Deal as today; turn up the next card for trump; no trump if none left | existing |
| Who leads | Left of the dealer leads trick 1; the trick winner leads the next | — |
| Following suit | Must follow the suit led if able; otherwise play anything | — |
| Leading trump | Only after trump has been **broken** | `trumpMustBeBroken` (default on) |
| Breaking trump | Any trump played in an earlier trick breaks it — **even if it was cancelled, and even in a dead trick** | — |
| Only trump in hand | May lead trump even if not yet broken | — |
| Identical cards | Cancel in pairs from the outside in: the first with the last, the second with the second-to-last; with an odd number the middle one counts (so 2 cancel, with 3 the second counts, 4 all cancel). With 2 decks there are only two copies of any card, so in practice two identical cards cancel each other. | — |
| Suit led | Set by the first card played and **stays the same even if that card is cancelled** | — |
| Winning a trick | Highest surviving trump; if none, highest surviving card of the suit led | — |
| No surviving trump or led-suit card | The **highest remaining card** of any suit wins (e.g. the led card is cancelled and everyone else was off-suit); equal ranks → the card played first wins (confirmed) | — |
| Online seating | Bidding and play go clockwise in the order people joined the lobby | — |
| Dead trick | Only when **every** card is cancelled → nobody wins it; **the player who led it leads the next trick** | — |
| 1-card round | Played normally (no "blind" variant) | — |
| Scoring | Unchanged (10 + tricks for an exact bid, 0 for a miss; house-rule options apply) | existing |

Dead tricks are now detected automatically (no manual dead-trick button needed online).

### 10.3 Pieces to build

- **Card-play engine:** deck, shuffle, deal, legal plays, trick resolution (cancelling, dead
  tricks), trump-broken tracking, next leader, round end → existing scoring.
- **Bots:** simple bidding and play for empty seats, players who leave, and testing.
- **Game server:** rooms with join codes/links, seats, start game, moves, reconnecting to the
  same seat after a dropped connection, a bot taking over when someone leaves, rematch;
  finished games saved to the group's history.
- **Play screen:** your sorted hand with unplayable cards dimmed, the table (current trick,
  whose turn, trump card, bids), tap to bid / tap to play, deal and trick animations, the
  existing scoreboard alongside; lobby screens (create, invite, waiting room).
- **Accounts:** Supabase sign-in from section 9; guests can join any room by link without one.

### 10.4 Testing

- Unit + property tests for card play: every card is played exactly once; illegal plays are
  always rejected; each trick has exactly one winner or is dead; trump-broken rules; the
  pairing rule; dead-trick leader; scores match the existing scoring.
- Simulate thousands of bot-only games with random seeds to catch rare edge cases.
- Server tests: join/leave, reconnect mid-trick, simultaneous moves, out-of-turn moves,
  a client trying to play a card it doesn't hold.
- Playwright with several browser contexts playing one game together.

### 10.5 Phases

1. Card-play engine + bots, offline (milestone: single player vs. bots) — **done**
   - `src/cards/`: deck, seeded shuffle, deal, legal plays, trick resolution, round state,
     bots; 2,000 random bot-only rounds per test run check the invariants
   - `src/practice/` + **Practice** tab: play the real card game against 2–9 bots on one
     device (saved between visits; doesn't count toward stats)
2. Game server: rooms, dealing, moves, reconnecting — tested with bots in the other seats — **done**
   - `src/online/room.ts`: one GameRoom per game — joins by link, host lobby (add bots,
     remove seats, rules), deals, checks every move, pauses after every trick and every
     hand until everyone connected taps Ready (the host can continue anyway), rematch; a bot plays for anyone who leaves or drops off until
     they reconnect with the seat token saved on their device
   - Hosts: `server/node-server.ts` (local/home, `npm run server`) and
     `server/cloudflare/worker.ts` (Worker + one Durable Object per room, free plan)
   - Tested with a fake clock, over real WebSockets, against the Cloudflare runtime locally,
     and with two browsers playing a full game
3. Play screen + lobby: real players online — **done** (Online tab: start a game / join by
   code or link, lobby, table, round results, final results, rematch)
   - Still to do: deploy the server to Cloudflare (needs your account) and set
     `GAME_SERVER_URL` for the Pages build
   - Known limit: a room lives in the server's memory — if Cloudflare restarts the room
     mid-game, that game is lost (saving room state to Durable Object storage is a follow-up)
3b. Table redesign (online and practice share one table screen, `src/components/PlayTable.tsx`) — **done**
   - Wide screens (900px and up): a top-down table with one side per player — you at the
     bottom, then clockwise in turn order; other players' hands as card backs with a count;
     cards played toward the middle; turn glow, dealer and Led tags
   - Phones: a list ordered by who led the current trick (left of the dealer while bidding),
     with each player's played card on their row
   - Every seat shows its bid status in words: "Bid 3 · Won 1 · needs 2", "on bid ✓",
     "over by 1 ✗", "can't make it ✗"; the header shows the bid total (over/underbid) and
     tricks left
   - The card currently winning a trick is ringed and labelled "Winning" (and "Won" after);
     cancelled cards are struck through the moment the matching card lands
   - Bidding: pick a number, see what it does to the total, then **Confirm bid**
   - After each trick and each hand, play waits until every connected person taps Ready
     (computer players and Away seats count as ready; with nobody connected the table just
     waits); the host sees **Continue anyway**. The end of a hand shows this hand's points,
     totals and who is ready. Practice waits for a tap after each trick and hand.
   - Design mockups: the "Oh Heck online table mockups" design canvas
   - Fits one screen with no scrolling (phones to laptops); online phones show one column of
     players in turn order
   - Phones: the connection checks in every 20 s and right after each tap or when the app comes
     back to the front; if the server doesn't answer within a few seconds it reconnects, and a
     Ready tapped meanwhile is sent again (for that same pause only)
4. Sign-in + history: online games feed the shared stats (with section 9 phase 2) — *next*
5. Polish: animations, sounds, emoji reactions, rematch

### 10.6 Decisions

- **Player leaves mid-game:** tapping Leave hands the seat to a bot immediately; if they come
  back, they take the seat back (with the bot's tricks and bids so far kept).
- **Dropped connection (switched apps or tabs, lost signal):** the seat waits for them for
  1 minute — play pauses on their turn and they stay host — before a bot plays for them and
  hosting moves on. Reconnecting within the minute picks up as if nothing happened.
- **Switching tabs in the app:** the Online screen stays open in the background (hidden), so
  the connection and room survive a look at History or Players; the Online tab shows a green
  dot while you're in a room.
- **Your hand on a phone:** no overlapping cards; more than 5 wrap onto two even rows (10 cards:
  5 + 5), each card as big as fits.
- **Turn timers:** none — turns have no time limit, and the ready pauses have no timer either
  (the host can continue anyway).
- **Joining:** anyone with the room link can join **without an account** (as a guest); signing
  in is only needed to have the game count toward saved players and shared stats.
- **Two separate modes:** *table mode* (real cards, one tablet keeps score — today's app) and
  *online mode* (digital cards, everyone on their own device). Both feed the same history and
  stats. No shared "table display" screen and no pass-and-play.
