import { describe, it, expect } from 'vitest';
import { Wallet, type KV, type LockLike, type ChannelLike } from '../src/wallet/Wallet';
import { LocalMutex } from '../src/wallet/locks';
import { verifyState, entryHash } from '../src/wallet/ledger';
import { payoutForRound } from '../../royale-roulette/src/engine/GameEngine';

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

/** Lock shared by "tabs" (like Web Locks across tabs), with an await inside to force interleaving. */
class SharedLock implements LockLike {
  constructor(private m: LocalMutex) {}
  run<T>(fn: () => Promise<T> | T) {
    return this.m.run(async () => {
      await new Promise((r) => setTimeout(r, 1));
      return fn();
    });
  }
}
/** No lock at all, to show the re-read alone is not what makes it safe. */
const NoLock: LockLike = { run: (fn) => Promise.resolve().then(fn) };

class Bus {
  chans: { fn: ((e: { data: unknown }) => void)[] }[] = [];
  make(): ChannelLike {
    const me = { fn: [] as ((e: { data: unknown }) => void)[] };
    this.chans.push(me);
    return {
      postMessage: (d) => this.chans.filter((c) => c !== me).forEach((c) => c.fn.forEach((f) => f({ data: d }))),
      addEventListener: (_t, f) => me.fn.push(f),
    };
  }
}

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const policies = { 'royale-roulette': { maxReturnMultiple: 36 } };
const resolvers = { 'royale-roulette': (m: unknown) => payoutForRound(m as any) };

function tab(kv: KV, opts: Partial<ConstructorParameters<typeof Wallet>[0]> = {}) {
  return new Wallet({ storage: kv, lock: new LocalMutex(), tabId: `tab-${++n}`, policies, uuid, startingBalance: 1000, ...opts });
}
const meta17 = { result: 17, bets: { 'n:17': 10 } }; // pays 360

describe('ledger', () => {
  it('starts with a starting-credits entry and verifies', () => {
    const w = tab(new MemKV());
    expect(w.balance).toBe(BigInt(1000));
    expect(w.entries()).toHaveLength(1);
    expect(w.entries()[0]).toMatchObject({ type: 'refill', amount: '1000', balanceAfter: '1000', seq: 1 });
    expect(w.verify()).toEqual([]);
  });

  it('records bet then payout with id, roundId, gameId, type, amount, balanceAfter, timestamp', async () => {
    const w = tab(new MemKV());
    const rid = uuid();
    expect(await w.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 })).toEqual({ ok: true, balance: 990n });
    expect(w.pendingRounds()).toHaveLength(1);
    expect(await w.settle('royale-roulette', rid, 360)).toEqual({ ok: true, already: false, balance: 1350n });
    const [pay, bet] = w.entries();
    for (const e of [pay, bet]) for (const k of ['id', 'roundId', 'gameId', 'type', 'amount', 'balanceAfter', 'timestamp']) expect(e).toHaveProperty(k);
    expect(bet).toMatchObject({ type: 'bet', amount: '10', balanceAfter: '990', roundId: rid });
    expect(pay).toMatchObject({ type: 'payout', amount: '360', balanceAfter: '1350', roundId: rid });
    expect(w.pendingRounds()).toHaveLength(0);
  });

  it('detects edits to the stored ledger and resets with a notice', () => {
    const kv = new MemKV();
    const w = tab(kv);
    const s = JSON.parse(kv.getItem('royale-casino:wallet:v2')!);
    s.entries[0].amount = 99_999_999;
    s.entries[0].balanceAfter = 99_999_999;
    kv.setItem('royale-casino:wallet:v2', JSON.stringify(s));
    expect(verifyState(s).length).toBeGreaterThan(0);
    const w2 = tab(kv);
    expect(w2.balance).toBe(BigInt(1000));
    expect(w2.integrityIssue).toMatch(/integrity/);
    expect(kv.getItem('royale-casino:wallet:v2:corrupt')).toBe(JSON.stringify(s)); // backup kept, in one slot
    expect(w.balance).toBe(BigInt(1000));
  });

  it('a recomputed-hash edit passes the check (documented limit: storage the player controls)', () => {
    const kv = new MemKV();
    tab(kv);
    const s = JSON.parse(kv.getItem('royale-casino:wallet:v2')!);
    const e = s.entries[0];
    e.amount = e.balanceAfter = '5000000';
    const { hash: _h, ...rest } = e;
    e.hash = entryHash(rest);
    kv.setItem('royale-casino:wallet:v2', JSON.stringify(s));
    expect(tab(kv).balance).toBe(BigInt(5_000_000));
  });
});

describe('rounds', () => {
  it('cannot settle a round twice (sequential and concurrent)', async () => {
    const w = tab(new MemKV());
    const rid = uuid();
    await w.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 });
    const rs = await Promise.all([w.settle('royale-roulette', rid, 360), w.settle('royale-roulette', rid, 360), w.settle('royale-roulette', rid, 360)]);
    expect(rs.filter((r) => r.ok && !r.already)).toHaveLength(1);
    expect(await w.settle('royale-roulette', rid, 360)).toMatchObject({ ok: true, already: true });
    expect(w.balance).toBe(BigInt(1350));
    expect(w.entries().filter((e) => e.type === 'payout')).toHaveLength(1);
  });

  it('refuses a reused round id, bad stakes, overdraft and over-cap payouts', async () => {
    const w = tab(new MemKV());
    const rid = uuid();
    expect(await w.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 })).toMatchObject({ ok: true });
    expect(await w.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 })).toEqual({ ok: false, reason: 'duplicate-round' });
    await w.settle('royale-roulette', rid, 0);
    expect(await w.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 })).toEqual({ ok: false, reason: 'duplicate-round' });
    for (const stake of [0, -5, 1.5, NaN, 1e300]) expect((await w.reserve('royale-roulette', { roundId: uuid(), stake, meta: {} })).ok).toBe(false);
    expect(await w.reserve('royale-roulette', { roundId: uuid(), stake: 5000, meta: {} })).toEqual({ ok: false, reason: 'insufficient' });
    const r2 = uuid();
    await w.reserve('royale-roulette', { roundId: r2, stake: 10, meta: meta17 });
    expect(await w.settle('royale-roulette', r2, 361)).toEqual({ ok: false, reason: 'bad-payout' });
    expect(await w.settle('royale-roulette', r2, -1)).toEqual({ ok: false, reason: 'bad-payout' });
    expect(await w.settle('royale-roulette', uuid(), 10)).toEqual({ ok: false, reason: 'unknown-round' });
    expect(w.verify()).toEqual([]);
  });

  it('only native-verified games can bet or settle', async () => {
    const w = tab(new MemKV());
    expect(await w.reserve('dragon-fortune', { roundId: uuid(), stake: 10, meta: {} })).toEqual({ ok: false, reason: 'untrusted-game' });
    const rid = uuid();
    await w.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 });
    expect(await w.settle('sirena-bonita', rid, 360)).toEqual({ ok: false, reason: 'untrusted-game' });
    expect(w.balance).toBe(BigInt(990));
  });
});

describe('refresh mid-round', () => {
  it('a round persisted as pending is settled exactly once on the next load', async () => {
    const kv = new MemKV();
    const alive = new Set<string>();
    const isTabAlive = async (t: string) => alive.has(t);
    const a = tab(kv, { tabId: 'tab-A', isTabAlive });
    alive.add('tab-A');
    const rid = uuid();
    await a.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 });
    // Page A reloads before the ball lands: tab A is gone, page B loads and recovers.
    alive.delete('tab-A');
    const b = tab(kv, { tabId: 'tab-B', isTabAlive });
    alive.add('tab-B');
    expect(b.pendingRounds()).toHaveLength(1);
    expect(await b.recover(resolvers)).toEqual([{ roundId: rid, payout: 360n }]);
    expect(b.balance).toBe(BigInt(1350));
    // A second reload, a second recover, and the late callback from the old page all pay nothing.
    const c = tab(kv, { tabId: 'tab-C', isTabAlive });
    expect(await c.recover(resolvers)).toEqual([]);
    expect(await a.settle('royale-roulette', rid, 360)).toMatchObject({ ok: true, already: true });
    expect(c.balance).toBe(BigInt(1350));
    expect(c.entries().filter((e) => e.type === 'payout')).toHaveLength(1);
  });

  it('does not settle a live tab’s round, but settles this tab’s own round when the player leaves the game', async () => {
    const kv = new MemKV();
    const a = tab(kv, { tabId: 'tab-A', isTabAlive: async () => true });
    const rid = uuid();
    await a.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 });
    const b = tab(kv, { tabId: 'tab-B', isTabAlive: async () => true });
    expect(await b.recover(resolvers)).toEqual([]);
    expect(await a.recover(resolvers)).toEqual([]);
    expect(await a.recover(resolvers, { gameId: 'royale-roulette' })).toEqual([{ roundId: rid, payout: 360n }]);
  });

  it('refunds the stake if a pending round’s data cannot be read', async () => {
    const kv = new MemKV();
    const a = tab(kv, { tabId: 'tab-A', isTabAlive: async () => false });
    await a.reserve('royale-roulette', { roundId: uuid(), stake: 10, meta: { garbage: true } });
    const b = tab(kv, { isTabAlive: async () => false });
    await b.recover(resolvers);
    expect(b.balance).toBe(BigInt(1000));
  });
});

describe('concurrent tabs', () => {
  it('two tabs racing for the last credits: exactly one bet goes through', async () => {
    const kv = new MemKV();
    const m = new LocalMutex();
    const bus = new Bus();
    const a = tab(kv, { lock: new SharedLock(m), channel: bus.make() });
    const b = tab(kv, { lock: new SharedLock(m), channel: bus.make() });
    const res = await Promise.all([
      a.reserve('royale-roulette', { roundId: uuid(), stake: 700, meta: meta17 }),
      b.reserve('royale-roulette', { roundId: uuid(), stake: 700, meta: meta17 }),
    ]);
    expect(res.filter((r) => r.ok)).toHaveLength(1);
    expect(a.balance).toBe(BigInt(300));
    expect(b.balance).toBe(BigInt(300)); // b re-read storage / got the channel ping
    expect(a.verify()).toEqual([]);
  });

  it('many interleaved bets and settles across three tabs keep one consistent ledger', async () => {
    const kv = new MemKV();
    const m = new LocalMutex();
    const tabs = [0, 1, 2].map(() => tab(kv, { lock: new SharedLock(m), startingBalance: 100_000 }));
    const ops: Promise<unknown>[] = [];
    for (let i = 0; i < 60; i++) {
      const t = tabs[i % 3];
      const rid = uuid();
      ops.push(t.reserve('royale-roulette', { roundId: rid, stake: 100, meta: meta17 }).then((r) => (r.ok ? Promise.all([tabs[(i + 1) % 3].settle('royale-roulette', rid, 200), t.settle('royale-roulette', rid, 200)]) : null)));
    }
    await Promise.all(ops);
    tabs.forEach((t) => t.refresh());
    expect(tabs.map((t) => t.balance)).toEqual([106_000n, 106_000n, 106_000n]);
    expect(tabs[0].entries().filter((e) => e.type === 'payout')).toHaveLength(60);
    expect(tabs[0].verify()).toEqual([]);
  });

  it('without the lock, the re-read alone is not enough (why the lock exists)', async () => {
    const kv = new MemKV();
    // Simulate two tabs that read before either writes.
    const a = tab(kv, { lock: NoLock });
    const b = tab(kv, { lock: NoLock });
    const r1 = uuid();
    const r2 = uuid();
    const orig = kv.getItem.bind(kv);
    const snap = orig('royale-casino:wallet:v2');
    let reads = 0;
    kv.getItem = (k: string) => (k === 'royale-casino:wallet:v2' && reads++ < 2 ? snap : orig(k));
    await Promise.all([a.reserve('royale-roulette', { roundId: r1, stake: 700, meta: {} }), b.reserve('royale-roulette', { roundId: r2, stake: 700, meta: {} })]);
    kv.getItem = orig;
    // One write overwrote the other: a lost update. The hub never runs without a lock (Web Locks or the fallback).
    const w = tab(kv);
    expect(w.entries().filter((e) => e.type === 'bet')).toHaveLength(1);
  });
});

describe('messages from embedded games', () => {
  it('channel messages carry no amounts; anything posted to the channel only triggers a re-read', async () => {
    const kv = new MemKV();
    const bus = new Bus();
    const w = tab(kv, { channel: bus.make() });
    const attacker = bus.make();
    for (const msg of [{ t: 'changed', balance: 1e9 }, { type: 'payout', amount: 1e9 }, { t: 'credit', amount: 5000 }, 'credit 1000000', null]) attacker.postMessage(msg);
    expect(w.balance).toBe(BigInt(1000));
    expect(w.entries()).toHaveLength(1);
  });

  it('the hub window message guard never touches the wallet', async () => {
    const listeners: ((e: unknown) => void)[] = [];
    (globalThis as any).window = { addEventListener: (_: string, f: (e: unknown) => void) => listeners.push(f) };
    const { installMessageGuard, ignoredMessageCount } = await import('../src/messageGuard');
    installMessageGuard();
    const w = tab(new MemKV());
    for (const data of [{ type: 'settle', roundId: 'x', payout: 1e9 }, { type: 'refill' }, { wallet: { balance: 1e12 } }]) listeners.forEach((f) => f({ data, origin: 'null' }));
    expect(ignoredMessageCount()).toBe(3);
    expect(w.balance).toBe(BigInt(1000));
    delete (globalThis as any).window;
  });
});

describe('refill and compaction', () => {
  it('free refill only when low and no round is open', async () => {
    const w = tab(new MemKV());
    expect(await w.refill()).toBe(false);
    const rid = uuid();
    await w.reserve('royale-roulette', { roundId: rid, stake: 950, meta: meta17 });
    expect(w.canRefill()).toBe(false); // round open
    expect(await w.refill()).toBe(false);
    await w.settle('royale-roulette', rid, 0);
    expect(w.canRefill()).toBe(true);
    expect(await w.refill()).toBe(true);
    expect(w.balance).toBe(BigInt(1000));
    expect(w.entries()[0]).toMatchObject({ type: 'refill', amount: '950', note: 'free refill' });
  });

  it('compacts old settled entries into a checkpoint and still refuses settled rounds', async () => {
    const kv = new MemKV();
    const w = tab(kv, { maxEntries: 40, startingBalance: 10_000 });
    const ids: string[] = [];
    for (let i = 0; i < 40; i++) {
      const rid = uuid();
      ids.push(rid);
      await w.reserve('royale-roulette', { roundId: rid, stake: 10, meta: meta17 });
      await w.settle('royale-roulette', rid, 20);
    }
    const open = uuid();
    await w.reserve('royale-roulette', { roundId: open, stake: 10, meta: meta17 });
    expect(w.entries().length).toBeLessThanOrEqual(41);
    expect(w.verify()).toEqual([]);
    expect(w.balance).toBe(BigInt(10_000 + 400 - 10));
    expect(await w.settle('royale-roulette', ids[0], 20)).toMatchObject({ ok: true, already: true });
    expect(await w.reserve('royale-roulette', { roundId: ids[0], stake: 10, meta: {} })).toMatchObject({ ok: false, reason: 'duplicate-round' });
    expect(await w.settle('royale-roulette', open, 20)).toMatchObject({ ok: true, already: false });
    expect(tab(kv).balance).toBe(BigInt(10_000 + 410));
  });
});
