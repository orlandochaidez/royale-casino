# Royale Scratchers

**Virtual credits only. No monetary value. Not real gambling.** No purchases, no cash-out, no exchange of any kind.

Scratch-off tickets inside Royale Casino, paid with the shared Royale Coins (RC) wallet. Four tickets with four
different mechanics, a real canvas foil you scratch with a finger or mouse, a ticket shop, My Tickets history and
tiered win celebrations. Native-verified hub game `royale-scratchers` (registry entry in `src/games/registry.ts`).

## Layout

| Path | What |
|---|---|
| `engine/types.ts` | Ticket definition + outcome types (data model) |
| `engine/defs.ts` | The catalogue: four tickets as **data** (price, symbols, prize table, rules). Versioned ids (`lucky7s@1`). |
| `engine/engine.ts` | Pure engine: draw a table row, build the grid that shows it, read a grid by the rules, validate, stats |
| `engine/rng.ts` | `CryptoRng` (live, `crypto.getRandomValues`, rejection sampling) and `SeededRng` (tests/sims) |
| `engine/layout.ts` | Ticket geometry (600 x 900 logical units), scratch areas per mechanic |
| `engine/mask.ts` | Coarse scratch mask (60 x 90 bits, base64) saved with the ticket |
| `policy.ts` | Wallet policy: stake = price, prize = hub's own calculation from the stored ticket, held rounds |
| `service.ts` | Buy / reveal / settle / sync over a wallet bank + the ticket store (unit-tested without a browser) |
| `store.ts` | Ticket list, masks, history and totals in the hub storage (`royale-casino:scratchers:v1`) |
| `art/` | Original SVG symbol art, ticket renderer, per-ticket themes. Header illustrations: `public/scratchers/*.webp` |
| `ui/` | Shop, buy sheet, rules, scratch screen, My Tickets, celebrations, WebAudio sounds, CSS |
| `ScratchersNative.tsx` | Hub adapter (lazy-loaded chunk, ~75 KB JS + 16 KB CSS + 4 header images ~450 KB) |

## How a ticket works

1. **Buy**: the engine draws one prize-table row with the crypto RNG (fixed weights; never reads balance or history),
   then builds a grid that shows exactly that row. Losing tickets and the non-winning cells of winning tickets are filled
   at random from the ticket's symbols, each at most twice, so nothing beyond the drawn row can pay. No near-miss is
   designed in: pairs appear only as often as random filling produces them.
2. The complete ticket (id, definition id, price, outcome, time) is stored as the wallet round data in **one**
   `reserve()` (stake = price, round id = ticket id). The wallet re-checks the price and the ticket against the rules.
3. **Scratch**: the canvas foil only uncovers what is stored. Areas snap open at 55% scratched. The mask is saved, so a
   reload shows the same ticket with the same scratches.
4. **Settle**: when the last area is revealed, `settle()` pays the prize the hub computes itself from the stored ticket
   (`resolveTicket`), exactly once (the wallet is idempotent per round id). A reload between the last scratch and the
   payout is finished by `sync()` on the next load. Reopening a finished ticket never pays again.

### Wallet change (backward-compatible): held rounds

A normal round left open by a closed tab is settled by recovery at once; a bought ticket must instead wait, unscratched,
across reloads. `GamePolicy.holdOpenMs` (new, optional) marks such rounds: `recover()` leaves them to their game until
they are `holdOpenMs` old (7 days for Scratchers) or until the ledger has grown to 2 x `maxEntries` behind them
(compaction cannot fold past an open bet), then settles them with the game's resolver like any stuck round, paying the
real prize (My Tickets shows "credited automatically"). `refill()` doesn't wait for held rounds. Nothing else changes:
other games recover exactly as before, the ledger format is unchanged, and an older build on the same device has no
resolver for `royale-scratchers`, so it skips those rounds without touching the wallet (tested).

## Tickets and mechanics

| Ticket | Price | Mechanic |
|---|---:|---|
| Lucky 7s | 100K | `match3`: 9 spots, 3 identical symbols win that symbol's prize |
| Neon Fortune | 1M | `numbers`: 2 winning numbers vs 10 player numbers, each with a printed prize; 2X / 5X symbols multiply that spot's prize; every winning spot pays |
| Christmas Cash | 5M | `match3bonus`: 12 holiday icons, match 3; plus a Christmas Bonus box (a Present wins its tag prize, added) |
| Treasure Hunt | 10M | `treasure`: 12 dig sites; 3/4/5 chests, 3-of-a-kind gems (wins add up); Golden Key bonus box multiplies the total (2/3/5/10x) |

## Prize tables and expected return

Prizes include the ticket price (1x = coins back, break-even). Weights are out of 10,000,000. Exact expected return =
sum(weight x multiple) / 10,000,000.

### Lucky 7s (`lucky7s@1`): 100,000 RC

| Win | Prize (× price) | Prize (RC) | Weight / 10,000,000 | Odds |
|---|---:|---:|---:|---:|
| 3 × Cherry | 1× | 100,000 | 1,780,000 | 1 in 5.62 |
| 3 × Bell | 2× | 200,000 | 1,000,000 | 1 in 10.00 |
| 3 × BAR | 5× | 500,000 | 420,000 | 1 in 23.81 |
| 3 × Clover | 10× | 1,000,000 | 180,000 | 1 in 55.56 |
| 3 × Diamond | 50× | 5,000,000 | 22,000 | 1 in 455 |
| 3 × Crown | 500× | 50,000,000 | 800 | 1 in 12,500 |
| 3 × Lucky 7 | 5000× | 500,000,000 | 25 | 1 in 400,000 |
| No win | 0 | 0 | 6,597,175 | 65.97% |

P(any prize) **34.03%** (1 in 2.94), P(profit: prize > price) **16.23%**, expected return **93.05%** (exact: 9305000 / 10000000), max prize **5,000×** = 500,000,000 RC.

### Neon Fortune (`neon@1`): 1,000,000 RC

| Win | Prize (× price) | Prize (RC) | Weight / 10,000,000 | Odds |
|---|---:|---:|---:|---:|
| 1× prize match | 1× | 1,000,000 | 1,500,000 | 1 in 6.67 |
| 2× prize match | 2× | 2,000,000 | 800,000 | 1 in 12.50 |
| 1× prize match + 1× prize match | 2× | 2,000,000 | 300,000 | 1 in 33.33 |
| 1× prize match + 2× prize match | 3× | 3,000,000 | 200,000 | 1 in 50.00 |
| 2× prize with 2X symbol | 4× | 4,000,000 | 150,000 | 1 in 66.67 |
| 5× prize match | 5× | 5,000,000 | 250,000 | 1 in 40.00 |
| 5× prize match + 5× prize match | 10× | 10,000,000 | 60,000 | 1 in 167 |
| 5× prize with 2X symbol | 10× | 10,000,000 | 60,000 | 1 in 167 |
| 20× prize match | 20× | 20,000,000 | 25,000 | 1 in 400 |
| 10× prize with 5X symbol | 50× | 50,000,000 | 8,000 | 1 in 1,250 |
| 100× prize match | 100× | 100,000,000 | 3,000 | 1 in 3,333 |
| 50× prize with 2X symbol + 50× prize with 2X symbol | 200× | 200,000,000 | 1,000 | 1 in 10,000 |
| 500× prize match | 500× | 500,000,000 | 400 | 1 in 25,000 |
| 500× prize with 2X symbol | 1000× | 1,000,000,000 | 150 | 1 in 66,667 |
| 2000× prize with 5X symbol | 10000× | 10,000,000,000 | 15 | 1 in 666,667 |
| No win | 0 | 0 | 6,642,435 | 66.42% |

P(any prize) **33.58%** (1 in 2.98), P(profit: prize > price) **18.58%**, expected return **92.50%** (exact: 9250000 / 10000000), max prize **10,000×** = 10,000,000,000 RC.

### Christmas Cash (`christmas@1`): 5,000,000 RC

| Win | Prize (× price) | Prize (RC) | Weight / 10,000,000 | Odds |
|---|---:|---:|---:|---:|
| 3 × Snowflake | 1× | 5,000,000 | 1,300,000 | 1 in 7.69 |
| Bonus Present 1× | 1× | 5,000,000 | 500,000 | 1 in 20.00 |
| 3 × Candy Cane | 2× | 10,000,000 | 700,000 | 1 in 14.29 |
| Bonus Present 2× | 2× | 10,000,000 | 250,000 | 1 in 40.00 |
| 3 × Jingle Bell | 4× | 20,000,000 | 350,000 | 1 in 28.57 |
| 3 × Snowflake + Bonus Present 5× | 6× | 30,000,000 | 100,000 | 1 in 100 |
| 3 × Stocking | 10× | 50,000,000 | 110,000 | 1 in 90.91 |
| Bonus Present 20× | 20× | 100,000,000 | 40,000 | 1 in 250 |
| 3 × Ornament | 25× | 125,000,000 | 20,000 | 1 in 500 |
| 3 × Stocking + Bonus Present 50× | 60× | 300,000,000 | 6,000 | 1 in 1,667 |
| 3 × Christmas Tree | 100× | 500,000,000 | 4,000 | 1 in 2,500 |
| Bonus Present 500× | 500× | 2,500,000,000 | 400 | 1 in 25,000 |
| 3 × Santa | 1000× | 5,000,000,000 | 150 | 1 in 66,667 |
| 3 × Gold Coin | 20000× | 100,000,000,000 | 8 | 1 in 1,250,000 |
| No win | 0 | 0 | 6,619,442 | 66.19% |

P(any prize) **33.81%** (1 in 2.96), P(profit: prize > price) **15.81%**, expected return **93.70%** (exact: 9370000 / 10000000), max prize **20,000×** = 100,000,000,000 RC.

### Treasure Hunt (`treasure@1`): 10,000,000 RC

| Win | Prize (× price) | Prize (RC) | Weight / 10,000,000 | Odds |
|---|---:|---:|---:|---:|
| 3 × Sapphire | 1× | 10,000,000 | 1,600,000 | 1 in 6.25 |
| 3 × Emerald | 2× | 20,000,000 | 900,000 | 1 in 11.11 |
| 3 × Sapphire with 2× Key | 2× | 20,000,000 | 200,000 | 1 in 50.00 |
| 3 × Treasure Chest | 5× | 50,000,000 | 420,000 | 1 in 23.81 |
| 3 × Treasure Chest + 3 × Sapphire | 6× | 60,000,000 | 80,000 | 1 in 125 |
| 3 × Ruby | 10× | 100,000,000 | 120,000 | 1 in 83.33 |
| 3 × Treasure Chest with 3× Key | 15× | 150,000,000 | 30,000 | 1 in 333 |
| 3 × Ruby with 5× Key | 50× | 500,000,000 | 6,000 | 1 in 1,667 |
| 4 × Treasure Chest | 50× | 500,000,000 | 8,000 | 1 in 1,250 |
| 4 × Treasure Chest + 3 × Ruby with 2× Key | 120× | 1,200,000,000 | 1,500 | 1 in 6,667 |
| 4 × Treasure Chest with 10× Key | 500× | 5,000,000,000 | 400 | 1 in 25,000 |
| 5 × Treasure Chest | 5000× | 50,000,000,000 | 20 | 1 in 500,000 |
| 5 × Treasure Chest with 10× Key | 50000× | 500,000,000,000 | 3 | 1 in 3,333,333 |
| No win | 0 | 0 | 6,634,077 | 66.34% |

P(any prize) **33.66%** (1 in 2.97), P(profit: prize > price) **17.66%**, expected return **93.60%** (exact: 9360000 / 10000000), max prize **50,000×** = 500,000,000,000 RC.

### Simulation (real tickets: full grids generated and read by the rules)

| Ticket | P(win) table | P(win) sim 1M | RTP table | RTP sim 1M (std err) | RTP sim 10M (std err) | Top prize hits in 10M (expected) |
|---|---:|---:|---:|---:|---:|---:|
| Lucky 7s | 34.03% | 33.95% | 93.05% | 92.23% (0.95) | 92.60% (0.30) | 20 (25) |
| Neon Fortune | 33.58% | 33.51% | 92.50% | 91.58% (1.37) | 91.88% (0.43) | 10 (15) |
| Christmas Cash | 33.81% | 33.80% | 93.70% | 92.64% (1.89) | 95.22% (0.60) | 13 (8) |
| Treasure Hunt | 33.66% | 33.73% | 93.60% | 94.23% (2.86) | 93.99% (0.90) | 3 (3) |

All within normal sampling error; the spread is almost entirely the rare top prizes (each one is 0.1-1.5% of RTP).
Every prize frequency with 30+ expected hits is checked within 5.5 sigma in `tests/scratchers/sim.test.ts`
(`SCRATCH_SIM=1000000` for the full run; the normal suite runs 200,000 per ticket).

Why these numbers: real state lotteries return about 60-70%, too stingy for a free game. These tickets return about
92-95% with a prize on about 1 in 3 tickets, so a 5B RC bankroll lasts thousands of tickets and big wins are rare but real.

## Adding a ticket

1. Add a definition in `engine/defs.ts` using one of the four mechanics (new id, e.g. `halloween@1`), with its prize
   table. To change an existing ticket's odds, add a new version id; tickets already bought keep the old rules.
2. Add a theme in `art/themes.ts` (colours, coating, label) and a header image `public/scratchers/<theme>.webp`.
3. Add any new symbol art in `art/symbols.tsx`.
4. Add the id to `SHOP`. The tests check every table row generates and pays correctly, and the RTP/hit-rate bounds.

## Tests

- `tests/scratchers/engine.test.ts`: generation shows exactly the drawn row (every row of every ticket), honest losing
  fill, tampered tickets rejected, RTP/hit-rate/top-prize targets, layout.
- `tests/scratchers/wallet-scratchers.test.ts`: one charge per ticket, insufficient credits, wallet refuses bad
  stakes/tickets/payouts, partial scratch survives reload, settle once (repeats, two tabs, reopen), revealed-but-unpaid
  reload, every table row pays exactly through the wallet, held-round expiry and ledger-pressure settlement, refill,
  other games' recovery unchanged, older-build compatibility, 10^24 RC balances, My Tickets totals vs ledger.
- `tests/scratchers/mask.test.ts`, `tests/scratchers/sim.test.ts`.
- `tests/e2e_scratchers.py desk phone celebrate`: Playwright at 1280x800 and 390x844: real mouse drag and real
  one-finger touch drag, reload mid-scratch (same ticket, outcome and foil, no payout), Scratch All, settle once,
  reload (no double pay), My Tickets + reopen, all four tickets, insufficient credits, every celebration level
  (test builds: `?sxDraw=<n>` fixes the draw), reduced motion. `preview` runs it against the deployed preview.

## Accessibility and settings

Scratch All, keyboard reveal (focus the ticket, Enter), Instant reveal setting, reduced motion (casino setting or OS:
no particles, no count-up, still celebrations), sound follows the casino Sound switch plus a Scratchers volume slider.
For multiplayer or server-hosted accounts, outcome generation and payout must move server-side (the client wallet is
not a security boundary against its own user).
