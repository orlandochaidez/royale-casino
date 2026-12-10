import { describe, it, expect, beforeAll } from 'vitest';
import { loadRapier, type Rapier } from '../physics/rapier';
import { DozerController } from '../engine/controller';
import { DozerLedger } from '../economy/settlement';
import { itemValue } from '../economy/payout';
import { MemKV, hubWallet, bankFor, uuid, clock } from './helpers';

let R: Rapier;
beforeAll(async () => {
  R = await loadRapier();
});
const PREFIX = 'royale-casino:coin-dozer:';
const open = (kv: MemKV, w: ReturnType<typeof hubWallet>, c = clock(), seed = 7, fill = 60) =>
  DozerController.open({ R, bank: bankFor(w), kv, prefix: PREFIX, seed, uuid, now: c.now, fill });
const run = (ctl: DozerController, c: ReturnType<typeof clock>, steps: number) => {
  for (let i = 0; i < steps; i++) {
    c.tick(1000 / 60);
    ctl.advance(1 / 60);
  }
};

describe('controller: drops, wallet, rate limit', () => {
  it('debits on drop, puts exactly one player coin in, and pays every collection through the wallet', async () => {
    const kv = new MemKV(), w = hubWallet(kv), c = clock();
    const ctl = await open(kv, w, c);
    const before = w.balance;
    const r = await ctl.drop(0, 100_000n);
    expect(r.ok).toBe(true);
    expect(w.balance).toBe(before - 100_000n);
    expect(ctl.game.hasDrop((r as any).dropId)).toBe(true);
    // drive the machine; collections are paid by the wallet as they land (drop rounds pay nothing themselves)
    let staked = 100_000n, dropPaid = 0n;
    for (let k = 0; k < 40; k++) {
      run(ctl, c, 20);
      const d = await ctl.drop(-2 + (k % 5), 100_000n);
      if (d.ok) {
        dropPaid += d.payout;
        staked += 100_000n;
      }
    }
    await ctl.flush();
    expect(dropPaid).toBe(0n);
    expect(ctl.ledger.s.tray).toHaveLength(0);
    const won = BigInt(ctl.ledger.s.totals.won);
    expect(w.balance).toBe(before - staked + won);
    expect(w.verify()).toEqual([]);
    ctl.dispose();
  });
  it('rapid drops are rate limited and never double-charge', async () => {
    const kv = new MemKV(), w = hubWallet(kv), c = clock();
    const ctl = await open(kv, w, c);
    const before = w.balance;
    const rs = await Promise.all(Array.from({ length: 30 }, () => ctl.drop(1, 10_000n)));
    const ok = rs.filter((r) => r.ok).length;
    expect(ok).toBeLessThanOrEqual(8);
    expect(ok).toBeGreaterThan(0);
    expect(rs.some((r) => !r.ok && r.reason === 'rate')).toBe(true);
    expect(w.balance).toBe(before - BigInt(ok) * 10_000n + rs.reduce((a, r) => a + (r.ok ? r.payout : 0n), 0n));
    ctl.dispose();
  });
  it('refuses a drop it cannot afford, without touching the machine', async () => {
    const kv = new MemKV(), w = hubWallet(kv, 20_000n), c = clock();
    const ctl = await open(kv, w, c);
    const n = ctl.game.coinCount;
    expect(await ctl.drop(0, 50_000n)).toMatchObject({ ok: false, reason: 'insufficient' });
    expect(ctl.game.coinCount).toBe(n);
    ctl.dispose();
  });
});

describe('instant tray payout', () => {
  it('a coin reaching the tray is credited without another drop, exactly once', async () => {
    const kv = new MemKV(), w = hubWallet(kv), c = clock();
    const ctl = await open(kv, w, c, 7, 130);
    const paid: bigint[] = [];
    ctl.onPaid((p) => paid.push(p.paid));
    for (let k = 0; k < 60 && BigInt(ctl.ledger.s.totals.won) === 0n; k++) {
      await ctl.drop(0, 100_000n);
      run(ctl, c, 30);
      await ctl.flush();
    }
    const won = BigInt(ctl.ledger.s.totals.won);
    expect(won).toBeGreaterThan(0n);
    // now no more drops: let the machine push, then pay what lands
    const balBefore = w.balance;
    const wonBefore = won;
    run(ctl, c, 600);
    await ctl.flush();
    const extra = BigInt(ctl.ledger.s.totals.won) - wonBefore;
    expect(w.balance).toBe(balBefore + extra);
    expect(ctl.ledger.s.tray).toHaveLength(0);
    expect(paid.reduce((a, b) => a + b, 0n)).toBe(BigInt(ctl.ledger.s.totals.won));
    // flushing again pays nothing
    const b2 = w.balance;
    await ctl.flush();
    expect(w.balance).toBe(b2);
    expect(w.verify()).toEqual([]);
    ctl.dispose();
  });

  it('a crash after the wallet paid but before the tray was cleared does not pay again on reload', async () => {
    const kv = new MemKV(), w = hubWallet(kv), c = clock();
    const ctl = await open(kv, w, c, 7, 130);
    ctl.flushDelayMs = 1e9; // no automatic flush in this test
    for (let k = 0; k < 80 && ctl.ledger.s.tray.length === 0; k++) {
      await ctl.drop(0, 100_000n);
      run(ctl, c, 30);
    }
    expect(ctl.ledger.s.tray.length).toBeGreaterThan(0);
    const ledgerBefore = kv.getItem(PREFIX + 'ledger')!; // tray still full on disk
    const items = [...ctl.ledger.s.tray];
    const value = ctl.ledger.trayValue();
    const b0 = w.balance;
    await ctl.flush();
    expect(w.balance).toBe(b0 + value);
    ctl.save(true);
    kv.setItem(PREFIX + 'ledger', ledgerBefore); // crash: the tray clear never reached storage
    const w2 = hubWallet(kv);
    const ctl2 = await open(kv, w2, c); // open() pays the saved tray: the wallet answers "already paid"
    expect(ctl2.ledger.s.tray).toHaveLength(0);
    expect(w2.balance).toBe(b0 + value);
    expect(items.every((i) => w2.isCollectionSettled(i.id))).toBe(true);
    expect(w2.verify()).toEqual([]);
    ctl.dispose();
    ctl2.dispose();
  });

  it('a crash after recording but before paying is paid once on reload', async () => {
    const kv = new MemKV(), w = hubWallet(kv), c = clock();
    const ctl = await open(kv, w, c, 7, 130);
    ctl.flushDelayMs = 1e9;
    for (let k = 0; k < 80 && ctl.ledger.s.tray.length === 0; k++) {
      await ctl.drop(0, 100_000n);
      run(ctl, c, 30);
    }
    const value = ctl.ledger.trayValue();
    expect(value).toBeGreaterThanOrEqual(0n);
    const b0 = w.balance;
    expect((await w.recordCollections('royale-coin-dozer', ctl.ledger.s.tray)).ok).toBe(true); // then the tab died
    ctl.save(true);
    const w2 = hubWallet(kv);
    const ctl2 = await open(kv, w2, c);
    expect(w2.balance).toBe(b0 + value);
    const w3 = hubWallet(kv);
    const ctl3 = await open(kv, w3, c);
    expect(w3.balance).toBe(b0 + value);
    ctl.dispose();
    ctl2.dispose();
    ctl3.dispose();
  });

  it('two tabs running the same saved machine are paid once per coin', async () => {
    const kv = new MemKV(), c = clock();
    const ctl0 = await open(kv, hubWallet(kv), c, 7, 130);
    ctl0.save(true);
    ctl0.dispose();
    await new Promise((r) => setTimeout(r, 0));
    const wa = hubWallet(kv), wb = hubWallet(kv);
    const a = await open(kv, wa, c, 1), b = await open(kv, wb, c, 1);
    a.flushDelayMs = b.flushDelayMs = 1e9;
    const start = hubWallet(kv).balance;
    // both tabs restored the same snapshot, so both push the same coins off: same collection ids in each tab
    const coins = [...a.game.coins.values()].slice(0, 6);
    expect(coins.length).toBe(6);
    const items = coins.map((m) => ({ id: `${a.game.machineId}.${m.id}`, t: m.t, d: m.d, m: 1 }));
    a.game.onItems(items);
    b.game.onItems(items);
    expect(a.ledger.s.tray).toHaveLength(6);
    expect(b.ledger.s.tray).toHaveLength(6);
    await Promise.all([a.flush(), b.flush()]);
    let expected = 0n;
    for (const it of items) expected += itemValue(it);
    expect(hubWallet(kv).balance).toBe(start + expected);
    expect(BigInt(a.ledger.s.totals.won) + BigInt(b.ledger.s.totals.won)).toBe(expected);
    expect(a.ledger.s.tray).toHaveLength(0);
    expect(b.ledger.s.tray).toHaveLength(0);
    a.dispose();
    b.dispose();
  });
});

describe('save / restore', () => {
  it('restores coins, poses, bonus state and stats after a reload, with no double payment', async () => {
    const kv = new MemKV(), w = hubWallet(kv), c = clock();
    const ctl = await open(kv, w, c);
    for (let k = 0; k < 20; k++) {
      await ctl.drop(0, 50_000n);
      run(ctl, c, 15);
    }
    ctl.save(true);
    const snapCoins = ctl.game.coinCount;
    const balance = w.balance;
    const tray = ctl.ledger.trayValue();
    const fp = ctl.game.snapshot().coins.map((x) => x.id).sort().join(',');
    // reload (no dispose: like a tab that was killed)
    const ctl2 = await open(kv, hubWallet(kv), c, 99);
    expect(ctl2.restoreKind).toBe('restored');
    expect(ctl2.game.coinCount).toBe(snapCoins);
    expect(ctl2.game.snapshot().coins.map((x) => x.id).sort().join(',')).toBe(fp);
    expect(ctl2.ledger.trayValue()).toBe(tray);
    expect(w.balance).toBe(balance);
    ctl2.dispose();
  });
  it('a coin collected after the last snapshot is not in the machine again after a reload (no double collection)', async () => {
    const kv = new MemKV(), w = hubWallet(kv), c = clock();
    const ctl = await open(kv, w, c, 7, 130);
    ctl.save(true);
    const old = kv.getItem(PREFIX + 'machine')!;
    let collected = 0;
    ctl.on((e) => e.k === 'collect' && e.id < 200 && collected++);
    for (let k = 0; k < 200 && collected === 0; k++) {
      await ctl.drop(0, 10_000n);
      run(ctl, c, 30);
    }
    expect(collected).toBeGreaterThan(0);
    const trayIds = ctl.ledger.s.tray.map((t) => t.id);
    kv.setItem(PREFIX + 'machine', old); // crash: only the old snapshot survived
    const ctl2 = await open(kv, hubWallet(kv), c);
    expect(ctl2.recovered.removedCollected).toBeGreaterThan(0);
    for (const id of trayIds.filter((x) => !x.endsWith(':jp'))) expect(ctl2.game.coins.has(Number(id.split('.')[1]))).toBe(false);
    ctl2.dispose();
  });
  it('a drop interrupted after the stake was taken is replayed (coin put in), never charged twice', async () => {
    const kv = new MemKV(), w = hubWallet(kv), c = clock();
    const ctl = await open(kv, w, c);
    ctl.save(true);
    const before = w.balance;
    // crash between "wallet took the stake" and "coin in machine + saved"
    const i = ctl.ledger.begin(100_000n, 1.5);
    await w.reserve('royale-coin-dozer', { roundId: i.dropId, stake: 100_000n, meta: DozerLedger.meta(i) });
    const ctl2 = await open(kv, hubWallet(kv), c);
    expect(ctl2.recovered.drops).toBe(1);
    expect(ctl2.game.hasDrop(i.dropId)).toBe(true);
    expect(ctl2.ledger.intents()).toHaveLength(0);
    expect(w.balance).toBe(before - 100_000n);
    const ctl3 = await open(kv, hubWallet(kv), c);
    expect(ctl3.recovered.drops).toBe(0);
    expect(w.balance).toBe(before - 100_000n);
  });
  it('a drop interrupted before the wallet was asked is completed on reload (wager not discarded)', async () => {
    const kv = new MemKV(), w = hubWallet(kv), c = clock();
    const ctl = await open(kv, w, c);
    ctl.save(true);
    const before = w.balance;
    const i = ctl.ledger.begin(50_000n, -1);
    const w2 = hubWallet(kv);
    const ctl2 = await open(kv, w2, c);
    expect(ctl2.game.hasDrop(i.dropId)).toBe(true);
    expect(w2.balance).toBe(before - 50_000n);
  });
  it('an interrupted bonus (Gold Rush coins still queued) survives a reload', async () => {
    const kv = new MemKV(), w = hubWallet(kv), c = clock();
    const ctl = await open(kv, w, c);
    ctl.game.bonus.queue.push(...Array.from({ length: 6 }, () => ({ t: 'gold' as const, d: '100000', why: 'gold-rush' as const })));
    ctl.save(true);
    const ctl2 = await open(kv, hubWallet(kv), c);
    expect(ctl2.game.bonus.queue).toHaveLength(6);
    let golds = 0;
    ctl2.on((e) => e.k === 'drop' && e.src === 'bonus' && e.t === 'gold' && golds++);
    run(ctl2, c, 60);
    expect(golds).toBe(6);
  });
  it('a corrupt snapshot falls back to a fresh layout of the same coins (accounting preserved)', async () => {
    const kv = new MemKV(), w = hubWallet(kv), c = clock();
    const ctl = await open(kv, w, c);
    for (let k = 0; k < 5; k++) await ctl.drop(0, 100_000n);
    ctl.save(true);
    const snap = JSON.parse(kv.getItem(PREFIX + 'machine')!);
    const ids = snap.coins.map((x: any) => x.id).sort();
    snap.coins[0].s.p = [NaN, 0, 0];
    kv.setItem(PREFIX + 'machine', JSON.stringify(snap));
    const ctl2 = await open(kv, hubWallet(kv), c);
    expect(ctl2.restoreKind).toBe('relayout');
    const after = ctl2.game.snapshot().coins.map((x) => x.id);
    // every coin that was not pushed off while settling is kept with its metadata
    expect(after.every((id) => ids.includes(id))).toBe(true);
    expect(after.length).toBeGreaterThan(ids.length * 0.8);
    const garbage = await (async () => {
      kv.setItem(PREFIX + 'machine', '{not json');
      return open(kv, hubWallet(kv), c);
    })();
    expect(garbage.restoreKind).toBe('new');
  });
});
