import { describe, expect, test } from 'vitest';
import { ALL_DEFS, getDef, SHOP } from '../../src/games/scratchers/engine/defs';
import { compX, evaluate, generateOutcome, outcomeValid, tableStats, type AnyComp } from '../../src/games/scratchers/engine/engine';
import { SeededRng } from '../../src/games/scratchers/engine/rng';
import { areaIds, layoutFor, TH, TW } from '../../src/games/scratchers/engine/layout';
import type { Outcome, TicketDef } from '../../src/games/scratchers/engine/types';

/** No symbol 3+ times among non-designated cells, i.e. nothing beyond the drawn row can pay. */
function counts(cells: string[]) {
  const m = new Map<string, number>();
  for (const c of cells) m.set(c, (m.get(c) ?? 0) + 1);
  return m;
}

describe('ticket generation shows exactly the drawn row', () => {
  for (const def of ALL_DEFS) {
    test(`${def.id}: every row and the losing row, 300 tickets each`, () => {
      const rng = new SeededRng(7);
      for (let row = -1; row < def.table.length; row++) {
        const want = row < 0 ? 0 : compX(def, def.table[row].comp as AnyComp);
        for (let k = 0; k < 300; k++) {
          const o = generateOutcome(def, rng, row);
          expect(outcomeValid(def, o)).toBe(true);
          const ev = evaluate(def, o);
          expect(ev.x).toBe(want);
          if (row < 0) expect(ev.lines.length).toBe(0);
        }
      }
    });
  }
  test('losing grids never hold 3 of a paying symbol (honest random fill, no engineered teases)', () => {
    const rng = new SeededRng(11);
    for (const def of ALL_DEFS) {
      if (def.kind === 'numbers') continue;
      for (let k = 0; k < 2000; k++) {
        const o = generateOutcome(def, rng, -1) as Extract<Outcome, { cells: string[] }>;
        for (const [, n] of counts(o.cells)) expect(n).toBeLessThanOrEqual(def.kind === 'treasure' ? 12 : 2);
        if (def.kind === 'treasure') {
          const c = counts(o.cells);
          expect(c.get('chest') ?? 0).toBeLessThanOrEqual(2);
          for (const g of def.gems) expect(c.get(g.id) ?? 0).toBeLessThanOrEqual(2);
          expect((o as any).key).toBe(1);
        }
      }
    }
  });
  test('neon: losing spots never carry a winning number or a multiplier symbol', () => {
    const def = getDef('neon@1')!;
    const rng = new SeededRng(3);
    for (let k = 0; k < 3000; k++) {
      const o = generateOutcome(def, rng, -1) as Extract<Outcome, { kind: 'numbers' }>;
      expect(new Set(o.win).size).toBe(2);
      for (const s of o.spots) {
        expect(o.win.includes(s.n)).toBe(false);
        expect(s.mult).toBeUndefined();
      }
    }
  });
});

describe('prize tables', () => {
  test('targets: RTP 92-95%, hit rate about 1 in 3, top prizes as specified', () => {
    const tops: Record<string, number> = { 'lucky7s@1': 5000, 'neon@1': 10000, 'christmas@1': 20000, 'treasure@1': 50000 };
    for (const def of ALL_DEFS) {
      const s = tableStats(def);
      expect(s.rtp).toBeGreaterThanOrEqual(0.92);
      expect(s.rtp).toBeLessThanOrEqual(0.95);
      expect(s.pWin).toBeGreaterThan(0.3);
      expect(s.pWin).toBeLessThan(0.36);
      expect(s.maxX).toBe(tops[def.id]);
      expect(def.table.reduce((a, r) => a + r.w, 0)).toBeLessThan(def.total);
    }
  });
  test('prices', () => {
    expect(SHOP.map((id) => getDef(id)!.price)).toEqual(['100000', '1000000', '5000000', '10000000']);
  });
  test('tampered outcomes are rejected', () => {
    const def = getDef('lucky7s@1')! as TicketDef;
    const o = generateOutcome(def, new SeededRng(1), -1) as any;
    expect(outcomeValid(def, { ...o, cells: ['seven', 'seven', 'seven', ...o.cells.slice(3)] })).toBe(true); // a real (rare) row
    expect(outcomeValid(def, { ...o, cells: ['seven', 'seven', 'seven', 'crown', 'crown', 'crown', ...o.cells.slice(6)] })).toBe(false); // two wins: no such row
    expect(outcomeValid(def, { ...o, cells: o.cells.slice(1) })).toBe(false);
    expect(outcomeValid(def, { ...o, cells: ['nope', ...o.cells.slice(1)] })).toBe(false);
  });
});

describe('layout', () => {
  test('every ticket has one area per cell (+ extras) inside the ticket', () => {
    for (const def of ALL_DEFS) {
      const L = layoutFor(def);
      for (const a of L.areas) {
        expect(a.x).toBeGreaterThanOrEqual(0);
        expect(a.y + a.h).toBeLessThanOrEqual(TH);
        expect(a.x + a.w).toBeLessThanOrEqual(TW);
      }
      expect(new Set(areaIds(def)).size).toBe(L.areas.length);
    }
  });
});
