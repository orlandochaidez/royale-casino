/**
 * Royale Plinko: fairness, tables, exact payouts, shared-wallet settlement, recovery, auto mode, multi-ball, and the
 * renderer's path -> bucket mapping. Virtual credits only. No monetary value. Not real gambling.
 */
import { describe, it, expect } from 'vitest';
import { Wallet, type KV, type LockLike } from '../src/wallet/Wallet';
import { LocalMutex } from '../src/wallet/locks';
import { walletPolicies, resolvers as hubResolvers, BET_CONFIG, GAMES } from '../src/games/registry';
import { randomPath, bucketOfPath, cryptoBytes, isPath } from '../src/games/plinko/rng';
import { createRound, resolveRound, stakeOfRound, validateRound, describeRound } from '../src/games/plinko/engine';
import { TABLES, RISKS, ROWS, rtp, payoutFor, multiplierBp, bucketProbabilities, binom, MAX_MULTIPLIER_BP, formatMultiplier, type PlinkoRisk, type PlinkoRows } from '../src/games/plinko/tables';
import { buildPath, positionAt, pegs, bucketX, contactPoint, bucketTop } from '../src/games/plinko/path';
import { AutoRun } from '../src/games/plinko/auto';
import { ReserveQueue, settleWithRetry, type PlinkoBank } from '../src/games/plinko/bank';
import { PlinkoStats } from '../src/games/plinko/stats';
import { parseAmount, compact } from '../src/games/plinko/format';
import { bucketLabel } from '../src/games/plinko/renderer';

class MemKV implements KV {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}
class SlowLock implements LockLike {
  constructor(private m: LocalMutex) {}
  run<T>(fn: () => Promise<T> | T) {
    return this.m.run(async () => {
      await new Promise((r) => setTimeout(r, 1));
      return fn();
    });
  }
}
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const GAME = 'royale-plinko';
function hubWallet(kv: KV, opts: Partial<ConstructorParameters<typeof Wallet>[0]> = {}) {
  return new Wallet({ storage: kv, lock: new LocalMutex(), tabId: `tab-${++n}`, policies: walletPolicies(), uuid, ...opts });
}
/** A PlinkoBank over a real hub wallet (what PlinkoNative builds). */
function bankOf(w: Wallet): PlinkoBank {
  return {
    get balance() {
      return w.balance;
    },
    async reserve(r) {
      const x = await w.reserve(GAME, r);
      return x.ok ? { ok: true } : { ok: false, reason: x.reason };
    },
    async settle(id, p) {
      const x = await w.settle(GAME, id, p);
      return x.ok ? { ok: true, already: x.already } : { ok: false, reason: x.reason, retryable: x.reason === 'storage' || x.reason === 'lock-timeout' };
    },
    canRefill: () => w.canRefill(),
    refill: () => w.refill(),
    subscribe: (f) => w.subscribe(f),
  };
}
/** A round with a chosen path (to test wins and losses deterministically). */
function forced(stake: bigint, rows: PlinkoRows, risk: PlinkoRisk, path: string) {
  let i = 0;
  const bytes = [...path].map((c) => (c === '1' ? 0x81 : 0x80)); // only the lowest bit matters
  return createRound({ stake, rows, risk, source: (b) => (b.set(bytes.slice(i, (i += b.length))), b), uuid });
}

/** Upper quantile of chi-square (Wilson-Hilferty), for a one-sided test at significance alpha. */
function chi2Crit(df: number, z: number) {
  const a = 2 / (9 * df);
  return df * (1 - a + z * Math.sqrt(a)) ** 3;
}
const Z_1E5 = 4.265; // one-sided z for alpha = 1e-5

describe('fair random bits', () => {
  it('uses the lowest bit of each byte, so a uniform byte stream gives exactly half rights (no modulo bias)', () => {
    let k = 0;
    const all = (b: Uint8Array) => {
      for (let i = 0; i < b.length; i++) b[i] = (k++ % 256) as number;
      return b;
    };
    let ones = 0;
    for (let i = 0; i < 256; i++) ones += bucketOfPath(randomPath(16, all));
    expect(ones).toBe(256 * 8);
  });
  it('crypto.getRandomValues bits: 2,000,000 bits are 50/50 overall, per row position, and uncorrelated with the next row', () => {
    const N = 125_000;
    const rows = 16;
    const perPos = Array(rows).fill(0);
    let ones = 0;
    let same = 0;
    for (let i = 0; i < N; i++) {
      const p = randomPath(rows);
      for (let j = 0; j < rows; j++) {
        const b = p.charCodeAt(j) === 49 ? 1 : 0;
        perPos[j] += b;
        ones += b;
        if (j && p[j] === p[j - 1]) same++;
      }
    }
    const total = N * rows;
    const sd = Math.sqrt(total * 0.25);
    expect(Math.abs(ones - total / 2)).toBeLessThan(5 * sd);
    for (const c of perPos) expect(Math.abs(c - N / 2)).toBeLessThan(5 * Math.sqrt(N * 0.25));
    const pairs = N * (rows - 1);
    expect(Math.abs(same - pairs / 2)).toBeLessThan(5 * Math.sqrt(pairs * 0.25));
  });
  it('the real source is crypto.getRandomValues', () => {
    const b = cryptoBytes(new Uint8Array(32));
    expect(b.length).toBe(32);
    expect(isPath(randomPath(12), 12)).toBe(true);
  });
});

describe('bucket distribution matches Binomial(rows, 1/2) for every config (100,000 drops each)', () => {
  const results: Record<string, unknown>[] = [];
  for (const risk of RISKS)
    for (const rows of ROWS)
      it(`${risk} / ${rows} rows`, async () => {
        const N = 100_000;
        const counts = Array(rows + 1).fill(0);
        let wagered = 0n;
        let returned = 0n;
        const stake = 1_000_000n;
        for (let i = 0; i < N; i++) {
          const r = createRound({ stake, rows, risk, uuid: () => 'x' });
          counts[r.bucket]++;
          wagered += stake;
          returned += r.payout;
          // the outcome is fully stored in the round data: the hub's resolver gives the same payout
          if (i < 2000) expect(resolveRound(r.meta)).toBe(r.payout);
        }
        // chi-square with tail buckets merged until each expected count is at least 5
        const pr = bucketProbabilities(rows).map((x) => x.p);
        const exp = pr.map((p) => p * N);
        const cells: { o: number; e: number }[] = [];
        let lo = 0,
          hi = rows,
          oL = 0,
          eL = 0,
          oR = 0,
          eR = 0;
        while (eL < 5) (oL += counts[lo]), (eL += exp[lo]), lo++;
        while (eR < 5) (oR += counts[hi]), (eR += exp[hi]), hi--;
        cells.push({ o: oL, e: eL }, { o: oR, e: eR });
        for (let k = lo; k <= hi; k++) cells.push({ o: counts[k], e: exp[k] });
        const chi2 = cells.reduce((s, c) => s + (c.o - c.e) ** 2 / c.e, 0);
        const df = cells.length - 1;
        const crit = chi2Crit(df, Z_1E5);
        const simRtp = Number((returned * 1_000_000n) / wagered) / 10_000;
        results.push({ risk, rows, drops: N, chi2: +chi2.toFixed(2), df, critical_1e5: +crit.toFixed(2), simulatedRTP: simRtp, exactRTP: rtp(risk, rows).percent, counts });
        expect(chi2).toBeLessThan(crit);
        expect(counts.reduce((a, b) => a + b, 0)).toBe(N);
        // simulated return within a generous band around the exact one (high/16 has a fat tail)
        expect(Math.abs(simRtp - rtp(risk, rows).percent)).toBeLessThan(risk === 'high' ? 25 : risk === 'medium' ? 8 : 3);
        if (results.length === RISKS.length * ROWS.length) {
          try {
            const fs: any = await import(/* @vite-ignore */ ('node:' + 'fs') as string);
            fs.mkdirSync('shots/plinko', { recursive: true });
            fs.writeFileSync('shots/plinko/sim-results.json', JSON.stringify(results, null, 1));
          } catch {
            /* informational only */
          }
        }
      });
});

describe('multiplier tables', () => {
  it('15 configs, each symmetric, rows + 1 positive integer basis-point entries', () => {
    expect(RISKS.length * ROWS.length).toBe(15);
    for (const risk of RISKS)
      for (const rows of ROWS) {
        const t = TABLES[risk][rows];
        expect(t.length).toBe(rows + 1);
        expect([...t]).toEqual([...t].reverse());
        for (const v of t) expect(Number.isSafeInteger(v) && v > 0).toBe(true);
        // edges pay the most, the centre the least
        expect(Math.max(...t)).toBe(t[0]);
        expect(Math.min(...t)).toBe(t[rows / 2]);
      }
  });
  it('exact expected return of every config is between 97.5% and 98.5% (designed to ~98%)', () => {
    const table: string[] = [];
    for (const risk of RISKS)
      for (const rows of ROWS) {
        const r = rtp(risk, rows);
        // exact rational check: 0.975 <= num/den <= 0.985
        expect(r.num * 1000n >= r.den * 975n && r.num * 1000n <= r.den * 985n).toBe(true);
        table.push(`${risk}/${rows}: ${r.percent.toFixed(4)}%`);
      }
    expect(table.length).toBe(15);
  });
  it('higher risk means bigger edges and smaller centre', () => {
    for (const rows of ROWS) {
      expect(TABLES.high[rows][0]).toBeGreaterThan(TABLES.medium[rows][0]);
      expect(TABLES.medium[rows][0]).toBeGreaterThan(TABLES.low[rows][0]);
      expect(TABLES.high[rows][rows / 2]).toBeLessThan(TABLES.low[rows][rows / 2]);
    }
  });
  it('probabilities are exact C(n,k)/2^n and sum to 1', () => {
    for (const rows of ROWS) {
      const p = bucketProbabilities(rows);
      expect(p.reduce((s, x) => s + x.num, 0n)).toBe(1n << BigInt(rows));
    }
    expect(binom(16, 8)).toBe(12870n);
  });
  it('wallet cap covers the largest multiplier (1000x)', () => {
    expect(MAX_MULTIPLIER_BP).toBe(10_000_000);
    expect(BET_CONFIG['royale-plinko'].maxReturnMultiple).toBe(1000);
    expect(walletPolicies()[GAME].maxReturnMultiple).toBe(1000);
  });
});

describe('exact BigInt payouts', () => {
  it('floor(stake * bp / 10000), exact at any size', () => {
    expect(payoutFor(10_001n, 7_500)).toBe(7_500n); // 7,500.75 -> 7,500 (floor)
    expect(payoutFor(100_000_000n, 10_000_000)).toBe(100_000_000_000n); // 100M x 1000 = 100B
    expect(payoutFor(5_000_000_000n, 10_000_000)).toBe(5_000_000_000_000n);
    const huge = 123_456_789_012_345_678_901_234_567n;
    expect(payoutFor(huge, 3_100)).toBe((huge * 3_100n) / 10_000n);
    expect(payoutFor(huge, 10_000_000)).toBe(huge * 1000n);
  });
  it('the stored round recomputes to the same payout; edge paths hit the edge multipliers', () => {
    const r = forced(100_000_000n, 16, 'high', '1111111111111111');
    expect(r.bucket).toBe(16);
    expect(r.multiplierBp).toBe(10_000_000);
    expect(r.payout).toBe(100_000_000_000n);
    expect(resolveRound(r.meta)).toBe(r.payout);
    expect(stakeOfRound(r.meta)).toBe(100_000_000n);
    const l = forced(100_000_000n, 16, 'high', '0000000011111111');
    expect(l.bucket).toBe(8);
    expect(l.payout).toBe((100_000_000n * BigInt(TABLES.high[16][8])) / 10_000n);
  });
  it('round data that is malformed or inconsistent is rejected', () => {
    const r = forced(1_000_000n, 8, 'low', '10101010');
    for (const bad of [
      { ...r.meta, path: '1010101' },
      { ...r.meta, path: '10101012' },
      { ...r.meta, rows: 9 },
      { ...r.meta, risk: 'extreme' },
      { ...r.meta, stake: '1e6' },
      { ...r.meta, stake: '0' },
      { ...r.meta, v: 2 },
      null,
    ]) {
      expect(validateRound(bad)).toBe(false);
      expect(() => resolveRound(bad)).toThrow();
    }
    expect(describeRound(r.meta).bucket).toBe(4);
  });
  it('the outcome does not depend on the stake (same random bytes -> same bucket at any stake, rows, risk)', () => {
    const bytes = cryptoBytes(new Uint8Array(16));
    const src = (b: Uint8Array) => (b.set(bytes.slice(0, b.length)), b);
    const a = createRound({ stake: 10_000n, rows: 16, risk: 'low', source: src, uuid });
    const b = createRound({ stake: 100_000_000n, rows: 16, risk: 'high', source: src, uuid });
    expect(a.meta.path).toBe(b.meta.path);
    expect(a.bucket).toBe(b.bucket);
  });
});

describe('shared wallet: reserve, settle, duplicates, recovery', () => {
  it('a winning drop: stake reserved first (balance drops), then the exact payout once', async () => {
    const w = hubWallet(new MemKV());
    const start = w.balance;
    expect(start).toBe(5_000_000_000n);
    const r = forced(10_000_000n, 8, 'medium', '11111111'); // 14x
    expect((await w.reserve(GAME, { roundId: r.roundId, stake: r.stake, meta: r.meta })).ok).toBe(true);
    expect(w.balance).toBe(start - 10_000_000n);
    expect(w.pendingRounds().map((p) => p.roundId)).toEqual([r.roundId]);
    const s = await w.settle(GAME, r.roundId, r.payout);
    expect(s).toMatchObject({ ok: true, already: false });
    expect(w.balance).toBe(start - 10_000_000n + 140_000_000n);
    // second settle (double click, late callback, recovery race): pays nothing
    expect(await w.settle(GAME, r.roundId, r.payout)).toMatchObject({ ok: true, already: true });
    expect(w.balance).toBe(start + 130_000_000n);
    expect(w.verify()).toEqual([]);
  });
  it('a losing drop returns less than the stake', async () => {
    const w = hubWallet(new MemKV());
    const r = forced(1_000_000n, 12, 'high', '000000111111'); // centre
    await w.reserve(GAME, { roundId: r.roundId, stake: r.stake, meta: r.meta });
    await w.settle(GAME, r.roundId, r.payout);
    expect(r.payout).toBeLessThan(r.stake);
    expect(w.balance).toBe(5_000_000_000n - 1_000_000n + r.payout);
  });
  it('the wallet refuses a payout that differs from the stored path, a stake that differs from the round data, and out-of-limit stakes', async () => {
    const w = hubWallet(new MemKV());
    const r = forced(1_000_000n, 10, 'low', '0101010101');
    expect(await w.reserve(GAME, { roundId: r.roundId, stake: 2_000_000n, meta: r.meta })).toEqual({ ok: false, reason: 'bad-round' });
    expect(await w.reserve(GAME, { roundId: r.roundId, stake: r.stake, meta: { ...r.meta, path: 'xx' } })).toEqual({ ok: false, reason: 'bad-round' });
    const small = forced(9_999n, 8, 'low', '00001111');
    expect(await w.reserve(GAME, { roundId: small.roundId, stake: small.stake, meta: small.meta })).toEqual({ ok: false, reason: 'limit' });
    const big = forced(100_000_001n, 8, 'low', '00001111');
    expect(await w.reserve(GAME, { roundId: big.roundId, stake: big.stake, meta: big.meta })).toEqual({ ok: false, reason: 'limit' });
    expect((await w.reserve(GAME, { roundId: r.roundId, stake: r.stake, meta: r.meta })).ok).toBe(true);
    expect(await w.settle(GAME, r.roundId, r.payout + 1n)).toEqual({ ok: false, reason: 'bad-payout' });
    expect((await w.settle(GAME, r.roundId, r.payout)).ok).toBe(true);
    // the same round id can never be reserved again
    expect(await w.reserve(GAME, { roundId: r.roundId, stake: r.stake, meta: r.meta })).toEqual({ ok: false, reason: 'duplicate-round' });
  });
  it('insufficient credits: refused, nothing charged', async () => {
    const w = hubWallet(new MemKV(), { startingBalance: 50_000n });
    const r = forced(100_000n, 8, 'low', '00001111');
    expect(await w.reserve(GAME, { roundId: r.roundId, stake: r.stake, meta: r.meta })).toEqual({ ok: false, reason: 'insufficient' });
    expect(w.balance).toBe(50_000n);
    expect(w.pendingRounds()).toEqual([]);
  });
  it('refresh mid-drop: the next load settles the pending round with its predetermined payout, exactly once', async () => {
    const kv = new MemKV();
    const old = hubWallet(kv, { tabId: 'old-tab' });
    const r = forced(50_000_000n, 14, 'medium', '11111111111110'); // 21x? (bucket 13)
    await old.reserve(GAME, { roundId: r.roundId, stake: r.stake, meta: r.meta });
    const afterBet = old.balance;
    // the page reloads: a new tab with the same storage; the old tab is gone
    const fresh = hubWallet(kv, { tabId: 'new-tab', isTabAlive: async () => false });
    const rec = await fresh.recover(hubResolvers());
    expect(rec).toEqual([{ roundId: r.roundId, payout: r.payout }]);
    expect(fresh.balance).toBe(afterBet + r.payout);
    // a second recovery, another tab, and the old page's late settle all pay nothing more
    expect(await fresh.recover(hubResolvers())).toEqual([]);
    const third = hubWallet(kv, { tabId: 'third', isTabAlive: async () => false });
    expect(await third.recover(hubResolvers())).toEqual([]);
    expect(await old.settle(GAME, r.roundId, r.payout)).toMatchObject({ ok: true, already: true });
    third.refresh();
    expect(third.balance).toBe(afterBet + r.payout);
    expect(third.verify()).toEqual([]);
  });
  it('recovery leaves a live tab’s balls alone, but leaving the game settles its own in-flight rounds', async () => {
    const kv = new MemKV();
    const live = hubWallet(kv, { tabId: 'live' });
    const r = forced(1_000_000n, 8, 'low', '11110000');
    await live.reserve(GAME, { roundId: r.roundId, stake: r.stake, meta: r.meta });
    const other = hubWallet(kv, { tabId: 'other', isTabAlive: async () => true });
    expect(await other.recover(hubResolvers())).toEqual([]);
    expect(await live.recover(hubResolvers(), { gameId: GAME })).toEqual([{ roundId: r.roundId, payout: r.payout }]);
  });
});

describe('multi-ball concurrency', () => {
  it('10 balls at once: 10 independent reservations, each settled exactly once even when settled twice concurrently', async () => {
    const kv = new MemKV();
    const lock = new SlowLock(new LocalMutex());
    const a = hubWallet(kv, { lock, tabId: 'a' });
    const b = hubWallet(kv, { lock, tabId: 'b' });
    const start = a.balance;
    const rounds = Array.from({ length: 10 }, () => createRound({ stake: 25_000_000n, rows: 16, risk: 'high', uuid }));
    const q = new ReserveQueue();
    const res = await Promise.all(rounds.map((r) => q.run(() => a.reserve(GAME, { roundId: r.roundId, stake: r.stake, meta: r.meta }))));
    expect(res.every((x) => x.ok)).toBe(true);
    expect(new Set(a.pendingRounds().map((p) => p.roundId)).size).toBe(10);
    expect(a.balance).toBe(start - 250_000_000n);
    // every ball lands and is settled from two places at once (this tab + another tab's recovery race)
    const settles = await Promise.all(rounds.flatMap((r) => [a.settle(GAME, r.roundId, r.payout), b.settle(GAME, r.roundId, r.payout)]));
    expect(settles.every((s) => s.ok)).toBe(true);
    expect(settles.filter((s) => s.ok && !s.already).length).toBe(10);
    a.refresh();
    const paid = rounds.reduce((s, r) => s + r.payout, 0n);
    expect(a.balance).toBe(start - 250_000_000n + paid);
    expect(a.pendingRounds()).toEqual([]);
    expect(a.verify()).toEqual([]);
    const bets = a.entries().filter((e) => e.type === 'bet' && e.gameId === GAME).length;
    const pays = a.entries().filter((e) => e.type === 'payout' && e.gameId === GAME).length;
    expect([bets, pays]).toEqual([10, 10]);
  });
  it('with a 5B balance and max bets, 1000x payouts stay exact', async () => {
    const w = hubWallet(new MemKV());
    const rs = Array.from({ length: 3 }, () => forced(100_000_000n, 16, 'high', '1111111111111111'));
    for (const r of rs) expect((await w.reserve(GAME, { roundId: r.roundId, stake: r.stake, meta: r.meta })).ok).toBe(true);
    for (const r of rs) await w.settle(GAME, r.roundId, r.payout);
    expect(w.balance).toBe(5_000_000_000n - 300_000_000n + 300_000_000_000n);
    expect(w.verify()).toEqual([]);
  });
});

describe('auto mode', () => {
  it('stops after N rounds', () => {
    const a = new AutoRun({ rounds: 3, stopOnProfit: null, stopOnLoss: null });
    for (let i = 0; i < 3; i++) {
      expect(a.canLaunch(10n)).toBe(true);
      a.onReserved(10n);
    }
    expect(a.canLaunch(10n)).toBe(false);
    expect(a.reason).toBe('rounds');
  });
  it('stops on profit once the settled net reaches the target', () => {
    const a = new AutoRun({ rounds: 0, stopOnProfit: 100n, stopOnLoss: null });
    a.onReserved(10n);
    a.onSettled(10n, 50n);
    expect(a.canLaunch(10n)).toBe(true);
    a.onReserved(10n);
    a.onSettled(10n, 80n); // net 110
    expect(a.running).toBe(false);
    expect(a.reason).toBe('profit');
  });
  it('stop on loss counts balls in flight as lost, so the limit is never overshot', () => {
    const a = new AutoRun({ rounds: 0, stopOnProfit: null, stopOnLoss: 25n });
    expect(a.canLaunch(10n)).toBe(true);
    a.onReserved(10n);
    expect(a.canLaunch(10n)).toBe(true);
    a.onReserved(10n);
    expect(a.canLaunch(10n)).toBe(false); // 3 x 10 in flight could lose 30 > 25
    expect(a.reason).toBe('loss');
  });
  it('Stop halts new drops at once; a driver loop over the real wallet never reserves after Stop or twice per ball', async () => {
    const kv = new MemKV();
    const w = hubWallet(kv, { lock: new SlowLock(new LocalMutex()) });
    const bank = bankOf(w);
    const run = new AutoRun({ rounds: 0, stopOnProfit: null, stopOnLoss: null });
    const q = new ReserveQueue();
    const ids = new Set<string>();
    let reservesAfterStop = 0;
    let stopped = false;
    const inflight: Promise<unknown>[] = [];
    const loop = (async () => {
      while (run.canLaunch(10_000n)) {
        const r = createRound({ stake: 10_000n, rows: 8, risk: 'low', uuid });
        const res = await q.run(() => bank.reserve({ roundId: r.roundId, stake: r.stake, meta: r.meta }));
        if (stopped) reservesAfterStop++;
        if (!res.ok) break;
        expect(ids.has(r.roundId)).toBe(false);
        ids.add(r.roundId);
        run.onReserved(r.stake);
        inflight.push(settleWithRetry(bank, r.roundId, r.payout).then(() => run.onSettled(r.stake, r.payout)));
        await new Promise((x) => setTimeout(x, 2));
      }
    })();
    await new Promise((x) => setTimeout(x, 60));
    run.stop('user');
    stopped = true;
    await loop;
    await Promise.all(inflight);
    expect(run.reason).toBe('user');
    expect(reservesAfterStop).toBeLessThanOrEqual(1); // at most the one reservation already in progress when Stop was pressed
    expect(run.done).toBe(true);
    const bets = w.entries().filter((e) => e.type === 'bet').length;
    const pays = w.entries().filter((e) => e.type === 'payout').length;
    expect(bets).toBe(ids.size);
    expect(pays).toBe(ids.size);
    expect(w.pendingRounds()).toEqual([]);
    expect(w.verify()).toEqual([]);
  });
});

describe('the drawn path lands in the computed bucket', () => {
  const all = (rows: number) => Array.from({ length: 1 << rows }, (_, i) => i.toString(2).padStart(rows, '0'));
  for (const rows of ROWS)
    it(`${rows} rows: every hop starts where the last ended, every contact is on a peg, the end is the bucket`, () => {
      const P = pegs(rows);
      const paths = rows <= 10 ? all(rows) : Array.from({ length: 2000 }, () => randomPath(rows));
      const bad: string[] = [];
      const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
      paths.forEach((bits, idx) => {
        const p = buildPath(bits, { hopMs: 100, seed: bits });
        const k = bucketOfPath(bits);
        if (p.bucket !== k || p.hops.length !== rows + 1) bad.push(`${bits}: bucket/hops`);
        for (let i = 1; i < p.hops.length; i++) {
          const a = p.hops[i].from, b = p.hops[i - 1].to;
          if (a.x !== b.x || a.y !== b.y || !near(p.hops[i].t0, p.hops[i - 1].t0 + p.hops[i - 1].dur)) bad.push(`${bits}: hop ${i} discontinuous`);
        }
        let rights = 0;
        for (let r = 0; r < rows; r++) {
          const c = p.hops[r].to;
          const peg = P[r][p.hops[r].hitPeg];
          const cp = contactPoint(r, rights);
          if (!peg || !near(c.x, peg.x) || c.x !== cp.x || c.y !== cp.y || p.hops[r].hitRow !== r) bad.push(`${bits}: row ${r} contact off its peg`);
          if (bits[r] === '1') rights++;
        }
        const end = positionAt(p, p.total + 1);
        if (!end.done || !near(end.x, bucketX(rows, k)) || !(end.y > bucketTop(rows))) bad.push(`${bits}: ends off bucket ${k}`);
        // continuous motion (sampled on a subset): no jumps between frames
        if (idx < 200) {
          let prev = positionAt(p, 0);
          for (let t = 4; t < p.total; t += 4) {
            const q = positionAt(p, t);
            if (Math.hypot(q.x - prev.x, q.y - prev.y) > 0.3) bad.push(`${bits}: jump at ${t}ms`);
            prev = q;
          }
        }
      });
      expect(bad.slice(0, 5)).toEqual([]);
    }, 60_000);
});

describe('helpers', () => {
  it('settleWithRetry retries transient failures and never retries a permanent one', async () => {
    let calls = 0;
    const bank = { settle: async () => (++calls < 3 ? { ok: false as const, reason: 'lock-timeout', retryable: true } : { ok: true as const, already: false }) } as unknown as PlinkoBank;
    expect(await settleWithRetry(bank, 'r', 1n, 6, async () => {})).toEqual({ ok: true, already: false });
    expect(calls).toBe(3);
    calls = 0;
    const bad = { settle: async () => (calls++, { ok: false as const, reason: 'bad-payout', retryable: false }) } as unknown as PlinkoBank;
    expect((await settleWithRetry(bad, 'r', 1n, 6, async () => {})).ok).toBe(false);
    expect(calls).toBe(1);
  });
  it('stats count a round once and keep exact totals', () => {
    const s = new PlinkoStats();
    const d = { roundId: 'a', rows: 8, risk: 'low', bucket: 0, multiplierBp: 56_000, stake: 100n, payout: 560n };
    expect(s.record(d)).toBe(true);
    expect(s.record(d)).toBe(false);
    expect([s.drops, s.wagered, s.returned, s.net, s.largestMultiplierBp, s.histogram[8][0]]).toEqual([1, 100n, 560n, 460n, 56_000, 1]);
  });
  it('bet parsing and formatting', () => {
    expect(parseAmount('250,000')).toBe(250_000n);
    expect(parseAmount('1.5M')).toBe(1_500_000n);
    expect(parseAmount('10k')).toBe(10_000n);
    expect(parseAmount('2B')).toBe(2_000_000_000n);
    expect(parseAmount('1.5')).toBe(null);
    expect(parseAmount('-5')).toBe(null);
    expect(parseAmount('abc')).toBe(null);
    expect(compact(5_000_000_000n)).toBe('5B');
    expect(compact(999_999n)).toBe('999.9K');
    expect(formatMultiplier(7_500)).toBe('0.75×');
    expect(formatMultiplier(10_000_000)).toBe('1000×');
    expect(multiplierBp('low', 8, 4)).toBe(TABLES.low[8][4]);
    expect(bucketLabel(10_000_000, 20, 8).length).toBeLessThanOrEqual(5);
  });
  it('Plinko is registered as a native-verified game with the exact resolver', () => {
    const g = GAMES.find((x) => x.id === GAME)!;
    expect(g.trust).toBe('native-verified');
    const r = forced(1_000_000n, 8, 'low', '11111111');
    expect(hubResolvers()[GAME](r.meta)).toBe(r.payout);
  });
});
