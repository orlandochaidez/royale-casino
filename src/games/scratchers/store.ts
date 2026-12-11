/**
 * Royale Scratchers ticket store: the player's tickets, their scratch masks and history, in the hub's storage
 * (key royale-casino:scratchers:v1; a preview build maps it into its own namespace). Holds NO money: coins move only
 * through the wallet. Every write re-reads storage first and merges per ticket, so two tabs don't lose each other's work.
 */
import type { KV } from '../../wallet/Wallet';
import type { TicketMeta } from './engine/types';

export const STORE_KEY = 'royale-casino:scratchers:v1';
export const PREFS_KEY = 'royale-casino:scratchers:prefs:v1';
/** Completed tickets kept for My Tickets (older ones fold into the archived totals). */
export const KEEP_COMPLETED = 150;

export type TicketStatus = 'buying' | 'active' | 'settled' | 'void';
export interface TicketRec {
  meta: TicketMeta;
  status: TicketStatus;
  /** Areas whose foil is fully off. */
  revealed: string[];
  /** Scratch mask (see engine/mask). */
  mask?: string;
  /** Exact prize paid (decimal string) once settled. */
  prize?: string;
  settledAt?: number;
  /** Paid by the wallet's own recovery (ticket left unscratched for a long time) rather than on reveal. */
  auto?: boolean;
  /** When this record last changed. */
  t: number;
}
export interface Totals {
  played: number;
  spent: string;
  won: string;
}
interface StoreState {
  v: 1;
  tickets: Record<string, TicketRec>;
  /** Totals of tickets folded out of `tickets`. */
  archived: Totals;
}
export interface Prefs {
  volume: number;
  instantReveal: boolean;
}

const zero = (): Totals => ({ played: 0, spent: '0', won: '0' });

export class TicketStore {
  private s: StoreState;
  private subs = new Set<() => void>();
  constructor(
    private kv: KV,
    private now: () => number = () => Date.now(),
  ) {
    this.s = this.read();
  }
  private read(): StoreState {
    try {
      const raw = this.kv.getItem(STORE_KEY);
      const v = raw ? JSON.parse(raw) : null;
      if (v && v.v === 1 && v.tickets && typeof v.tickets === 'object') return { v: 1, tickets: v.tickets, archived: v.archived ?? zero() };
    } catch {
      /* unreadable: start a fresh list (the wallet still holds every open ticket and re-adopts it) */
    }
    return { v: 1, tickets: {}, archived: zero() };
  }
  private write() {
    try {
      this.kv.setItem(STORE_KEY, JSON.stringify(this.s));
    } catch {
      /* quota: keep in memory */
    }
    this.subs.forEach((f) => f());
  }
  /** Re-read (another tab changed it). */
  refresh() {
    const before = JSON.stringify(this.s);
    this.s = this.read();
    if (JSON.stringify(this.s) !== before) this.subs.forEach((f) => f());
  }
  subscribe(f: () => void) {
    this.subs.add(f);
    return () => {
      this.subs.delete(f);
    };
  }
  get(id: string): TicketRec | undefined {
    return this.s.tickets[id];
  }
  /** Newest first. */
  list(): TicketRec[] {
    return Object.values(this.s.tickets).sort((a, b) => b.meta.at - a.meta.at);
  }
  /** Read-modify-write one ticket. `f` returns the new record, or null to delete it. */
  update(id: string, f: (r: TicketRec | undefined) => TicketRec | null | undefined) {
    this.s = this.read();
    const next = f(this.s.tickets[id]);
    if (next === undefined) return;
    if (next === null) delete this.s.tickets[id];
    else this.s.tickets[id] = { ...next, t: this.now() };
    this.trim();
    this.write();
  }
  private trim() {
    const done = Object.values(this.s.tickets)
      .filter((r) => r.status === 'settled' || r.status === 'void')
      .sort((a, b) => b.meta.at - a.meta.at);
    for (const r of done.slice(KEEP_COMPLETED)) {
      const a = this.s.archived;
      if (r.status === 'settled') {
        a.played += 1;
        a.spent = (BigInt(a.spent) + BigInt(r.meta.price)).toString();
        a.won = (BigInt(a.won) + BigInt(r.prize ?? '0')).toString();
      }
      delete this.s.tickets[r.meta.id];
    }
  }
  /** Tickets bought (active or settled), coins spent on them, coins won. */
  totals(): Totals {
    const a = this.s.archived;
    let played = a.played;
    let spent = BigInt(a.spent);
    let won = BigInt(a.won);
    for (const r of Object.values(this.s.tickets)) {
      if (r.status !== 'active' && r.status !== 'settled') continue;
      played++;
      spent += BigInt(r.meta.price);
      if (r.status === 'settled') won += BigInt(r.prize ?? '0');
    }
    return { played, spent: spent.toString(), won: won.toString() };
  }
  // ---- prefs ----
  prefs(): Prefs {
    try {
      const p = JSON.parse(this.kv.getItem(PREFS_KEY) ?? 'null');
      return { volume: typeof p?.volume === 'number' ? Math.max(0, Math.min(1, p.volume)) : 0.7, instantReveal: p?.instantReveal === true };
    } catch {
      return { volume: 0.7, instantReveal: false };
    }
  }
  setPrefs(p: Prefs) {
    try {
      this.kv.setItem(PREFS_KEY, JSON.stringify(p));
    } catch {
      /* ignore */
    }
    this.subs.forEach((f) => f());
  }
}
