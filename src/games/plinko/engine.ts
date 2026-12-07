/**
 * Royale Plinko round engine. Pure and portable: imports only tables.ts and rng.ts.
 *
 * A round is decided in full when it is created (before any reservation or animation): the path of fair bits, the
 * bucket, the multiplier and the exact payout. The outcome never depends on balance, bet size, history or stats:
 * createRound reads only fresh random bytes; stake, rows and risk only choose which table row the bucket is priced at.
 *
 * Round data stored with a reservation (`meta`) is enough to recompute the payout anywhere (settlement check and
 * recovery after a reload): resolveRound(meta).
 */
import { isRisk, isRows, multiplierBp, payoutFor, type PlinkoRisk, type PlinkoRows } from './tables';
import { bucketOfPath, isPath, randomPath, type ByteSource } from './rng';

export const PLINKO_META_VERSION = 1;

export interface PlinkoRoundMeta {
  v: 1;
  rows: PlinkoRows;
  risk: PlinkoRisk;
  /** '0' = left, '1' = right, one per row, top to bottom */
  path: string;
  /** exact stake, canonical decimal string */
  stake: string;
}

export interface PlinkoRound {
  roundId: string;
  meta: PlinkoRoundMeta;
  stake: bigint;
  bucket: number;
  multiplierBp: number;
  payout: bigint;
}

const CANON = /^(0|[1-9]\d{0,40})$/;

export function createRound(opts: {
  stake: bigint;
  rows: PlinkoRows;
  risk: PlinkoRisk;
  source?: ByteSource;
  uuid?: () => string;
}): PlinkoRound {
  const { stake, rows, risk } = opts;
  if (typeof stake !== 'bigint' || stake <= 0n) throw new RangeError('stake must be a positive bigint');
  if (!isRows(rows) || !isRisk(risk)) throw new RangeError('bad rows or risk');
  const path = randomPath(rows, opts.source);
  const meta: PlinkoRoundMeta = { v: 1, rows, risk, path, stake: stake.toString() };
  const bucket = bucketOfPath(path);
  const bp = multiplierBp(risk, rows, bucket);
  const uuid = opts.uuid ?? (() => crypto.randomUUID());
  return { roundId: `plk-${uuid()}`, meta, stake, bucket, multiplierBp: bp, payout: payoutFor(stake, bp) };
}

/** Throws unless meta is a well-formed Plinko round. */
export function readMeta(meta: unknown): PlinkoRoundMeta {
  const m = meta as PlinkoRoundMeta;
  if (!m || typeof m !== 'object' || m.v !== 1) throw new TypeError('not a Plinko round');
  if (!isRows(m.rows) || !isRisk(m.risk)) throw new TypeError('bad rows or risk');
  if (!isPath(m.path, m.rows)) throw new TypeError('bad path');
  if (typeof m.stake !== 'string' || !CANON.test(m.stake) || m.stake === '0') throw new TypeError('bad stake');
  return m;
}

export const validateRound = (meta: unknown): boolean => {
  try {
    readMeta(meta);
    return true;
  } catch {
    return false;
  }
};

export const stakeOfRound = (meta: unknown): bigint => BigInt(readMeta(meta).stake);

/** Exact payout of a stored round (the wallet's settlement check and reload recovery). */
export function resolveRound(meta: unknown): bigint {
  const m = readMeta(meta);
  return payoutFor(BigInt(m.stake), multiplierBp(m.risk, m.rows, bucketOfPath(m.path)));
}

/** Everything about a stored round, for display after recovery. */
export function describeRound(meta: unknown) {
  const m = readMeta(meta);
  const bucket = bucketOfPath(m.path);
  const bp = multiplierBp(m.risk, m.rows, bucket);
  return { ...m, bucket, multiplierBp: bp, payout: payoutFor(BigInt(m.stake), bp) };
}
