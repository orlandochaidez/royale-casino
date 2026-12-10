/**
 * Machine geometry and physics constants (world units: 1 unit ~ 2.5 cm, y up, +z toward the player).
 * Shared by the physics world and the renderer so what you see is exactly what collides. Never themed.
 */
export const M = {
  /** fixed physics step (s) and solver substeps */
  dt: 1 / 60,
  substeps: 1,
  gravity: -42,
  coin: { radius: 0.5, halfHeight: 0.08, friction: 0.42, restitution: 0.05, density: 2.0, linDamp: 0.15, angDamp: 0.6 },
  /** playfield half width; side walls sit just outside */
  halfW: 4.6,
  /** front collection edge (z) */
  frontZ: 4.2,
  /** side walls end here; past this the shelf is open at the sides (side drains, lost coins) */
  sideWallEndZ: 2.7,
  /** back of the floor */
  backZ: -11.5,
  /** pusher: box sliding on the floor; front face oscillates between these */
  pusher: { halfLen: 3.6, height: 0.9, frontMin: -3.3, frontMax: -1.5, period: 3.4 },
  /** fixed upper back wall the pusher slides under (scrapes coins off the pusher top) */
  upperWallZ: -6.4,
  /** glass ceiling */
  ceilingY: 4.6,
  /** where dropped coins enter (z) and height */
  drop: { z: -5.1, y: 3.9, minX: -3.9, maxX: 3.9 },
  /** a coin below this height has left the playfield */
  killY: -1.6,
  wallHeight: 4.8,
} as const;

/** Pusher front-face z at machine time t (seconds). Smooth sine, continuous. */
export function pusherFront(t: number): number {
  const { frontMin, frontMax, period } = M.pusher;
  const mid = (frontMin + frontMax) / 2;
  const amp = (frontMax - frontMin) / 2;
  return mid + amp * Math.sin((2 * Math.PI * t) / period);
}
