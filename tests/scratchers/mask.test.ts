import { describe, expect, test } from 'vitest';
import { brush, coverage, decodeMask, encodeMask, fillArea, MASK_BYTES, newMask, REVEAL_AT } from '../../src/games/scratchers/engine/mask';
import { layoutFor } from '../../src/games/scratchers/engine/layout';
import { getDef } from '../../src/games/scratchers/engine/defs';

describe('scratch mask', () => {
  test('encode/decode round-trips any mask', () => {
    const m = newMask();
    for (let i = 0; i < MASK_BYTES; i++) m[i] = (i * 37) & 255;
    expect(decodeMask(encodeMask(m))).toEqual(m);
    expect(decodeMask(encodeMask(newMask()))).toEqual(newMask());
    expect(decodeMask('garbage!!')).toHaveLength(MASK_BYTES);
    expect(decodeMask(undefined)).toEqual(newMask());
  });
  test('a stroke across a cell partially covers it; a full sweep passes the reveal threshold', () => {
    const a = layoutFor(getDef('lucky7s@1')!).areas[0];
    const m = newMask();
    brush(m, a.x, a.y + 10, a.x + a.w, a.y + 10, 20);
    const c1 = coverage(m, a);
    expect(c1).toBeGreaterThan(0.1);
    expect(c1).toBeLessThan(REVEAL_AT);
    for (let y = a.y; y <= a.y + a.h; y += 25) brush(m, a.x, y, a.x + a.w, y, 20);
    expect(coverage(m, a)).toBeGreaterThanOrEqual(REVEAL_AT);
    // neighbours untouched
    const b = layoutFor(getDef('lucky7s@1')!).areas[4];
    expect(coverage(m, b)).toBe(0);
  });
  test('fillArea reveals exactly one area', () => {
    const L = layoutFor(getDef('christmas@1')!).areas;
    const m = newMask();
    fillArea(m, L[12]);
    expect(coverage(m, L[12])).toBe(1);
    expect(coverage(m, L[0])).toBe(0);
  });
});
