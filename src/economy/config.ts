/**
 * Royale Coins (RC) economy settings for the hub. One currency, one shared wallet for native-verified games.
 * Virtual credits only. No monetary value. Not real gambling. No purchases, no cash-out, no exchange of any kind.
 *
 * Every switch that changes existing players' data defaults OFF. See docs/ROYALE_COINS.md for the rollout plan.
 */
export type MigrationMode = 'off' | 'opt-in' | 'auto' | 'rollback';

export interface EconomyConfig {
  currency: { name: string; code: string };
  /** New demo players (no wallet on this device yet) start with this many RC. */
  startingBalance: string;
  /** Free refill allowed below this fraction of a wallet's own starting balance, when no round is open. */
  refillBelow: number;
  /**
   * Schema v1 (numbers) -> v2 (exact strings) migration for players who already have a wallet.
   *  off    : existing wallets keep working in v1 format, untouched (default)
   *  opt-in : the lobby offers an "Upgrade wallet" button; nothing changes until the player presses it
   *  auto   : migrate on load (once, under the cross-tab lock, with a backup)
   *  rollback : convert v2 wallets back to v1 on load, with their progress (only when every value fits in a
   *           JS number); ship this BEFORE redeploying an older build. Wallets that cannot convert stay v2.
   * A player who rolled back is never auto-migrated again.
   */
  migration: { mode: MigrationMode };
  /**
   * One-time top-up for MIGRATED players, ledger-recorded and idempotent. Default OFF: only with the owner's approval.
   * When on: a migrated wallet below `target` gets one refill entry up to `target` (never takes coins away);
   * `raiseStartingBalance` also moves that wallet's refill target to `target`.
   */
  migrationGrant: { enabled: boolean; target: string; raiseStartingBalance: boolean };
}

export const RC_ECONOMY: EconomyConfig = {
  currency: { name: 'Royale Coins', code: 'RC' },
  startingBalance: '5000000000',
  refillBelow: 0.1,
  migration: { mode: 'off' },
  migrationGrant: { enabled: false, target: '5000000000', raiseStartingBalance: true },
};

/**
 * Test builds only (`vite build --mode test`): `?rcMigration=off|opt-in|auto|rollback`, `?rcGrant=1` and `?rcStart=<n>` (the
 * starting balance of a NEW wallet, for display tests at trillions) override the switches so the browser suites can
 * exercise each path. Production builds ignore the URL.
 */
export function economyConfig(search: string = typeof location !== 'undefined' ? location.search : ''): EconomyConfig {
  const c: EconomyConfig = { ...RC_ECONOMY, migration: { ...RC_ECONOMY.migration }, migrationGrant: { ...RC_ECONOMY.migrationGrant } };
  if (!(import.meta.env?.DEV || import.meta.env?.MODE === 'test')) return c;
  try {
    const q = new URLSearchParams(search);
    const m = q.get('rcMigration');
    if (m === 'off' || m === 'opt-in' || m === 'auto' || m === 'rollback') c.migration.mode = m;
    if (q.get('rcGrant') === '1') c.migrationGrant.enabled = true;
    const st = q.get('rcStart');
    if (st && /^[1-9]\d{0,30}$/.test(st)) c.startingBalance = st;
  } catch {
    /* ignore */
  }
  return c;
}
