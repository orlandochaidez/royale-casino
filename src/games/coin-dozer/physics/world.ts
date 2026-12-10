/**
 * The physical machine: a Rapier world with a fixed playfield, side walls, a glass ceiling, an upper back wall and a
 * kinematic pusher, plus one dynamic cylinder per coin. Fixed timestep, CCD on coins, sleeping enabled.
 * Knows nothing about money, themes or rendering: it reports which coin left the playfield and where.
 */
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { M, pusherFront } from './machine';
import type { Rapier } from './rapier';

export type Exit = 'front' | 'drain';
export interface CoinBodyState {
  p: [number, number, number];
  q: [number, number, number, number];
  v: [number, number, number];
  w: [number, number, number];
}
export interface PhysicsStats {
  coins: number;
  sleeping: number;
  maxSpeed: number;
  rescued: number;
  nonFinite: number;
}

const MAX_SPEED = 60;

export class DozerPhysics {
  readonly world: RAPIER_NS.World;
  private pusher: RAPIER_NS.RigidBody;
  private bodies = new Map<number, RAPIER_NS.RigidBody>();
  /** machine time (s), drives the pusher */
  time = 0;
  stats: PhysicsStats = { coins: 0, sleeping: 0, maxSpeed: 0, rescued: 0, nonFinite: 0 };

  constructor(
    private R: Rapier,
    time = 0,
  ) {
    this.time = time;
    const w = new R.World({ x: 0, y: M.gravity, z: 0 });
    w.timestep = M.dt / M.substeps;
    w.integrationParameters.numSolverIterations = 4;
    this.world = w;
    const fixed = (hx: number, hy: number, hz: number, x: number, y: number, z: number, friction = 0.4) => {
      const b = w.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(x, y, z));
      w.createCollider(R.ColliderDesc.cuboid(hx, hy, hz).setFriction(friction).setRestitution(0.05), b);
    };
    const floorLen = M.frontZ - M.backZ;
    // playfield floor (top at y = 0)
    fixed(M.halfW, 0.5, floorLen / 2, 0, -0.5, (M.frontZ + M.backZ) / 2, 0.38);
    // side walls (back to sideWallEndZ)
    const wallLen = M.sideWallEndZ - M.backZ;
    for (const s of [-1, 1]) fixed(0.25, M.wallHeight / 2, wallLen / 2, s * (M.halfW + 0.25), M.wallHeight / 2 - 0.2, (M.sideWallEndZ + M.backZ) / 2, 0.1);
    // upper back wall: from just above the pusher top up to the ceiling
    const gapTop = M.pusher.height + 0.06;
    fixed(M.halfW, (M.ceilingY - gapTop) / 2, 0.15, 0, gapTop + (M.ceilingY - gapTop) / 2, M.upperWallZ - 0.15, 0.2);
    // glass ceiling over the drop area and the playfield
    fixed(M.halfW + 0.5, 0.1, (M.frontZ - M.upperWallZ) / 2 + 0.5, 0, M.ceilingY + 0.1, (M.frontZ + M.upperWallZ) / 2, 0.1);
    // back stop behind the drop zone, above the pusher (keeps coins off the hidden part)
    // pusher
    this.pusher = w.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(0, M.pusher.height / 2, this.pusherCenterZ(time)));
    w.createCollider(R.ColliderDesc.cuboid(M.halfW - 0.02, M.pusher.height / 2, M.pusher.halfLen).setFriction(0.35).setRestitution(0.02), this.pusher);
  }

  pusherCenterZ(t = this.time) {
    return pusherFront(t) - M.pusher.halfLen;
  }

  addCoin(id: number, s: CoinBodyState) {
    const R = this.R;
    const c = M.coin;
    const d = R.RigidBodyDesc.dynamic()
      .setTranslation(...s.p)
      .setRotation({ x: s.q[0], y: s.q[1], z: s.q[2], w: s.q[3] })
      .setLinvel(...s.v)
      .setAngvel({ x: s.w[0], y: s.w[1], z: s.w[2] })
      .setLinearDamping(c.linDamp)
      .setAngularDamping(c.angDamp)
      .setCcdEnabled(true)
      .setCanSleep(true);
    const b = this.world.createRigidBody(d);
    this.world.createCollider(R.ColliderDesc.cylinder(c.halfHeight, c.radius).setFriction(c.friction).setRestitution(c.restitution).setDensity(c.density), b);
    this.bodies.set(id, b);
  }

  removeCoin(id: number) {
    const b = this.bodies.get(id);
    if (b) {
      this.world.removeRigidBody(b);
      this.bodies.delete(id);
    }
  }

  has(id: number) {
    return this.bodies.has(id);
  }
  ids() {
    return [...this.bodies.keys()];
  }

  state(id: number): CoinBodyState | null {
    const b = this.bodies.get(id);
    if (!b) return null;
    const p = b.translation(), q = b.rotation(), v = b.linvel(), w = b.angvel();
    return { p: [p.x, p.y, p.z], q: [q.x, q.y, q.z, q.w], v: [v.x, v.y, v.z], w: [w.x, w.y, w.z] };
  }

  /** Writes position + quaternion of every coin into flat arrays (renderer, no allocation per coin). */
  forEachPose(fn: (id: number, p: { x: number; y: number; z: number }, q: { x: number; y: number; z: number; w: number }, sleeping: boolean) => void) {
    for (const [id, b] of this.bodies) fn(id, b.translation(), b.rotation(), b.isSleeping());
  }

  /**
   * Advance one fixed step (dt). Returns coins that left the playfield this step.
   */
  step(): { id: number; exit: Exit; x: number; z: number }[] {
    const sub = M.dt / M.substeps;
    for (let i = 0; i < M.substeps; i++) {
      this.time += sub;
      this.pusher.setNextKinematicTranslation({ x: 0, y: M.pusher.height / 2, z: this.pusherCenterZ(this.time) });
      this.world.step();
    }
    return this.sweep();
  }

  private sweep() {
    const out: { id: number; exit: Exit; x: number; z: number }[] = [];
    const pz = this.pusherCenterZ();
    const pFront = pz + M.pusher.halfLen, pBack = pz - M.pusher.halfLen;
    let sleeping = 0, maxSpeed = 0;
    for (const [id, b] of this.bodies) {
      const p = b.translation();
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) {
        // never expected; counted so tests catch it. Put the coin back on the shelf, at rest.
        this.stats.nonFinite++;
        b.setTranslation({ x: 0, y: 2, z: 0 }, true);
        b.setLinvel({ x: 0, y: 0, z: 0 }, true);
        b.setAngvel({ x: 0, y: 0, z: 0 }, true);
        continue;
      }
      if (p.y < M.killY || p.z > M.frontZ + 6 || Math.abs(p.x) > M.halfW + 6) {
        const exit: Exit = Math.abs(p.x) <= M.halfW && p.z > M.frontZ - 0.6 ? 'front' : 'drain';
        out.push({ id, exit, x: p.x, z: p.z });
        continue;
      }
      if (b.isSleeping()) {
        sleeping++;
        continue;
      }
      const v = b.linvel();
      const sp = Math.hypot(v.x, v.y, v.z);
      if (sp > MAX_SPEED) {
        const k = MAX_SPEED / sp;
        b.setLinvel({ x: v.x * k, y: v.y * k, z: v.z * k }, true);
      }
      if (sp > maxSpeed) maxSpeed = sp;
      // safety: a coin whose centre ended up inside the pusher box is lifted onto its top (counted)
      if (p.y < M.pusher.height - 0.12 && p.z < pFront - 0.15 && p.z > pBack && Math.abs(p.x) < M.halfW) {
        this.stats.rescued++;
        b.setTranslation({ x: p.x, y: M.pusher.height + 0.2, z: Math.min(p.z, pFront - 0.6) }, true);
        b.setLinvel({ x: 0, y: 0, z: 0 }, true);
      }
    }
    for (const o of out) this.removeCoin(o.id);
    this.stats.coins = this.bodies.size;
    this.stats.sleeping = sleeping;
    this.stats.maxSpeed = maxSpeed;
    return out;
  }

  /** Debug: every collider as {kind, half extents, translation, rotation} for the collider view. */
  colliders() {
    const out: { shape: 'box' | 'cyl'; he: [number, number, number]; p: [number, number, number]; q: [number, number, number, number]; dynamic: boolean }[] = [];
    this.world.forEachCollider((c) => {
      const t = c.translation(), r = c.rotation();
      const sh = c.shape as any;
      const isBox = sh.halfExtents !== undefined;
      out.push({
        shape: isBox ? 'box' : 'cyl',
        he: isBox ? [sh.halfExtents.x, sh.halfExtents.y, sh.halfExtents.z] : [sh.radius, sh.halfHeight, sh.radius],
        p: [t.x, t.y, t.z],
        q: [r.x, r.y, r.z, r.w],
        dynamic: !!c.parent()?.isDynamic(),
      });
    });
    return out;
  }

  free() {
    this.world.free();
    this.bodies.clear();
  }
}
