/**
 * Royale Scratchers purchase / reveal / settlement flow. Pure TypeScript over two interfaces (the wallet bank and the
 * ticket store), so the whole money path is unit-tested without a browser.
 *
 * buy():    generate the complete ticket (outcome fixed), save it as 'buying', reserve the price with the ticket as the
 *           wallet round data (one round, id = ticket id), then mark it 'active'. A failed reserve deletes the record:
 *           nothing was charged.
 * reveal(): record scratched areas and the mask. When every area is revealed, settle() pays the hub-computed prize.
 * settle(): once per ticket; the wallet refuses a second payout (settle is idempotent per round id).
 * sync():   on open and whenever storage changes: adopt open wallet rounds the store lost, finish tickets that were
 *           revealed but not paid (reload between the last scratch and the payout), and close tickets the wallet
 *           already settled (another tab, or the wallet's own long-hold recovery).
 */
import { getDef } from './engine/defs';
import { generateOutcome } from './engine/engine';
import { areaIds } from './engine/layout';
import { CryptoRng, type Rng } from './engine/rng';
import type { TicketMeta } from './engine/types';
import { resolveTicket } from './policy';
import type { TicketRec, TicketStore } from './store';

export interface ScratchBank {
  readonly balance: bigint;
  reserve(r: { roundId: string; stake: bigint; meta: TicketMeta }): Promise<{ ok: true } | { ok: false; reason: string }>;
  settle(roundId: string, payout: bigint): Promise<{ ok: true; already: boolean } | { ok: false; reason: string; retryable: boolean }>;
  /** Open rounds of this game (round data = the ticket). */
  pending(): { roundId: string; meta: unknown }[];
  subscribe(f: () => void): () => void;
}

export type BuyResult = { ok: true; ticket: TicketRec } | { ok: false; reason: string };

/** A 'buying' record older than this, with no wallet round, was never charged (its tab closed mid-purchase). */
const BUYING_TTL_MS = 30_000;

export class ScratchService {
  private inflight = new Map<string, Promise<unknown>>();
  constructor(
    readonly bank: ScratchBank,
    readonly store: TicketStore,
    private rng: Rng = new CryptoRng(),
    private now: () => number = () => Date.now(),
    private uuid: () => string = () => crypto.randomUUID(),
  ) {}

  async buy(defId: string): Promise<BuyResult> {
    const def = getDef(defId);
    if (!def) return { ok: false, reason: 'unknown-ticket' };
    const price = BigInt(def.price);
    if (this.bank.balance < price) return { ok: false, reason: 'insufficient' };
    const meta: TicketMeta = { v: 1, id: this.uuid(), def: def.id, price: def.price, outcome: generateOutcome(def, this.rng), at: this.now() };
    const rec: TicketRec = { meta, status: 'buying', revealed: [], t: this.now() };
    this.store.update(meta.id, () => rec);
    const r = await this.bank.reserve({ roundId: meta.id, stake: price, meta });
    if (!r.ok) {
      this.store.update(meta.id, () => null);
      return { ok: false, reason: r.reason };
    }
    const active: TicketRec = { ...rec, status: 'active' };
    this.store.update(meta.id, (cur) => (cur && cur.status !== 'buying' ? cur : active));
    return { ok: true, ticket: this.store.get(meta.id) ?? active };
  }

  /** Save the scratch mask and newly revealed areas; pays the ticket when the last area comes off. */
  async reveal(id: string, areas: string[], mask?: string) {
    let done = false;
    this.store.update(id, (r) => {
      if (!r || (r.status !== 'active' && r.status !== 'settled')) return undefined;
      const revealed = [...new Set([...r.revealed, ...areas])];
      const def = getDef(r.meta.def);
      done = !!def && r.status === 'active' && areaIds(def).every((a) => revealed.includes(a));
      return { ...r, revealed, ...(mask !== undefined ? { mask } : {}) };
    });
    if (done) return this.settle(id);
    return null;
  }

  isFullyRevealed(r: TicketRec) {
    const def = getDef(r.meta.def);
    return !!def && areaIds(def).every((a) => r.revealed.includes(a));
  }

  /** Pay a fully revealed ticket, exactly once (concurrent calls share one attempt). */
  settle(id: string): Promise<{ ok: boolean; prize?: bigint; already?: boolean; reason?: string }> {
    const running = this.inflight.get(id) as Promise<{ ok: boolean; prize?: bigint; already?: boolean; reason?: string }> | undefined;
    if (running) return running;
    const p = this.settleOnce(id).finally(() => this.inflight.delete(id));
    this.inflight.set(id, p);
    return p;
  }
  private async settleOnce(id: string, auto = false) {
    const r = this.store.get(id);
    if (!r) return { ok: false, reason: 'unknown' };
    if (r.status === 'settled') return { ok: true, already: true, prize: BigInt(r.prize ?? '0') };
    if (r.status !== 'active') return { ok: false, reason: r.status };
    let prize: bigint;
    try {
      prize = resolveTicket(r.meta);
    } catch {
      prize = BigInt(r.meta.price); // unreadable ticket: the wallet would only accept a refund
    }
    const res = await this.bank.settle(id, prize);
    if (res.ok) {
      this.store.update(id, (cur) => (cur ? { ...cur, status: 'settled', prize: prize.toString(), settledAt: this.now(), ...(auto ? { auto: true } : {}) } : cur));
      return { ok: true, already: res.already, prize };
    }
    if (res.reason === 'unknown-round') {
      // the wallet has no such open round and never paid it (e.g. its data was cleared): nothing to pay or refund
      this.store.update(id, (cur) => (cur ? { ...cur, status: 'void' } : cur));
    }
    return { ok: false, reason: res.reason };
  }

  /** Reconcile the store with the wallet (see file header). Safe to call any time, from any tab. */
  async sync() {
    const open = new Map(this.bank.pending().map((p) => [p.roundId, p.meta]));
    // 1. open wallet rounds the store doesn't know (store cleared, or bought in another tab before its write landed)
    for (const [id, meta] of open) {
      const cur = this.store.get(id);
      if (!cur || cur.status === 'buying') this.store.update(id, (c) => ({ ...(c ?? { revealed: [] }), meta: meta as TicketMeta, status: 'active', revealed: c?.revealed ?? [], t: this.now() }));
    }
    const now = this.now();
    for (const r of this.store.list()) {
      const id = r.meta.id;
      if (r.status === 'buying' && !open.has(id) && now - r.t > BUYING_TTL_MS) this.store.update(id, (c) => (c && c.status === 'buying' ? null : c));
      if (r.status !== 'active') continue;
      if (!open.has(id)) {
        // the wallet already closed it (another tab paid it, or the long-hold recovery did): record what it paid
        await this.settleOnceShared(id, !this.isFullyRevealed(r));
      } else if (this.isFullyRevealed(r)) {
        await this.settle(id); // revealed, but the payout didn't land before a reload
      }
    }
  }
  private settleOnceShared(id: string, auto: boolean) {
    const running = this.inflight.get(id);
    if (running) return running;
    const p = this.settleOnce(id, auto).finally(() => this.inflight.delete(id));
    this.inflight.set(id, p);
    return p;
  }
}
