/**
 * Board geometry and the deterministic ball path. Pure and portable (no DOM, no imports beyond rng.ts).
 *
 * Board units: horizontal peg spacing = 1. Origin x = 0 is the board's centre line, y = 0 is the first peg row.
 * Row r (0-based) has r + 3 pegs at x = j - (r + 2) / 2, y = r * ROW_GAP. After r bounces with k of them to the
 * right the ball sits at x = k - r / 2, directly above peg j = k + 1 of row r. The n + 1 buckets sit below the last
 * row at x = b - n / 2 (b = 0..n), between the pegs of the last row. So the ball that bounced right k times lands
 * in bucket k: the path the renderer draws is the outcome, by construction (tested).
 *
 * The animation is a chain of parabolic hops between peg contacts: x moves at constant speed, y follows a short
 * bounce up then gravity down. Only the bounce height varies (seeded by the round id, cosmetic); every hop starts
 * and ends at fixed contact points, so nothing can drift off the decided path.
 */
import { cosmeticRand } from './rng';

export const ROW_GAP = 0.9;
export const PEG_R = 0.09;
export const BALL_R = 0.22;
/** Ball starts this far above the first row. */
export const DROP_H = 1.25;
/** Gap between the last row and the top of the buckets. */
export const BUCKET_GAP = 0.55;
export const BUCKET_H = 0.62;

export interface Pt {
  x: number;
  y: number;
}

export function pegs(rows: number): Pt[][] {
  return Array.from({ length: rows }, (_, r) => Array.from({ length: r + 3 }, (_, j) => ({ x: j - (r + 2) / 2, y: r * ROW_GAP })));
}
export const bucketX = (rows: number, b: number) => b - rows / 2;
export const bucketTop = (rows: number) => (rows - 1) * ROW_GAP + BUCKET_GAP;
/** Extent of the board in units, for scaling: width of the last peg row plus margin, height from drop to buckets. */
export function extent(rows: number) {
  return { minX: -(rows + 1) / 2 - 0.5, maxX: (rows + 1) / 2 + 0.5, minY: -DROP_H - BALL_R, maxY: bucketTop(rows) + BUCKET_H };
}

export interface Hop {
  from: Pt;
  to: Pt;
  /** start time (ms from release) and duration */
  t0: number;
  dur: number;
  /** upward kick in units (0 for the initial drop) */
  kick: number;
  /** row whose peg is hit at the END of this hop, or -1 for the bucket */
  hitRow: number;
  /** peg index hit at the end (for flashes) */
  hitPeg: number;
}

export interface BallPath {
  rows: number;
  bits: string;
  bucket: number;
  hops: Hop[];
  total: number;
}

/** Contact point just above the peg the ball meets in row r, after k rights in r previous rows. */
export function contactPoint(r: number, k: number): Pt {
  return { x: k - r / 2, y: r * ROW_GAP - PEG_R - BALL_R };
}

export function buildPath(bits: string, opts: { hopMs?: number; seed?: string } = {}): BallPath {
  const n = bits.length;
  const hop = opts.hopMs ?? 140;
  const rand = cosmeticRand(opts.seed ?? bits);
  const hops: Hop[] = [];
  let t = 0;
  // initial drop from the release point straight down onto the first peg (x = 0)
  const start: Pt = { x: 0, y: -DROP_H };
  let at = contactPoint(0, 0);
  const d0 = hop * 1.35;
  hops.push({ from: start, to: at, t0: t, dur: d0, kick: 0, hitRow: 0, hitPeg: 1 });
  t += d0;
  let k = 0;
  for (let r = 0; r < n; r++) {
    if (bits[r] === '1') k++;
    const last = r === n - 1;
    const to: Pt = last ? { x: k - n / 2, y: bucketTop(n) + BUCKET_H * 0.42 } : contactPoint(r + 1, k);
    const dur = hop * (last ? 1.2 : 0.92 + rand() * 0.16);
    const kick = 0.16 + rand() * 0.14;
    hops.push({ from: at, to, t0: t, dur, kick, hitRow: last ? -1 : r + 1, hitPeg: last ? k : k + 1 });
    t += dur;
    at = to;
  }
  return { rows: n, bits, bucket: k, hops, total: t };
}

/** Position at time t (ms since release). Past the end it stays in the bucket. */
export function positionAt(p: BallPath, t: number): Pt & { hop: number; done: boolean } {
  if (t >= p.total) {
    const h = p.hops[p.hops.length - 1];
    return { x: h.to.x, y: h.to.y, hop: p.hops.length - 1, done: true };
  }
  let i = 0;
  while (i < p.hops.length - 1 && t >= p.hops[i].t0 + p.hops[i].dur) i++;
  const h = p.hops[i];
  const u = Math.min(1, Math.max(0, (t - h.t0) / h.dur));
  if (h.kick === 0) {
    // free fall from rest
    return { x: h.from.x + (h.to.x - h.from.x) * u, y: h.from.y + (h.to.y - h.from.y) * u * u, hop: i, done: false };
  }
  // horizontal: slight ease-out (the bounce gives a sideways push that air slows a little)
  const xU = 0.35 * (1 - (1 - u) * (1 - u)) + 0.65 * u; // blend of ease-out and linear; xU(0)=0, xU(1)=1
  // vertical: y(u) = y0 - kick*4u(1-u)... as ballistic: y0 + (dy + b) u^2 - b u, with b chosen from the kick
  const dy = h.to.y - h.from.y;
  const b = h.kick * 4;
  const y = h.from.y + (dy + b) * u * u - b * u;
  return { x: h.from.x + (h.to.x - h.from.x) * xU, y, hop: i, done: false };
}
