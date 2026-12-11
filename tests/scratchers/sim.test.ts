/**
 * Large outcome simulations: generate real tickets (full grids), read them with the printed rules, and compare prize
 * frequencies and return with the prize table's exact values. Default 200,000 tickets per type in the normal suite;
 * SCRATCH_SIM=1000000 for the report run (SCRATCH_SIM_OUT=path writes the numbers as JSON).
 */
import { describe, expect, test } from 'vitest';
import { writeFileSync } from 'node:fs';
import { ALL_DEFS } from '../../src/games/scratchers/engine/defs';
import { compX, evaluate, generateOutcome, tableStats, type AnyComp } from '../../src/games/scratchers/engine/engine';
import { SeededRng } from '../../src/games/scratchers/engine/rng';

const N = Number(process.env.SCRATCH_SIM ?? 200_000);
const report: Record<string, unknown> = {};

describe(`simulation: ${N.toLocaleString('en-US')} tickets per type`, () => {
  for (const def of ALL_DEFS) {
    test(def.id, () => {
      const rng = new SeededRng(20261211 ^ def.total ^ def.id.length);
      const st = tableStats(def);
      const xs = def.table.map((r) => compX(def, r.comp as AnyComp));
      const byX = new Map<number, number>();
      let paid = 0n;
      let wins = 0;
      let best = 0;
      for (let i = 0; i < N; i++) {
        const x = evaluate(def, generateOutcome(def, rng)).x;
        if (x > 0) wins++;
        if (x > best) best = x;
        paid += BigInt(x);
        byX.set(x, (byX.get(x) ?? 0) + 1);
      }
      const rtp = Number(paid) / N;
      // expected count per distinct prize multiple
      const expP = new Map<number, number>();
      def.table.forEach((r, i) => expP.set(xs[i], (expP.get(xs[i]) ?? 0) + r.w / def.total));
      const variance = [...expP].reduce((a, [x, p]) => a + p * x * x, 0) - st.rtp * st.rtp;
      const se = Math.sqrt(variance / N);
      const rows = [...expP].sort((a, b) => a[0] - b[0]).map(([x, p]) => ({ x, expected: p * N, observed: byX.get(x) ?? 0 }));
      for (const r of rows) {
        if (r.expected < 30) continue;
        const sd = Math.sqrt(r.expected);
        expect(Math.abs(r.observed - r.expected)).toBeLessThan(5.5 * sd);
      }
      expect(Math.abs(wins / N - st.pWin)).toBeLessThan(5.5 * Math.sqrt((st.pWin * (1 - st.pWin)) / N));
      expect(Math.abs(rtp - st.rtp)).toBeLessThan(6 * se);
      // nothing outside the table ever appears
      for (const x of byX.keys()) expect(x === 0 || xs.includes(x)).toBe(true);
      report[def.id] = { tickets: N, price: def.price, analytic: { pWin: st.pWin, rtp: st.rtp, maxX: st.maxX }, simulated: { pWin: wins / N, rtp, rtpStdErr: se, best }, rows };
    });
  }
  test('report', () => {
    if (process.env.SCRATCH_SIM_OUT) writeFileSync(process.env.SCRATCH_SIM_OUT, JSON.stringify(report, null, 2));
    expect(Object.keys(report)).toHaveLength(ALL_DEFS.length);
  });
});
