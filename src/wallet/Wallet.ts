/**
 * Shared Royale Coins (RC) wallet for the Royale Casino hub.
 * Virtual credits only. No monetary value. No cash-out. Not real gambling.
 *
 * Amounts are exact: BigInt in memory, canonical decimal strings in storage (schema v2, key royale-casino:wallet:v2).
 * A wallet saved by the original build (schema v1, numbers, key royale-casino:wallet:v1) keeps working as it is
 * ("legacy" format) until it is migrated; migration is opt-in by configuration, backs up the v1 ledger first, and can
 * be rolled back (see migrate(), rollbackMigration(), restorePreMigrationBackup()).
 *
 * What it guarantees (inside one browser profile):
 *  - append-only, hash-chained ledger; every entry records balanceAfter
 *  - a round's stake is reserved and the round persisted as pending BEFORE its outcome is shown
 *  - settle is idempotent per roundId: a round can never pay twice (two clicks, two tabs, reload + late callback)
 *  - a round interrupted by a reload is settled exactly once on the next load (recover)
 *  - every mutation runs under a cross-tab lock (Web Locks, with a fallback) and re-reads storage first
 *  - only game ids registered as native-verified can bet or settle; there is no message API at all
 *
 * What it can NOT do: stop the player editing their own browser storage. The ledger hash chain makes casual
 * edits detectable (the wallet then resets itself and says so), but anyone can recompute the hashes; a pure
 * client-side wallet is not a security boundary against its own user.
 */
import {
  balanceOf,
  downcastToV1,
  entryHash,
  GENESIS,
  upcastV1,
  verifyState,
  verifyStateV1,
  UnsafeForV1Error,
  type EntryType,
  type LedgerEntry,
  type PendingRound,
  type WalletState,
  type WalletStateV1,
  type CollectionState,
} from './ledger';
import { tryRC, toRC, RC_MAX, type RCInput } from '@roulette/engine/rc';

export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

/** Runs fn exclusively across every tab of this origin. */
export interface LockLike {
  run<T>(fn: () => Promise<T> | T): Promise<T>;
}

export interface ChannelLike {
  postMessage(msg: unknown): void;
  addEventListener(type: 'message', fn: (e: { data: unknown }) => void): void;
  close?(): void;
}

export interface GamePolicy {
  /** Highest return a single round can pay, as a multiple of its stake (roulette straight-up: 36). */
  maxReturnMultiple: number;
  /**
   * The hub's own payout calculation for a round, from the data stored with it at reserve time. When present, settle()
   * accepts only exactly this payout (a game cannot claim more than its own rules give). Throws on unreadable data.
   */
  resolve?: (meta: unknown) => RCInput;
  /** Stake implied by the round data; reserve() refuses a round whose stake does not match it. */
  stakeOf?: (meta: unknown) => RCInput;
  /** Per-round stake limits for this game. */
  limits?: { minStake?: RCInput; maxStake?: RCInput };
  /** Game-specific check of the round data against the game's own rules (roulette: per-spot bet limits). */
  validate?: (meta: unknown) => boolean;
  /** Credit-only collections (Coin Dozer tray). Absent for every other game: they cannot record or settle any. */
  collection?: CollectionPolicy;
  /**
   * Rounds held open by design (Royale Scratchers: a bought ticket waits, unscratched, until its player reveals it).
   * recover() leaves such a round to its game, across reloads and tabs, until it is this many ms old, or until the
   * ledger has grown to twice maxEntries behind it (compaction cannot fold past an open bet); then it settles it by the
   * game's resolver like any stuck round. refill() does not wait for held rounds. Absent for every other game, so they
   * recover exactly as before. Older builds never see this flag: they have no resolver for the game and skip its rounds.
   */
  holdOpenMs?: number;
}

/**
 * How a game's collections are priced. The wallet never takes an amount from the game: it stores the game's record
 * of what was collected (recordCollections) and later pays it by id (settleCollection), computing the value itself.
 */
export interface CollectionPolicy {
  /** The record obeys the game's rules (known type and denomination, allowed multiplier, id shape). */
  validItem: (item: unknown) => boolean;
  /** Exact RC the record pays, from the game's own payout table. */
  value: (item: unknown) => RCInput;
  /** Highest value any single record may pay. */
  maxItemValue: RCInput;
  /** Recorded-but-unpaid records allowed at once (default 1000). */
  maxPending?: number;
}

/** 'rollback': convert this device's v2 wallet back to v1 on load (before redeploying an older build). */
export type MigrationMode = 'off' | 'opt-in' | 'auto' | 'rollback';
export interface GrantConfig {
  enabled: boolean;
  target: RCInput;
  raiseStartingBalance?: boolean;
}

export interface WalletOptions {
  storage: KV;
  key?: string;
  lock: LockLike;
  channel?: ChannelLike | null;
  tabId: string;
  /** native-verified games only: the only ids that may bet or settle */
  policies: Record<string, GamePolicy>;
  /** Starting RC for a brand-new wallet (default 5,000,000,000). */
  startingBalance?: RCInput;
  /** Storage key of a v1 (pre-RC) wallet. */
  legacyKey?: string;
  /** Whether migrate-on-load runs (migrateIfEnabled). Default 'off'. */
  migrationMode?: MigrationMode;
  /** One-time migration top-up. Default disabled. */
  migrationGrant?: GrantConfig;
  /** refill allowed below this fraction of the starting balance */
  refillBelow?: number;
  isTabAlive?: (tabId: string) => Promise<boolean>;
  now?: () => number;
  uuid?: () => string;
  maxEntries?: number;
  /** A pending round older than this is treated as stuck and settled by recover() from any tab. */
  staleRoundMs?: number;
}

/** Failures that leave storage untouched and can succeed later: a full or unavailable disk, a lock that never came free. */
export type TransientReason = 'storage' | 'lock-timeout';
/** 'needs-migration': a legacy (v1) wallet cannot store this value exactly; the round stays open until migration. */
export type ReserveResult =
  | { ok: true; balance: bigint }
  | { ok: false; reason: 'untrusted-game' | 'bad-stake' | 'bad-round' | 'limit' | 'duplicate-round' | 'insufficient' | 'integrity' | 'needs-migration' | TransientReason };
export type SettleResult =
  | { ok: true; already: boolean; balance: bigint }
  | { ok: false; reason: 'untrusted-game' | 'unknown-round' | 'wrong-game' | 'bad-payout' | 'integrity' | 'needs-migration' | TransientReason };
export type RecordCollectionsResult =
  | { ok: true; accepted: string[]; known: string[] }
  | { ok: false; reason: 'untrusted-game' | 'no-collections' | 'bad-item' | 'wrong-game' | 'limit' | 'integrity' | 'needs-migration' | TransientReason };
export type SettleCollectionResult =
  | { ok: true; paid: bigint; settled: string[]; already: string[]; balance: bigint }
  | { ok: false; reason: 'untrusted-game' | 'no-collections' | 'unknown-collection' | 'wrong-game' | 'bad-item' | 'limit' | 'integrity' | 'needs-migration' | TransientReason };
/** Collection-settle failures that can never succeed by retrying. */
export const PERMANENT_COLLECTION_FAILURES = ['untrusted-game', 'no-collections', 'unknown-collection', 'wrong-game', 'bad-item'] as const;
/** Paid collection ids kept (newest). Collection ids never repeat (coin ids only grow), so this bounds storage only. */
export const COLLECTIONS_SETTLED_KEEP = 5000;
/** Most ids one record or settle call may carry. */
export const COLLECTIONS_PER_CALL = 200;
export const COLLECTION_ROUND_PREFIX = 'col:';
export type MigrateResult =
  | { ok: true; already: boolean; balance: bigint; backupKey?: string }
  | { ok: false; reason: 'integrity' | 'verify-failed' | 'opted-out' | TransientReason };
export type RollbackResult = { ok: true; balance: bigint } | { ok: false; reason: 'not-migrated' | 'unsafe-values' | 'no-backup' | 'open-rounds' | TransientReason };
export type GrantResult = { ok: true; already: boolean; amount: bigint } | { ok: false; reason: 'disabled' | 'not-migrated' | 'open-rounds' | TransientReason };
/** Settle failures that can never succeed by retrying. */
export const PERMANENT_SETTLE_FAILURES = ['untrusted-game', 'unknown-round', 'wrong-game', 'bad-payout'] as const;

/** Thrown by a lock that could not be acquired in time. */
export class LockTimeoutError extends Error {
  constructor() {
    super('lock-timeout');
    this.name = 'LockTimeoutError';
  }
}
/** Thrown inside the wallet when storage refused a write (quota, disabled storage). Never escapes the public API. */
class StorageWriteError extends Error {
  constructor(readonly cause: unknown) {
    super('storage');
  }
}

/** Schema v2 (Royale Coins, exact strings). */
export const WALLET_KEY = 'royale-casino:wallet:v2';
/** Schema v1 (original wallet, numbers). Read in legacy mode; never deleted by migration. */
export const LEGACY_WALLET_KEY = 'royale-casino:wallet:v1';
/** Untouched copy of the v1 ledger, written just before a migration. */
export const PRE_MIGRATION_BACKUP_KEY = 'royale-casino:wallet:v1:pre-rc-migration';
/** Copy of the v2 ledger taken when a migration is rolled back. */
export const ROLLED_BACK_KEY = 'royale-casino:wallet:v2:rolled-back';
/** Set by a rollback: this device is never auto-migrated again. */
export const MIGRATION_OPTOUT_KEY = 'royale-casino:wallet:rc-migration-optout';
export const MIGRATION_GRANT_ID = 'rc-migration-topup-v2';
/** New demo players: 5,000,000,000 RC. */
export const DEFAULT_START = 5_000_000_000n;

export type StorageFormat = 'v1' | 'v2';
class NeedsMigrationError extends Error {
  constructor() {
    super('needs-migration');
    this.name = 'NeedsMigrationError';
  }
}

export class Wallet {
  private s: WalletState;
  /** How the current state is stored: v2 (exact strings) or v1 (legacy numbers, not migrated yet). */
  private fmt: StorageFormat = 'v2';
  private readonly o: Required<Omit<WalletOptions, 'channel' | 'isTabAlive'>> & Pick<WalletOptions, 'channel' | 'isTabAlive'>;
  private subs = new Set<() => void>();
  /** Set when the stored ledger failed its integrity check and the wallet started over. */
  integrityIssue: string | null = null;

  constructor(opts: WalletOptions) {
    this.o = {
      key: WALLET_KEY,
      legacyKey: LEGACY_WALLET_KEY,
      migrationMode: 'off',
      migrationGrant: { enabled: false, target: DEFAULT_START },
      startingBalance: DEFAULT_START,
      refillBelow: 0.1,
      now: () => Date.now(),
      uuid: () => crypto.randomUUID(),
      maxEntries: 1000,
      staleRoundMs: 5 * 60_000,
      ...opts,
    } as any;
    const start = tryRC(this.o.startingBalance);
    if (start === null || start <= 0n || start > RC_MAX) throw new RangeError('bad starting balance');
    this.s = this.readFresh(true);
    this.o.channel?.addEventListener('message', (e) => {
      // Only a "changed" ping from another tab of this wallet; it carries no amounts and just triggers a re-read.
      const d = e.data as { t?: string; w?: string } | null;
      if (d && d.t === 'changed') this.refresh();
    });
  }

  // ---------- reads ----------
  /** Exact balance. */
  get balance(): bigint {
    return balanceOf(this.s);
  }
  get startingBalance(): bigint {
    return BigInt(this.s.startingBalance);
  }
  /** Storage format of the wallet on this device: 'v1' until migrated. */
  get storageFormat(): StorageFormat {
    return this.fmt;
  }
  migrationInfo() {
    return this.s.migration ? { ...this.s.migration } : null;
  }
  grantsApplied(): readonly string[] {
    return [...(this.s.grants ?? [])];
  }
  /** Free refill threshold, exact. */
  get refillThreshold(): bigint {
    return this.threshold(this.s);
  }
  get walletId() {
    return this.s.walletId;
  }
  /** Newest first. */
  entries(): readonly LedgerEntry[] {
    return [...this.s.entries].reverse();
  }
  pendingRounds(): readonly PendingRound[] {
    return Object.values(this.s.pending);
  }
  isTrusted(gameId: string) {
    return Object.prototype.hasOwnProperty.call(this.o.policies, gameId);
  }
  canRefill(): boolean {
    return this.balance < this.threshold(this.s) && !this.blocksRefill(this.s);
  }
  /** An open round blocks the free refill, except a held one (a bought, unscratched ticket: its stake is already paid). */
  private blocksRefill(s: WalletState): boolean {
    return Object.values(s.pending).some((p) => !this.isHeld(p.gameId));
  }
  /** The game holds its rounds open by design (see GamePolicy.holdOpenMs). */
  private isHeld(gameId: string): boolean {
    return this.isTrusted(gameId) && (this.o.policies[gameId].holdOpenMs ?? 0) > 0;
  }
  private threshold(s: WalletState): bigint {
    return (BigInt(s.startingBalance) * BigInt(Math.round(this.o.refillBelow * 10000))) / 10000n;
  }
  verify(): string[] {
    return verifyState(this.s);
  }
  subscribe(fn: () => void) {
    this.subs.add(fn);
    return () => {
      this.subs.delete(fn);
    };
  }
  /** Re-read storage (another tab changed it). */
  refresh() {
    const before = JSON.stringify(this.s);
    this.s = this.readFresh(false);
    if (JSON.stringify(this.s) !== before) this.emit();
  }

  // ---------- writes (all under the cross-tab lock, all re-read storage first) ----------
  /**
   * Take a round's stake and persist the round (with its already-decided outcome data) as pending.
   * The only way a game takes coins. `stake` is exact (bigint, safe-integer number, or decimal string).
   */
  reserve(gameId: string, r: { roundId: string; stake: RCInput; meta: unknown }): Promise<ReserveResult> {
    return this.guarded<ReserveResult>((s) => {
      if (!this.isTrusted(gameId)) return { ok: false, reason: 'untrusted-game' };
      const stake = tryRC(r.stake);
      if (stake === null || stake <= 0n || stake > RC_MAX) return { ok: false, reason: 'bad-stake' };
      const pol = this.o.policies[gameId];
      if (pol.stakeOf) {
        let implied: bigint | null = null;
        try {
          implied = toRC(pol.stakeOf(r.meta));
        } catch {
          implied = null;
        }
        if (implied === null || implied !== stake) return { ok: false, reason: 'bad-round' };
      }
      const min = pol.limits?.minStake !== undefined ? tryRC(pol.limits.minStake) : null;
      const max = pol.limits?.maxStake !== undefined ? tryRC(pol.limits.maxStake) : null;
      if ((min !== null && stake < min) || (max !== null && stake > max)) return { ok: false, reason: 'limit' };
      if (pol.validate) {
        let ok = false;
        try {
          ok = pol.validate(r.meta) === true;
        } catch {
          ok = false;
        }
        if (!ok) return { ok: false, reason: 'limit' };
      }
      if (typeof r.roundId !== 'string' || r.roundId.length < 8 || s.pending[r.roundId] || this.knownRound(s, r.roundId)) return { ok: false, reason: 'duplicate-round' };
      if (balanceOf(s) < stake) return { ok: false, reason: 'insufficient' };
      this.append(s, 'bet', r.roundId, gameId, stake);
      s.pending[r.roundId] = { roundId: r.roundId, gameId, stake: stake.toString(), meta: r.meta, createdAt: this.o.now(), ownerTab: this.o.tabId };
      return { ok: true, balance: balanceOf(s) };
    });
  }

  /**
   * Pay a pending round, exactly once per round id (a repeat returns ok + already and pays nothing).
   * The payout must be within the game's cap and, when the game has a resolver, equal to the hub's own calculation.
   */
  settle(gameId: string, roundId: string, payout: RCInput): Promise<SettleResult> {
    return this.guarded<SettleResult>((s) => {
      if (!this.isTrusted(gameId)) return { ok: false, reason: 'untrusted-game' };
      if (this.isSettled(s, roundId)) return { ok: true, already: true, balance: balanceOf(s) };
      const p = s.pending[roundId];
      if (!p) return { ok: false, reason: 'unknown-round' };
      if (p.gameId !== gameId) return { ok: false, reason: 'wrong-game' };
      const pay = tryRC(payout);
      const stake = BigInt(p.stake);
      const pol = this.o.policies[gameId];
      const cap = stake * BigInt(Math.max(0, Math.floor(pol.maxReturnMultiple)));
      if (pay === null || pay < 0n || pay > cap) return { ok: false, reason: 'bad-payout' };
      if (pol.resolve) {
        let expected: bigint | null;
        try {
          expected = toRC(pol.resolve(p.meta));
        } catch {
          expected = null;
        }
        // Unreadable round data can only be refunded (recover() does that); anything else must match the hub's math.
        if (expected === null ? pay !== stake : pay !== expected) return { ok: false, reason: 'bad-payout' };
      }
      this.append(s, 'payout', roundId, gameId, pay);
      delete s.pending[roundId];
      return { ok: true, already: false, balance: balanceOf(s) };
    });
  }

  /** Free top-up back to the starting balance when credits are low and no round is open. */
  refill(): Promise<boolean> {
    return this.guarded<boolean | { ok: false; reason: TransientReason }>((s) => {
      const bal = balanceOf(s);
      if (bal >= this.threshold(s) || this.blocksRefill(s)) return false;
      this.append(s, 'refill', `refill-${this.o.uuid()}`, 'casino', BigInt(s.startingBalance) - bal, 'free refill');
      return true;
    }).then((r) => r === true);
  }

  // ---------- credit-only collections (Coin Dozer tray) ----------
  /** Recorded-but-unpaid collection ids of a game. */
  pendingCollections(gameId?: string): string[] {
    const c = this.s.collections;
    if (!c || typeof c.pending !== 'object' || !c.pending) return [];
    return Object.entries(c.pending)
      .filter(([, r]) => !gameId || r?.g === gameId)
      .map(([id]) => id);
  }
  isCollectionSettled(id: string) {
    return !!this.s.collections?.settled?.includes(id);
  }

  /**
   * Record what a game collected (no money moves). Each record is checked by the game's own rules and stored under
   * its id, once: an id already recorded or already paid is reported as `known` and left as it was. A batch with any
   * malformed record is refused whole. Only games with a collection policy may record.
   */
  recordCollections(gameId: string, items: unknown[]): Promise<RecordCollectionsResult> {
    return this.guarded<RecordCollectionsResult>((s) => {
      if (!this.isTrusted(gameId)) return { ok: false, reason: 'untrusted-game' };
      const pol = this.o.policies[gameId].collection;
      if (!pol) return { ok: false, reason: 'no-collections' };
      if (!Array.isArray(items) || items.length > COLLECTIONS_PER_CALL) return { ok: false, reason: 'limit' };
      for (const it of items) if (!this.collectionOk(pol, it)) return { ok: false, reason: 'bad-item' };
      const c = this.cols(s);
      const settled = new Set(c.settled);
      const accepted: string[] = [];
      const known: string[] = [];
      for (const it of items) {
        const id = (it as { id: string }).id;
        const had = c.pending[id];
        if (had && had.g !== gameId) return { ok: false, reason: 'wrong-game' };
        if (had || settled.has(id) || accepted.includes(id)) {
          if (!known.includes(id)) known.push(id);
          continue;
        }
        accepted.push(id);
      }
      if (Object.keys(c.pending).length + accepted.length > (pol.maxPending ?? 1000)) return { ok: false, reason: 'limit' };
      if (!accepted.length) return { ok: true, accepted, known };
      const now = this.o.now();
      for (const it of items) {
        const id = (it as { id: string }).id;
        if (accepted.includes(id) && !c.pending[id]) c.pending[id] = { g: gameId, item: structuredCloneSafe(it), at: now };
      }
      s.collections = c;
      return { ok: true, accepted, known };
    });
  }

  /**
   * Pay recorded collections by id, exactly once each. The wallet prices every record itself (the game's payout
   * table, exact BigInt); there is no amount parameter. Ids already paid are returned as `already` and pay nothing.
   * An id that was never recorded (or belongs to another game) refuses the whole call: nothing is paid.
   * The payment is one zero-stake round in the ledger (bet 0 + payout) under `col:<uuid>`, written with the ids'
   * move to the paid list in the same locked write, so a reload, a second tab or a repeated call cannot pay twice.
   */
  settleCollection(gameId: string, ids: string[]): Promise<SettleCollectionResult> {
    return this.guarded<SettleCollectionResult>((s) => {
      if (!this.isTrusted(gameId)) return { ok: false, reason: 'untrusted-game' };
      const pol = this.o.policies[gameId].collection;
      if (!pol) return { ok: false, reason: 'no-collections' };
      if (!Array.isArray(ids) || ids.length > COLLECTIONS_PER_CALL) return { ok: false, reason: 'limit' };
      const uniq = [...new Set(ids)];
      if (uniq.some((id) => typeof id !== 'string')) return { ok: false, reason: 'unknown-collection' };
      const c = this.cols(s);
      const paidSet = new Set(c.settled);
      const already: string[] = [];
      const pay: string[] = [];
      let total = 0n;
      for (const id of uniq) {
        if (paidSet.has(id)) {
          already.push(id);
          continue;
        }
        const r = c.pending[id];
        if (!r) return { ok: false, reason: 'unknown-collection' };
        if (r.g !== gameId) return { ok: false, reason: 'wrong-game' };
        if (!this.collectionOk(pol, r.item) || (r.item as { id: string }).id !== id) return { ok: false, reason: 'bad-item' };
        const v = this.collectionValue(pol, r.item);
        if (v === null) return { ok: false, reason: 'bad-item' };
        total += v;
        pay.push(id);
      }
      if (!pay.length) return { ok: true, paid: 0n, settled: [], already, balance: balanceOf(s) };
      if (total > 0n) {
        const roundId = `${COLLECTION_ROUND_PREFIX}${this.o.uuid()}`;
        const note = `collection: ${pay.length}`;
        this.append(s, 'bet', roundId, gameId, 0n, note);
        this.append(s, 'payout', roundId, gameId, total, note);
      }
      for (const id of pay) delete c.pending[id];
      c.settled = [...c.settled, ...pay].slice(-COLLECTIONS_SETTLED_KEEP);
      s.collections = c;
      return { ok: true, paid: total, settled: pay, already, balance: balanceOf(s) };
    });
  }

  private collectionOk(pol: CollectionPolicy, it: unknown): boolean {
    try {
      if (!it || typeof it !== 'object') return false;
      const id = (it as { id?: unknown }).id;
      if (typeof id !== 'string' || id.length < 1 || id.length > 96 || id.startsWith(COLLECTION_ROUND_PREFIX)) return false;
      return pol.validItem(it) === true && this.collectionValue(pol, it) !== null;
    } catch {
      return false;
    }
  }
  private collectionValue(pol: CollectionPolicy, it: unknown): bigint | null {
    try {
      const v = toRC(pol.value(it));
      const max = toRC(pol.maxItemValue);
      return v < 0n || v > max ? null : v;
    } catch {
      return null;
    }
  }
  /** The collection tables of a state, normalised (a malformed table is dropped, never the wallet). */
  private cols(s: WalletState): CollectionState {
    const c = s.collections as CollectionState | undefined;
    const pending: CollectionState['pending'] = {};
    if (c && c.pending && typeof c.pending === 'object')
      for (const [id, r] of Object.entries(c.pending)) if (r && typeof r === 'object' && typeof r.g === 'string') pending[id] = r;
    const settled = c && Array.isArray(c.settled) ? c.settled.filter((x) => typeof x === 'string') : [];
    return { pending, settled };
  }

  // ---------- schema migration (v1 numbers -> v2 exact strings) ----------

  /**
   * What the configured mode asks for on load: 'auto' migrates a v1 wallet (unless this device rolled back before);
   * 'rollback' converts a v2 wallet back to v1 with its progress (refused, and left on v2, when a value exceeds 2^53).
   * 'off' and 'opt-in' do nothing here.
   */
  async applyMigrationMode(): Promise<MigrateResult | RollbackResult | null> {
    if (this.o.migrationMode === 'rollback') return this.fmt === 'v2' ? this.rollbackMigration() : null;
    return this.migrateIfEnabled();
  }

  /** Migrate on load only when configured to ('auto') and this device has not rolled back before. */
  async migrateIfEnabled(): Promise<MigrateResult | null> {
    if (this.o.migrationMode !== 'auto' || this.fmt !== 'v1') return null;
    return this.migrate('auto');
  }

  /**
   * Convert a legacy v1 wallet to v2, once, under the cross-tab lock:
   *  1. re-read storage; if a v2 wallet already exists, nothing to do (another tab migrated)
   *  2. verify the v1 ledger; a ledger that fails its check is never migrated
   *  3. write an untouched copy of the v1 data to PRE_MIGRATION_BACKUP_KEY and read it back
   *  4. convert (same entries, same hashes, amounts as strings), verify, check the balance is identical
   *  5. write the v2 key and read it back; on any failure remove the v2 key so the wallet stays v1
   * Balances are preserved exactly. Nothing is added (see applyMigrationGrant). The v1 key is left in place.
   * Slot save data (royale-casino:slot-saves:*) is never read: no other balance is imported.
   */
  migrate(trigger: 'auto' | 'opt-in' | 'manual' = 'manual'): Promise<MigrateResult> {
    return this.locked<MigrateResult>(() => {
      if (trigger === 'auto' && this.optedOut()) return { ok: false, reason: 'opted-out' };
      const cur = this.readFresh(false);
      if (this.fmt === 'v2') {
        this.s = cur;
        return { ok: true, already: true, balance: balanceOf(cur) };
      }
      const raw1 = this.get(this.o.legacyKey);
      let v1: WalletStateV1 | null = null;
      try {
        v1 = raw1 ? JSON.parse(raw1) : null;
      } catch {
        v1 = null;
      }
      if (!raw1 || !v1 || verifyStateV1(v1).length) return { ok: false, reason: 'integrity' };
      try {
        this.o.storage.setItem(PRE_MIGRATION_BACKUP_KEY, raw1);
      } catch {
        return { ok: false, reason: 'storage' };
      }
      if (this.get(PRE_MIGRATION_BACKUP_KEY) !== raw1) return { ok: false, reason: 'storage' };
      const up = upcastV1(v1);
      const before = balanceOf(up);
      const s2: WalletState = {
        ...up,
        migration: { from: 1, to: 2, at: this.o.now(), backupKey: PRE_MIGRATION_BACKUP_KEY, balanceAtMigration: before.toString(), entriesAtMigration: v1.entries.length },
        grants: [],
      };
      if (verifyState(s2).length || balanceOf(s2) !== before) return { ok: false, reason: 'verify-failed' };
      const json = JSON.stringify(s2);
      try {
        this.o.storage.setItem(this.o.key, json);
      } catch {
        this.remove(this.o.key);
        return { ok: false, reason: 'storage' };
      }
      const back = this.get(this.o.key);
      let ok = back === json;
      if (ok) {
        try {
          const p = JSON.parse(back!) as WalletState;
          ok = verifyState(p).length === 0 && balanceOf(p) === before;
        } catch {
          ok = false;
        }
      }
      if (!ok) {
        this.remove(this.o.key);
        return { ok: false, reason: 'verify-failed' };
      }
      this.s = s2;
      this.fmt = 'v2';
      this.notify();
      this.emitSafe();
      return { ok: true, already: false, balance: before, backupKey: PRE_MIGRATION_BACKUP_KEY };
    });
  }

  /**
   * One-time "migration grant": tops a MIGRATED wallet up to the configured target, as a single ledger-recorded
   * refill entry (note "migration grant"). Disabled unless configured. Idempotent: recorded in `grants`, which
   * compaction never folds, so it can never be applied twice. Never reduces a balance; a wallet already at or above
   * the target is marked done with no entry.
   */
  applyMigrationGrant(): Promise<GrantResult> {
    return this.guarded<GrantResult>((s) => {
      const g = this.o.migrationGrant;
      if (!g?.enabled) return { ok: false, reason: 'disabled' };
      if (this.fmt !== 'v2' || !s.migration) return { ok: false, reason: 'not-migrated' };
      if ((s.grants ?? []).includes(MIGRATION_GRANT_ID)) return { ok: true, already: true, amount: 0n };
      if (Object.keys(s.pending).length) return { ok: false, reason: 'open-rounds' };
      const target = toRC(g.target);
      const bal = balanceOf(s);
      const amount = bal < target ? target - bal : 0n;
      if (amount > 0n) this.append(s, 'refill', `rc-grant:${MIGRATION_GRANT_ID}:${s.walletId}`, 'casino', amount, 'migration grant');
      if (g.raiseStartingBalance && BigInt(s.startingBalance) < target) s.startingBalance = target.toString();
      s.grants = [...(s.grants ?? []), MIGRATION_GRANT_ID];
      return { ok: true, already: false, amount };
    });
  }

  /**
   * Roll a migrated (or brand-new v2) wallet back to the v1 format WITH its current progress: converts to numbers,
   * writes the v1 key, keeps a copy of the v2 data at ROLLED_BACK_KEY, removes the v2 key, and marks this device as
   * opted out of auto-migration. Refused when any value is above 2^53 (v1 cannot hold it exactly): use
   * restorePreMigrationBackup() instead, which loses progress made since the migration.
   */
  rollbackMigration(): Promise<RollbackResult> {
    return this.locked<RollbackResult>(() => {
      const cur = this.readFresh(false);
      if (this.fmt !== 'v2') return { ok: false, reason: 'not-migrated' };
      if (Object.keys(cur.pending).length) return { ok: false, reason: 'open-rounds' };
      let v1: WalletStateV1;
      try {
        v1 = downcastToV1(cur);
      } catch {
        return { ok: false, reason: 'unsafe-values' };
      }
      const raw2 = this.get(this.o.key);
      try {
        if (raw2) this.o.storage.setItem(ROLLED_BACK_KEY, raw2);
        this.o.storage.setItem(this.o.legacyKey, JSON.stringify(v1));
        this.o.storage.setItem(MIGRATION_OPTOUT_KEY, '1');
      } catch {
        return { ok: false, reason: 'storage' };
      }
      this.remove(this.o.key);
      this.s = upcastV1(v1);
      this.fmt = 'v1';
      this.notify();
      this.emitSafe();
      return { ok: true, balance: balanceOf(this.s) };
    });
  }

  /** Last resort: put the untouched pre-migration v1 ledger back (progress since the migration is lost). */
  restorePreMigrationBackup(): Promise<RollbackResult> {
    return this.locked<RollbackResult>(() => {
      const raw1 = this.get(PRE_MIGRATION_BACKUP_KEY);
      let v1: WalletStateV1 | null = null;
      try {
        v1 = raw1 ? JSON.parse(raw1) : null;
      } catch {
        v1 = null;
      }
      if (!raw1 || !v1 || verifyStateV1(v1).length) return { ok: false, reason: 'no-backup' };
      const raw2 = this.get(this.o.key);
      try {
        if (raw2) this.o.storage.setItem(ROLLED_BACK_KEY, raw2);
        this.o.storage.setItem(this.o.legacyKey, raw1);
        this.o.storage.setItem(MIGRATION_OPTOUT_KEY, '1');
      } catch {
        return { ok: false, reason: 'storage' };
      }
      this.remove(this.o.key);
      this.s = upcastV1(v1);
      this.fmt = 'v1';
      this.notify();
      this.emitSafe();
      return { ok: true, balance: balanceOf(this.s) };
    });
  }

  private optedOut() {
    return this.get(MIGRATION_OPTOUT_KEY) === '1';
  }
  private get(k: string): string | null {
    try {
      return this.o.storage.getItem(k);
    } catch {
      return null;
    }
  }
  private remove(k: string) {
    try {
      this.o.storage.removeItem(k);
    } catch {
      /* ignore */
    }
  }
  /** Run fn under the cross-tab lock; lock/storage failures become a transient result. */
  private async locked<T>(fn: () => T): Promise<T | { ok: false; reason: TransientReason }> {
    try {
      return await this.o.lock.run(fn);
    } catch (e) {
      if (e instanceof LockTimeoutError || (e as Error)?.name === 'LockTimeoutError' || (e as Error)?.name === 'AbortError') return { ok: false, reason: 'lock-timeout' };
      return { ok: false, reason: 'storage' };
    }
  }

  /**
   * Settle pending rounds whose tab is gone (a reload or a closed tab), using each game's pure resolver.
   * `own` also settles this tab's rounds for one game (the player left that game mid-round).
   * Each round pays exactly once: settle is idempotent and runs under the lock.
   */
  async recover(
    resolvers: Record<string, (meta: unknown) => RCInput>,
    own?: { gameId: string; createdBefore?: number },
  ): Promise<{ roundId: string; payout: bigint }[]> {
    let candidates: Record<string, PendingRound>;
    let ledgerSize = 0;
    try {
      const fresh = this.readFresh(false);
      candidates = fresh.pending;
      ledgerSize = fresh.entries.length;
    } catch {
      return [];
    }
    const out: { roundId: string; payout: bigint }[] = [];
    const now = this.o.now();
    for (const p of Object.values(candidates)) {
      if (this.isHeld(p.gameId)) {
        // held open on purpose: only its own game settles it, unless it is very old or blocks compaction too long
        const hold = this.o.policies[p.gameId].holdOpenMs!;
        if (now - p.createdAt <= hold && ledgerSize <= this.o.maxEntries * 2) continue;
      } else {
        const mine = p.ownerTab === this.o.tabId;
        // A round open far longer than any spin is stuck (its tab keeps failing to settle it): settle it from here.
        // Safe even if its tab retries at the same moment, because settle is idempotent per round id.
        const stale = now - p.createdAt > this.o.staleRoundMs;
        if (!stale) {
          if (mine && !(own && own.gameId === p.gameId && (own.createdBefore === undefined || p.createdAt < own.createdBefore))) continue;
          if (!mine && this.o.isTabAlive && (await this.o.isTabAlive(p.ownerTab))) continue;
        }
      }
      const resolve = resolvers[p.gameId];
      if (!resolve) continue;
      const stake = BigInt(p.stake);
      let payout: bigint;
      try {
        payout = toRC(resolve(p.meta));
      } catch {
        payout = stake; // unreadable round data: refund the stake rather than lose it
      }
      if (payout < 0n) payout = stake;
      const r = await this.settle(p.gameId, p.roundId, payout);
      if (r.ok && !r.already) out.push({ roundId: p.roundId, payout });
      if (!r.ok && (r.reason === 'storage' || r.reason === 'lock-timeout')) break; // storage is down: try again later
    }
    return out;
  }

  // ---------- internals ----------
  private knownRound(s: WalletState, roundId: string) {
    return s.checkpoint.settled.includes(roundId) || s.entries.some((e) => e.roundId === roundId);
  }
  private isSettled(s: WalletState, roundId: string) {
    return s.checkpoint.settled.includes(roundId) || s.entries.some((e) => e.type === 'payout' && e.roundId === roundId);
  }

  private append(s: WalletState, type: EntryType, roundId: string, gameId: string, amount: bigint, note?: string) {
    const last = s.entries[s.entries.length - 1];
    const bal = balanceOf(s) + (type === 'bet' ? -amount : amount);
    if (amount < 0n || bal < 0n || bal > RC_MAX) throw new RangeError('amount out of range');
    const base = {
      id: this.o.uuid(),
      seq: (last ? last.seq : s.checkpoint.seq) + 1,
      roundId,
      gameId,
      type,
      amount: amount.toString(),
      balanceAfter: bal.toString(),
      timestamp: this.o.now(),
      prev: last ? last.hash : s.checkpoint.hash,
      ...(note ? { note } : {}),
    };
    s.entries.push({ ...base, hash: entryHash(base) });
  }

  /** mutate() for the public API: storage and lock failures become a result, never an exception. */
  private async guarded<T>(fn: (s: WalletState) => T): Promise<T | { ok: false; reason: TransientReason }> {
    try {
      return await this.mutate(fn);
    } catch (e) {
      if (e instanceof LockTimeoutError || (e as Error)?.name === 'LockTimeoutError' || (e as Error)?.name === 'AbortError') return { ok: false, reason: 'lock-timeout' };
      if (e instanceof NeedsMigrationError) return { ok: false, reason: 'needs-migration' } as any;
      return { ok: false, reason: 'storage' };
    }
  }

  private async mutate<T>(fn: (s: WalletState) => T): Promise<T> {
    return this.o.lock.run(() => {
      const s = this.readFresh(false);
      const before = JSON.stringify(s);
      const res = fn(s);
      if (JSON.stringify(s) !== before) {
        this.compact(s);
        this.write(s); // throws StorageWriteError: then nothing changed, in storage or in memory
        this.notify();
      }
      this.s = s;
      this.emitSafe();
      return res;
    });
  }

  /**
   * Persist the state. On a quota error, free space the wallet owns (the corrupt-data backup, then a harder
   * compaction of settled history) and try once more. Pending rounds and the balance are never dropped.
   */
  private write(s: WalletState) {
    // A legacy wallet is written back in its own v1 format (numbers), so it stays readable by the original build.
    const key = this.fmt === 'v1' ? this.o.legacyKey : this.o.key;
    const json = () => {
      if (this.fmt !== 'v1') return JSON.stringify(s);
      try {
        return JSON.stringify(downcastToV1(s));
      } catch (e) {
        if (e instanceof UnsafeForV1Error) throw new NeedsMigrationError();
        throw e;
      }
    };
    const first = json(); // NeedsMigrationError escapes here, before anything is written
    try {
      this.o.storage.setItem(key, first);
      return;
    } catch (e1) {
      try {
        this.o.storage.removeItem(`${key}:corrupt`);
      } catch {
        /* ignore */
      }
      this.compact(s, Math.max(8, Math.floor(this.o.maxEntries / 8)), 500);
      try {
        this.o.storage.setItem(key, json());
      } catch (e2) {
        throw new StorageWriteError(e2 ?? e1);
      }
    }
  }
  /** Tell other tabs to re-read. Runs after the write landed, so it must never throw into the caller. */
  private notify() {
    try {
      this.o.channel?.postMessage({ t: 'changed' });
    } catch {
      /* a closed channel: other tabs still get the storage event */
    }
  }
  private emitSafe() {
    this.subs.forEach((f) => {
      try {
        f();
      } catch {
        /* a broken subscriber must not turn a committed write into a reported failure */
      }
    });
  }

  /** Fold old fully-settled entries into the checkpoint so storage stays bounded. Pending rounds are never folded. */
  private compact(s: WalletState, max = this.o.maxEntries, keepSettled = 5000) {
    if (s.entries.length <= max) return;
    const target = s.entries.length - Math.floor(max / 2);
    const open = new Set<string>();
    let cut = 0;
    for (let i = 0; i < s.entries.length; i++) {
      const e = s.entries[i];
      if (e.type === 'bet') open.add(e.roundId);
      if (e.type === 'payout') open.delete(e.roundId);
      if (i + 1 >= target && open.size === 0) {
        cut = i + 1;
        break;
      }
      if (open.size === 0) cut = i + 1;
    }
    if (cut <= 0) return;
    const folded = s.entries.slice(0, cut);
    const lastF = folded[folded.length - 1];
    const settled = [...s.checkpoint.settled, ...folded.filter((e) => e.type === 'payout').map((e) => e.roundId)].slice(-keepSettled);
    s.checkpoint = { seq: lastF.seq, balance: lastF.balanceAfter, hash: lastF.hash, settled };
    s.entries = s.entries.slice(cut);
  }

  private fresh(): WalletState {
    const start = toRC(this.o.startingBalance);
    const s: WalletState = {
      v: 2,
      walletId: this.o.uuid(),
      startingBalance: start.toString(),
      checkpoint: { seq: 0, balance: '0', hash: GENESIS, settled: [] },
      entries: [],
      pending: {},
      grants: [],
    };
    this.append(s, 'refill', `grant-${s.walletId}`, 'casino', start, 'starting credits');
    return s;
  }

  /**
   * Read and verify storage, choosing the format:
   *  - a v2 wallet (royale-casino:wallet:v2) always wins once it exists
   *  - else a healthy v1 wallet is used as is (legacy format; migrate() converts it)
   *  - else (no wallet, or a corrupted one) a fresh v2 wallet with the new-player starting balance.
   * A corrupted wallet is backed up to `<its key>:corrupt` (one slot) and the player is told.
   */
  private readFresh(first: boolean): WalletState {
    const raw2 = this.get(this.o.key);
    if (raw2) {
      let s: WalletState | null = null;
      try {
        s = JSON.parse(raw2);
      } catch {
        s = null;
      }
      const issues = s ? verifyState(s) : ['unreadable wallet state'];
      if (!issues.length) {
        this.fmt = 'v2';
        return s!;
      }
      return this.replaceCorrupt(this.o.key, raw2, issues[0], first);
    }
    const raw1 = this.get(this.o.legacyKey);
    if (raw1) {
      let s1: WalletStateV1 | null = null;
      try {
        s1 = JSON.parse(raw1);
      } catch {
        s1 = null;
      }
      const issues = s1 ? verifyStateV1(s1) : ['unreadable wallet state'];
      if (!issues.length) {
        this.fmt = 'v1';
        return upcastV1(s1!);
      }
      return this.replaceCorrupt(this.o.legacyKey, raw1, issues[0], first);
    }
    this.fmt = 'v2';
    const s = this.fresh();
    this.safeWrite(s);
    return s;
  }

  private replaceCorrupt(key: string, raw: string, issue: string, first: boolean): WalletState {
    // Tampered or corrupted: keep a copy for inspection, start a fresh wallet, and tell the player.
    // One backup slot per key, overwritten each time, so repeated corruption can never fill the storage quota.
    try {
      this.o.storage.setItem(`${key}:corrupt`, raw);
    } catch {
      /* quota */
    }
    if (key === this.o.legacyKey) this.remove(key); // the fresh wallet is v2; do not keep reading the broken v1
    this.integrityIssue = `Wallet data failed its integrity check (${issue}), so it was reset to fresh starting coins.`;
    this.fmt = 'v2';
    const f = this.fresh();
    this.safeWrite(f);
    if (!first) this.notify();
    return f;
  }

  private safeWrite(s: WalletState) {
    try {
      this.o.storage.setItem(this.o.key, JSON.stringify(s));
    } catch {
      /* storage unavailable: the wallet still works for this session */
    }
  }

  private emit() {
    this.emitSafe();
  }
}

function structuredCloneSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}
