/**
 * Royale Coin Dozer ledger: the only path from "a coin fell off the front" to Royale Coins.
 *
 *  - Every collection has a unique id (`<machine>.<coin>`, jackpots `<machine>.<coin>:jp`). record() accepts an id
 *    once, ever (persisted), so a refresh, a replayed snapshot or a double event can never pay twice.
 *  - Accepted collections wait in the TRAY. Each drop is one wallet round: the stake is the drop cost and the round
 *    data carries the tray items it pays. The wallet recomputes the payout from that data (economy/payout.ts) and
 *    pays exactly that, once per round id. So a drop debits its cost and credits what fell before it, atomically.
 *  - A drop is written down (intent) BEFORE the wallet is asked. After a crash, commit() is simply run again:
 *    the wallet answers 'duplicate-round' if it already took the stake (then we only make sure it is settled and the
 *    coin is in the machine), or takes it now. A drop the wallet refused returns its items to the tray. Nothing is
 *    lost or paid twice.
 */
import type { KV } from '../../../wallet/Wallet';
import { MAX_ITEMS_PER_ROUND, MAX_RETURN_MULTIPLE } from './config';
import { itemValue, resolveRound, validItem, type DozerRoundMeta, type PayItem } from './payout';
import type { DozerBank } from '../adapter/bank';

export interface DropIntent {
  dropId: string;
  cost: string;
  x: number;
  items: PayItem[];
  at: number;
  /** 'committed' once the wallet holds the round (the coin may still need to be put in) */
  state: 'new' | 'committed';
}
export interface LedgerState {
  v: 1;
  tray: PayItem[];
  /** recent collection ids (bounded); coin ids only grow, so older ones can never come back */
  collected: string[];
  intents: DropIntent[];
  totals: { staked: string; won: string; drops: number; biggest: string };
  /** machine bonus state as of the last collection (newer than the physics snapshot after a crash) */
  bonus?: { step: number; state: unknown };
}
const KEEP_IDS = 6000;

export const emptyLedger = (): LedgerState => ({ v: 1, tray: [], collected: [], intents: [], totals: { staked: '0', won: '0', drops: 0, biggest: '0' } });

export class DozerLedger {
  s: LedgerState;
  private ids: Set<string>;
  private listeners = new Set<() => void>();
  constructor(
    private kv: KV | null,
    private key: string,
    private uuid: () => string = () => crypto.randomUUID(),
    private now: () => number = () => Date.now(),
  ) {
    this.s = this.load();
    this.ids = new Set(this.s.collected);
  }

  private load(): LedgerState {
    try {
      const raw = this.kv?.getItem(this.key);
      if (!raw) return emptyLedger();
      const s = JSON.parse(raw) as LedgerState;
      if (s.v !== 1 || !Array.isArray(s.tray) || !Array.isArray(s.collected) || !Array.isArray(s.intents)) throw new Error('bad');
      s.tray = s.tray.filter(validItem);
      return s;
    } catch {
      // keep the unreadable copy for support, start a clean ledger (the wallet still holds every settled round)
      try {
        const raw = this.kv?.getItem(this.key);
        if (raw) this.kv?.setItem(this.key + ':corrupt', raw);
      } catch {
        /* ignore */
      }
      return emptyLedger();
    }
  }

  persist() {
    this.s.collected = this.s.collected.slice(-KEEP_IDS);
    try {
      this.kv?.setItem(this.key, JSON.stringify(this.s));
    } catch {
      /* storage full: state stays in memory for this session */
    }
    for (const f of this.listeners) f();
  }
  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  isCollected(id: string) {
    return this.ids.has(id);
  }

  /** Accept collections (each id once, ever). Returns the newly accepted items. */
  record(items: PayItem[], bonus?: { step: number; state: unknown }): PayItem[] {
    const fresh: PayItem[] = [];
    for (const it of items) {
      if (!validItem(it) || this.ids.has(it.id)) continue;
      this.ids.add(it.id);
      this.s.collected.push(it.id);
      this.s.tray.push(it);
      fresh.push(it);
    }
    if (fresh.length) {
      if (bonus) this.s.bonus = bonus;
      this.persist();
    }
    return fresh;
  }

  trayValue(): bigint {
    return this.s.tray.reduce((a, it) => a + itemValue(it), 0n);
  }

  /** Write a drop down before touching the wallet; it takes tray items up to the per-round limits. */
  begin(cost: bigint, x: number): DropIntent {
    const cap = cost * BigInt(MAX_RETURN_MULTIPLE);
    const take: PayItem[] = [];
    let total = 0n;
    const rest: PayItem[] = [];
    for (const it of this.s.tray) {
      const v = itemValue(it);
      if (take.length < MAX_ITEMS_PER_ROUND && total + v <= cap) {
        take.push(it);
        total += v;
      } else rest.push(it);
    }
    this.s.tray = rest;
    const intent: DropIntent = { dropId: `cd-${this.uuid()}`, cost: cost.toString(), x, items: take, at: this.now(), state: 'new' };
    this.s.intents.push(intent);
    this.persist();
    return intent;
  }

  static meta(i: DropIntent): DozerRoundMeta {
    return { v: 1, dropId: i.dropId, cost: i.cost, items: i.items };
  }

  /**
   * Take the stake and pay the round's items through the wallet. Safe to run again for the same intent.
   * ok: the wallet holds the round (the caller makes sure the coin is in the machine, then calls finish()).
   */
  async commit(bank: DozerBank, intent: DropIntent): Promise<{ ok: true; payout: bigint; replayed: boolean } | { ok: false; reason: string }> {
    const meta = DozerLedger.meta(intent);
    const payout = resolveRound(meta);
    const r = await bank.reserve(intent.dropId, BigInt(intent.cost), meta);
    if (!r.ok && r.reason !== 'duplicate-round') {
      // nothing was taken: the items go back to the front of the tray and the drop is forgotten
      if (r.reason === 'storage' || r.reason === 'lock-timeout') return { ok: false, reason: r.reason }; // keep the intent; retry later
      this.s.tray = [...intent.items, ...this.s.tray];
      this.s.intents = this.s.intents.filter((i) => i.dropId !== intent.dropId);
      this.persist();
      return { ok: false, reason: r.reason };
    }
    // settle is idempotent per round id; if it fails here, the hub's recovery settles it from the stored round data
    await bank.settle(intent.dropId, payout);
    if (intent.state !== 'committed') {
      intent.state = 'committed';
      const t = this.s.totals;
      t.staked = (BigInt(t.staked) + BigInt(intent.cost)).toString();
      t.won = (BigInt(t.won) + payout).toString();
      t.drops++;
      for (const it of intent.items) if (itemValue(it) > BigInt(t.biggest)) t.biggest = itemValue(it).toString();
      this.persist();
    }
    return { ok: true, payout, replayed: !r.ok };
  }

  /** The drop's coin is in the machine and saved: forget the intent. */
  finish(dropId: string) {
    const n = this.s.intents.length;
    this.s.intents = this.s.intents.filter((i) => i.dropId !== dropId);
    if (this.s.intents.length !== n) this.persist();
  }

  intents() {
    return [...this.s.intents];
  }
}
