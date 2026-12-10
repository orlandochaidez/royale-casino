import { describe, it, expect } from 'vitest';
import { BONUS, DROP_COSTS, MAX_RETURN_MULTIPLE, MYSTERY_BP, PAYOUT_BP, PRESENT_OUTCOMES, SPECIAL } from '../economy/config';
import { itemValue, mysteryBp, presentOutcome, resolveRound, stakeOfRound, validateRound, type PayItem } from '../economy/payout';
import { collect, newBonusState } from '../engine/bonuses';
import { DozerLedger } from '../economy/settlement';
import { MemKV, hubWallet, bankFor, uuid } from './helpers';

const it1 = (id: string, t: PayItem['t'], d = '100000', m = 1): PayItem => ({ id, t, d, m });

describe('payout mapping', () => {
  it('pays table bp x denomination, floor, exact BigInt', () => {
    expect(itemValue(it1('a', 'bronze'))).toBe(42_000n);
    expect(itemValue(it1('a', 'silver'))).toBe(100_000n);
    expect(itemValue(it1('a', 'gold'))).toBe(250_000n);
    expect(itemValue(it1('a', 'pink', '5000000'))).toBe(90_000_000n);
    expect(itemValue(it1('a', 'tree', '10000'))).toBe(80_000n);
    expect(itemValue(it1('x:jp', 'jackpot', '1000000'))).toBe(50_000_000n);
    for (const t of ['bronze', 'silver', 'gold', 'pink', 'tree', 'snowflake', 'bell', 'star'] as const)
      for (const d of DROP_COSTS) expect(itemValue(it1('k', t, d.toString()))).toBe((d * BigInt(PAYOUT_BP[t])) / 10_000n);
  });
  it('mystery and present outcomes are fixed by the collection id (verifiable, same every time)', () => {
    for (let i = 0; i < 200; i++) {
      const id = `m${i}`;
      expect(MYSTERY_BP).toContain(mysteryBp(id));
      expect(mysteryBp(id)).toBe(mysteryBp(id));
      expect(itemValue(it1(id, 'green', '10000'))).toBe((10_000n * BigInt(mysteryBp(id))) / 10_000n);
      const o = presentOutcome(id);
      expect(PRESENT_OUTCOMES).toContainEqual(o);
      expect(itemValue(it1(id, 'present', '10000'))).toBe(o.kind === 'cash' ? (10_000n * BigInt(o.bp)) / 10_000n : 0n);
    }
  });
  it('multiplier applies only to bronze/silver/gold and only at the configured value', () => {
    expect(itemValue(it1('a', 'gold', '100000', 2))).toBe(500_000n);
    const meta = (items: PayItem[]) => ({ v: 1, dropId: 'cd-12345678', cost: '100000', items });
    expect(validateRound(meta([it1('a', 'gold', '100000', 2)]))).toBe(true);
    expect(validateRound(meta([it1('a', 'pink', '100000', 2)]))).toBe(false);
    expect(validateRound(meta([it1('a', 'gold', '100000', 3)]))).toBe(false);
  });
  it('rejects malformed rounds: unknown cost/denom/type, duplicate ids, fake jackpots', () => {
    const ok = { v: 1, dropId: 'cd-12345678', cost: '100000', items: [it1('a', 'bronze')] };
    expect(validateRound(ok)).toBe(true);
    expect(resolveRound(ok)).toBe(42_000n);
    expect(stakeOfRound(ok)).toBe(100_000n);
    expect(validateRound({ ...ok, cost: '123' })).toBe(false);
    expect(validateRound({ ...ok, items: [it1('a', 'bronze', '7')] })).toBe(false);
    expect(validateRound({ ...ok, items: [{ ...it1('a', 'bronze'), t: 'diamond' }] })).toBe(false);
    expect(validateRound({ ...ok, items: [it1('a', 'bronze'), it1('a', 'bronze')] })).toBe(false);
    expect(validateRound({ ...ok, items: [it1('a', 'jackpot')] })).toBe(false);
    expect(() => resolveRound({ ...ok, items: [it1('a', 'bronze'), it1('a', 'bronze')] })).toThrow();
  });
  it('the largest single item always fits the per-round cap of the smallest drop', () => {
    const big = itemValue(it1('z:jp', 'jackpot', DROP_COSTS[DROP_COSTS.length - 1].toString()));
    expect(big <= DROP_COSTS[0] * BigInt(MAX_RETURN_MULTIPLE)).toBe(true);
  });
});

describe('bonuses', () => {
  it('Snowflake starts the Candy Cane Multiplier for the next N regular coins', () => {
    const st = newBonusState();
    expect(collect(st, { uid: 's', t: 'snowflake', d: '10000' }).triggered).toContain('candy-cane');
    expect(st.candy).toBe(BONUS.candyCane.coins);
    expect(collect(st, { uid: 'p', t: 'pink', d: '10000' }).items[0].m).toBe(1); // not eligible, does not use it up
    for (let i = 0; i < BONUS.candyCane.coins; i++) expect(collect(st, { uid: `b${i}`, t: 'bronze', d: '10000' }).items[0].m).toBe(2);
    expect(collect(st, { uid: 'after', t: 'bronze', d: '10000' }).items[0].m).toBe(1);
  });
  it("Golden Bell queues Santa's Gold Rush gold coins at the bell's denomination", () => {
    const st = newBonusState();
    expect(collect(st, { uid: 'b', t: 'bell', d: '500000' }).triggered).toContain('gold-rush');
    expect(st.queue).toHaveLength(BONUS.goldRush.coins);
    expect(st.queue.every((q) => q.t === 'gold' && q.d === '500000')).toBe(true);
  });
  it('Present Rain queues free coins only for rain presents', () => {
    let rain = 0, cash = 0;
    for (let i = 0; i < 100; i++) {
      const st = newBonusState();
      const r = collect(st, { uid: `pr${i}`, t: 'present', d: '10000' });
      if (presentOutcome(`pr${i}`).kind === 'rain') {
        rain++;
        expect(r.triggered).toContain('present-rain');
        expect(st.queue).toHaveLength(BONUS.presentRain.coins);
      } else {
        cash++;
        expect(st.queue).toHaveLength(0);
      }
    }
    expect(rain).toBeGreaterThan(0);
    expect(cash).toBeGreaterThan(0);
  });
  it('Stars fill the meter and start the Christmas bonus round', () => {
    const st = newBonusState();
    for (let i = 0; i < BONUS.stars.needed - 1; i++) expect(collect(st, { uid: `s${i}`, t: 'star', d: '10000' }).triggered).not.toContain('christmas-round');
    const r = collect(st, { uid: 'slast', t: 'star', d: '10000' });
    expect(r.triggered).toContain('christmas-round');
    expect(st.stars).toBe(0);
    expect(st.queue).toHaveLength(BONUS.stars.roundCoins);
    expect(st.candy).toBe(BONUS.candyCane.coins);
  });
  it('a full set of specials pays the Christmas Jackpot once, then resets', () => {
    const st = newBonusState();
    let jp: PayItem[] = [];
    SPECIAL.forEach((t, i) => {
      const r = collect(st, { uid: `j${i}`, t, d: '50000' });
      jp = r.items.filter((x) => x.t === 'jackpot');
      if (i < SPECIAL.length - 1) expect(jp).toHaveLength(0);
    });
    expect(jp).toEqual([{ id: `j${SPECIAL.length - 1}:jp`, t: 'jackpot', d: '50000', m: 1 }]);
    expect(itemValue(jp[0])).toBe(2_500_000n);
    expect(st.set).toEqual([]);
  });
  it('big collections trigger the Snowfall Celebration (visual only)', () => {
    expect(collect(newBonusState(), { uid: 'p', t: 'pink', d: '10000' }).triggered).toContain('celebration');
    expect(collect(newBonusState(), { uid: 'b', t: 'bronze', d: '10000' }).triggered).not.toContain('celebration');
  });
});

describe('ledger idempotency (with the real hub wallet)', () => {
  it('a collection id is accepted once, ever (also after reload)', () => {
    const kv = new MemKV();
    const l = new DozerLedger(kv, 'k', uuid);
    expect(l.record([it1('m.1', 'gold')])).toHaveLength(1);
    expect(l.record([it1('m.1', 'gold')])).toHaveLength(0);
    const l2 = new DozerLedger(kv, 'k', uuid);
    expect(l2.record([it1('m.1', 'gold')])).toHaveLength(0);
    expect(l2.trayValue()).toBe(250_000n);
  });
  it('a drop debits its cost exactly once, even when committed again; the tray is paid instantly, once', async () => {
    const kv = new MemKV();
    const w = hubWallet(kv);
    const bank = bankFor(w);
    const l = new DozerLedger(kv, 'k', uuid);
    l.record([it1('m.1', 'gold'), it1('m.2', 'bronze')]);
    const start = w.balance;
    // instant payout: no drop needed
    expect(await l.flush(bank)).toMatchObject({ ok: true, paid: 292_000n });
    expect(l.trayValue()).toBe(0n);
    expect(w.balance).toBe(start + 292_000n);
    expect(await l.flush(bank)).toMatchObject({ ok: true, paid: 0n });
    // a drop is a plain stake now (it carries no tray items)
    const i = l.begin(100_000n, 0);
    expect(i.items).toEqual([]);
    const a = await l.commit(bank, i);
    expect(a).toMatchObject({ ok: true, payout: 0n, replayed: false });
    expect(w.balance).toBe(start + 292_000n - 100_000n);
    const b = await l.commit(bank, i); // replay after a "crash"
    expect(b).toMatchObject({ ok: true, replayed: true });
    expect(w.balance).toBe(start + 292_000n - 100_000n);
    expect(BigInt(l.s.totals.won)).toBe(292_000n);
    expect(l.s.totals.drops).toBe(1);
    // a fresh ledger over a stale copy of the tray (crash before the clear was saved) is told "already paid"
    const l2 = new DozerLedger(new MemKV(), 'k', uuid);
    l2.record([it1('m.1', 'gold'), it1('m.2', 'bronze')]);
    expect(await l2.flush(bank)).toMatchObject({ ok: true, paid: 0n });
    expect(l2.s.tray).toHaveLength(0);
    expect(w.balance).toBe(start + 292_000n - 100_000n);
  });
  it('the wallet refuses a payout that does not match the round data', async () => {
    const w = hubWallet(new MemKV());
    const meta = { v: 1, dropId: 'cd-aaaaaaaa', cost: '100000', items: [it1('m.9', 'bronze')] };
    expect((await w.reserve('royale-coin-dozer', { roundId: 'cd-aaaaaaaa', stake: 100_000n, meta })).ok).toBe(true);
    const bad = await w.settle('royale-coin-dozer', 'cd-aaaaaaaa', 9_999_999n);
    expect(bad).toMatchObject({ ok: false, reason: 'bad-payout' });
    expect((await w.settle('royale-coin-dozer', 'cd-aaaaaaaa', 42_000n)).ok).toBe(true);
  });
  it('a drop the wallet refuses returns its items to the tray and takes nothing', async () => {
    const kv = new MemKV();
    const w = hubWallet(kv, 50_000n);
    const l = new DozerLedger(kv, 'k', uuid);
    l.record([it1('m.1', 'silver')]);
    const i = l.begin(100_000n, 0);
    const r = await l.commit(bankFor(w), i);
    expect(r).toMatchObject({ ok: false, reason: 'insufficient' });
    expect(w.balance).toBe(50_000n);
    expect(l.trayValue()).toBe(100_000n);
    expect(l.intents()).toHaveLength(0);
  });
  it('an interrupted round from an older build (tray items in the round) is settled by the hub recovery with the same exact payout', async () => {
    const kv = new MemKV();
    const w = hubWallet(kv, 5_000_000_000n, 'dead-tab');
    const l = new DozerLedger(kv, 'k', uuid);
    const i = l.begin(100_000n, 0);
    i.items = [it1('m.1', 'gold')]; // what an older build wrote: the drop paid the tray
    l.persist();
    // reserve only (tab dies before settle)
    await w.reserve('royale-coin-dozer', { roundId: i.dropId, stake: 100_000n, meta: DozerLedger.meta(i) });
    const w2 = hubWallet(kv, 5_000_000_000n, 'new-tab');
    const rec = await w2.recover({ 'royale-coin-dozer': dozerPolicyResolve });
    expect(rec).toEqual([{ roundId: i.dropId, payout: 250_000n }]);
    expect(w2.balance).toBe(5_000_000_000n - 100_000n + 250_000n);
    // and the dozer's own replay then pays nothing more
    const again = await new DozerLedger(kv, 'k', uuid).commit(bankFor(w2), i);
    expect(again.ok).toBe(true);
    expect(w2.balance).toBe(5_000_000_000n - 100_000n + 250_000n);
  });
});
import { dozerPolicy } from '../adapter/policy';
const dozerPolicyResolve = (m: unknown) => dozerPolicy.resolve(m);
