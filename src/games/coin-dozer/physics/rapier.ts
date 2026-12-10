/** Loads Rapier (WASM) once. Works in browsers and in Node (headless tests and the RTP sim). */
import RAPIER from '@dimforge/rapier3d-compat';

let ready: Promise<typeof RAPIER> | null = null;
export function loadRapier(): Promise<typeof RAPIER> {
  if (!ready) ready = RAPIER.init().then(() => RAPIER);
  return ready;
}
export type Rapier = typeof RAPIER;
