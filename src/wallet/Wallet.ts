/**
 * Shared virtual-credit wallet for the Royale Casino hub.
 * Virtual credits only. No monetary value. No cash-out. Not real gambling.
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
import { balanceOf, entryHash, GENESIS, verifyState, type EntryType, type LedgerEntry, type PendingRound, type WalletState } from './ledger';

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
}

export interface WalletOptions {
  storage: KV;
  key?: string;
  lock: LockLike;
  channel?: ChannelLike | null;
  tabId: string;
  /** native-verified games only: the only ids that may bet or settle */
  policies: Record<string, GamePolicy>;
  startingBalance?: number;
  /** refill allowed below this fraction of the starting balance */
  refillBelow?: number;
  isTabAlive?: (tabId: string) => Promise<boolean>;
  now?: () => number;
  uuid?: () => string;
  maxEntries?: number;
}

export type ReserveResult = { ok: true; balance: number } | { ok: false; reason: 'untrusted-game' | 'bad-stake' | 'duplicate-round' | 'insufficient' | 'integrity' };
export type SettleResult = { ok: true; already: boolean; balance: number } | { ok: false; reason: 'untrusted-game' | 'unknown-round' | 'wrong-game' | 'bad-payout' | 'integrity' };

export const WALLET_KEY = 'royale-casino:wallet:v1';
export const DEFAULT_START = 1_000_000;

export class Wallet {
  private s: WalletState;
  private readonly o: Required<Omit<WalletOptions, 'channel' | 'isTabAlive'>> & Pick<WalletOptions, 'channel' | 'isTabAlive'>;
  private subs = new Set<() => void>();
  /** Set when the stored ledger failed its integrity check and the wallet started over. */
  integrityIssue: string | null = null;

  constructor(opts: WalletOptions) {
    this.o = {
      key: WALLET_KEY,
      startingBalance: DEFAULT_START,
      refillBelow: 0.1,
      now: () => Date.now(),
      uuid: () => crypto.randomUUID(),
      maxEntries: 1000,
      ...opts,
    } as any;
    this.s = this.readFresh(true);
    this.o.channel?.addEventListener('message', (e) => {
      // Only a "changed" ping from another tab of this wallet; it carries no amounts and just triggers a re-read.
      const d = e.data as { t?: string; w?: string } | null;
      if (d && d.t === 'changed') this.refresh();
    });
  }

  // ---------- reads ----------
  get balance(): number {
    return balanceOf(this.s);
  }
  get startingBalance() {
    return this.s.startingBalance;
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
    return this.balance < Math.floor(this.s.startingBalance * this.o.refillBelow) && Object.keys(this.s.pending).length === 0;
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
  reserve(gameId: string, r: { roundId: string; stake: number; meta: unknown }): Promise<ReserveResult> {
    return this.mutate<ReserveResult>((s) => {
      if (!this.isTrusted(gameId)) return { ok: false, reason: 'untrusted-game' };
      if (!Number.isSafeInteger(r.stake) || r.stake <= 0) return { ok: false, reason: 'bad-stake' };
      if (typeof r.roundId !== 'string' || r.roundId.length < 8 || s.pending[r.roundId] || this.knownRound(s, r.roundId)) return { ok: false, reason: 'duplicate-round' };
      if (balanceOf(s) < r.stake) return { ok: false, reason: 'insufficient' };
      this.append(s, 'bet', r.roundId, gameId, r.stake);
      s.pending[r.roundId] = { roundId: r.roundId, gameId, stake: r.stake, meta: r.meta, createdAt: this.o.now(), ownerTab: this.o.tabId };
      return { ok: true, balance: balanceOf(s) };
    });
  }

  settle(gameId: string, roundId: string, payout: number): Promise<SettleResult> {
    return this.mutate<SettleResult>((s) => {
      if (!this.isTrusted(gameId)) return { ok: false, reason: 'untrusted-game' };
      if (this.isSettled(s, roundId)) return { ok: true, already: true, balance: balanceOf(s) };
      const p = s.pending[roundId];
      if (!p) return { ok: false, reason: 'unknown-round' };
      if (p.gameId !== gameId) return { ok: false, reason: 'wrong-game' };
      const cap = p.stake * this.o.policies[gameId].maxReturnMultiple;
      if (!Number.isSafeInteger(payout) || payout < 0 || payout > cap) return { ok: false, reason: 'bad-payout' };
      this.append(s, 'payout', roundId, gameId, payout);
      delete s.pending[roundId];
      return { ok: true, already: false, balance: balanceOf(s) };
    });
  }

  /** Free top-up back to the starting balance when credits are low and no round is open. */
  refill(): Promise<boolean> {
    return this.mutate((s) => {
      const bal = balanceOf(s);
      if (bal >= Math.floor(s.startingBalance * this.o.refillBelow) || Object.keys(s.pending).length) return false;
      this.append(s, 'refill', `refill-${this.o.uuid()}`, 'casino', s.startingBalance - bal, 'free refill');
      return true;
    });
  }

  /**
   * Settle pending rounds whose tab is gone (a reload or a closed tab), using each game's pure resolver.
   * `own` also settles this tab's rounds for one game (the player left that game mid-round).
   * Each round pays exactly once: settle is idempotent and runs under the lock.
   */
  async recover(resolvers: Record<string, (meta: unknown) => number>, own?: { gameId: string }): Promise<{ roundId: string; payout: number }[]> {
    const candidates = this.readFresh(false).pending;
    const out: { roundId: string; payout: number }[] = [];
    for (const p of Object.values(candidates)) {
      const mine = p.ownerTab === this.o.tabId;
      if (mine && !(own && own.gameId === p.gameId)) continue;
      if (!mine && this.o.isTabAlive && (await this.o.isTabAlive(p.ownerTab))) continue;
      const resolve = resolvers[p.gameId];
      if (!resolve) continue;
      let payout: number;
      try {
        payout = resolve(p.meta);
      } catch {
        payout = p.stake; // unreadable round data: refund the stake rather than lose it
      }
      const r = await this.settle(p.gameId, p.roundId, payout);
      if (r.ok && !r.already) out.push({ roundId: p.roundId, payout });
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

  private append(s: WalletState, type: EntryType, roundId: string, gameId: string, amount: number, note?: string) {
    const last = s.entries[s.entries.length - 1];
    const bal = balanceOf(s) + (type === 'bet' ? -amount : amount);
    const base = {
      id: this.o.uuid(),
      seq: (last ? last.seq : s.checkpoint.seq) + 1,
      roundId,
      gameId,
      type,
      amount,
      balanceAfter: bal,
      timestamp: this.o.now(),
      prev: last ? last.hash : s.checkpoint.hash,
      ...(note ? { note } : {}),
    };
    s.entries.push({ ...base, hash: entryHash(base) });
  }

  private async mutate<T>(fn: (s: WalletState) => T): Promise<T> {
    return this.o.lock.run(() => {
      const s = this.readFresh(false);
      const before = JSON.stringify(s);
      const res = fn(s);
      if (JSON.stringify(s) !== before) {
        this.compact(s);
        this.o.storage.setItem(this.o.key, JSON.stringify(s));
        this.o.channel?.postMessage({ t: 'changed' });
      }
      this.s = s;
      this.emit();
      return res;
    });
  }

  /** Fold old fully-settled entries into the checkpoint so storage stays bounded. Pending rounds are never folded. */
  private compact(s: WalletState) {
    if (s.entries.length <= this.o.maxEntries) return;
    const target = s.entries.length - Math.floor(this.o.maxEntries / 2);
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
    const settled = [...s.checkpoint.settled, ...folded.filter((e) => e.type === 'payout').map((e) => e.roundId)].slice(-5000);
    s.checkpoint = { seq: lastF.seq, balance: lastF.balanceAfter, hash: lastF.hash, settled };
    s.entries = s.entries.slice(cut);
  }

  private fresh(): WalletState {
    const s: WalletState = {
      v: 1,
      walletId: this.o.uuid(),
      startingBalance: this.o.startingBalance,
      checkpoint: { seq: 0, balance: 0, hash: GENESIS, settled: [] },
      entries: [],
      pending: {},
    };
    this.append(s, 'refill', `grant-${s.walletId}`, 'casino', this.o.startingBalance, 'starting credits');
    return s;
  }

  /** Read and verify storage. A missing wallet starts fresh; a corrupted one is backed up and replaced. */
  private readFresh(first: boolean): WalletState {
    let raw: string | null = null;
    try {
      raw = this.o.storage.getItem(this.o.key);
    } catch {
      raw = null;
    }
    if (!raw) {
      const s = this.fresh();
      this.safeWrite(s);
      return s;
    }
    let s: WalletState | null = null;
    try {
      s = JSON.parse(raw);
    } catch {
      s = null;
    }
    const issues = s ? verifyState(s) : ['unreadable wallet state'];
    if (!issues.length) return s!;
    // Tampered or corrupted: keep a copy for inspection, start a fresh wallet, and tell the player.
    try {
      this.o.storage.setItem(`${this.o.key}:corrupt:${this.o.now()}`, raw);
    } catch {
      /* quota */
    }
    this.integrityIssue = `Wallet data failed its integrity check (${issues[0]}), so it was reset to fresh starting credits.`;
    const f = this.fresh();
    this.safeWrite(f);
    if (!first) this.o.channel?.postMessage({ t: 'changed' });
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
    this.subs.forEach((f) => f());
  }
}
