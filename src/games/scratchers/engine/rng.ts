/** Random sources for ticket generation. Live tickets use the browser's crypto RNG; tests and simulations use a seeded one. */
export interface Rng {
  /** Uniform integer in [0, n), n <= 2^32. */
  int(n: number): number;
}

/** crypto.getRandomValues with rejection sampling (no modulo bias). Buffered for speed. */
export class CryptoRng implements Rng {
  private buf = new Uint32Array(256);
  private i = 256;
  private next(): number {
    if (this.i >= this.buf.length) {
      crypto.getRandomValues(this.buf);
      this.i = 0;
    }
    return this.buf[this.i++];
  }
  int(n: number): number {
    if (!(n >= 1 && n <= 2 ** 32 && Number.isInteger(n))) throw new RangeError('bad range');
    if (n === 1) return 0;
    const lim = 2 ** 32 - (2 ** 32 % n);
    for (;;) {
      const v = this.next();
      if (v < lim) return v % n;
    }
  }
}

/** Deterministic xoshiro128** (tests and large simulations only). */
export class SeededRng implements Rng {
  private s: Uint32Array;
  constructor(seed: number) {
    this.s = new Uint32Array(4);
    let z = seed >>> 0 || 0x9e3779b9;
    for (let k = 0; k < 4; k++) {
      z = (z + 0x9e3779b9) >>> 0;
      let t = z;
      t = Math.imul(t ^ (t >>> 16), 0x85ebca6b) >>> 0;
      t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35) >>> 0;
      this.s[k] = (t ^ (t >>> 16)) >>> 0;
    }
  }
  private next(): number {
    const s = this.s;
    const r = Math.imul(((Math.imul(s[1], 5) << 7) | (Math.imul(s[1], 5) >>> 25)) >>> 0, 9) >>> 0;
    const t = (s[1] << 9) >>> 0;
    s[2] ^= s[0];
    s[3] ^= s[1];
    s[1] ^= s[2];
    s[0] ^= s[3];
    s[2] ^= t;
    s[3] = ((s[3] << 11) | (s[3] >>> 21)) >>> 0;
    return r;
  }
  int(n: number): number {
    if (n === 1) return 0;
    const lim = 2 ** 32 - (2 ** 32 % n);
    for (;;) {
      const v = this.next();
      if (v < lim) return v % n;
    }
  }
}

export function shuffle<T>(rng: Rng, a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    const t = a[i];
    a[i] = a[j];
    a[j] = t;
  }
  return a;
}

export const pick = <T>(rng: Rng, a: readonly T[]): T => a[rng.int(a.length)];

/** Weighted pick from [value, weight] pairs (integer weights). */
export function pickWeighted<T>(rng: Rng, pairs: readonly [T, number][]): T {
  let tot = 0;
  for (const [, w] of pairs) tot += w;
  let r = rng.int(tot);
  for (const [v, w] of pairs) {
    if (r < w) return v;
    r -= w;
  }
  return pairs[pairs.length - 1][0];
}
