/** What the dozer needs from a wallet. The hub adapter backs it with the shared Royale Coins wallet. */
import type { PayItem } from '../economy/payout';

export type BankReserve = { ok: true } | { ok: false; reason: string };
export type BankSettle = { ok: true; already: boolean } | { ok: false; reason: string; retryable: boolean };
/** Instant tray payout: `paid` is what the wallet priced and credited now; `already` ids were paid before (another tab, a replay). */
export type BankCollect = { ok: true; paid: bigint; settled: string[]; already: string[] } | { ok: false; reason: string; retryable: boolean };
export interface DozerBank {
  readonly balance: bigint;
  reserve(roundId: string, stake: bigint, meta: unknown): Promise<BankReserve>;
  settle(roundId: string, payout: bigint): Promise<BankSettle>;
  /** Record collections with the wallet and have it pay them, once per id. The bank never sends an amount. */
  collect(items: PayItem[]): Promise<BankCollect>;
  subscribe(fn: () => void): () => void;
  canRefill?(): boolean;
  refill?(): Promise<boolean>;
}
