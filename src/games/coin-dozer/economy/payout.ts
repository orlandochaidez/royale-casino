/**
 * Pure payout math for Royale Coin Dozer. No imports beyond the config: this is what the hub wallet runs to verify
 * (and, after an interrupted session, to recompute) every round's payout. The renderer never supplies an amount; a
 * round carries only WHAT was collected (coin ids, types, denominations, multiplier), and the RC follows from here.
 */
import {
  BONUS, COIN_TYPES, DROP_COSTS, MAX_ITEMS_PER_ROUND, MAX_RETURN_MULTIPLE, MYSTERY_BP, PAYOUT_BP, PRESENT_OUTCOMES,
  type CoinType,
} from './config';

export type PayType = CoinType | 'jackpot';
/** One collected thing. `id` is the unique collection id (coin id; jackpots use `<coin id>:jp`). */
export interface PayItem {
  id: string;
  t: PayType;
  /** denomination, decimal string */
  d: string;
  /** multiplier (Candy Cane), 1 unless eligible */
  m: number;
}
/** The data a drop stores with its wallet round. */
export interface DozerRoundMeta {
  v: 1;
  dropId: string;
  cost: string;
  /** collections paid with this round (they happened before the drop) */
  items: PayItem[];
}

const ELIGIBLE = new Set<PayType>(['bronze', 'silver', 'gold']);
export const isMultEligible = (t: PayType) => ELIGIBLE.has(t);

/** FNV-1a 32-bit, deterministic everywhere. */
export function hash32(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995) >>> 0;
  h ^= h >>> 15;
  return h >>> 0;
}

export function mysteryBp(id: string) {
  return MYSTERY_BP[hash32('mystery:' + id) % MYSTERY_BP.length];
}
export function presentOutcome(id: string) {
  return PRESENT_OUTCOMES[hash32('present:' + id) % PRESENT_OUTCOMES.length];
}

/** Basis points an item pays (before denomination). */
export function itemBp(it: Pick<PayItem, 'id' | 't' | 'm'>): number {
  let bp: number;
  if (it.t === 'jackpot') bp = BONUS.jackpotBp;
  else if (it.t === 'green') bp = mysteryBp(it.id);
  else if (it.t === 'present') {
    const o = presentOutcome(it.id);
    bp = o.kind === 'cash' ? o.bp : 0;
  } else bp = PAYOUT_BP[it.t];
  return bp * (isMultEligible(it.t) ? it.m : 1);
}

const DENOMS = new Set(DROP_COSTS.map(String));
/** Highest basis points any single item can pay (the jackpot; a multiplied gold is far below). */
export const MAX_ITEM_BP = Math.max(
  BONUS.jackpotBp,
  ...Object.values(PAYOUT_BP).map((bp) => bp * BONUS.candyCane.mult),
  ...MYSTERY_BP,
  ...PRESENT_OUTCOMES.map((o) => (o.kind === 'cash' ? o.bp : 0)),
);
const TYPES = new Set<string>([...COIN_TYPES, 'jackpot']);

export function validItem(it: unknown): it is PayItem {
  if (!it || typeof it !== 'object') return false;
  const x = it as PayItem;
  if (typeof x.id !== 'string' || x.id.length < 1 || x.id.length > 64) return false;
  if (!TYPES.has(x.t as string)) return false;
  if (typeof x.d !== 'string' || !DENOMS.has(x.d)) return false;
  if (x.m !== 1 && !(isMultEligible(x.t) && x.m === BONUS.candyCane.mult)) return false;
  if (x.t === 'jackpot' && !x.id.endsWith(':jp')) return false;
  return true;
}

/** RC an item pays (exact, floor). */
export function itemValue(it: PayItem): bigint {
  return (BigInt(it.d) * BigInt(itemBp(it))) / 10_000n;
}

/** Round data obeys the rules: known cost, at most MAX_ITEMS unique well-formed items, total within the cap. */
export function validateRound(meta: unknown): boolean {
  if (!meta || typeof meta !== 'object') return false;
  const m = meta as DozerRoundMeta;
  if (m.v !== 1 || typeof m.dropId !== 'string' || m.dropId.length < 8 || typeof m.cost !== 'string' || !DENOMS.has(m.cost)) return false;
  if (!Array.isArray(m.items) || m.items.length > MAX_ITEMS_PER_ROUND) return false;
  const seen = new Set<string>();
  let total = 0n;
  for (const it of m.items) {
    if (!validItem(it) || seen.has(it.id)) return false;
    seen.add(it.id);
    total += itemValue(it);
  }
  return total <= BigInt(m.cost) * BigInt(MAX_RETURN_MULTIPLE);
}

/** Exact stake of a round. */
export function stakeOfRound(meta: unknown): bigint {
  const m = meta as DozerRoundMeta;
  if (!m || typeof m.cost !== 'string' || !DENOMS.has(m.cost)) throw new Error('bad round');
  return BigInt(m.cost);
}

/** Exact payout of a round: the sum of its items. Throws on data that breaks the rules (the wallet then refunds). */
export function resolveRound(meta: unknown): bigint {
  if (!validateRound(meta)) throw new Error('bad round');
  let total = 0n;
  for (const it of (meta as DozerRoundMeta).items) total += itemValue(it);
  return total;
}
