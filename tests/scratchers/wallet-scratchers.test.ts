/**
 * Royale Scratchers x shared wallet: purchase = one held round, settlement exactly once on full reveal, reload
 * recovery, duplicate-settlement prevention, large numbers, and backward compatibility of the held-round feature.
 */
import { describe, expect, it } from 'vitest';
import { Wallet, type GamePolicy, type KV } from '../../src/wallet/Wallet';
import { LocalMutex } from '../../src/wallet/locks';
import { walletPolicies } from '../../src/games/registry';
import { ScratchService, type ScratchBank } from '../../src/games/scratchers/service';
import { TicketStore, KEEP_COMPLETED } from '../../src/games/scratchers/store';
import { getDef } from '../../src/games/scratchers/engine/defs';
import { areaIds } from '../../src/games/scratchers/engine/layout';
import { SeededRng, type Rng } from '../../src/games/scratchers/engine/rng';
import { compX, type AnyComp } from '../../src/games/scratchers/engine/engine';
import { HOLD_OPEN_MS, resolveTicket, SCRATCHERS_ID } from '../../src/games/scratchers/policy';
import { PERMANENT_SETTLE_FAILURES } from '../../src/wallet/Wallet';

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
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const G = SCRATCHERS_ID;
let clock = 1_700_000_000_000;
const now = () => clock;

function wallet(kv: KV, opts: { start?: bigint; policies?: Record<string, GamePolicy>; alive?: boolean; maxEntries?: number } = {}) {
  return new Wallet({
    storage: kv,
    lock: new LocalMutex(),
    tabId: `tab-${++n}`,
    policies: opts.policies ?? walletPolicies(),
    uuid,
    now,
    startingBalance: opts.start ?? 5_000_000_000n,
    isTabAlive: async () => opts.alive ?? false,
    ...(opts.maxEntries ? { maxEntries: opts.maxEntries } : {}),
  });
}
function bankOf(w: Wallet): ScratchBank {
  return {
    get balance() {
      return w.balance;
    },
    async reserve({ roundId, stake, meta }) {
      const r = await w.reserve(G, { roundId, stake, meta });
      return r.ok ? { ok: true } : { ok: false, reason: r.reason };
    },
    async settle(roundId, payout) {
      const r = await w.settle(G, roundId, payout);
      return r.ok ? { ok: true, already: r.already } : { ok: false, reason: r.reason, retryable: !(PERMANENT_SETTLE_FAILURES as readonly string[]).includes(r.reason) };
    },
    pending: () =>
      w
        .pendingRounds()
        .filter((p) => p.gameId === G)
        .map((p) => ({ roundId: p.roundId, meta: p.meta })),
    subscribe: (f) => w.subscribe(f),
  };
}
/** Forces the first draw (the prize-table row) and is seeded after that. */
class ForcedRng implements Rng {
  private first = true;
  private s = new SeededRng(99);
  constructor(private v: number) {}
  int(k: number) {
    if (this.first) {
      this.first = false;
      return this.v;
    }
    return this.s.int(k);
  }
}
/** Draw value that selects table row i. */
function rowDraw(defId: string, i: number) {
  const def = getDef(defId)!;
  return def.table.slice(0, i).reduce((a, r) => a + r.w, 0);
}
function tab(kv: KV, rng: Rng = new SeededRng(1), w = wallet(kv)) {
  return { w, s: new ScratchService(bankOf(w), new TicketStore(kv, now), rng, now, uuid) };
}
const allAreas = (defId: string) => areaIds(getDef(defId)!);

describe('purchase', () => {
  it('charges the price exactly once and stores the complete ticket as a held wallet round', async () => {
    const kv = new MemKV();
    const { w, s } = tab(kv);
    const b0 = w.balance;
    const r = await s.buy('lucky7s@1');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(w.balance).toBe(b0 - 100_000n);
    const p = w.pendingRounds();
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ roundId: r.ticket.meta.id, gameId: G, stake: '100000' });
    expect(p[0].meta).toEqual(r.ticket.meta);
    expect(s.store.get(r.ticket.meta.id)?.status).toBe('active');
    expect(w.entries().filter((e) => e.type === 'bet')).toHaveLength(1);
    expect(w.verify()).toEqual([]);
  });
  it('insufficient credits: nothing charged, nothing stored', async () => {
    const kv = new MemKV();
    const { w, s } = tab(kv, new SeededRng(2), wallet(kv, { start: 1_000_000n }));
    const r = await s.buy('treasure@1');
    expect(r).toEqual({ ok: false, reason: 'insufficient' });
    expect(w.balance).toBe(1_000_000n);
    expect(s.store.list()).toHaveLength(0);
    expect(w.pendingRounds()).toHaveLength(0);
  });
  it('the wallet refuses a ticket whose stake or data does not match its rules', async () => {
    const kv = new MemKV();
    const { w, s } = tab(kv);
    const r = await s.buy('neon@1');
    if (!r.ok) throw new Error('buy');
    const meta = { ...r.ticket.meta, id: uuid() };
    expect(await w.reserve(G, { roundId: meta.id, stake: 999_999n, meta })).toEqual({ ok: false, reason: 'bad-round' });
    expect(await w.reserve(G, { roundId: meta.id, stake: 1n, meta: { ...meta, price: '1' } })).toMatchObject({ ok: false });
    expect(await w.reserve(G, { roundId: meta.id, stake: 1_000_000n, meta: { ...meta, outcome: { kind: 'numbers', win: [1, 1], spots: [] } } })).toMatchObject({ ok: false, reason: 'limit' });
    // and pays only the hub's own prize for the stored ticket
    expect(await w.settle(G, r.ticket.meta.id, resolveTicket(r.ticket.meta) + 1n)).toMatchObject({ ok: false, reason: 'bad-payout' });
  });
});

describe('scratching, reload and settlement', () => {
  it('partial scratch survives a reload: same outcome, same mask, still unpaid, not settled by recovery', async () => {
    const kv = new MemKV();
    const a = tab(kv);
    const r = await a.s.buy('christmas@1');
    if (!r.ok) throw new Error('buy');
    const id = r.ticket.meta.id;
    await a.s.reveal(id, ['0', '1', '2'], 'MASK-1');
    const bal = a.w.balance;
    // reload: a new tab (new wallet instance + store) on the same storage; the old tab is gone
    clock += 60 * 60 * 1000; // an hour later
    const b = tab(kv);
    await b.w.recover(Object.fromEntries([[G, resolveTicket]]));
    expect(b.w.pendingRounds().map((p) => p.roundId)).toEqual([id]);
    await b.s.sync();
    const rec = b.s.store.get(id)!;
    expect(rec.status).toBe('active');
    expect(rec.meta.outcome).toEqual(r.ticket.meta.outcome);
    expect(rec.revealed).toEqual(['0', '1', '2']);
    expect(rec.mask).toBe('MASK-1');
    expect(b.w.balance).toBe(bal);
  });

  it('settles exactly once when the last area is revealed; repeats, reopen and other tabs pay nothing', async () => {
    const kv = new MemKV();
    const def = getDef('lucky7s@1')!;
    const a = tab(kv, new ForcedRng(rowDraw('lucky7s@1', 2))); // 3 x BAR = 5x
    const b0 = a.w.balance;
    const r = await a.s.buy(def.id);
    if (!r.ok) throw new Error('buy');
    const id = r.ticket.meta.id;
    const ids = allAreas(def.id);
    expect(await a.s.reveal(id, ids.slice(0, 8))).toBeNull();
    expect(a.w.balance).toBe(b0 - 100_000n);
    const [p1, p2] = await Promise.all([a.s.reveal(id, ids), a.s.reveal(id, ids)]);
    expect(p1).toMatchObject({ ok: true, prize: 500_000n });
    expect(p2 === null || (p2 as any).already === true || (p2 as any).prize === 500_000n).toBe(true);
    expect(a.w.balance).toBe(b0 - 100_000n + 500_000n);
    expect(a.w.entries().filter((e) => e.type === 'payout' && e.roundId === id)).toHaveLength(1);
    // again, and from another tab, and the raw wallet call
    expect(await a.s.settle(id)).toMatchObject({ ok: true, already: true });
    const b = tab(kv);
    await b.s.sync();
    expect(await b.w.settle(G, id, 500_000n)).toMatchObject({ ok: true, already: true });
    expect(b.w.balance).toBe(b0 + 400_000n);
    expect(b.s.store.get(id)).toMatchObject({ status: 'settled', prize: '500000' });
    expect(b.w.verify()).toEqual([]);
  });

  it('revealed but unpaid before a reload: the next load pays it once', async () => {
    const kv = new MemKV();
    const a = tab(kv, new ForcedRng(rowDraw('neon@1', 5))); // 5x single spot
    const b0 = a.w.balance;
    const r = await a.s.buy('neon@1');
    if (!r.ok) throw new Error('buy');
    const id = r.ticket.meta.id;
    // the tab writes the last reveal, then dies before settle() runs
    a.s.store.update(id, (c) => ({ ...c!, revealed: allAreas('neon@1') }));
    const b = tab(kv);
    await b.s.sync();
    await b.s.sync();
    expect(b.w.balance).toBe(b0 - 1_000_000n + 5_000_000n);
    expect(b.s.store.get(id)?.status).toBe('settled');
    expect(b.w.entries().filter((e) => e.type === 'payout')).toHaveLength(1);
  });

  it('two tabs finishing the same ticket at the same moment pay once', async () => {
    const kv = new MemKV();
    const a = tab(kv, new ForcedRng(rowDraw('treasure@1', 3))); // 3 chests 5x
    const b0 = a.w.balance;
    const r = await a.s.buy('treasure@1');
    if (!r.ok) throw new Error('buy');
    const id = r.ticket.meta.id;
    const b = tab(kv);
    const ids = allAreas('treasure@1');
    await Promise.all([a.s.reveal(id, ids), b.s.reveal(id, ids)]);
    await Promise.all([a.s.sync(), b.s.sync()]);
    a.w.refresh();
    expect(a.w.balance).toBe(b0 - 10_000_000n + 50_000_000n);
    expect(a.w.entries().filter((e) => e.type === 'payout' && e.roundId === id)).toHaveLength(1);
  });

  it('every row of every ticket pays exactly its table prize through the wallet', async () => {
    for (const defId of ['lucky7s@1', 'neon@1', 'christmas@1', 'treasure@1']) {
      const def = getDef(defId)!;
      for (let i = -1; i < def.table.length; i++) {
        const kv = new MemKV();
        const draw = i < 0 ? def.total - 1 : rowDraw(defId, i);
        const t = tab(kv, new ForcedRng(draw), wallet(kv, { start: 10n ** 15n }));
        const b0 = t.w.balance;
        const r = await t.s.buy(defId);
        if (!r.ok) throw new Error(r.reason);
        await t.s.reveal(r.ticket.meta.id, allAreas(defId));
        const x = i < 0 ? 0 : compX(def, def.table[i].comp as AnyComp);
        expect(t.w.balance - b0).toBe(BigInt(def.price) * BigInt(x - 1));
      }
    }
  });
});

describe('held rounds (wallet holdOpenMs)', () => {
  it('a ticket left unscratched longer than the hold is settled by recovery with its real prize, and the store records it', async () => {
    const kv = new MemKV();
    const a = tab(kv, new ForcedRng(rowDraw('lucky7s@1', 1))); // bell 2x
    const b0 = a.w.balance;
    const r = await a.s.buy('lucky7s@1');
    if (!r.ok) throw new Error('buy');
    clock += HOLD_OPEN_MS + 1;
    const b = tab(kv);
    const out = await b.w.recover({ [G]: resolveTicket });
    expect(out).toEqual([{ roundId: r.ticket.meta.id, payout: 200_000n }]);
    await b.s.sync();
    expect(b.s.store.get(r.ticket.meta.id)).toMatchObject({ status: 'settled', auto: true, prize: '200000' });
    expect(b.w.balance).toBe(b0 + 100_000n);
    // scratching it afterwards pays nothing more
    await b.s.reveal(r.ticket.meta.id, allAreas('lucky7s@1'));
    expect(b.w.balance).toBe(b0 + 100_000n);
  });
  it('a held ticket does not block compaction forever: past 2x maxEntries recovery settles it', async () => {
    const kv = new MemKV();
    const w = wallet(kv, { maxEntries: 40, policies: { ...walletPolicies(), 'test-game': { maxReturnMultiple: 2 } } });
    const s = new ScratchService(bankOf(w), new TicketStore(kv, now), new SeededRng(5), now, uuid);
    const r = await s.buy('lucky7s@1');
    if (!r.ok) throw new Error('buy');
    for (let i = 0; i < 45; i++) {
      const id = `round-${uuid()}`;
      await w.reserve('test-game', { roundId: id, stake: 1000n, meta: {} });
      await w.settle('test-game', id, 1000n);
    }
    expect(w.pendingRounds()).toHaveLength(1);
    await w.recover({ [G]: resolveTicket });
    expect(w.pendingRounds()).toHaveLength(0);
    expect(w.verify()).toEqual([]);
  });
  it('the free refill does not wait for held tickets (other open rounds still block it)', async () => {
    const kv = new MemKV();
    const w = wallet(kv, { start: 1_000_000n, policies: { ...walletPolicies(), 'test-game': { maxReturnMultiple: 2 } } });
    const s = new ScratchService(bankOf(w), new TicketStore(kv, now), new SeededRng(5), now, uuid);
    expect((await s.buy('neon@1')).ok).toBe(true);
    expect(w.balance).toBe(0n);
    expect(w.canRefill()).toBe(true);
    expect(await w.refill()).toBe(true);
    expect(w.balance).toBe(1_000_000n);
    await w.reserve('test-game', { roundId: 'round-blocking-1', stake: 950_000n, meta: {} });
    expect(w.canRefill()).toBe(false);
  });
  it('other games recover exactly as before (dead tab settles at once, live tab is left alone)', async () => {
    const kv = new MemKV();
    const pol = { ...walletPolicies(), 'test-game': { maxReturnMultiple: 2, resolve: () => 1500n } };
    const w1 = wallet(kv, { policies: pol });
    await w1.reserve('test-game', { roundId: 'round-other-1', stake: 1000n, meta: {} });
    const alive = wallet(kv, { policies: pol, alive: true });
    expect(await alive.recover({ 'test-game': () => 1500n })).toEqual([]);
    const dead = wallet(kv, { policies: pol, alive: false });
    expect(await dead.recover({ 'test-game': () => 1500n })).toEqual([{ roundId: 'round-other-1', payout: 1500n }]);
  });
  it('an older build (no scratchers policy) on the same storage keeps the wallet, skips held tickets, and the new build settles them later', async () => {
    const kv = new MemKV();
    const a = tab(kv, new ForcedRng(rowDraw('lucky7s@1', 0)));
    const b0 = a.w.balance;
    const r = await a.s.buy('lucky7s@1');
    if (!r.ok) throw new Error('buy');
    const oldPolicies = walletPolicies();
    delete oldPolicies[G];
    clock += HOLD_OPEN_MS * 2;
    const old = wallet(kv, { policies: oldPolicies });
    expect(old.integrityIssue).toBeNull();
    expect(old.verify()).toEqual([]);
    expect(old.balance).toBe(b0 - 100_000n);
    const resolversOld = { 'royale-plinko': () => 0n };
    expect(await old.recover(resolversOld)).toEqual([]);
    expect(old.pendingRounds()).toHaveLength(1);
    expect(await old.settle(G, r.ticket.meta.id, 100_000n)).toEqual({ ok: false, reason: 'untrusted-game' });
    const b = tab(kv);
    await b.s.reveal(r.ticket.meta.id, allAreas('lucky7s@1'));
    expect(b.w.balance).toBe(b0);
  });
});

describe('large numbers and history', () => {
  it('exact BigInt prizes on a huge balance (top Treasure Hunt prize: 500B)', async () => {
    const kv = new MemKV();
    const start = 10n ** 24n + 7n;
    const t = tab(kv, new ForcedRng(rowDraw('treasure@1', 12)), wallet(kv, { start }));
    const r = await t.s.buy('treasure@1');
    if (!r.ok) throw new Error('buy');
    await t.s.reveal(r.ticket.meta.id, allAreas('treasure@1'));
    expect(t.w.balance).toBe(start - 10_000_000n + 500_000_000_000n);
    expect(t.w.balance.toString()).toBe('1000000000000499990000007');
  });
  it('My Tickets totals match the ledger and survive trimming', async () => {
    const kv = new MemKV();
    const t = tab(kv, new SeededRng(42), wallet(kv, { start: 10n ** 15n }));
    const b0 = t.w.balance;
    const count = KEEP_COMPLETED + 12;
    for (let i = 0; i < count; i++) {
      const r = await t.s.buy('lucky7s@1');
      if (!r.ok) throw new Error('buy');
      await t.s.reveal(r.ticket.meta.id, allAreas('lucky7s@1'));
    }
    const tot = t.s.store.totals();
    expect(tot.played).toBe(count);
    expect(BigInt(tot.spent)).toBe(100_000n * BigInt(count));
    expect(t.w.balance).toBe(b0 - BigInt(tot.spent) + BigInt(tot.won));
    expect(t.s.store.list().length).toBe(KEEP_COMPLETED);
  });
});
