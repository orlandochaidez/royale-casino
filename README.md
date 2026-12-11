# Royale Casino

Free-to-play casino lobby for orlandochaidez.com. **Virtual credits only. No monetary value. Not real gambling.**
No deposits, no purchases, no cash-out.

Live: https://orlandochaidez.com/arcade/casino/

## What's in it
- Lobby (React + TypeScript + Vite), same dark slate/navy + bright green look as Royale Roulette.
- Hash routes: `#/` lobby, `#/history` transaction history, `#/play/<gameId>` full-screen game view.
- Top nav on desktop, hamburger drawer on phones, global settings (sound, reduced motion, fast mode),
  local player profile (name + avatar), transaction history with a live ledger integrity check.
- Game registry (`src/games/registry.ts`): one entry per game with a trust level.

| Game | Trust | How it runs | Credits |
|---|---|---|---|
| Royale Roulette | `native-verified` | Same source as the standalone game (`../royale-roulette/src`, Vite alias `@roulette`), rendered in the hub | Shared wallet |
| Royale Plinko | `native-verified` | Built in this repo (`src/games/plinko/`, portable; hub glue `src/games/PlinkoNative.tsx`). Canvas 2D, crypto-fair, deterministic paths, multi-ball, auto. See [`docs/ROYALE_PLINKO.md`](docs/ROYALE_PLINKO.md) | Shared wallet |
| Royale Scratchers | `native-verified` | Built in this repo (`src/games/scratchers/`). Four scratch-off tickets (Lucky 7s, Neon Fortune, Christmas Cash, Treasure Hunt), canvas foil, prize tables, My Tickets. One ticket = one held wallet round. See [`src/games/scratchers/README.md`](src/games/scratchers/README.md) | Shared wallet |
| Dragon Fortune | `embedded-untrusted` | `<iframe sandbox="allow-scripts allow-pointer-lock">` of the hub's copy `slots/dragon-fortune/` | Its own (saved in a hub save slot) |
| Sirena Bonita | `embedded-untrusted` | `<iframe sandbox="allow-scripts allow-pointer-lock">` of the hub's copy `slots/sirena-bonita/` | Its own (saved in a hub save slot) |

Adding a game = one registry entry. A native game also needs a module that talks to the wallet the way
`src/games/RouletteNative.tsx` does; an embedded game needs only its URL.

## Royale Coins (RC)
One currency, **Royale Coins (RC)**, in one shared wallet for native-verified games. New players start with
**5,000,000,000 RC**. Amounts are exact at any size (BigInt in memory, decimal strings in storage, schema v2 at
`royale-casino:wallet:v2`). Wallets saved by the earlier build (schema v1) keep working untouched; migration is gated by
`src/economy/config.ts` (`migration.mode`, default `off`), backs up the v1 ledger first, keeps every hash, and can be
rolled back. Balances show compact (5K, 100K, 5M, 20B, 1.5T) with the exact amount on hover or tap.
Full design, audit, rollout, rollback, slot RTP analysis and slot integration strategy: [`docs/ROYALE_COINS.md`](docs/ROYALE_COINS.md).

## Shared wallet (`src/wallet/`)
- Append-only, hash-chained ledger: `id, seq, roundId, gameId, type (bet|payout|refill), amount, balanceAfter, timestamp`.
- Round ids from `crypto.randomUUID()`. The stake is reserved and the round (with its already-decided result) saved as
  pending **before** the result is shown. `settle` is idempotent: a round can never pay twice.
- A reload mid-round settles the round exactly once on the next load (`recover`, using the game's pure resolver).
  Leaving a game mid-round settles it too. Live tabs are detected with a held Web Lock (heartbeat fallback).
- Every write runs under a cross-tab Web Lock (`navigator.locks`; in-tab mutex fallback), re-reads storage first,
  and pings other tabs over BroadcastChannel (plus the `storage` event).
- Integrity check on every read (chain, sequence, balance replay, bet/payout pairing). A failed check backs up the
  data, starts a fresh wallet and shows a notice.
- Only `native-verified` game ids may bet or settle, with a per-game payout cap (roulette 36x stake). The hub
  recomputes every payout from the stored round data (exact BigInt), checks the stake matches the bets, and enforces
  per-game limits (`BET_CONFIG` in `src/games/registry.ts`; Roulette 10K-100M per spot, 1B per round).
- There is **no message API that can move credits**. The only frame message the hub accepts is a slot's own save data
  (below), which goes to a separate store and never touches the wallet.
- Storage and lock failures are results, not exceptions: `reserve`/`settle` return `storage` (quota, disabled storage)
  or `lock-timeout` (a Web Lock not acquired within 8 s) and change nothing. On a quota error the wallet first frees its
  own space (the single corrupt-data backup slot, then a harder trim of settled history) and retries once.
- Roulette only records and releases a round after `settle` is confirmed. A failed or thrown settle keeps the round
  pending (Settling… banner, table locked), retries at 0.4/1/2.5/5/10 s, then on the Retry button, when the tab is shown
  again, when the network returns, or as soon as any wallet write succeeds. Retries and reload recovery pay once.
- Recovery runs at load, on focus/visibility/online, and every 15 s while a round is open in another tab or stuck; a
  round open more than 5 minutes is settled from any tab. Reopening Roulette settles this tab's earlier stuck round.
- Without Web Locks (iOS Safari < 15.4) the lock falls back to a localStorage lease shared by all tabs (expiring, so a
  crashed tab can't block others), and a tab's heartbeat is removed on `pagehide` so a reload recovers at once.
  localStorage has no compare-and-swap, so on those browsers two tabs can in theory still cross; because the state is
  written whole, the worst case is a lost update (a round voided), never a doubled payout (tested).
- Free refill back to the wallet's starting balance (5B for new players) below 10% of it, when no round is open.

**Honest limit:** this is a client-side wallet in localStorage. It prevents double awards, refresh loss and credit
messages from embedded games. It cannot stop the player editing their own browser data: the hash chain makes casual
edits detectable, but anyone can recompute it. That is fine for play money and would not be for anything real.

## Embedded slots, the sandbox, and save slots
`allow-scripts` without `allow-same-origin` gives the frame an opaque origin: it cannot read the hub's page or
storage (tested), and both slots still render and play (tested). Adding `allow-same-origin` is not an option: the slots
are served from the same origin as the hub, so a same-origin frame with scripts could remove its own sandbox.

Saves without weakening that (`src/slots/saveBridge.ts`, `public/slot-save-shim.js`):
- `scripts/sync-slots.mjs` copies each slot's built site folder (`arcade/lucky-lights-slots/`, `arcade/sirena-bonita-slots/`)
  byte for byte into `public/slots/<id>/` and adds two lines to the copy's `index.html`, before the game's module
  script: the shim and `public/slot-loading.js` (rotating "don't refresh" messages and the load percentage on the
  slot's own boot screen, stopping when the game removes it). It checks every other file is identical and writes `public/slots/manifest.json` (sha256s). The
  standalone folders and the slot repos are only read. `npm run build` runs it (set `SITE_DIR` to the site clone).
- In the opaque frame the shim installs an in-memory `localStorage`, seeded once from the frame's `name` (the hub puts
  that game's saved data there when it creates the frame) and then cleared. After each change to the game's own key
  (`dragonFortune.*` / `sirenaBonita.*`) it posts `{t:'rc-slot-save', v:1, game, data}` to the hub.
- The hub accepts it only from that iframe's `contentWindow`, with origin `"null"`, exactly those four fields, the
  frame's own game id, keys with that game's prefix, string values, at most 4 keys and 64 KB. It stores it under
  `royale-casino:slot-saves:v1:<game>`, which shares nothing with the wallet, and never posts anything back.
- Their balances are still play money of their own, separate from casino credits. Re-run `npm run sync-slots` (or
  `npm run build`) after a slot game is updated, so the hub's copy matches.

## Scripts
```
npm ci
npm run dev
npm test                 # vitest: wallet ledger, double settle, refresh recovery, tabs, quota/lock failures, lease lock, slot saves,
                         #   Royale Coins (5B start, BigInt, migration/rollback/grant, verified payouts, limits, formatter)
npm run sync-slots       # copy the slot builds from the site clone into public/slots (also part of build)
npm run build            # production -> dist/  (deployed to the site at arcade/casino/)
npm run build:test       # test build -> dist-test/ (roulette honours ?result=N; window.__casino.wallet exposed)
npm run build:preview    # production build with its own storage namespace -> dist-preview/ (for arcade/casino-preview/)
python3 tests/e2e_plinko.py desk|phone|preview      # Plinko in a real browser (preview = the deployed preview URL)
python3 tests/e2e_scratchers.py desk|phone|celebrate|preview   # Scratchers: real drag scratch, reload, settle once, celebrations
npm run build:scratchers-preview                     # Scratchers preview build (own storage namespace) -> dist-scratchers-preview/
python3 scripts/make_scratchers_thumb.py             # Scratchers lobby thumbnail from real screenshots of the tickets
python3 tests/e2e_hub.py desk|deskslots|iphone|se|a360|a412|settlefail|saves_df|saves_sb|saves_standalone
python3 tests/e2e_live.py desk|iphone|se            # read-only check of the deployed hub (SERVE_DIST=dist: check a local build)
python3 scripts/make_thumbs.py                       # lobby thumbnails from real screenshots -> public/thumbs/
```
`tests/serve.py` serves the site clone (`/workspace/work/site-tmp`) with the hub mounted at `/arcade/casino/` and
`Access-Control-Allow-Origin: *`, like GitHub Pages.

The build expects `../royale-roulette` next to this folder.
