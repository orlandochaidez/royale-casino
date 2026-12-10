# Royale Coin Dozer

A real 3D Christmas coin pusher for Royale Casino: Three.js rendering, Rapier 3D physics, React HUD, procedural
textures and WebAudio sound (no image or audio files). Free virtual Royale Coins only: no real money, no purchases,
no cash-out.

Self-contained module: everything lives under `src/games/coin-dozer/` so it can be split into its own repo. The hub
touches it in three places only: one registry entry (`src/games/registry.ts`), one thumbnail
(`public/thumbs/royale-coin-dozer.webp`) and the vitest include in `vite.config.ts`.

```
physics/   machine geometry (shared by physics and renderer) + the Rapier world (fixed step, CCD, kinematic pusher)
engine/    headless game (game.ts), Christmas bonus rules (bonuses.ts), controller (drops, wallet, save/restore),
           seeded RNG, render/ (Three.js view, procedural textures, coin emblems, skin decorations)
economy/   config.ts (THE one place for drop costs, payout table, odds, bonus rules), payout.ts (pure math the wallet
           runs), settlement.ts (collection ledger, tray, drop intents)
themes/    5 skins (looks + sound only)
audio/     procedural WebAudio (clinks, motor, chute, bonuses, jackpot, sleigh bells, original music loops)
ui/        React HUD and controls
adapter/   hub integration: wallet bank, wallet policy, native module
tests/     vitest units, headless physics stress, theme independence, RTP sim, Playwright smoke (e2e_dozer.py)
```

## How it plays

Each drop costs the selected coin value (10K, 50K, 100K, 500K, 1M or 5M RC) and puts one physical coin into the
machine at the aimed spot. The pusher shoves the pile; coins that fall off the **front edge** pay
`table value x the denomination they were dropped at`; coins that fall off the **sides** (drains) are lost.
The coin you drop is not the coin you win.

| Coin | Pays (x its denomination) |
|---|---|
| Bronze | 0.42x |
| Silver | 1x |
| Gold | 2.5x |
| Pink jackpot coin | 18x |
| Green mystery coin | 0.6x to 7.5x (fixed by the collection id; mean 3.2x) |
| Tree | 8x festive bonus |
| Present | mystery: 3x to 20x cash, or **Present Rain** (10 free coins) |
| Snowflake | 2x + **Candy Cane Multiplier**: next 15 bronze/silver/gold coins pay x2 |
| Golden Bell | 3x + **Santa's Gold Rush**: 6 gold coins released onto the playfield |
| Star | 2x; 3 stars start the **Christmas Bonus Round** (12 free coins + Candy Cane) |
| One of each special | **Christmas Jackpot** 50x |
| Any collection of 15x or more | **Snowfall Celebration** (visuals and sound only) |

Drop odds: bronze 82%, silver 13%, gold 4%, green 0.8%, pink 0.2%; 3% of drops also release a special coin.
All of it is in `economy/config.ts`.

## Return to player (measured)

Headless physics sim (`tests/rtp.sim.test.ts`): the real Rapier machine, drops at ~3/s with random aim, 100K coins.
The payout table pays the same whether a win is credited instantly or with the next drop, so instant payout does not
change these numbers (the sim prices collections directly from `economy/payout.ts`).

Current engine (measured 2026-12-09 for the live release):

| run | drops | RTP overall (from a brand-new machine) | RTP steady state (drops 1001-6000) |
|---|---|---|---|
| seed 5 | 6,000 | 93.1% | 99.0% |
| seed 6 | 6,000 | 93.0% | 96.6% |
| **both** | 12,000 | **93.0%** | **97.8%** |

The first preview measurement (an earlier revision of the physics) read 90.0% overall and 93.9% steady state over the
same seeds. Variance is high (the 50x jackpot is ~10% of the return), so two 6,000-drop runs move by several points;
a longer run is the way to pin it down before any retuning. A brand-new machine first builds its pile (the first
~1,000 drops return ~50-70%). Re-run with
`DOZER_RTP=1 DOZER_DROPS=6000 DOZER_SEED=7 DOZER_OUT=rtp.json npx vitest run src/games/coin-dozer/tests/rtp.sim.test.ts`
(~7 minutes per 6,000 drops).

## Money path (client demo, wallet-verified)

* A drop is one hub-wallet round: `reserve(stake = drop cost, meta)` then `settle(0)`. Debit on drop.
* Collections are detected by the physics engine (a coin leaving past the front edge), mapped to a `PayItem`
  `{id: <machine>.<coin>, type, denomination, multiplier}` and accepted by the dozer ledger **once per id** (persisted).
  The renderer never supplies an amount.
* **Instant tray payout.** Accepted items go to the tray (a persisted outbox) and are paid within ~120 ms, in a short
  debounced batch, through the wallet's credit-only collection settlement:
  1. `wallet.recordCollections(gameId, items)` stores each record under its id after checking it against the dozer's
     rules (known type and denomination, multiplier only on bronze/silver/gold, `:jp` ids for jackpots). No money moves.
  2. `wallet.settleCollection(gameId, ids)` pays those ids. The wallet prices every record itself from the payout table
     (`economy/payout.ts`, exact BigInt, capped at the 50x jackpot on a 5M coin); there is no amount parameter. Paid ids
     are kept (last 5,000, persisted), so a repeat, a replay after a reload or a second tab pays nothing more; an id
     never recorded (or another game's) refuses the whole call.
  The payment is written as a zero-stake round (bet 0 + payout, round id `col:<uuid>`) in the same hash-chained
  ledger, so older builds and the integrity check read it unchanged. History shows it as "Tray win".
* Exactly once across crashes: the tray is cleared only after the wallet confirmed; on load the controller flushes
  whatever is still in the tray, and the wallet answers "already paid" for ids it paid before the crash.
* A drop is written down (intent) before the wallet is asked. After a crash the controller re-runs it: the wallet
  answers `duplicate-round` if it already took the stake (then the round is only settled and the coin is put in if
  missing) or takes it now. Rounds written by older builds that still list tray items are settled as before.

### Server-authoritative design (later)

Move `economy/` and `physics/` + `engine/game.ts` into a server worker: the client sends `drop(x, cost)`, the server
runs the same deterministic machine (Rapier is deterministic on one platform), streams poses (or seeds + inputs for
client-side replay), and settles collections into the server wallet keyed by collection id. The client renderer and
themes stay as they are; `DozerBank` becomes a network bank.

## Save / restore

* Ledger (collections, tray, drop intents, last bonus state): written synchronously on every change.
* Machine snapshot (every coin's position, rotation, velocity, type, denomination; pusher clock; RNG; bonus state
  and queued bonus coins; stats): every 2 s, on bonus triggers, on drops and when the page hides.
* Load: restore the snapshot; remove coins the ledger already collected (no double collection); take the newer
  bonus state; re-run unfinished drops. A snapshot that fails validation (NaN, out of bounds) is recovered by laying
  the same coins out fresh (types and denominations kept); an unreadable one starts a new machine (the ledger and
  wallet still hold every coin of value).

## Skins

| Skin | Status |
|---|---|
| Royale Christmas | full (tree, candy canes, presents, lights, bells, ornaments, wreath, snow, sleigh bells, music) |
| Neon Royale | functional (neon tubes, grid, own coin names, bonus names, sound pack) |
| Dragon Fortune | preview (colours, lanterns, dragon pillars, embers) |
| Ocean Mermaid | preview (colours, bubbles, coral) |
| Halloween | preview (pumpkins, bats, moon, leaves) |

Skins never touch physics or payouts: `tests/themes.test.ts` plays the same seeded session under every skin and
requires identical physics, collections and wallet balance, and checks that physics/economy/engine never import
themes.

## Quality and performance

Low / Medium / High / Auto (Auto starts High on desktop, Medium on phones and steps down after two slow 2-second
windows). Quality changes rendering only (pixel ratio, shadows, bloom, particles, decoration detail), never physics.
Physics: ~2.4 ms per step with ~250 coins in Node; 520-coin stress ~6 ms per step.

## Tests

```
npx vitest run src/games/coin-dozer/tests        # units, controller, stress, theme independence
npm test                                          # whole hub suite
python3 src/games/coin-dozer/tests/e2e_dozer.py   # Playwright smoke of a preview build (screenshots in shots/coin-dozer)
```

Debug collider view: add `?dozerDebug=1` to the URL, then Settings > Debug.
