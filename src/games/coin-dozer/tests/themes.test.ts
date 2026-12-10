/// <reference types="node" />
/** Skins change looks and sound only: same seed -> same machine and same payouts under every skin. */
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadRapier, type Rapier } from '../physics/rapier';
import { DozerController } from '../engine/controller';
import { THEMES } from '../themes';
import { THEME_KEYS } from '../themes/types';
import { COIN_TYPES, SPECIAL } from '../economy/config';
import { MemKV, hubWallet, bankFor, clock } from './helpers';

let R: Rapier;
beforeAll(async () => {
  R = await loadRapier();
});

/** Plays a fixed session with the skin stored in the player's prefs (as the UI does) and returns the outcome. */
async function session(themeId: string) {
  const kv = new MemKV();
  kv.setItem('royale-casino:coin-dozer:prefs', JSON.stringify({ theme: themeId }));
  const w = hubWallet(kv);
  const c = clock();
  let n = 0;
  const ctl = await DozerController.open({ R, bank: bankFor(w), kv, prefix: 'royale-casino:coin-dozer:', seed: 777, fill: 140, now: c.now, uuid: () => `fixed-${++n}` });
  const items: string[] = [];
  ctl.on((e) => e.k === 'collect' && items.push(...e.items.map((i) => `${i.id}:${i.t}:${i.m}`)));
  for (let d = 0; d < 100; d++) {
    await ctl.drop(-3 + (d % 7), 100_000n);
    for (let s = 0; s < 18; s++) {
      c.tick(1000 / 60);
      ctl.advance(1 / 60);
    }
  }
  const out = { balance: w.balance.toString(), fp: ctl.game.fingerprint(), items: items.join(','), tray: ctl.ledger.trayValue().toString() };
  ctl.dispose();
  return out;
}

describe('theme independence', () => {
  it('same seed -> identical physics, collections and wallet under every skin', async () => {
    const base = await session(THEMES[0].id);
    expect(base.items.length).toBeGreaterThan(0);
    for (const t of THEMES.slice(1)) expect(await session(t.id)).toEqual(base);
  }, 120_000);

  it('themes only carry look/sound fields and cover every coin and special', () => {
    for (const t of THEMES) {
      expect(Object.keys(t).sort()).toEqual([...THEME_KEYS].sort());
      expect(Object.keys(t.coins).sort()).toEqual([...COIN_TYPES].sort());
      expect(Object.keys(t.coinNames).sort()).toEqual([...SPECIAL].sort());
      expect(['full', 'functional', 'preview']).toContain(t.status);
    }
    expect(THEMES.find((t) => t.id === 'christmas')!.status).toBe('full');
    expect(THEMES.find((t) => t.id === 'neon')!.status).toBe('functional');
  });

  it('physics, economy and the game engine never import themes', () => {
    const root = join(__dirname, '..');
    const files = ['physics', 'economy'].flatMap((d) => readdirSync(join(root, d)).map((f) => join(root, d, f)));
    files.push(join(root, 'engine/game.ts'), join(root, 'engine/controller.ts'), join(root, 'engine/bonuses.ts'));
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(/from ['"].*themes/);
  });
});
