/**
 * Credit-only collection settlement (Coin Dozer instant tray payout): the wallet records each collection by id under
 * the game's rules and pays it by id, pricing it itself. Exactly once per id across repeats, reloads and tabs.
 */
import { describe, it, expect } from 'vitest';
import { Wallet, WALLET_KEY, LEGACY_WALLET_KEY, COLLECTION_ROUND_PREFIX, type KV, type LockLike } from '../src/wallet/Wallet';
import { LocalMutex, StorageLeaseLock } from '../src/wallet/locks';
import { verifyState, downcastToV1 } from '../src/wallet/ledger';
import { walletPolicies } from '../src/games/registry';
import { dozerPolicy } from '../src/games/coin-dozer/adapter/policy';
import { itemValue, type PayItem } from '../src/games/coin-dozer/economy/payout';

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
const G = 'royale-coin-dozer';
const tab = (kv: KV, lock: LockLike = new LocalMutex()) =>
  new Wallet({ storage: kv, lock, tabId: `tab-${++n}`, policies: walletPolicies(), uuid, startingBalance: 1_000_000_000n });
const item = (id: string, t: PayItem['t'] = 'gold', d = '100000', m = 1): PayItem => ({ id, t, d, m });
const pay = async (w: Wallet, items: PayItem[]) => {
  const r = await w.recordCollections(G, items);
  if (!r.ok) return r;
  return w.settleCollection(G, items.map((i) => i.id));
};

describe('wallet: credit-only collections', () => {
  it('pays a recorded collection once, priced by the wallet from the payout table', async () => {
    const kv = new MemKV(), w = tab(kv);
    const start = w.balance;
    const it1 = item('m1.5', 'gold', '100000'); // 2.5x
    const it2 = item('m1.6', 'silver', '50000', 2); // 1x x2 Candy Cane
    const r = await pay(w, [it1, it2]);
    expect(r).toMatchObject({ ok: true, paid: 250_000n + 100_000n, settled: ['m1.5', 'm1.6'], already: [] });
    expect(w.balance).toBe(start + 350_000n);
    expect(itemValue(it1) + itemValue(it2)).toBe(350_000n);
    // the payment is a zero-stake round: bet 0 + payout, in the hash chain
    const rows = w.entries().filter((e) => e.roundId.startsWith(COLLECTION_ROUND_PREFIX));
    expect(rows.map((e) => [e.type, e.amount])).toEqual([['payout', '350000'], ['bet', '0']]);
    expect(w.verify()).toEqual([]);
    expect(w.pendingRounds()).toHaveLength(0);
    expect(w.pendingCollections()).toEqual([]);
  });

  it('a duplicate (same call again, or the same id recorded again) pays nothing', async () => {
    const kv = new MemKV(), w = tab(kv);
    const it1 = item('m1.7', 'pink', '10000');
    await pay(w, [it1]);
    const b = w.balance;
    expect(await w.settleCollection(G, ['m1.7'])).toMatchObject({ ok: true, paid: 0n, settled: [], already: ['m1.7'] });
    expect(await w.recordCollections(G, [it1])).toMatchObject({ ok: true, accepted: [], known: ['m1.7'] });
    expect(await w.recordCollections(G, [{ ...it1, t: 'gold' }])).toMatchObject({ ok: true, accepted: [] }); // a changed record under a paid id is ignored
    expect(await w.settleCollection(G, ['m1.7', 'm1.7'])).toMatchObject({ ok: true, paid: 0n });
    expect(w.balance).toBe(b);
    // the same id twice in one record call is accepted once
    expect(await pay(w, [item('m1.8'), item('m1.8')])).toMatchObject({ ok: true, paid: 250_000n });
    expect(w.balance).toBe(b + 250_000n);
  });

  it('replay after a reload: recorded-but-unpaid survives and is paid once; paid ids stay paid', async () => {
    const kv = new MemKV(), w = tab(kv);
    const a = item('m2.1', 'tree', '10000'), c = item('m2.2', 'bronze', '1000000');
    await pay(w, [a]);
    expect(await w.recordCollections(G, [c])).toMatchObject({ ok: true, accepted: ['m2.2'] });
    const bal = w.balance;
    // reload: a brand-new wallet object over the same storage
    const w2 = tab(kv);
    expect(w2.balance).toBe(bal);
    expect(w2.pendingCollections(G)).toEqual(['m2.2']);
    expect(await pay(w2, [a, c])).toMatchObject({ ok: true, paid: 420_000n, settled: ['m2.2'], already: ['m2.1'] });
    const w3 = tab(kv);
    expect(await pay(w3, [a, c])).toMatchObject({ ok: true, paid: 0n });
    expect(w3.balance).toBe(bal + 420_000n);
    expect(w3.verify()).toEqual([]);
  });

  it('refuses unknown ids, other games, arbitrary records and amounts', async () => {
    const kv = new MemKV(), w = tab(kv);
    const b = w.balance;
    // never recorded: the whole call is refused, nothing paid (even alongside a valid one)
    await w.recordCollections(G, [item('m3.1')]);
    expect(await w.settleCollection(G, ['m3.1', 'm3.999'])).toEqual({ ok: false, reason: 'unknown-collection' });
    expect(w.pendingCollections()).toEqual(['m3.1']);
    // malformed records: unknown type, unknown denomination, multiplier on a special, fake jackpot id, an amount field
    for (const bad of [
      { id: 'm3.2', t: 'diamond', d: '100000', m: 1 },
      { id: 'm3.3', t: 'gold', d: '123', m: 1 },
      { id: 'm3.4', t: 'tree', d: '100000', m: 2 },
      { id: 'm3.5', t: 'jackpot', d: '100000', m: 1 },
      { id: 'm3.6', t: 'gold', d: '100000', m: 1000 },
      { id: 'col:x', t: 'gold', d: '100000', m: 1 },
      'm3.7',
      null,
    ])
      expect(await w.recordCollections(G, [bad as any])).toEqual({ ok: false, reason: 'bad-item' });
    // there is no amount parameter: extra fields do not change what is paid
    await w.recordCollections(G, [{ ...item('m3.8', 'bronze', '10000'), amount: '999999999' } as any]);
    expect(await w.settleCollection(G, ['m3.8'])).toMatchObject({ ok: true, paid: 4_200n });
    // games without a collection policy, and unregistered games, cannot record or settle
    expect(await w.recordCollections('royale-roulette', [item('r.1')])).toEqual({ ok: false, reason: 'no-collections' });
    expect(await w.settleCollection('royale-plinko', ['m3.1'])).toEqual({ ok: false, reason: 'no-collections' });
    expect(await w.recordCollections('evil', [item('e.1')])).toEqual({ ok: false, reason: 'untrusted-game' });
    expect(await w.settleCollection('evil', ['m3.1'])).toEqual({ ok: false, reason: 'untrusted-game' });
    // oversized batches
    expect(await w.recordCollections(G, Array.from({ length: 201 }, (_, i) => item(`m4.${i}`)))).toEqual({ ok: false, reason: 'limit' });
    expect(w.balance).toBe(b + 4_200n);
    expect(w.verify()).toEqual([]);
  });

  it('a tampered recorded item is re-checked at settle time and refused', async () => {
    const kv = new MemKV(), w = tab(kv);
    await w.recordCollections(G, [item('m5.1', 'bronze', '10000')]);
    const s = JSON.parse(kv.getItem(WALLET_KEY)!);
    s.collections.pending['m5.1'].item.t = 'jackpot';
    kv.setItem(WALLET_KEY, JSON.stringify(s));
    const w2 = tab(kv);
    const b = w2.balance;
    expect(await w2.settleCollection(G, ['m5.1'])).toEqual({ ok: false, reason: 'bad-item' });
    expect(w2.balance).toBe(b);
  });

  it('two tabs settling the same collections concurrently pay once (shared lock)', async () => {
    const kv = new MemKV();
    const a = tab(kv, new StorageLeaseLock(kv, 'rc', 'A', { settleMs: 5 }));
    const b = tab(kv, new StorageLeaseLock(kv, 'rc', 'B', { settleMs: 5 }));
    const start = a.balance;
    const items = [item('m6.1', 'gold', '1000000'), item('m6.2', 'silver', '1000000')];
    const [ra, rb] = await Promise.all([pay(a, items), pay(b, items)]);
    const paid = [ra, rb].reduce((x, r) => x + (r.ok && 'paid' in r ? r.paid : 0n), 0n);
    expect(paid).toBe(3_500_000n);
    const w = tab(kv);
    expect(w.balance).toBe(start + 3_500_000n);
    expect(w.entries().filter((e) => e.type === 'payout' && e.roundId.startsWith(COLLECTION_ROUND_PREFIX))).toHaveLength(1);
    expect(w.verify()).toEqual([]);
  });

  it('collections coexist with staked rounds, compaction and the legacy (v1) format', async () => {
    const kv = new MemKV(), w = tab(kv);
    for (let i = 0; i < 30; i++) {
      await pay(w, [item(`m7.${i}`, 'bronze', '10000')]);
      const rid = `cd-${uuid()}`;
      const meta = { v: 1, dropId: rid, cost: '10000', items: [] };
      expect((await w.reserve(G, { roundId: rid, stake: 10_000n, meta })).ok).toBe(true);
      expect((await w.settle(G, rid, 0n)).ok).toBe(true);
    }
    expect(w.verify()).toEqual([]);
    // the stored ledger still verifies with the unchanged integrity check (older builds read it the same way)
    expect(verifyState(JSON.parse(kv.getItem(WALLET_KEY)!))).toEqual([]);
    // a legacy v1 wallet keeps its collection tables through its own write path
    const kv1 = new MemKV();
    kv1.setItem(LEGACY_WALLET_KEY, JSON.stringify(downcastToV1(JSON.parse(kv.getItem(WALLET_KEY)!))));
    const l = tab(kv1);
    expect(l.storageFormat).toBe('v1');
    expect(await pay(l, [item('m7.0')])).toMatchObject({ ok: true, paid: 0n, already: ['m7.0'] });
    expect(await pay(l, [item('m7.100', 'silver', '10000')])).toMatchObject({ ok: true, paid: 10_000n });
    expect(tab(kv1).isCollectionSettled('m7.100')).toBe(true);
  });

  it('the dozer policy caps a single item at the 50x jackpot on the biggest coin', () => {
    expect(BigInt(dozerPolicy.collection.maxItemValue)).toBe(250_000_000n);
    expect(itemValue(item('m8.1:jp', 'jackpot', '5000000'))).toBe(250_000_000n);
  });
});
