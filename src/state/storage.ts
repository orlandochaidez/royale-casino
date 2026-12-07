import type { KV } from '../wallet/Wallet';

class MemoryKV implements KV {
  private m = new Map<string, string>();
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

/** localStorage when it works (not private mode / disabled), otherwise memory for this session. */
export function pickStorage(): { kv: KV; persistent: boolean; ls: Storage | null } {
  try {
    const ls = window.localStorage;
    ls.setItem('__rc_probe__', '1');
    ls.removeItem('__rc_probe__');
    return { kv: ls, persistent: true, ls };
  } catch {
    return { kv: new MemoryKV(), persistent: false, ls: null };
  }
}

export function loadJSON<T>(kv: KV, key: string): T | null {
  try {
    const r = kv.getItem(key);
    return r ? (JSON.parse(r) as T) : null;
  } catch {
    return null;
  }
}
export function saveJSON(kv: KV, key: string, v: unknown) {
  try {
    kv.setItem(key, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}
