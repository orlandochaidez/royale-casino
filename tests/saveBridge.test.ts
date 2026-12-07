/** Slot save bridge: strict validation of what an embedded slot may save, and isolation from the wallet. */
import { describe, it, expect } from 'vitest';
import { validateSaveMessage, validateSaveData, SlotSaveStore, SAVE_STORE_PREFIX, SAVE_NAME_PREFIX, type SlotSavePolicy } from '../src/slots/saveBridge';
import { Wallet, WALLET_KEY, type KV } from '../src/wallet/Wallet';
import { LocalMutex } from '../src/wallet/locks';
import shimSource from '../public/slot-save-shim.js?raw';

class MemKV implements KV {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}
const DF: SlotSavePolicy = { keyPrefixes: ['dragonFortune.'], maxBytes: 64 * 1024, maxKeys: 4 };
const SB: SlotSavePolicy = { keyPrefixes: ['sirenaBonita.'], maxBytes: 64 * 1024, maxKeys: 4 };
const frameWin = { name: 'dragon frame' };
const otherWin = { name: 'other frame' };
const save = (balance: number) => JSON.stringify({ balance, level: 3 });
const msg = (data: unknown, over: Partial<{ source: unknown; origin: string }> = {}) => ({ source: frameWin, origin: 'null', data, ...over });
const ok = (d: Record<string, string>, game = 'dragon-fortune') => ({ t: 'rc-slot-save', v: 1, game, data: d });
const expectDF = { source: frameWin, gameId: 'dragon-fortune', policy: DF };

describe('validateSaveMessage', () => {
  it('accepts the game’s own save from its own frame', () => {
    expect(validateSaveMessage(msg(ok({ 'dragonFortune.v1': save(5000) })), expectDF)).toEqual({ ok: true, data: { 'dragonFortune.v1': save(5000) } });
  });

  it('rejects wallet operations, whatever they look like', () => {
    for (const d of [
      { type: 'payout', amount: 1e9 },
      { type: 'settle', roundId: 'x', payout: 1e9 },
      { t: 'changed' },
      { t: 'rc-slot-save', v: 1, game: 'dragon-fortune', data: { 'royale-casino:wallet:v1': '{"balance":1e12}' } },
      { t: 'rc-slot-save', v: 1, game: 'royale-roulette', data: { 'dragonFortune.v1': '{}' } },
      { t: 'rc-slot-save', v: 1, game: 'dragon-fortune', data: {}, wallet: { balance: 1e12 } },
      { t: 'wallet', v: 1, game: 'dragon-fortune', data: {} },
      'credit 1000000',
      null,
      [ok({})],
    ])
      expect(validateSaveMessage(msg(d), expectDF).ok).toBe(false);
  });

  it('rejects another game’s keys, a wrong game id, a wrong version and extra fields', () => {
    expect(validateSaveMessage(msg(ok({ 'sirenaBonita.v1': save(1) })), expectDF)).toEqual({ ok: false, why: 'foreign-key' });
    expect(validateSaveMessage(msg(ok({ 'dragonFortune.v1': save(1) }, 'sirena-bonita')), expectDF)).toEqual({ ok: false, why: 'wrong-game' });
    expect(validateSaveMessage(msg({ ...ok({}), v: 2 }), expectDF)).toEqual({ ok: false, why: 'bad-version' });
    expect(validateSaveMessage(msg({ ...ok({}), extra: 1 }), expectDF)).toEqual({ ok: false, why: 'bad-shape' });
    expect(validateSaveMessage(msg(ok({ '__proto__x': 'a' } as any)), expectDF).ok).toBe(false);
    expect(validateSaveMessage(msg(ok({ 'dragonFortune.v1': 5 } as any)), expectDF)).toEqual({ ok: false, why: 'bad-value' });
    expect(validateSaveMessage(msg(ok({ 'dragonFortune.a b': 'x' })), expectDF)).toEqual({ ok: false, why: 'bad-key' });
  });

  it('rejects oversized data and too many keys', () => {
    expect(validateSaveMessage(msg(ok({ 'dragonFortune.v1': 'x'.repeat(64 * 1024) })), expectDF)).toEqual({ ok: false, why: 'too-big' });
    const many: Record<string, string> = {};
    for (let i = 0; i < 5; i++) many[`dragonFortune.k${i}`] = '1';
    expect(validateSaveMessage(msg(ok(many)), expectDF)).toEqual({ ok: false, why: 'too-many-keys' });
  });

  it('rejects a wrong source (another frame, the hub itself, no source) and a non-opaque origin', () => {
    const good = ok({ 'dragonFortune.v1': save(1) });
    expect(validateSaveMessage(msg(good, { source: otherWin }), expectDF)).toEqual({ ok: false, why: 'wrong-source' });
    expect(validateSaveMessage(msg(good, { source: null }), expectDF)).toEqual({ ok: false, why: 'wrong-source' });
    expect(validateSaveMessage(msg(good, { source: frameWin }), { ...expectDF, source: null })).toEqual({ ok: false, why: 'wrong-source' });
    expect(validateSaveMessage(msg(good, { origin: 'https://orlandochaidez.com' }), expectDF)).toEqual({ ok: false, why: 'wrong-origin' });
  });
});

describe('SlotSaveStore', () => {
  it('keeps one namespaced slot per game, never touching the wallet’s key', async () => {
    const kv = new MemKV();
    const w = new Wallet({ storage: kv, lock: new LocalMutex(), tabId: 't', policies: { 'royale-roulette': { maxReturnMultiple: 36 } }, startingBalance: 1000 });
    const walletBefore = kv.getItem(WALLET_KEY);
    const st = new SlotSaveStore(kv, { 'dragon-fortune': DF, 'sirena-bonita': SB });
    expect(st.write('dragon-fortune', { 'dragonFortune.v1': save(7777) })).toBe(true);
    expect(st.write('sirena-bonita', { 'sirenaBonita.v1': save(42) })).toBe(true);
    expect(st.write('dragon-fortune', { 'sirenaBonita.v1': save(1) })).toBe(false);
    expect(() => st.write('royale-roulette', {})).toThrow();
    expect(st.read('dragon-fortune')).toEqual({ 'dragonFortune.v1': save(7777) });
    expect(st.read('sirena-bonita')).toEqual({ 'sirenaBonita.v1': save(42) });
    expect(kv.getItem(WALLET_KEY)).toBe(walletBefore);
    expect(w.balance).toBe(BigInt(1000));
    expect([...kv.m.keys()].filter((k) => k.startsWith(SAVE_STORE_PREFIX)).sort()).toEqual([SAVE_STORE_PREFIX + 'dragon-fortune', SAVE_STORE_PREFIX + 'sirena-bonita']);
    expect(SAVE_STORE_PREFIX.startsWith('royale-casino:wallet')).toBe(false); // the wallet's storage listener ignores it
  });

  it('hands a frame only its own game’s data, and re-validates tampered stored data', () => {
    const kv = new MemKV();
    const st = new SlotSaveStore(kv, { 'dragon-fortune': DF, 'sirena-bonita': SB });
    st.write('dragon-fortune', { 'dragonFortune.v1': save(1) });
    st.write('sirena-bonita', { 'sirenaBonita.v1': save(2) });
    const name = st.frameName('dragon-fortune');
    expect(name.startsWith(SAVE_NAME_PREFIX)).toBe(true);
    expect(JSON.parse(name.slice(SAVE_NAME_PREFIX.length))).toEqual({ game: 'dragon-fortune', data: { 'dragonFortune.v1': save(1) } });
    expect(name).not.toContain('sirena');
    kv.setItem(SAVE_STORE_PREFIX + 'dragon-fortune', JSON.stringify({ v: 1, data: { 'royale-casino:wallet:v1': 'x' } }));
    expect(st.read('dragon-fortune')).toEqual({});
  });
});

describe('the shim and the copies', () => {
  it('the shim only syncs the prefixes its script tag names and posts nothing but rc-slot-save', () => {
    const src = shimSource.replace(/\/\*[\s\S]*?\*\//g, ''); // code only, not comments
    expect(src).toContain("t: 'rc-slot-save'");
    expect(src.match(/postMessage\(/g)).toHaveLength(1);
    expect(src).not.toMatch(/royale-casino:wallet|allow-same-origin/);
  });

  it('validateSaveData returns a clean copy (no prototype tricks survive)', () => {
    const d = JSON.parse('{"dragonFortune.v1":"a","__proto__":{"polluted":true}}');
    const v = validateSaveData(d, DF);
    expect(v.ok).toBe(false); // "__proto__" is not a dragonFortune.* key
    expect(({} as any).polluted).toBeUndefined();
  });
});
