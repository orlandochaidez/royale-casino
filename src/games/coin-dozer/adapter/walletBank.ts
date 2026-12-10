/** DozerBank backed by the hub's shared Royale Coins wallet (pure: the wallet instance is passed in). */
import type { Wallet } from '../../../wallet/Wallet';
import { PERMANENT_SETTLE_FAILURES } from '../../../wallet/Wallet';
import type { DozerBank } from './bank';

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
      return { ok: false, reason: r.reason, retryable: !(PERMANENT_SETTLE_FAILURES as readonly string[]).includes(r.reason) };
    },
    subscribe: (f) => wallet.subscribe(f),
    canRefill: () => wallet.canRefill(),
    refill: () => wallet.refill(),
  };
}
