/**
 * Coarse scratch mask: one bit per 10x10 logical cell of the 600x900 ticket (60 x 90 = 5400 bits, 675 bytes).
 * Saved with the ticket so a reload restores the same scratched foil. Pure: no DOM.
 */
import { TH, TW, type Area } from './layout';

export const CELL = 10;
export const MW = TW / CELL;
export const MH = TH / CELL;
export const MASK_BYTES = Math.ceil((MW * MH) / 8);
/** Share of an area's cells that must be scratched before the whole area counts as revealed. */
export const REVEAL_AT = 0.55;

export const newMask = () => new Uint8Array(MASK_BYTES);
export const getBit = (m: Uint8Array, cx: number, cy: number) => (m[(cy * MW + cx) >> 3] >> ((cy * MW + cx) & 7)) & 1;
const setBit = (m: Uint8Array, i: number) => {
  const was = (m[i >> 3] >> (i & 7)) & 1;
  m[i >> 3] |= 1 << (i & 7);
  return !was;
};

/** Mark every cell whose centre lies within r of the segment (x0,y0)-(x1,y1). Returns how many cells changed. */
export function brush(m: Uint8Array, x0: number, y0: number, x1: number, y1: number, r: number): number {
  const minX = Math.max(0, Math.floor((Math.min(x0, x1) - r) / CELL));
  const maxX = Math.min(MW - 1, Math.floor((Math.max(x0, x1) + r) / CELL));
  const minY = Math.max(0, Math.floor((Math.min(y0, y1) - r) / CELL));
  const maxY = Math.min(MH - 1, Math.floor((Math.max(y0, y1) + r) / CELL));
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len2 = dx * dx + dy * dy;
  let changed = 0;
  for (let cy = minY; cy <= maxY; cy++)
    for (let cx = minX; cx <= maxX; cx++) {
      const px = cx * CELL + CELL / 2;
      const py = cy * CELL + CELL / 2;
      let t = len2 ? ((px - x0) * dx + (py - y0) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const qx = x0 + t * dx - px;
      const qy = y0 + t * dy - py;
      if (qx * qx + qy * qy <= r * r && setBit(m, cy * MW + cx)) changed++;
    }
  return changed;
}

/** Cells (by centre) inside an area. */
export function areaCells(a: Area): [number, number][] {
  const out: [number, number][] = [];
  for (let cy = Math.floor(a.y / CELL); cy <= Math.floor((a.y + a.h) / CELL); cy++)
    for (let cx = Math.floor(a.x / CELL); cx <= Math.floor((a.x + a.w) / CELL); cx++) {
      const px = cx * CELL + CELL / 2;
      const py = cy * CELL + CELL / 2;
      if (px >= a.x && px <= a.x + a.w && py >= a.y && py <= a.y + a.h && cx < MW && cy < MH) out.push([cx, cy]);
    }
  return out;
}

export function coverage(m: Uint8Array, a: Area): number {
  const cells = areaCells(a);
  if (!cells.length) return 1;
  let n = 0;
  for (const [cx, cy] of cells) n += getBit(m, cx, cy);
  return n / cells.length;
}

/** Mark a whole area scratched (Scratch All, or an area that passed REVEAL_AT). */
export function fillArea(m: Uint8Array, a: Area) {
  for (const [cx, cy] of areaCells(a)) setBit(m, cy * MW + cx);
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function encodeMask(m: Uint8Array): string {
  let s = '';
  for (let i = 0; i < m.length; i += 3) {
    const n = (m[i] << 16) | ((m[i + 1] ?? 0) << 8) | (m[i + 2] ?? 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < m.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < m.length ? B64[n & 63] : '=');
  }
  return s;
}
export function decodeMask(s: string | undefined | null): Uint8Array {
  const m = newMask();
  if (typeof s !== 'string') return m;
  let j = 0;
  for (let i = 0; i + 3 < s.length + 0 && j < m.length; i += 4) {
    const v = (k: number) => {
      const c = B64.indexOf(s[i + k]);
      return c < 0 ? 0 : c;
    };
    const n = (v(0) << 18) | (v(1) << 12) | (v(2) << 6) | v(3);
    m[j++] = (n >> 16) & 255;
    if (j < m.length && s[i + 2] !== '=') m[j++] = (n >> 8) & 255;
    if (j < m.length && s[i + 3] !== '=') m[j++] = n & 255;
  }
  return m;
}
