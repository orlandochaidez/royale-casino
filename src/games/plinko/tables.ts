/**
 * Royale Plinko multiplier tables. Original numbers (designed by scripts/plinko-design.py, not copied from any
 * other game): one symmetric table per (risk, rows), 15 in all. Virtual credits only. No monetary value.
 *
 * Multipliers are exact integers in BASIS POINTS (1x = 10,000 bp), so 0.75x is 7,500 and 1000x is 10,000,000.
 * Payout rule (exact BigInt): payout = floor(stake * bp / 10,000). Floor is the only rounding, and it can only
 * favour the house by under one coin per ball.
 *
 * Probability of bucket k with n rows is C(n, k) / 2^n (k = number of "right" bounces). Expected return of a
 * config is sum_k C(n,k) * bp_k / (10,000 * 2^n); every table is designed to 97.9%..98.1% (see docs/ROYALE_PLINKO.md).
 * No imports: this file can be lifted into a standalone Plinko repo as is.
 */
export const RISKS = ['low', 'medium', 'high'] as const;
export type PlinkoRisk = (typeof RISKS)[number];
export const ROWS = [8, 10, 12, 14, 16] as const;
export type PlinkoRows = (typeof ROWS)[number];
export const BP_ONE = 10_000n;

export const TABLES: Readonly<Record<PlinkoRisk, Readonly<Record<PlinkoRows, readonly number[]>>>> = {
  low: {
    8: [56000, 20700, 11100, 8200, 7500, 8200, 11100, 20700, 56000],
    10: [88000, 32100, 15800, 10100, 8100, 7800, 8100, 10100, 15800, 32100, 88000],
    12: [110000, 43500, 21600, 13200, 9700, 8300, 8100, 8300, 9700, 13200, 21600, 43500, 110000],
    14: [160000, 64000, 30700, 17700, 12000, 9400, 8400, 8100, 8400, 9400, 12000, 17700, 30700, 64000, 160000],
    16: [200000, 84000, 40900, 23300, 15200, 11200, 9300, 8500, 8300, 8500, 9300, 11200, 15200, 23300, 40900, 84000, 200000],
  },
  medium: {
    8: [140000, 35600, 12300, 5900, 4400, 5900, 12300, 35600, 140000],
    10: [250000, 69000, 23500, 10200, 5800, 4600, 5800, 10200, 23500, 69000, 250000],
    12: [380000, 116000, 41800, 17900, 9300, 6000, 4900, 6000, 9300, 17900, 41800, 116000, 380000],
    14: [640000, 200000, 74000, 31000, 15100, 8600, 5900, 5100, 5900, 8600, 15100, 31000, 74000, 200000, 640000],
    16: [1250000, 390000, 140000, 56000, 25500, 13300, 8000, 5700, 4900, 5700, 8000, 13300, 25500, 56000, 140000, 390000, 1250000],
  },
  high: {
    8: [330000, 41800, 9500, 3900, 3000, 3900, 9500, 41800, 330000],
    10: [850000, 111000, 22700, 7300, 3700, 3000, 3700, 7300, 22700, 111000, 850000],
    12: [1900000, 270000, 55000, 15900, 6600, 3900, 3100, 3900, 6600, 15900, 55000, 270000, 1900000],
    14: [4440000, 660000, 131000, 35000, 12500, 6000, 3900, 3300, 3900, 6000, 12500, 35000, 131000, 660000, 4440000],
    16: [10000000, 1550000, 310000, 78000, 25400, 10600, 5700, 3900, 3500, 3900, 5700, 10600, 25400, 78000, 310000, 1550000, 10000000],
  },};

export const isRisk = (v: unknown): v is PlinkoRisk => typeof v === 'string' && (RISKS as readonly string[]).includes(v);
export const isRows = (v: unknown): v is PlinkoRows => typeof v === 'number' && (ROWS as readonly number[]).includes(v);

export function tableFor(risk: PlinkoRisk, rows: PlinkoRows): readonly number[] {
  const t = TABLES[risk]?.[rows];
  if (!t) throw new RangeError(`no Plinko table for ${risk}/${rows}`);
  return t;
}

/** Multiplier of one bucket, in basis points. */
export function multiplierBp(risk: PlinkoRisk, rows: PlinkoRows, bucket: number): number {
  const t = tableFor(risk, rows);
  if (!Number.isInteger(bucket) || bucket < 0 || bucket > rows) throw new RangeError(`bucket ${bucket} out of range for ${rows} rows`);
  return t[bucket];
}

/** Exact payout: floor(stake * bp / 10,000). */
export function payoutFor(stake: bigint, bp: number | bigint): bigint {
  if (stake < 0n) throw new RangeError('negative stake');
  const b = BigInt(bp);
  if (b < 0n) throw new RangeError('negative multiplier');
  return (stake * b) / BP_ONE;
}

/** Highest multiplier anywhere (bp). */
export const MAX_MULTIPLIER_BP = Math.max(...RISKS.flatMap((r) => ROWS.flatMap((n) => [...TABLES[r][n]])));

/** C(n, k) exactly. */
export function binom(n: number, k: number): bigint {
  if (k < 0 || k > n) return 0n;
  let r = 1n;
  for (let i = 1; i <= k; i++) r = (r * BigInt(n - k + i)) / BigInt(i);
  return r;
}

/** Bucket probabilities as exact fractions (numerator over 2^rows) and as numbers. */
export function bucketProbabilities(rows: PlinkoRows): { num: bigint; den: bigint; p: number }[] {
  const den = 1n << BigInt(rows);
  return Array.from({ length: rows + 1 }, (_, k) => {
    const num = binom(rows, k);
    return { num, den, p: Number(num) / Number(den) };
  });
}

/** Exact expected return of a config: numerator / denominator (bp-weighted), plus a number in percent. */
export function rtp(risk: PlinkoRisk, rows: PlinkoRows): { num: bigint; den: bigint; percent: number } {
  const t = tableFor(risk, rows);
  let num = 0n;
  for (let k = 0; k <= rows; k++) num += binom(rows, k) * BigInt(t[k]);
  const den = BP_ONE << BigInt(rows);
  // percent with 6 decimals, computed exactly then converted
  const percent = Number((num * 100_000_000n) / den) / 1_000_000;
  return { num, den, percent };
}

/** "0.75×", "1000×" from basis points (no trailing zeros). */
export function formatMultiplier(bp: number, suffix = '×'): string {
  const whole = Math.floor(bp / 10_000);
  const frac = bp % 10_000;
  const f = frac ? '.' + String(frac).padStart(4, '0').replace(/0+$/, '') : '';
  return `${whole}${f}${suffix}`;
}
