# Oh Heck Companion — Implementation Plan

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
- Screen Wake Lock so the tablet doesn't sleep; dark theme; ≥56px tap targets.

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
8. Playwright end-to-end tests — next
9. Polish ideas — game history, larger-text mode, haptics/sound on submit
