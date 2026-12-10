/**
 * Headless Royale Coin Dozer machine: physics + rules, no rendering, no money. Runs the same in the browser and in
 * Node (tests, RTP sim). Deterministic for a given seed and sequence of drops (fixed timestep, seeded RNG).
 *
 * Money never flows through here: a collection produces PayItems (what fell off, its denomination, multiplier) that
 * the economy ledger records under unique collection ids and pays via the wallet.
 */
import { DROP_WEIGHTS, SPECIAL_CHANCE, SPECIAL_WEIGHTS, FILL_DENOM, COIN_TYPES, DROP_COSTS, type CoinType } from '../economy/config';
import type { PayItem } from '../economy/payout';
import { DozerPhysics, type CoinBodyState, type Exit } from '../physics/world';
import { M } from '../physics/machine';
import type { Rapier } from '../physics/rapier';
import { Rng } from './rng';
import { collect, newBonusState, validBonusState, type BonusKind, type BonusState, type SpawnReq } from './bonuses';

export type CoinSrc = 'fill' | 'drop' | 'bonus' | 'special';
export interface CoinMeta {
  id: number;
  t: CoinType;
  d: string;
  src: CoinSrc;
  /** the drop that put this coin in (player coins) */
  drop?: string;
}

export type GameEvent =
  | { k: 'drop'; id: number; t: CoinType; x: number; src: CoinSrc }
  | { k: 'collect'; id: number; t: CoinType; x: number; items: PayItem[]; triggered: BonusKind[] }
  | { k: 'drain'; id: number; t: CoinType; x: number; z: number };

export interface MachineStats {
  drops: number;
  collected: number;
  drained: number;
  jackpots: number;
  bonuses: number;
}

export interface MachineSnapshot {
  v: 1;
  machineId: string;
  nextId: number;
  time: number;
  step: number;
  rng: [number, number, number, number];
  bonus: BonusState;
  stats: MachineStats;
  coins: (CoinMeta & { s: CoinBodyState })[];
}

const SPAWN_EVERY = 6; // steps between bonus coins
const FILL = 110;
const FILL_TYPES: CoinType[] = ['tree', 'present', 'star', 'gold', 'gold', 'silver', 'silver', 'silver', 'silver', 'green'];

export class DozerGame {
  readonly physics: DozerPhysics;
  readonly coins = new Map<number, CoinMeta>();
  machineId: string;
  rng: Rng;
  bonus: BonusState = newBonusState();
  stats: MachineStats = { drops: 0, collected: 0, drained: 0, jackpots: 0, bonuses: 0 };
  stepCount = 0;
  private nextId = 1;
  private listeners = new Set<(e: GameEvent) => void>();
  /** collections go to the economy ledger through this (set by the host) */
  onItems: (items: PayItem[]) => void = () => {};

  private constructor(R: Rapier, seed: number | [number, number, number, number], machineId: string, time = 0) {
    this.physics = new DozerPhysics(R, time);
    this.rng = new Rng(seed);
    this.machineId = machineId;
  }

  /** A brand-new machine, pre-filled and settled. */
  static fresh(R: Rapier, seed: number, opts: { fill?: number; warmupSteps?: number } = {}) {
    const g = new DozerGame(R, seed, (seed >>> 0).toString(16).padStart(8, '0'));
    g.prefill(opts.fill ?? FILL, opts.warmupSteps ?? 360);
    return g;
  }

  /** Rebuild a machine from a snapshot (throws on a snapshot that fails validation). */
  static restore(R: Rapier, snap: MachineSnapshot) {
    if (!validSnapshot(snap)) throw new Error('bad snapshot');
    const g = new DozerGame(R, snap.rng, snap.machineId, snap.time);
    g.nextId = snap.nextId;
    g.stepCount = snap.step;
    g.bonus = structuredClone(snap.bonus);
    g.stats = { ...snap.stats };
    for (const c of snap.coins) {
      const { s, ...meta } = c;
      g.coins.set(meta.id, meta);
      g.physics.addCoin(meta.id, s);
    }
    return g;
  }

  /** Same coins (types, denominations, origins) laid out fresh: the recovery path when a snapshot's poses are unusable. */
  static relayout(R: Rapier, seed: number, keep: { machineId: string; nextId: number; coins: CoinMeta[]; bonus?: BonusState; stats?: MachineStats }) {
    const g = new DozerGame(R, seed, keep.machineId);
    g.nextId = Math.max(1, keep.nextId);
    if (keep.bonus && validBonusState(keep.bonus)) g.bonus = structuredClone(keep.bonus);
    if (keep.stats) g.stats = { ...keep.stats };
    keep.coins.forEach((c, i) => {
      g.coins.set(c.id, { ...c });
      g.physics.addCoin(c.id, g.fillPose(i));
    });
    g.settle(300, true);
    return g;
  }

  on(fn: (e: GameEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(e: GameEvent) {
    for (const f of this.listeners) f(e);
  }

  get time() {
    return this.physics.time;
  }
  get coinCount() {
    return this.coins.size;
  }

  private fillPose(i: number): CoinBodyState {
    const r = this.rng;
    // spread over the floor in front of the pusher and over the pusher top, a few layers high
    const onTop = i % 3 === 0;
    const x = r.range(-M.halfW + 0.6, M.halfW - 0.6);
    const z = onTop ? r.range(M.upperWallZ + 0.6, M.pusher.frontMin - 0.6) : r.range(M.pusher.frontMax + 0.3, M.frontZ - 1.2);
    const y = (onTop ? M.pusher.height : 0) + 0.3 + (Math.floor(i / 3) % 5) * 0.35;
    return { p: [x, y, z], q: tilt(r, 0.15), v: [0, 0, 0], w: [0, 0, 0] };
  }

  private prefill(n: number, warmup: number) {
    for (let i = 0; i < n; i++) {
      const t = i < FILL_TYPES.length ? FILL_TYPES[i] : 'bronze';
      const id = this.nextId++;
      this.coins.set(id, { id, t, d: FILL_DENOM.toString(), src: 'fill' });
      this.physics.addCoin(id, this.fillPose(i));
    }
    this.settle(warmup, true);
  }

  /** Run steps without paying anything (pre-fill settling): coins leaving are discarded. */
  private settle(steps: number, discard: boolean) {
    for (let i = 0; i < steps; i++) {
      for (const e of this.physics.step()) if (discard) this.coins.delete(e.id);
    }
  }

  /**
   * Put a player's coin in at aim position x (machine units). The caller has already taken the stake (wallet round
   * `dropId`). The coin type is drawn here from DROP_WEIGHTS; the bonus slot may also release a special coin.
   */
  drop(x: number, denom: bigint, dropId: string): number {
    if (!DROP_COSTS.includes(denom)) throw new Error('bad denom');
    const t = this.rng.pick(DROP_WEIGHTS);
    const id = this.spawn(t, denom.toString(), 'drop', clampX(x), dropId);
    this.stats.drops++;
    if (this.rng.int(10_000) < SPECIAL_CHANCE) {
      const st = this.rng.pick(SPECIAL_WEIGHTS);
      this.spawn(st, denom.toString(), 'special', this.rng.range(M.drop.minX, M.drop.maxX));
    }
    return id;
  }

  /** Whether a coin from this drop is in the machine (save/restore replay check). */
  hasDrop(dropId: string) {
    for (const c of this.coins.values()) if (c.drop === dropId) return true;
    return false;
  }

  private spawn(t: CoinType, d: string, src: CoinSrc, x: number, drop?: string) {
    const r = this.rng;
    const id = this.nextId++;
    const meta: CoinMeta = { id, t, d, src, ...(drop ? { drop } : {}) };
    this.coins.set(id, meta);
    this.physics.addCoin(id, {
      p: [x + r.range(-0.2, 0.2), M.drop.y, M.drop.z + r.range(-0.45, 0.45)],
      q: tilt(r, 0.35),
      v: [r.range(-0.6, 0.6), -2.5, r.range(-0.2, 1.4)],
      w: [r.range(-2, 2), r.range(-1, 1), r.range(-2, 2)],
    });
    this.emit({ k: 'drop', id, t, x, src });
    return id;
  }

  /** One fixed step: physics, then collections, drains and queued bonus coins. */
  step() {
    this.stepCount++;
    const exits = this.physics.step();
    for (const e of exits) this.exit(e.id, e.exit, e.x, e.z);
    if (this.bonus.queue.length && this.stepCount % SPAWN_EVERY === 0) {
      const q = this.bonus.queue.shift() as SpawnReq;
      const t: CoinType = q.t === 'drop-odds' ? this.rng.pick(DROP_WEIGHTS) : q.t;
      this.spawn(t, q.d, 'bonus', this.rng.range(M.drop.minX, M.drop.maxX));
    }
  }

  private exit(id: number, exit: Exit, x: number, z: number) {
    const c = this.coins.get(id);
    this.coins.delete(id);
    if (!c) return;
    if (exit === 'drain') {
      this.stats.drained++;
      this.emit({ k: 'drain', id, t: c.t, x, z });
      return;
    }
    this.stats.collected++;
    const r = collect(this.bonus, { uid: `${this.machineId}.${id}`, t: c.t, d: c.d });
    if (r.triggered.includes('jackpot')) this.stats.jackpots++;
    this.stats.bonuses += r.triggered.filter((k) => k !== 'celebration' && k !== 'jackpot').length;
    this.onItems(r.items);
    this.emit({ k: 'collect', id, t: c.t, x, items: r.items, triggered: r.triggered });
  }

  /** Remove coins already recorded as collected (a snapshot older than the ledger). */
  dropCollected(isCollected: (uid: string) => boolean) {
    let n = 0;
    for (const id of [...this.coins.keys()])
      if (isCollected(`${this.machineId}.${id}`)) {
        this.coins.delete(id);
        this.physics.removeCoin(id);
        n++;
      }
    return n;
  }

  snapshot(): MachineSnapshot {
    const coins: MachineSnapshot['coins'] = [];
    for (const c of this.coins.values()) {
      const s = this.physics.state(c.id);
      if (s) coins.push({ ...c, s });
    }
    return {
      v: 1,
      machineId: this.machineId,
      nextId: this.nextId,
      time: this.physics.time,
      step: this.stepCount,
      rng: [...this.rng.s] as [number, number, number, number],
      bonus: structuredClone(this.bonus),
      stats: { ...this.stats },
      coins,
    };
  }

  /** Compact fingerprint of the machine state (determinism tests). */
  fingerprint(): string {
    const parts: string[] = [];
    this.physics.forEachPose((id, p) => parts.push(`${id}:${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}`));
    return `${this.stepCount}|${this.rng.s.join(',')}|${JSON.stringify(this.stats)}|${parts.join(';')}`;
  }

  free() {
    this.physics.free();
    this.listeners.clear();
  }
}

function clampX(x: number) {
  return Math.max(M.drop.minX, Math.min(M.drop.maxX, Number.isFinite(x) ? x : 0));
}

function tilt(r: Rng, a: number): [number, number, number, number] {
  const ax = r.range(-a, a) / 2, az = r.range(-a, a) / 2, ay = r.range(-Math.PI, Math.PI) / 2;
  // q = qy * qx * qz (small tilts around a random spin)
  const cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay), cz = Math.cos(az), sz = Math.sin(az);
  const x = cy * sx * cz + sy * cx * sz;
  const y = sy * cx * cz - cy * sx * sz;
  const z = cy * cx * sz - sy * sx * cz;
  const w = cy * cx * cz + sy * sx * sz;
  return [x, y, z, w];
}

const finite = (a: unknown, n: number) => Array.isArray(a) && a.length === n && a.every((v) => typeof v === 'number' && Number.isFinite(v));

export function validSnapshot(s: unknown): s is MachineSnapshot {
  if (!s || typeof s !== 'object') return false;
  const x = s as MachineSnapshot;
  if (x.v !== 1 || typeof x.machineId !== 'string' || !Number.isInteger(x.nextId) || !Number.isFinite(x.time) || !finite(x.rng, 4)) return false;
  if (!validBonusState(x.bonus) || !Array.isArray(x.coins) || x.coins.length > 3000) return false;
  const denoms = new Set(DROP_COSTS.map(String));
  const ids = new Set<number>();
  for (const c of x.coins) {
    if (!c || !Number.isInteger(c.id) || c.id >= x.nextId || ids.has(c.id)) return false;
    ids.add(c.id);
    if (!(COIN_TYPES as readonly string[]).includes(c.t) || !denoms.has(c.d)) return false;
    if (!c.s || !finite(c.s.p, 3) || !finite(c.s.q, 4) || !finite(c.s.v, 3) || !finite(c.s.w, 3)) return false;
    const [px, py, pz] = c.s.p;
    if (Math.abs(px) > M.halfW + 1 || py < M.killY || py > M.ceilingY + 1 || pz < M.backZ - 1 || pz > M.frontZ + 2) return false;
    if (Math.hypot(...c.s.v) > 80) return false;
  }
  return true;
}
