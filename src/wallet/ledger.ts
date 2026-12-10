/**
 * Ledger types and integrity helpers for the shared Royale Coins (RC) wallet.
 * Virtual credits only. No monetary value. Not real gambling.
 *
 * Schema v2 (Royale Coins): every amount is an exact integer stored as a canonical decimal string and handled as
 * BigInt in memory. Schema v1 (the original wallet) stored JavaScript numbers. The entry hash is computed over the
 * decimal text of each amount, which is identical for a v1 number and its v2 string, so a v1 ledger's hash chain
 * still verifies after migration without being rewritten.
 */
import { isRCString, RC_MAX } from '@roulette/engine/rc';

export type EntryType = 'bet' | 'payout' | 'refill';
/** Canonical non-negative integer string, e.g. "5000000000". */
export type Amount = string;

export interface LedgerEntry {
  id: string;
  /** Position in the ledger, 1-based and gap-free. */
  seq: number;
  roundId: string;
  gameId: string;
  type: EntryType;
  /** Always non-negative; the type gives the direction (bet subtracts, payout/refill add). */
  amount: Amount;
  balanceAfter: Amount;
  timestamp: number;
  /** Hash of the previous entry (or of the checkpoint), chaining the ledger. */
  prev: string;
  hash: string;
  note?: string;
}

export interface PendingRound {
  roundId: string;
  gameId: string;
  stake: Amount;
  /** Game-specific data needed to settle the round later (roulette: decided result + bets). */
  meta: unknown;
  createdAt: number;
  ownerTab: string;
}

/** Older entries folded away when the ledger is compacted. */
export interface Checkpoint {
  seq: number;
  balance: Amount;
  hash: string;
  /** Round ids settled in compacted entries, so they can never be settled again. */
  settled: string[];
}

/** Recorded on a wallet that was migrated from schema v1. */
export interface MigrationInfo {
  from: 1;
  to: 2;
  at: number;
  /** localStorage key holding the untouched v1 ledger as it was just before the migration. */
  backupKey: string;
  balanceAtMigration: Amount;
  entriesAtMigration: number;
}

export interface WalletState {
  v: 2;
  walletId: string;
  startingBalance: Amount;
  checkpoint: Checkpoint;
  entries: LedgerEntry[];
  pending: Record<string, PendingRound>;
  migration?: MigrationInfo;
  /** One-time grants already applied (ids), so each can never be applied twice, even after compaction. */
  grants?: string[];
  /**
   * Credit-only collections (Coin Dozer tray): what a game recorded, waiting to be paid, and the ids already paid.
   * Optional and ignored by older builds (they keep unknown fields when they write). Payments themselves are ordinary
   * ledger entries: a zero-stake bet plus its payout under round id `col:<uuid>`, so the hash chain, the integrity
   * check and compaction are unchanged and an older build still verifies the ledger.
   */
  collections?: CollectionState;
}

export interface RecordedCollection {
  /** game id */
  g: string;
  /** the game's own collection record (Coin Dozer: {id, t, d, m}); the wallet prices it with the game's table */
  item: unknown;
  at: number;
}
export interface CollectionState {
  pending: Record<string, RecordedCollection>;
  /** ids already paid (bounded, newest last) */
  settled: string[];
}

/** The original (v1) stored shape: numbers instead of strings. */
export interface WalletStateV1 {
  v: 1;
  walletId: string;
  startingBalance: number;
  checkpoint: { seq: number; balance: number; hash: string; settled: string[] };
  entries: (Omit<LedgerEntry, 'amount' | 'balanceAfter'> & { amount: number; balanceAfter: number })[];
  pending: Record<string, Omit<PendingRound, 'stake'> & { stake: number }>;
  /** carried through unchanged (no amounts inside) */
  collections?: CollectionState;
}

/** 64-bit FNV-1a (two 32-bit halves). Detects accidental corruption and casual edits; not a security boundary. */
export function fnv64(str: string): string {
  let h1 = 0x811c9dc5, h2 = 0xcbf29ce4;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ((c * 31) & 0xffff), 0x01000193) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/** Same text for v1 (number) and v2 (string) amounts, so migrated chains keep their hashes. */
export function entryHash(e: Omit<LedgerEntry, 'hash'> | Omit<WalletStateV1['entries'][number], 'hash'>): string {
  return fnv64([e.prev, e.id, e.seq, e.roundId, e.gameId, e.type, String(e.amount), String(e.balanceAfter), e.timestamp, e.note ?? ''].join('|'));
}

export const GENESIS = fnv64('royale-casino-genesis');

export const sign = (t: EntryType) => (t === 'bet' ? -1n : 1n);

const amt = (v: unknown): bigint | null => (isRCString(v) ? BigInt(v) : null);

/**
 * Full integrity check (v2): hash chain, gap-free sequence, exact BigInt balance replay, non-negative balance,
 * every payout matching an earlier bet, every pending round having its bet and no payout, no round settled twice.
 * Returns a list of problems (empty = healthy).
 */
export function verifyState(s: WalletState): string[] {
  const issues: string[] = [];
  if (!s || s.v !== 2 || !s.checkpoint || !Array.isArray(s.entries) || typeof s.pending !== 'object' || !s.pending) return ['unreadable wallet state'];
  const cpBal = amt(s.checkpoint.balance);
  if (cpBal === null || !Number.isSafeInteger(s.checkpoint.seq) || s.checkpoint.seq < 0) return ['bad checkpoint'];
  if (amt(s.startingBalance) === null) issues.push('bad starting balance');
  let bal = cpBal;
  let prev = s.checkpoint.hash;
  let seq = s.checkpoint.seq;
  const bets = new Map<string, bigint>();
  const paid = new Set<string>(s.checkpoint.settled ?? []);
  for (const e of s.entries) {
    if (e.seq !== seq + 1) issues.push(`sequence gap at ${e.seq}`);
    seq = e.seq;
    if (e.prev !== prev) issues.push(`broken chain at ${e.seq}`);
    const { hash, ...rest } = e;
    if (entryHash(rest) !== hash) issues.push(`hash mismatch at ${e.seq}`);
    prev = hash;
    const a = amt(e.amount);
    const after = amt(e.balanceAfter);
    if (a === null || after === null || !['bet', 'payout', 'refill'].includes(e.type)) {
      issues.push(`bad entry at ${e.seq}`);
      continue;
    }
    bal += sign(e.type) * a;
    if (bal < 0n) issues.push(`negative balance at ${e.seq}`);
    if (bal > RC_MAX) issues.push(`balance above ceiling at ${e.seq}`);
    if (after !== bal) issues.push(`balance mismatch at ${e.seq}`);
    if (e.type === 'bet') {
      if (bets.has(e.roundId) || paid.has(e.roundId)) issues.push(`duplicate bet for round ${e.roundId}`);
      bets.set(e.roundId, a);
    } else if (e.type === 'payout') {
      if (paid.has(e.roundId)) issues.push(`round ${e.roundId} settled twice`);
      if (!bets.has(e.roundId)) issues.push(`payout without bet at ${e.seq}`);
      paid.add(e.roundId);
    }
  }
  for (const [id, p] of Object.entries(s.pending)) {
    if (p.roundId !== id) issues.push(`pending id mismatch ${id}`);
    const st = amt(p.stake);
    if (st === null || bets.get(id) !== st) issues.push(`pending round ${id} has no matching bet`);
    if (paid.has(id)) issues.push(`pending round ${id} already settled`);
  }
  for (const id of bets.keys()) if (!paid.has(id) && !s.pending[id]) issues.push(`bet ${id} neither pending nor settled`);
  return issues;
}

const safeNum = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;

/** Integrity check of a stored v1 ledger: v1 field types (safe-integer numbers), then the full v2 check. */
export function verifyStateV1(s: WalletStateV1): string[] {
  if (!s || s.v !== 1 || !s.checkpoint || !Array.isArray(s.entries) || typeof s.pending !== 'object' || !s.pending) return ['unreadable wallet state'];
  if (!safeNum(s.checkpoint.balance) || !safeNum(s.checkpoint.seq)) return ['bad checkpoint'];
  for (const e of s.entries) if (!safeNum(e.amount) || !safeNum(e.balanceAfter)) return [`bad entry at ${e.seq}`];
  for (const p of Object.values(s.pending)) if (!safeNum(p?.stake)) return [`pending round ${p?.roundId} has no matching bet`];
  if (!safeNum(s.startingBalance)) return ['bad starting balance'];
  return verifyState(upcastV1(s));
}

/** v1 -> v2 shape, in memory. Hashes are unchanged (see entryHash). */
export function upcastV1(s: WalletStateV1): WalletState {
  return {
    v: 2,
    walletId: s.walletId,
    startingBalance: String(s.startingBalance),
    checkpoint: { seq: s.checkpoint.seq, balance: String(s.checkpoint.balance), hash: s.checkpoint.hash, settled: [...(s.checkpoint.settled ?? [])] },
    entries: s.entries.map((e) => ({ ...e, amount: String(e.amount), balanceAfter: String(e.balanceAfter) })),
    pending: Object.fromEntries(Object.entries(s.pending).map(([k, p]) => [k, { ...p, stake: String(p.stake) }])),
    ...(s.collections ? { collections: s.collections } : {}),
  };
}

export class UnsafeForV1Error extends Error {
  constructor(what: string) {
    super(`value too large for the v1 wallet format: ${what}`);
    this.name = 'UnsafeForV1Error';
  }
}

/** v2 -> v1 shape (rollback, and legacy-mode writes). Throws UnsafeForV1Error when any value exceeds 2^53. */
export function downcastToV1(s: WalletState): WalletStateV1 {
  const n = (v: string, what: string) => {
    const b = BigInt(v);
    if (b > BigInt(Number.MAX_SAFE_INTEGER)) throw new UnsafeForV1Error(what);
    return Number(b);
  };
  return {
    v: 1,
    walletId: s.walletId,
    startingBalance: n(s.startingBalance, 'startingBalance'),
    checkpoint: { seq: s.checkpoint.seq, balance: n(s.checkpoint.balance, 'checkpoint'), hash: s.checkpoint.hash, settled: [...s.checkpoint.settled] },
    entries: s.entries.map((e) => ({ ...e, amount: n(e.amount, `entry ${e.seq}`), balanceAfter: n(e.balanceAfter, `entry ${e.seq}`) })),
    pending: Object.fromEntries(Object.entries(s.pending).map(([k, p]) => [k, { ...p, stake: n(p.stake, `pending ${k}`) }])),
    ...(s.collections ? { collections: s.collections } : {}),
  };
}

export function balanceOf(s: WalletState): bigint {
  return BigInt(s.entries.length ? s.entries[s.entries.length - 1].balanceAfter : s.checkpoint.balance);
}
