# Royale Coins (RC): shared virtual economy

**Virtual credits only. No monetary value. Not real gambling.** No purchases, no cash-out, no exchange of any kind.
Branch `upgrade/royale-coins` (based on `upgrade/wallet-hardening`). Nothing here is merged or deployed.

## 1. What changed

| Area | Before | Now |
|---|---|---|
| Currency | "credits" | One currency, **Royale Coins (RC)**, one shared wallet for native-verified games |
| New players | 1,000,000 | **5,000,000,000 RC** (refill below 10% of a wallet's own start) |
| Amounts | JS numbers (exact only to 2^53) | **BigInt** in memory, **canonical decimal strings** in storage and ledger |
| Wallet storage | `royale-casino:wallet:v1` (schema 1) | `royale-casino:wallet:v2` (schema 2); v1 keeps working until migrated |
| Payout check | cap only (36x stake) | cap **and** hub recomputes the payout from the stored round data; stake must match the bets; per-spot and per-round limits |
| Roulette in hub | chips 1 to 1B | presets **10K, 50K, 100K, 500K, 1M, 5M, 10M, 50M, 100M**; 10K-100M per spot; 1B per round (registry config) |
| Display | `toLocaleString` per screen | one formatter + `<RCAmount>`: **5K, 100K, 5M, 20B, 1.5T** (truncated, never rounded up); hover (desktop), focus, or tap (phone) shows the exact balance |
| Plinko / Blackjack | names only | per-game bet config in `src/games/registry.ts` (`BET_CONFIG`), separate rules; no game built, cannot bet |
| Slots | own balances in sandboxed iframes | **unchanged** (no wiring, no balance import) |

## 2. Migration design (schema v1 -> v2)

- **Format.** v2 is v1 with every amount as a decimal string. The entry hash is computed over the decimal *text* of
  each amount, which is identical for a v1 number and its v2 string, so **every v1 hash stays valid**: the chain is
  carried over, not rewritten (tested: hashes equal entry for entry, `verifyState` clean).
- **Separate key.** v2 lives in `royale-casino:wallet:v2`. The v1 key is never deleted by a migration, so an older
  build that is redeployed still finds a readable (if stale) v1 wallet instead of resetting the player.
- **Reading.** A healthy v2 wallet always wins. Otherwise a healthy v1 wallet is used as is ("legacy" format: same
  balance, writes stay v1 numbers, the original build can still read them). Otherwise a fresh v2 wallet at 5B.
  A v1 wallet that would need a value above 2^53 refuses with `needs-migration` instead of rounding (the round stays
  open and pays once after migration).
- **Migrating** (`wallet.migrate()`), once, under the cross-tab lock: re-read storage (another tab may have migrated
  -> `already`); verify the v1 ledger (a ledger that fails its check is never migrated); write a byte-identical copy to
  `royale-casino:wallet:v1:pre-rc-migration` and read it back; convert, verify, compare the balance; write v2 and read
  it back; on any failure remove the v2 key and stay on v1. Open (interrupted) rounds are carried over and settle once.
  The migration records `{from:1, to:2, at, backupKey, balanceAtMigration, entriesAtMigration}`.
- **Existing players keep their balance, exactly.** Nothing is added by the migration. Their own starting balance
  (refill target) stays as it was (1,000,000 for wallets created by the old build).
- **Optional one-time grant** (`migrationGrant`, **default OFF**, needs your approval): tops a *migrated* wallet up to
  5B with one ledger entry (`note: "migration grant"`); never takes coins away (a wallet above 5B is marked done with
  no entry); recorded in `grants` (never compacted) so it can't apply twice, even across tabs or after compaction;
  never applies to brand-new or unmigrated wallets. `raiseStartingBalance` also moves that wallet's refill target to 5B.
- **No import exploit.** The migration reads only the hub's own v1 wallet key. Slot save slots
  (`royale-casino:slot-saves:v1:*`), slot keys and any other key are never read (tested with a planted 9e15 slot
  balance and a forged key).

### Switch (`src/economy/config.ts`, `migration.mode`)
| Mode | Effect |
|---|---|
| `off` (**default**) | Existing v1 wallets keep working untouched. New players get v2 at 5B. |
| `opt-in` | Lobby shows "Upgrade wallet"; nothing changes until the player presses it. |
| `auto` | Migrate on load, once per device, unless that device rolled back before. |
| `rollback` | On load, convert v2 wallets (migrated or new) back to v1 **with their progress**; refused (stays v2) if any value exceeds 2^53. |

Test builds (`--mode test`) accept `?rcMigration=…`, `?rcGrant=1`, `?rcStart=<n>`; production builds ignore the URL.

### Rollback steps
1. **Before redeploying an older build:** ship this build with `migration.mode = 'rollback'` and let players load it.
   Every v2 wallet whose values fit in a JS number is written back to the v1 key with all progress; a copy of the v2
   data goes to `royale-casino:wallet:v2:rolled-back`; the device is marked opted out of auto-migration.
2. Redeploy the older build. It reads the v1 key normally.
3. Per device, from code: `wallet.rollbackMigration()` (keeps progress) or, as a last resort,
   `wallet.restorePreMigrationBackup()` (puts the untouched pre-migration v1 ledger back; progress since the migration
   is lost; the v2 data is kept at the rolled-back key). Rollback is refused while a round is open.
4. If an older build is redeployed *without* step 1: migrated players see their v1 data as it was at migration time
   (no reset, no corruption, later progress not visible); new v2 players get a fresh v1 wallet. Redeploying this
   build brings their v2 data back, because it is never deleted.

### Recommended rollout
1. Review, then merge with `mode: 'off'`, grant off. New players: 5B in v2. Existing players: unchanged.
2. After a quiet period, set `mode: 'opt-in'`; watch for integrity notices.
3. Then `mode: 'auto'`. Keep the rollback mode ready.
4. Decide separately whether to enable the one-time grant (equalizes old players with new 5B players).

## 3. Audit findings (on `upgrade/wallet-hardening`)
Line numbers refer to the files on that branch.

| # | File:line | Finding | Fix |
|---|---|---|---|
| 1 | casino `src/wallet/Wallet.ts:239` | `balanceOf(s) + amount` in plain numbers with no range check: above 2^53 wins are silently rounded away (reproduced: +1 RC rounds stop at 9,007,199,254,740,992) | BigInt, refuse out of range |
| 2 | casino `src/wallet/ledger.ts:79-80`, `Wallet.ts:323-344` | after compaction the checkpoint holds the unsafe number, `isSafeInteger` fails, and the wallet **resets itself** (reproduced: `bad checkpoint`, progress wiped) | string amounts, BigInt replay |
| 3 | casino `Wallet.ts:153,170,221` | stakes/payouts must be safe-integer numbers: jackpot-scale payouts impossible | BigInt/string inputs |
| 4 | casino `Wallet.ts:169` | cap `p.stake * multiple` in floating point | BigInt cap |
| 5 | casino `Wallet.ts:162-175` | settle trusted the game's payout (cap only) | hub recomputes (`resolve`), stake must match bets (`stakeOf`), per-spot/round limits (`validate`, `limits`) |
| 6 | casino `ledger.ts:94` | balance replay in floating point | BigInt |
| 7 | casino `App.tsx:8,375-376` | totals summed as numbers; `toLocaleString` formatting | BigInt totals, shared formatter |
| 8 | roulette `src/engine/VirtualWallet.ts:20-24` | standalone balance in numbers, unbounded `+=` | BigInt |
| 9 | roulette `src/engine/GameEngine.ts:130` | a save whose balance is not a safe integer silently **resets to the starting balance** | exact `balanceExact` string, legacy number kept for old builds |
| 10 | roulette `src/engine/SpinHistory.ts:26-27` | wagered/won totals grow without bound in numbers | BigInt, exact strings in save |
| 11 | roulette `src/engine/AutoMode.ts:37` | session net in numbers | BigInt |
| 12 | roulette `src/engine/PayoutCalculator.ts:28,40`, `BetSlip.ts:34,74` | table totals and returns unbounded (a big enough balance lets a round exceed 2^53) | hard table ceiling 100T (x36 < 2^53) plus per-game limits; `settle` refuses rather than rounds; independent BigInt `settleExact` |
| 13 | roulette `src/engine/chips.ts:6,16` | no unit above B (1T showed "1000B"); number-only formatting | shared RC formatter |
| 14 | roulette `src/game/useCountUp.ts:22` | count-up animation in floating point | BigInt interpolation |
| 15 | roulette `GameEngine.ts:35,67` | `RoundBank.balance` / `WalletLike.balance` typed as number | bigint (numbers still accepted from older hosts) |
| 16 | slots (read only) | Dragon Fortune / Sirena Bonita balances are numbers in their own code. At most 128M per spin they grow linearly (~197.5M per spin expected), so 2^53 is ~45 million spins away; not changed | (no change; standalone) |

## 4. Slot economy (RTP) analysis — recommendation only, no probabilities changed
Measured with the real Dragon Fortune engine (`playSpin`, 1,000,000 base spins, seed `sim-v1`, bet 1,000,000, the
simulator's own jackpot-growth model), from the local clone at commit f7d0d61:

| Metric | Value |
|---|---|
| RTP | **254.26%** (config note: 2.5426) |
| Hit rate | 43.0% of spins pay |
| Per-spin result | median 0x, p90 1.8x, p99 18.5x, p99.9 333.6x, max 939x; SD 23.4x bet |
| RTP by part | lines 24.5%, scatter 2.2%, Hold & Win 209.1%, free spins 18.5% |
| Jackpots | GRAND 151.6 points of RTP (4,853 per 1M spins, about 1 in 206); MINI 3.6, MINOR 2.6, MAJOR 1.6 |
| RTP without GRAND | 102.7% |
Sirena Bonita's README states the same engine figures (RTP 254%, GRAND about 1 in 206); it was not re-simulated.

**What it would mean on a shared wallet.** Expected gain per spin is +1.54x the bet: **+197.5M RC per spin at the
128M max bet**, +154K at the 100K minimum. Growth is linear (bets are capped), not exponential. A new player's 5B is
doubled in about 25 max-bet spins on average. Bootstrap sessions from 5B at 128M (2,000 runs): after 1,000 spins the
median balance is 100.6B (p90 237.9B), though 44% of runs hit a balance below one bet first (variance is huge: 39
max bets of bankroll). At 10M bets, 1,000 spins: median 17.7B, none busted. Roulette's house edge is 2.7% (expected
loss 27M on a 1B round); one average max-bet slot spin pays for about 7 maximum roulette rounds. Wired straight into
the shared wallet, slots would make every table-game sink irrelevant and balances would only mean "time spent on
slots". Precision is not the risk (BigInt handles any size); balance meaning is.

**Options for a shared-wallet slot version** (the standalone games stay exactly as they are):
| Option | Shared-wallet RTP | Notes |
|---|---|---|
| A. Per-round win cap | 25x: 104.5% · 50x: 119.4% · 100x: 143.8% · 250x: 214.9% · 500x: 252.1% | Simple; big wins still animate but pay the cap |
| B. Payout multiplier m (hub applies to the verified win) | 254.26% x m; m = 0.378 gives 96%, 0.39 about 99% | Wins look smaller than standalone; must be labeled |
| C. Separate high-value mode | 254% kept | Slot RC kept in its own sub-ledger/bucket that table games can't spend; keeps the huge-win fun without inflating tables |
| D. GRAND scaling in RC mode | 102.7% + 151.6% x g | Even g = 0 leaves 102.7%; combine with A or B |
| E. Daily earn cap per wallet | n/a | Bounds inflation per day; frustrating if visible |

**Recommendation:** keep slots on their own balances for now. If you want them on RC, use C (separate high-value
mode), or A+B (for example a 250x cap plus m = 0.45, about 97%) for a version that shares coins with table games.
Your call; nothing is changed.

## 5. Slot -> RC integration strategy (design only, not wired)
1. **Native module, hub-authoritative outcomes.** Import the slot's pure engine (`src/engine/slot.ts`, `config.ts`,
   RNG) read-only from the slot repo at a pinned commit, like Roulette's `@roulette` alias. The iframe is not used for
   RC play. The UI asks the hub to spin; the **hub** draws the seed (crypto RNG), runs `playSpin(seed, bet, growth)`,
   reserves the bet and persists the round as pending `{seed, bet, growthBefore, engineVersion}` **before** the
   reels animate, then hands the outcome to the UI to animate.
2. **Settle** with the hub-recomputed `totalWin` (times the RC-mode multiplier/cap, if any), via `wallet.settle`,
   idempotent per round id. Free spins and Hold & Win are inside one `playSpin` result: one round, one payout.
3. **Wallet policy for the slot id:** `resolve(meta)` recomputes the win from the seed; `stakeOf(meta)` = bet;
   `validate(meta)` = bet is one of the allowed bets and engineVersion is known; `maxReturnMultiple` from the
   engine's theoretical maximum (not the observed 939x) including capped jackpot meters.
4. **Jackpot meters** are hub state (saved with the wallet, changed only inside settle), never game state.
5. **Recovery:** an interrupted spin is settled from its stored seed by the same resolver (exactly once).
   Resolvers are keyed by `engineVersion` so old pending rounds settle with the code that produced them.
6. **No duplicate credits / no exploits:** no postMessage API can move RC (unchanged); round ids are hub UUIDs;
   reserve-then-settle; the iframes keep `sandbox="allow-scripts allow-pointer-lock"` with no `allow-same-origin`;
   the standalone slot balances and the hub's slot save slots are **never imported** into RC; the slots' own faucets
   (daily free coins every 4 h, demo mode) are disabled in RC mode, so the only faucet is the hub refill.
7. **Standalone versions stay untouched** (own balance, own art/sounds/jackpots/probabilities, own pages).

## 6. Security properties (unchanged or strengthened)
Only `native-verified` ids can reserve/settle; there is no message API that moves coins; unique UUID round ids;
reserve-then-settle with the outcome decided first; idempotent settle; hub recomputes payouts; interrupted-round
recovery; cross-tab Web Lock (lease fallback); iframe isolation unchanged. Honest limit unchanged: a client-side
wallet in localStorage cannot stop its own player editing it; fine for play money.

## 7. Risks
- BigInt needs iOS Safari 14+ (2020). Older browsers would fail to load the hub.
- A tab still running the *old* build after migration writes to the v1 key; those rounds are not in v2 (rare; play money).
- Two tabs creating a brand-new wallet at the same instant can still race (pre-existing; the constructor's first
  write is not under the lock). Migration itself always runs under the lock.
- Storage use: up to three copies of the ledger after migration (v1, backup, v2), about 0.75 MB at the 1,000-entry cap.
- Hub Roulette's 10K minimum also applies to legacy players (1M start, refill below 100K): still playable.
- The compact format truncates (1,049,999 shows "1M"); the exact value is one hover/tap away and in `data-value`.
