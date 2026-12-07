/**
 * Wallet review regressions: storage quota errors, lock timeouts, the no-Web-Locks fallback, interrupted rounds,
 * stuck rounds, duplicate settlement under stale reads, and ledger trimming.
 * Virtual credits only. No monetary value.
 */
import { describe, it, expect } from 'vitest';
import { Wallet, LockTimeoutError, type KV, type LockLike } from '../src/wallet/Wallet';
import { LocalMutex, StorageLeaseLock, WebLock, holdTabAlive, isTabAlive, HB_KEY } from '../src/wallet/locks';
import { verifyState } from '../src/wallet/ledger';
import { GameEngine, payoutForRound, type RoundBank } from '../../royale-roulette/src/engine/GameEngine';

class MemKV implements KV {
  m = new Map<string, string>();
  /** When set, setItem throws a QuotaExceededError for writes to keys matching it whose value is longer than quota. */
  quota: number | null = null;
  failAll = false;
  writes = 0;
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (this.failAll || (this.quota !== null && v.length > this.quota)) {
      const e = new Error('The quota has been exceeded.');
      e.name = 'QuotaExceededError';
      throw e;
    }
    this.writes++;
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const policies = { 'royale-roulette': { maxReturnMultiple: 36 } };
const resolvers = { 'royale-roulette': (m: unknown) => payoutForRound(m as any) };
const meta17 = { result: 17, bets: { 'n:17': 10 } }; // pays 360
const KEY = 'royale-casino:wallet:v2';
function tab(kv: KV, opts: Partial<ConstructorParameters<typeof Wallet>[0]> = {}) {
  return new Wallet({ storage: kv, lock: new LocalMutex(), tabId: `tab-${++n}`, policies, uuid, startingBalance: 1000, ...opts });
}
const payouts = (w: Wallet, rid: string) => w.entries().filter((e) => e.type === 'payout' && e.roundId === rid);

/** The hub's RoundBank adapter, as in RouletteNative.tsx. */
function hubBank(w: Wallet): RoundBank {
  const PERM = ['untrusted-game', 'unknown-round', 'wrong-game', 'bad-payout'];
  return {
    get balance() {
      return w.balance;
    },
    async begin({ roundId, stake, meta }) {
      const r = await w.reserve('royale-roulette', { roundId, stake, meta });
      return r.ok ? { ok: true } : { ok: false, reason: r.reason };
    },
    async settle(roundId, payout) {
      const r = await w.settle('royale-roulette', roundId, payout);
      return r.ok ? { ok: true, already: r.already } : { ok: false, reason: r.reason, retryable: !PERM.includes(r.reason) };
    },
    canRefill: () => w.canRefill(),
    refill: () => w.refill(),
    subscribe: (f) => w.subscribe(f),
  };
}

describe('storage quota errors', () => {
  it('a full disk during settle is reported (not thrown), changes nothing, and the round settles once later', async () => {
    const kv = new MemKV();
    const w = tab(kv);
    const rid = uuid();
    await w.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 });
    kv.failAll = true;
    expect(await w.settle('royale-roulette', rid, 360)).toEqual({ ok: false, reason: 'storage' });
    expect(w.balance).toBe(BigInt(990)); // memory not ahead of storage
    expect(w.pendingRounds()).toHaveLength(1);
    expect(JSON.parse(kv.getItem(KEY)!).pending[rid]).toBeTruthy();
    kv.failAll = false;
    expect(await w.settle('royale-roulette', rid, 360)).toMatchObject({ ok: true, already: false, balance: 1350n });
    expect(await w.settle('royale-roulette', rid, 360)).toMatchObject({ ok: true, already: true });
    expect(payouts(w, rid)).toHaveLength(1);
    expect(w.verify()).toEqual([]);
  });

  it('a full disk during reserve takes no stake; refill reports false instead of throwing', async () => {
    const kv = new MemKV();
    const w = tab(kv);
    kv.failAll = true;
    expect(await w.reserve('royale-roulette', { roundId: uuid(), stake: 10, meta: meta17 })).toEqual({ ok: false, reason: 'storage' });
    expect(w.balance).toBe(BigInt(1000));
    expect(await w.refill()).toBe(false);
    kv.failAll = false;
    expect(tab(kv).balance).toBe(BigInt(1000));
  });

  it('on quota, the wallet frees its own space (backup slot, harder trim) and the write goes through', async () => {
    const kv = new MemKV();
    const w = tab(kv, { maxEntries: 400, startingBalance: 100_000 });
    for (let i = 0; i < 150; i++) {
      const rid = uuid();
      await w.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 });
      await w.settle('royale-roulette', rid, 10);
    }
    const size = kv.getItem(KEY)!.length;
    kv.quota = Math.floor(size * 0.6); // the disk is now too small for the current ledger
    const rid = uuid();
    expect(await w.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 })).toMatchObject({ ok: true });
    expect(kv.getItem(KEY)!.length).toBeLessThan(kv.quota);
    expect(w.verify()).toEqual([]);
    expect(w.balance).toBe(BigInt(100_000 - 10));
    expect(await w.settle('royale-roulette', uuid(), 1)).toMatchObject({ ok: false, reason: 'unknown-round' });
    expect(await w.settle('royale-roulette', rid, 360)).toMatchObject({ ok: true, already: false });
  });

  it('repeated corruption never grows storage: one backup slot', () => {
    const kv = new MemKV();
    tab(kv);
    for (let i = 0; i < 5; i++) {
      kv.setItem(KEY, `{"broken":${i}`);
      tab(kv);
    }
    expect([...kv.m.keys()].filter((k) => k.includes('corrupt'))).toEqual([`${KEY}:corrupt`]);
  });

  it('a subscriber or channel that throws after a committed write does not turn it into a failure', async () => {
    const kv = new MemKV();
    const w = tab(kv, { channel: { postMessage: () => { throw new Error('closed'); }, addEventListener: () => {} } });
    w.subscribe(() => {
      throw new Error('bad subscriber');
    });
    const rid = uuid();
    expect(await w.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 })).toMatchObject({ ok: true });
    expect(await w.settle('royale-roulette', rid, 360)).toMatchObject({ ok: true, already: false });
  });
});

describe('locks', () => {
  it('a lock that cannot be acquired is reported as lock-timeout, with nothing changed', async () => {
    const kv = new MemKV();
    const timeout: LockLike = { run: () => Promise.reject(new LockTimeoutError()) };
    const w = tab(kv);
    const rid = uuid();
    await w.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 });
    const stuck = tab(kv, { lock: timeout });
    expect(await stuck.settle('royale-roulette', rid, 360)).toEqual({ ok: false, reason: 'lock-timeout' });
    expect(await stuck.reserve('royale-roulette', { roundId: uuid(), stake: 10, meta: meta17 })).toEqual({ ok: false, reason: 'lock-timeout' });
    expect(tab(kv).balance).toBe(BigInt(990));
  });

  it('without Web Locks (iOS < 15.4) WebLock uses the storage lease, which serialises two tabs', async () => {
    expect(WebLock.available()).toBe(false); // node: no navigator.locks
    const kv = new MemKV();
    const order: string[] = [];
    const A = new WebLock('w', new StorageLeaseLock(kv, 'w', 'A', { settleMs: 5 }));
    const B = new WebLock('w', new StorageLeaseLock(kv, 'w', 'B', { settleMs: 5 }));
    const job = (name: string) => async () => {
      order.push(`${name}+`);
      await new Promise((r) => setTimeout(r, 15)); // a gap where an unlocked second tab would interleave
      order.push(`${name}-`);
    };
    await Promise.all([A.run(job('a1')), B.run(job('b1')), A.run(job('a2')), B.run(job('b2'))]);
    for (let i = 0; i < order.length; i += 2) expect(order[i].slice(0, 2)).toBe(order[i + 1].slice(0, 2)); // never overlapped
    expect(kv.getItem('w:lease')).toBeNull(); // released
  });

  it('the storage lease is taken over when its holder crashed (expired), and times out when held', async () => {
    const kv = new MemKV();
    let t = 1_000_000;
    const now = () => t;
    const wait = async (ms: number) => {
      t += ms;
    };
    kv.setItem('w:lease', JSON.stringify({ o: 'dead-tab', exp: t - 1 }));
    const L = new StorageLeaseLock(kv, 'w', 'me', { now, wait });
    expect(await L.run(() => 'ran')).toBe('ran');
    kv.setItem('w:lease', JSON.stringify({ o: 'busy-tab', exp: t + 60_000 }));
    await expect(new StorageLeaseLock(kv, 'w', 'me', { now, wait, timeoutMs: 500 }).run(() => 'never')).rejects.toBeInstanceOf(LockTimeoutError);
  });

  it('two tabs racing through the lease with real wallets: exactly one bet for the last credits', async () => {
    const kv = new MemKV();
    const a = tab(kv, { lock: new StorageLeaseLock(kv, 'rc', 'A', { settleMs: 5 }) });
    const b = tab(kv, { lock: new StorageLeaseLock(kv, 'rc', 'B', { settleMs: 5 }) });
    const res = await Promise.all([
      a.reserve('royale-roulette', { roundId: uuid(), stake: 700, meta: meta17 }),
      b.reserve('royale-roulette', { roundId: uuid(), stake: 700, meta: meta17 }),
    ]);
    expect(res.filter((r) => r.ok)).toHaveLength(1);
    expect(tab(kv).balance).toBe(BigInt(300));
  });

  it('even a lost update from stale reads (no lock at all) can never pay a round twice', async () => {
    const kv = new MemKV();
    const NoLock: LockLike = { run: (fn) => Promise.resolve().then(fn) };
    const a = tab(kv, { lock: NoLock });
    const b = tab(kv, { lock: NoLock });
    const rid = uuid();
    await a.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 });
    // both tabs read the same snapshot (round pending), then both settle it
    const orig = kv.getItem.bind(kv);
    const snap = orig(KEY);
    let reads = 0;
    kv.getItem = (k: string) => (k === KEY && reads++ < 2 ? snap : orig(k));
    await Promise.all([a.settle('royale-roulette', rid, 360), b.settle('royale-roulette', rid, 360)]);
    kv.getItem = orig;
    const w = tab(kv);
    expect(payouts(w, rid)).toHaveLength(1); // the whole state is written at once, so one write wins
    expect(w.balance).toBe(BigInt(1350));
    expect(w.verify()).toEqual([]);
  });
});

describe('interrupted and stuck rounds', () => {
  it('heartbeat fallback: pagehide removes this tab at once, so a reload recovers immediately', () => {
    const ls = new MemKV() as unknown as Storage;
    const handlers: Record<string, (e: any) => void> = {};
    const win = { addEventListener: (t: string, f: any) => (handlers[t] = f) } as any;
    const stop = holdTabAlive('tab-X', ls, win);
    expect(JSON.parse(ls.getItem(HB_KEY)!)['tab-X']).toBeTypeOf('number');
    return isTabAlive('tab-X', ls).then(async (alive) => {
      expect(alive).toBe(true);
      handlers.pagehide({});
      expect(await isTabAlive('tab-X', ls)).toBe(false);
      handlers.pageshow({ persisted: true }); // back/forward cache restore: alive again
      expect(await isTabAlive('tab-X', ls)).toBe(true);
      stop();
    });
  });

  it('crash between reserve and settle: the next load settles the round exactly once', async () => {
    const kv = new MemKV();
    const a = tab(kv, { tabId: 'A', isTabAlive: async () => false });
    const rid = uuid();
    await a.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 });
    // the tab dies here: no settle call ever happens
    const b = tab(kv, { tabId: 'B', isTabAlive: async () => false });
    const [r1, r2] = await Promise.all([b.recover(resolvers), b.recover(resolvers)]);
    expect([...r1, ...r2]).toEqual([{ roundId: rid, payout: 360n }]);
    expect(payouts(tab(kv), rid)).toHaveLength(1);
  });

  it('a stuck round in a live tab (settle kept failing) is settled by recovery after it goes stale, once', async () => {
    const kv = new MemKV();
    let t = 10_000_000;
    const now = () => t;
    const a = tab(kv, { tabId: 'A', isTabAlive: async () => true, now });
    const rid = uuid();
    await a.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 });
    const b = tab(kv, { tabId: 'B', isTabAlive: async () => true, now });
    expect(await b.recover(resolvers)).toEqual([]); // fresh and its tab is alive: leave it alone
    t += 6 * 60_000;
    expect(await b.recover(resolvers)).toEqual([{ roundId: rid, payout: 360n }]);
    expect(await a.settle('royale-roulette', rid, 360)).toMatchObject({ ok: true, already: true }); // the owner's late retry
    expect(payouts(tab(kv), rid)).toHaveLength(1);
  });

  it('reopening the game settles this tab’s earlier stuck round but never the new mount’s own round', async () => {
    const kv = new MemKV();
    let t = 5_000_000;
    const w = tab(kv, { tabId: 'A', isTabAlive: async () => true, now: () => t });
    const old = uuid();
    await w.reserve('royale-roulette', { roundId: old, stake: 10, meta: meta17 });
    t += 1000;
    const mountedAt = t;
    t += 10;
    const fresh = uuid();
    await w.reserve('royale-roulette', { roundId: fresh, stake: 10, meta: meta17 });
    expect(await w.recover(resolvers, { gameId: 'royale-roulette', createdBefore: mountedAt })).toEqual([{ roundId: old, payout: 360n }]);
    expect(w.pendingRounds().map((p) => p.roundId)).toEqual([fresh]);
  });

  it('recovery stops early (no hammering) while storage is down, and finishes once it is back', async () => {
    const kv = new MemKV();
    const a = tab(kv, { tabId: 'A' });
    const ids = [uuid(), uuid(), uuid()];
    for (const id of ids) await a.reserve('royale-roulette', { roundId: id, stake: 10, meta: meta17 });
    const b = tab(kv, { tabId: 'B', isTabAlive: async () => false });
    kv.failAll = true;
    const w0 = kv.writes;
    expect(await b.recover(resolvers)).toEqual([]);
    expect(kv.writes).toBe(w0);
    kv.failAll = false;
    expect((await b.recover(resolvers)).map((r) => r.roundId).sort()).toEqual([...ids].sort());
  });
});

describe('roulette engine + real hub wallet, end to end', () => {
  it('quota error mid-settle -> round stays pending -> reload recovery pays once -> old page retry pays nothing', async () => {
    const kv = new MemKV();
    const alive = new Set(['A']);
    const a = tab(kv, { tabId: 'A', isTabAlive: async (id) => alive.has(id) });
    const e = new GameEngine({ bank: hubBank(a), forcedResults: [17] });
    e.place('n:17', 10);
    expect((await e.beginRound()).ok).toBe(true);
    kv.failAll = true;
    expect(await e.completeRound()).toBeNull();
    expect(e.settleIssue).toMatchObject({ reason: 'storage', retryable: true });
    expect(a.pendingRounds()).toHaveLength(1);
    e.dispose();
    // reload: tab A is gone, storage works again, tab B loads and recovers
    alive.delete('A');
    kv.failAll = false;
    const b = tab(kv, { tabId: 'B', isTabAlive: async (id) => alive.has(id) });
    expect(await b.recover(resolvers)).toHaveLength(1);
    expect(await b.recover(resolvers)).toEqual([]);
    expect(await e.retrySettle()).not.toBeNull(); // old page's retry: "already" -> just records the result
    const w = tab(kv);
    expect(w.balance).toBe(BigInt(1000 - 10 + 360));
    expect(w.entries().filter((x) => x.type === 'payout')).toHaveLength(1);
    expect(verifyState(JSON.parse(kv.getItem(KEY)!))).toEqual([]);
  });

  it('a wallet reset by an integrity failure mid-round releases the table instead of retrying forever', async () => {
    const kv = new MemKV();
    const a = tab(kv);
    const e = new GameEngine({ bank: hubBank(a), forcedResults: [17] });
    e.place('n:17', 10);
    await e.beginRound();
    kv.setItem(KEY, '{"tampered":true'); // another tab / the player broke the stored wallet
    expect(await e.completeRound()).toBeNull();
    expect(e.phase).toBe('idle');
    expect(e.settleIssue).toMatchObject({ retryable: false, reason: 'unknown-round' });
    expect(a.integrityIssue).toMatch(/integrity/);
  });

  it('a successful write by another tab nudges a stuck settle to retry at once', async () => {
    const kv = new MemKV();
    const a = tab(kv);
    const e = new GameEngine({ bank: hubBank(a), forcedResults: [17] });
    const off = e.attachBank();
    e.place('n:17', 10);
    await e.beginRound();
    kv.failAll = true;
    await e.completeRound();
    e.dispose(); // no timers: only the nudge can settle it
    kv.failAll = false;
    a.refresh(); // nothing changed: no nudge
    expect(e.phase).toBe('spinning');
    await a.reserve('royale-roulette', { roundId: uuid(), stake: 1, meta: meta17 }); // a committed write
    await new Promise((r) => setTimeout(r, 5));
    expect(e.phase).toBe('idle');
    expect(e.lastSettlement!.totalReturn).toBe(360);
    off();
  });
});

describe('ledger trimming', () => {
  it('long play stays bounded, keeps open rounds, verifies, and remembers recent settled ids', async () => {
    const kv = new MemKV();
    const w = tab(kv, { maxEntries: 100, startingBalance: 1_000_000 });
    const open = uuid();
    await w.reserve('royale-roulette', { roundId: open, stake: 5, meta: meta17 });
    const ids: string[] = [];
    for (let i = 0; i < 400; i++) {
      const rid = uuid();
      ids.push(rid);
      await w.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 });
      await w.settle('royale-roulette', rid, i % 2 ? 20 : 0);
    }
    const s = JSON.parse(kv.getItem(KEY)!);
    // the open round's bet can't be folded, so everything after it stays: compaction never drops an open round
    expect(s.pending[open]).toBeTruthy();
    expect(verifyState(s)).toEqual([]);
    await w.settle('royale-roulette', open, 0);
    const rid = uuid();
    await w.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 });
    await w.settle('royale-roulette', rid, 0);
    const s2 = JSON.parse(kv.getItem(KEY)!);
    expect(s2.entries.length).toBeLessThanOrEqual(101);
    expect(verifyState(s2)).toEqual([]);
    expect(w.balance).toBe(BigInt(1_000_000 - 5 - 400 * 10 + 200 * 20 - 10));
    for (const id of ids.slice(0, 5)) expect(await w.settle('royale-roulette', id, 20)).toMatchObject({ ok: true, already: true });
  });
});
