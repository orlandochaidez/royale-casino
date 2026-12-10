/// <reference types="node" />
/**
 * Headless RTP measurement (long). Not part of the default suite:
 *   DOZER_RTP=1 DOZER_DROPS=6000 DOZER_SEED=1 npx vitest run src/games/coin-dozer/tests/rtp.sim.test.ts
 * Drives the real physics machine with drops at ~3/s, random aim, one denomination, and sums what the payout table
 * pays for every coin that falls off the front. Writes a JSON summary to DOZER_OUT if set.
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { loadRapier } from '../physics/rapier';
import { DozerGame } from '../engine/game';
import { itemValue } from '../economy/payout';
import { M } from '../physics/machine';
import { Rng } from '../engine/rng';

const ON = !!process.env.DOZER_RTP;
it.skipIf(!ON)('RTP simulation', async () => {
  const R = await loadRapier();
  const drops = Number(process.env.DOZER_DROPS ?? 3000);
  const seed = Number(process.env.DOZER_SEED ?? 1);
  const every = Number(process.env.DOZER_EVERY ?? 20);
  const cost = 100_000n;
  const g = DozerGame.fresh(R, seed);
  const aim = new Rng(seed ^ 0xabcdef);
  let paid = 0n, paidFill = 0n;
  const byType: Record<string, string> = {};
  const add = (t: string, v: bigint) => (byType[t] = (BigInt(byType[t] ?? '0') + v).toString());
  g.onItems = (items) => {
    for (const it of items) {
      const v = itemValue(it);
      if (it.d === '10000') paidFill += v;
      else paid += v;
      add(it.t, v);
    }
  };
  let maxCoins = 0, front = 0, drain = 0;
  g.on((e) => (e.k === 'collect' ? front++ : e.k === 'drain' ? drain++ : 0));
  const t0 = Date.now();
  const checkpoints: { drops: number; rtp: number; coins: number }[] = [];
  for (let d = 0; d < drops; d++) {
    g.drop(aim.range(M.drop.minX, M.drop.maxX), cost, `sim-${d}`);
    for (let s = 0; s < every; s++) g.step();
    maxCoins = Math.max(maxCoins, g.coinCount);
    if ((d + 1) % 500 === 0) {
      const rtp = Number((paid * 1_000_000n) / (BigInt(d + 1) * cost)) / 10_000;
      checkpoints.push({ drops: d + 1, rtp, coins: g.coinCount });
      console.log(`drops ${d + 1} rtp ${rtp.toFixed(2)}% coins ${g.coinCount} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
  }
  // value still on the playfield at the end (player coins), for the record
  let onField = 0n;
  for (const c of g.coins.values()) if (c.d !== '10000') onField += itemValue({ id: `x${c.id}`, t: c.t, d: c.d, m: 1 });
  const staked = BigInt(drops) * cost;
  const out = {
    seed, drops, every, staked: staked.toString(), paid: paid.toString(), paidFromFillCoins: paidFill.toString(),
    rtp: Number((paid * 1_000_000n) / staked) / 10_000,
    rtpIncludingFieldValue: Number(((paid + onField) * 1_000_000n) / staked) / 10_000,
    front, drain, maxCoins, endCoins: g.coinCount, stats: g.stats, byType, checkpoints, seconds: (Date.now() - t0) / 1000,
    physics: g.physics.stats,
  };
  console.log(JSON.stringify(out));
  if (process.env.DOZER_OUT) writeFileSync(process.env.DOZER_OUT, JSON.stringify(out, null, 2));
}, 3_600_000);
