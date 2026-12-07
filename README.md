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
| Dragon Fortune | `embedded-untrusted` | `<iframe sandbox="allow-scripts allow-pointer-lock">` of `/arcade/lucky-lights-slots/` | Its own |
| Sirena Bonita | `embedded-untrusted` | `<iframe sandbox="allow-scripts allow-pointer-lock">` of `/arcade/sirena-bonita-slots/` | Its own |

Adding a game = one registry entry. A native game also needs a module that talks to the wallet the way
`src/games/RouletteNative.tsx` does; an embedded game needs only its URL.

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
- Only `native-verified` game ids may bet or settle, with a per-game payout cap (roulette 36x stake).
- There is **no message API**. The hub's `message` listener only counts and drops what frames post.
- Free refill back to 1,000,000 when credits drop below 100,000 and no round is open.

**Honest limit:** this is a client-side wallet in localStorage. It prevents double awards, refresh loss and credit
messages from embedded games. It cannot stop the player editing their own browser data: the hash chain makes casual
edits detectable, but anyone can recompute it. That is fine for play money and would not be for anything real.

## Embedded slots and the sandbox
`allow-scripts` without `allow-same-origin` gives the frame an opaque origin: it cannot read the hub's page or
storage (tested), and both slots still render and play (tested). The cost: the slots can't use localStorage inside
the lobby, so their own balance starts fresh each visit there (they fall back to memory). Their standalone pages keep
progress; the frame bar has a ↗ link to them. Adding `allow-same-origin` would restore their saves, but because the
slots are served from the same origin as the hub, a same-origin frame with scripts can remove its own sandbox and
reach the hub, so it would not be isolated at all.

## Scripts
```
npm ci
npm run dev
npm test                 # vitest: wallet ledger, double settle, refresh recovery, concurrent tabs, rejected messages
npm run build            # production -> dist/  (deployed to the site at arcade/casino/)
npm run build:test       # test build -> dist-test/ (roulette honours ?result=N; window.__casino.wallet exposed)
python3 tests/e2e_hub.py desk|deskslots|iphone|se|a360|a412   # Playwright on dist-test served next to the site clone
python3 tests/e2e_hub.py live                                 # smoke test of the deployed production hub
```
`tests/serve.py` serves the site clone (`/workspace/work/site-tmp`) with the hub mounted at `/arcade/casino/` and
`Access-Control-Allow-Origin: *`, like GitHub Pages.

The build expects `../royale-roulette` next to this folder.
