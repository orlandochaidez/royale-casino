/**
 * The contract between Plinko and whatever holds the coins (the hub's shared wallet, or a test bank).
 * Portable: Plinko never imports a wallet; the host passes one of these.
 */
export interface PlinkoBank {
  /** Exact balance (stakes of balls in flight already taken). */
  readonly balance: bigint;
  /** Take the stake and store the decided round as pending. The ONLY way a drop starts. */
  reserve(r: { roundId: string; stake: bigint; meta: unknown }): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** Pay a pending round exactly once (a repeat answers ok + already). */
  settle(roundId: string, payout: bigint): Promise<{ ok: true; already: boolean } | { ok: false; reason: string; retryable: boolean }>;
  canRefill(): boolean;
  refill(): Promise<boolean>;
  subscribe(fn: () => void): () => void;
  /** Rounds of this game interrupted earlier (reload, closed tab) that the host settled on load. */
  takeRecovered?(): Promise<{ roundId: string; meta: unknown; payout: bigint }[]>;
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Settle with retries for transient failures (storage busy, lock timeout). Settle is idempotent, so retrying can
 * never pay twice. Returns the final answer; a round that still fails stays pending and the host's recovery
 * settles it later (on reload, or when the page regains focus).
 */
export async function settleWithRetry(bank: PlinkoBank, roundId: string, payout: bigint, tries = 6, wait = sleep) {
  let last: Awaited<ReturnType<PlinkoBank['settle']>> = { ok: false, reason: 'not-tried', retryable: true };
  for (let i = 0; i < tries; i++) {
    last = await bank.settle(roundId, payout);
    if (last.ok || !last.retryable) return last;
    await wait(Math.min(3000, 200 * 2 ** i));
  }
  return last;
}

/** Serializes reservations so two quick presses can never interleave their wallet writes. */
export class ReserveQueue {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}
