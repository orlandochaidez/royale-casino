/**
 * Runs one Royale Coin Dozer machine for a player: the headless game, the economy ledger, the wallet (bank) and
 * save/restore. No DOM and no rendering, so the browser UI and the Node tests drive exactly the same code.
 *
 * Save/restore (see README):
 *  - ledger (collections, tray, drop intents, last bonus state): written synchronously on every change
 *  - machine snapshot (every coin's pose and velocity, pusher clock, RNG, bonus state): every ~2 s, after bonus
 *    triggers, on drops and when the page hides
 *  On load: restore the snapshot (or, if it is unusable, lay the same coins out fresh; if there is none, a new
 *  pre-filled machine), remove coins the ledger already collected, take the newer bonus state, then re-run every
 *  unfinished drop through the wallet (idempotent) and put its coin in if the snapshot does not have it.
 */
import type { KV } from '../../../wallet/Wallet';
import { DROP_COSTS, RATE } from '../economy/config';
import { DozerLedger } from '../economy/settlement';
import type { DozerBank } from '../adapter/bank';
import { M } from '../physics/machine';
import { loadRapier, type Rapier } from '../physics/rapier';
import { DozerGame, validSnapshot, type GameEvent, type MachineSnapshot } from './game';
import { validBonusState, type BonusState } from './bonuses';
import { randomSeed } from './rng';

export interface ControllerOptions {
  bank: DozerBank;
  kv: KV | null;
  /** storage prefix, e.g. 'royale-casino:coin-dozer:' (the hub maps it into a preview namespace) */
  prefix: string;
  seed?: number;
  R?: Rapier;
  now?: () => number;
  uuid?: () => string;
  /** pre-fill size for a brand-new machine */
  fill?: number;
}
export type RestoreKind = 'new' | 'restored' | 'relayout';
export type DropResult = { ok: true; dropId: string; payout: bigint } | { ok: false; reason: 'rate' | 'insufficient' | 'busy' | 'bad-cost' | string };

export class DozerController {
  game!: DozerGame;
  ledger: DozerLedger;
  restoreKind: RestoreKind = 'new';
  recovered = { drops: 0, removedCollected: 0 };
  private acc = 0;
  private lastSave = 0;
  private dirty = false;
  private bucket: number = RATE.maxDropsPerSec;
  private bucketAt = 0;
  private chain: Promise<unknown> = Promise.resolve();
  private inflight = 0;
  private listeners = new Set<(e: GameEvent) => void>();
  private R!: Rapier;
  readonly now: () => number;

  private constructor(private o: ControllerOptions) {
    this.now = o.now ?? (() => Date.now());
    this.ledger = new DozerLedger(o.kv, o.prefix + 'ledger', o.uuid, this.now);
  }

  get snapKey() {
    return this.o.prefix + 'machine';
  }

  static async open(o: ControllerOptions) {
    const c = new DozerController(o);
    c.R = o.R ?? (await loadRapier());
    c.load();
    await c.reconcile();
    return c;
  }

  private load() {
    let snap: unknown = null;
    try {
      const raw = this.o.kv?.getItem(this.snapKey);
      snap = raw ? JSON.parse(raw) : null;
    } catch {
      snap = 'corrupt';
    }
    const seed = this.o.seed ?? randomSeed();
    if (snap && validSnapshot(snap)) {
      this.game = DozerGame.restore(this.R, snap);
      this.restoreKind = 'restored';
    } else if (snap && typeof snap === 'object' && Array.isArray((snap as MachineSnapshot).coins) && typeof (snap as MachineSnapshot).machineId === 'string') {
      // poses unusable (NaN, out of bounds, version drift): keep every coin that is still well-formed, lay them out fresh
      const s = snap as MachineSnapshot;
      const coins = s.coins.filter((c) => c && Number.isInteger(c.id) && typeof c.t === 'string' && DROP_COSTS.map(String).includes(c.d)).map(({ s: _s, ...m }) => m);
      const nextId = Math.max(Number.isInteger(s.nextId) ? s.nextId : 1, ...coins.map((c) => c.id + 1));
      this.game = DozerGame.relayout(this.R, seed, { machineId: s.machineId, nextId, coins, bonus: s.bonus, stats: s.stats });
      this.restoreKind = 'relayout';
    } else {
      this.game = DozerGame.fresh(this.R, seed, { fill: this.o.fill });
      this.restoreKind = 'new';
    }
    // a snapshot older than the ledger: coins collected after it are gone for good
    this.recovered.removedCollected = this.game.dropCollected((uid) => this.ledger.isCollected(uid));
    const lb = this.ledger.s.bonus;
    if (lb && lb.step > this.game.stepCount && validBonusState(lb.state)) this.game.bonus = structuredClone(lb.state as BonusState);
    this.wire();
    this.save(true);
  }

  private wire() {
    this.game.onItems = (items) => {
      this.ledger.record(items, { step: this.game.stepCount, state: structuredClone(this.game.bonus) });
    };
    this.game.on((e) => {
      if (e.k === 'collect' && e.triggered.length) this.dirty = true;
      for (const f of this.listeners) f(e);
    });
  }

  on(fn: (e: GameEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Re-run unfinished drops (after a reload or a crash). */
  private async reconcile() {
    for (const intent of this.ledger.intents()) {
      const r = await this.ledger.commit(this.o.bank, intent);
      if (r.ok) {
        if (!this.game.hasDrop(intent.dropId)) {
          this.game.drop(intent.x, BigInt(intent.cost), intent.dropId);
          this.recovered.drops++;
        }
        this.save(true);
        this.ledger.finish(intent.dropId);
      }
    }
  }

  /** Advance by real elapsed seconds with a fixed step (at most `maxSteps` per call). */
  advance(seconds: number, maxSteps = 4) {
    this.acc = Math.min(this.acc + Math.max(0, seconds), M.dt * maxSteps);
    let n = 0;
    while (this.acc >= M.dt && n < maxSteps) {
      this.game.step();
      this.acc -= M.dt;
      n++;
    }
    const t = this.now();
    if (this.dirty || t - this.lastSave > 2000) this.save(true);
    return n;
  }
  /** interpolation factor for rendering between steps */
  get alpha() {
    return this.acc / M.dt;
  }

  save(force = false) {
    if (!force && !this.dirty) return;
    try {
      this.o.kv?.setItem(this.snapKey, JSON.stringify(this.game.snapshot()));
    } catch {
      /* quota: the ledger still protects every coin of value */
    }
    this.dirty = false;
    this.lastSave = this.now();
  }

  private takeToken() {
    const t = this.now() / 1000;
    this.bucket = Math.min(RATE.maxDropsPerSec, this.bucket + (t - this.bucketAt) * RATE.maxDropsPerSec);
    this.bucketAt = t;
    if (this.bucket < 1) return false;
    this.bucket -= 1;
    return true;
  }

  /**
   * Drop one coin at aim x for `cost` RC: write the intent, take the stake (and pay the tray) through the wallet,
   * then put the coin in. Rate limited; drops run one at a time through the wallet.
   */
  drop(x: number, cost: bigint): Promise<DropResult> {
    if (!DROP_COSTS.includes(cost)) return Promise.resolve({ ok: false, reason: 'bad-cost' });
    if (!this.takeToken()) return Promise.resolve({ ok: false, reason: 'rate' });
    if (this.inflight >= 8) return Promise.resolve({ ok: false, reason: 'busy' });
    if (this.o.bank.balance < cost) return Promise.resolve({ ok: false, reason: 'insufficient' });
    this.inflight++;
    const run = async (): Promise<DropResult> => {
      try {
        const intent = this.ledger.begin(cost, x);
        const r = await this.ledger.commit(this.o.bank, intent);
        if (!r.ok) return { ok: false, reason: r.reason };
        if (!this.game.hasDrop(intent.dropId)) this.game.drop(x, cost, intent.dropId);
        this.save(true);
        this.ledger.finish(intent.dropId);
        return { ok: true, dropId: intent.dropId, payout: r.payout };
      } finally {
        this.inflight--;
      }
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  dispose() {
    this.save(true);
    this.game.free();
    this.listeners.clear();
  }
}
