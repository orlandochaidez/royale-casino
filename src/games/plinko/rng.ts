/**
 * Fair random bits for Royale Plinko. No imports (portable).
 *
 * Each bounce is one independent fair bit: the lowest bit of one byte from crypto.getRandomValues. A uniform byte
 * has a uniform lowest bit, and separate bytes are independent, so there is no modulo bias and no rejection needed.
 * 1 = right, 0 = left. The bucket is the number of rights, so it is Binomial(rows, 1/2).
 */
export type ByteSource = (buf: Uint8Array<ArrayBuffer>) => Uint8Array;

export const cryptoBytes: ByteSource = (buf) => {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (!c || typeof c.getRandomValues !== 'function') throw new Error('crypto.getRandomValues is not available');
  c.getRandomValues(buf);
  return buf;
};

/** `n` fair bits as a string of '0' (left) and '1' (right). */
export function randomPath(n: number, source: ByteSource = cryptoBytes): string {
  if (!Number.isInteger(n) || n <= 0 || n > 64) throw new RangeError('bad path length');
  const b = source(new Uint8Array(n));
  let s = '';
  for (let i = 0; i < n; i++) s += (b[i] & 1) === 1 ? '1' : '0';
  return s;
}

/** Bucket index for a path: the count of right bounces. */
export function bucketOfPath(path: string): number {
  let k = 0;
  for (let i = 0; i < path.length; i++) if (path.charCodeAt(i) === 49) k++;
  return k;
}

export const isPath = (p: unknown, rows: number): p is string => typeof p === 'string' && p.length === rows && /^[01]+$/.test(p);

/** Small deterministic PRNG for cosmetic variation only (bounce heights); never used for outcomes. */
export function cosmeticRand(seed: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0;
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
