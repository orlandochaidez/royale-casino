/** DozerBank backed by the hub's shared Royale Coins wallet (pure: the wallet instance is passed in). */
import type { Wallet } from '../../../wallet/Wallet';
import { PERMANENT_COLLECTION_FAILURES, PERMANENT_SETTLE_FAILURES } from '../../../wallet/Wallet';
import type { DozerBank } from './bank';

const permanent = (list: readonly string[], reason: string) => list.includes(reason);

export function walletBank(wallet: Wallet, gameId: string): DozerBank {
  return {
    get balance() {
      return wallet.balance;
    },
    async reserve(roundId, stake, meta) {
      const r = await wallet.reserve(gameId, { roundId, stake, meta });
      return r.ok ? { ok: true } : { ok: false, reason: r.reason };
    },
    async settle(roundId, payout) {
      const r = await wallet.settle(gameId, roundId, payout);
      if (r.ok) return { ok: true, already: r.already };
      return { ok: false, reason: r.reason, retryable: !permanent(PERMANENT_SETTLE_FAILURES, r.reason) };
    },
    async collect(items) {
      // 1) the wallet records what was collected (rule-checked, once per id); 2) it pays those ids, pricing them itself
      const rec = await wallet.recordCollections(gameId, items);
      if (!rec.ok) return { ok: false, reason: rec.reason, retryable: !permanent(PERMANENT_COLLECTION_FAILURES, rec.reason) };
      const r = await wallet.settleCollection(gameId, items.map((i) => i.id));
      if (!r.ok) return { ok: false, reason: r.reason, retryable: !permanent(PERMANENT_COLLECTION_FAILURES, r.reason) };
      return { ok: true, paid: r.paid, settled: r.settled, already: r.already };
    },
    subscribe: (f) => wallet.subscribe(f),
    canRefill: () => wallet.canRefill(),
    refill: () => wallet.refill(),
  };
}
