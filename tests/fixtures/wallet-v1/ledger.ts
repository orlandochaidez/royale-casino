// FROZEN COPY of src/wallet/ledger.ts at upgrade/wallet-hardening (db40bf0). Do not edit.
/**
 * Ledger types and integrity helpers for the shared virtual-credit wallet.
 * Virtual credits only. No monetary value. Not real gambling.
 */
export type EntryType = 'bet' | 'payout' | 'refill';

export interface LedgerEntry {
  id: string;
  /** Position in the ledger, 1-based and gap-free. */
  seq: number;
  roundId: string;
  gameId: string;
  type: EntryType;
  /** Always a non-negative integer; the type gives the direction (bet subtracts, payout/refill add). */
  amount: number;
  balanceAfter: number;
  timestamp: number;
  /** Hash of the previous entry (or of the checkpoint), chaining the ledger. */
  prev: string;
  hash: string;
  note?: string;
}

export interface PendingRound {
  roundId: string;
  gameId: string;
  stake: number;
  /** Game-specific data needed to settle the round later (roulette: decided result + bets). */
  meta: unknown;
  createdAt: number;
  ownerTab: string;
}

/** Older entries folded away when the ledger is compacted. */
export interface Checkpoint {
  seq: number;
  balance: number;
  hash: string;
  /** Round ids settled in compacted entries, so they can never be settled again. */
  settled: string[];
}

export interface WalletState {
  v: 1;
  walletId: string;
  startingBalance: number;
  checkpoint: Checkpoint;
  entries: LedgerEntry[];
  pending: Record<string, PendingRound>;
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

export function entryHash(e: Omit<LedgerEntry, 'hash'>): string {
  return fnv64([e.prev, e.id, e.seq, e.roundId, e.gameId, e.type, e.amount, e.balanceAfter, e.timestamp, e.note ?? ''].join('|'));
}

export const GENESIS = fnv64('royale-casino-genesis');

export const sign = (t: EntryType) => (t === 'bet' ? -1 : 1);

/**
 * Full integrity check: hash chain, gap-free sequence, balance replay, non-negative balance,
 * every payout matching an earlier bet, every pending round having its bet and no payout,
 * no round settled twice. Returns a list of problems (empty = healthy).
 */
export function verifyState(s: WalletState): string[] {
  const issues: string[] = [];
  if (!s || s.v !== 1 || !s.checkpoint || !Array.isArray(s.entries) || typeof s.pending !== 'object' || !s.pending) return ['unreadable wallet state'];
  const isInt = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
  if (!isInt(s.checkpoint.balance) || !isInt(s.checkpoint.seq)) issues.push('bad checkpoint');
  let bal = s.checkpoint.balance;
  let prev = s.checkpoint.hash;
  let seq = s.checkpoint.seq;
  const bets = new Map<string, number>();
  const paid = new Set<string>(s.checkpoint.settled ?? []);
  for (const e of s.entries) {
    if (e.seq !== seq + 1) issues.push(`sequence gap at ${e.seq}`);
    seq = e.seq;
    if (e.prev !== prev) issues.push(`broken chain at ${e.seq}`);
    const { hash, ...rest } = e;
    if (entryHash(rest) !== hash) issues.push(`hash mismatch at ${e.seq}`);
    prev = hash;
    if (!isInt(e.amount) || !['bet', 'payout', 'refill'].includes(e.type)) issues.push(`bad entry at ${e.seq}`);
    bal += sign(e.type) * e.amount;
    if (bal < 0) issues.push(`negative balance at ${e.seq}`);
    if (e.balanceAfter !== bal) issues.push(`balance mismatch at ${e.seq}`);
    if (e.type === 'bet') {
      if (bets.has(e.roundId) || paid.has(e.roundId)) issues.push(`duplicate bet for round ${e.roundId}`);
      bets.set(e.roundId, e.amount);
    } else if (e.type === 'payout') {
      if (paid.has(e.roundId)) issues.push(`round ${e.roundId} settled twice`);
      if (!bets.has(e.roundId)) issues.push(`payout without bet at ${e.seq}`);
      paid.add(e.roundId);
    }
  }
  for (const [id, p] of Object.entries(s.pending)) {
    if (p.roundId !== id) issues.push(`pending id mismatch ${id}`);
    if (bets.get(id) !== p.stake) issues.push(`pending round ${id} has no matching bet`);
    if (paid.has(id)) issues.push(`pending round ${id} already settled`);
  }
  for (const id of bets.keys()) if (!paid.has(id) && !s.pending[id]) issues.push(`bet ${id} neither pending nor settled`);
  return issues;
}

export function balanceOf(s: WalletState): number {
  return s.entries.length ? s.entries[s.entries.length - 1].balanceAfter : s.checkpoint.balance;
}
