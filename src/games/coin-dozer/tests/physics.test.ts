/**
 * Headless physics stress: 500+ coins in the real machine for thousands of steps, plus rapid drops.
 * No tunneling through the floor or walls, no NaN, no exploding velocities, nothing stuck inside the pusher.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { loadRapier, type Rapier } from '../physics/rapier';
import { DozerPhysics } from '../physics/world';
import { M, pusherFront } from '../physics/machine';
import { DozerGame } from '../engine/game';
import { Rng } from '../engine/rng';

let R: Rapier;
beforeAll(async () => {
  R = await loadRapier();
});

function audit(ph: DozerPhysics) {
  let tunnelFloor = 0, tunnelWall = 0, inPusher = 0, maxV = 0, nan = 0;
  const pz = ph.pusherCenterZ();
  ph.forEachPose((id, p) => {
    const s = ph.state(id)!;
    if (![...s.p, ...s.v, ...s.q].every(Number.isFinite)) nan++;
    maxV = Math.max(maxV, Math.hypot(...s.v));
    // below the floor while still above the playfield footprint (not falling off an edge)
    if (p.y < -M.coin.halfHeight - 0.08 && Math.abs(p.x) < M.halfW - 0.6 && p.z < M.frontZ - 0.6) tunnelFloor++;
    // outside a side wall where the wall exists
    if (Math.abs(p.x) > M.halfW + 0.3 && p.z < M.sideWallEndZ - 0.6 && p.y > 0) tunnelWall++;
    // centre inside the pusher box
    if (p.y < M.pusher.height - 0.1 && p.y > 0.0 && p.z < pz + M.pusher.halfLen - 0.12 && p.z > pz - M.pusher.halfLen + 0.1 && Math.abs(p.x) < M.halfW - 0.1) inPusher++;
  });
  return { tunnelFloor, tunnelWall, inPusher, maxV, nan };
}

describe('physics stress', () => {
  it('pusher motion is continuous and stays in range', () => {
    let prev = pusherFront(0);
    for (let t = 0; t < 20; t += 1 / 240) {
      const z = pusherFront(t);
      expect(z).toBeGreaterThanOrEqual(M.pusher.frontMin - 1e-9);
      expect(z).toBeLessThanOrEqual(M.pusher.frontMax + 1e-9);
      expect(Math.abs(z - prev)).toBeLessThan(0.02);
      prev = z;
    }
  });

  it('520 coins for 3000 steps: no tunneling, NaN, explosions or coins stuck in the pusher', () => {
    const ph = new DozerPhysics(R);
    const r = new Rng(42);
    let id = 0;
    // a heavy pile: 3 rows on the pusher top and 6 layers on the floor
    for (let i = 0; i < 520; i++) {
      const top = i % 4 === 0;
      const x = r.range(-M.halfW + 0.6, M.halfW - 0.6);
      const z = top ? r.range(M.upperWallZ + 0.6, M.pusher.frontMin - 0.6) : r.range(M.pusher.frontMax + 0.3, M.frontZ - 0.8);
      const y = (top ? M.pusher.height : 0) + 0.3 + Math.floor(i / 40) * 0.2;
      ph.addCoin(id++, { p: [x, Math.min(y, M.ceilingY - 0.4), z], q: [0, 0, 0, 1], v: [0, 0, 0], w: [0, 0, 0] });
    }
    const worst = { tunnelFloor: 0, tunnelWall: 0, inPusher: 0, maxV: 0, nan: 0 };
    let exits = 0;
    const t0 = performance.now();
    for (let s = 0; s < 3000; s++) {
      // rapid drops on top of the pile: 10 per second
      if (s % 6 === 0) ph.addCoin(id++, { p: [r.range(M.drop.minX, M.drop.maxX), M.drop.y, M.drop.z], q: [0, 0, 0, 1], v: [0, -3, 0], w: [r.range(-2, 2), 0, r.range(-2, 2)] });
      exits += ph.step().length;
      if (s > 120 && s % 10 === 0) {
        const a = audit(ph);
        worst.tunnelFloor = Math.max(worst.tunnelFloor, a.tunnelFloor);
        worst.tunnelWall = Math.max(worst.tunnelWall, a.tunnelWall);
        worst.inPusher = Math.max(worst.inPusher, a.inPusher);
        worst.maxV = Math.max(worst.maxV, a.maxV);
        worst.nan += a.nan;
      }
    }
    const ms = (performance.now() - t0) / 3000;
    console.log(`stress: start 520 + ${Math.floor(3000 / 6)} drops, ${exits} left the playfield, ${ph.stats.coins} remain, worst ${JSON.stringify(worst)}, rescued ${ph.stats.rescued}, ${ms.toFixed(2)} ms/step`);
    expect(worst.nan).toBe(0);
    expect(ph.stats.nonFinite).toBe(0);
    expect(worst.tunnelFloor).toBe(0);
    expect(worst.tunnelWall).toBe(0);
    expect(worst.inPusher).toBe(0);
    expect(worst.maxV).toBeLessThan(40);
    expect(ph.stats.coins).toBeGreaterThan(200);
    ph.free();
  }, 120_000);

  it('the same seed and drops give the identical machine (deterministic replay)', () => {
    const run = () => {
      const g = DozerGame.fresh(R, 1234, { fill: 80, warmupSteps: 120 });
      const r = new Rng(9);
      for (let d = 0; d < 30; d++) {
        g.drop(r.range(-3, 3), 100_000n, `d${d}`);
        for (let s = 0; s < 15; s++) g.step();
      }
      const fp = g.fingerprint();
      g.free();
      return fp;
    };
    expect(run()).toBe(run());
  });
});
