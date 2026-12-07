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

/**
 * Storage namespace. Production keeps every key as it always was ('royale-casino:...'). A PREVIEW build
 * (`npm run build:preview`, VITE_STORAGE_NS=royale-casino-preview) rewrites the 'royale-casino' prefix of every key
 * it reads or writes, so a preview served from the same site can never read, change, or migrate the live wallet.
 */
export const STORAGE_NS: string = ((import.meta as any).env?.VITE_STORAGE_NS as string | undefined) || 'royale-casino';
export const IS_PREVIEW = STORAGE_NS !== 'royale-casino';

/** Maps 'royale-casino…' keys into another namespace. */
export class NamespacedKV implements KV {
  constructor(
    private inner: KV,
    private ns: string,
  ) {}
  key(k: string) {
    return k.startsWith('royale-casino') ? this.ns + k.slice('royale-casino'.length) : `${this.ns}:${k}`;
  }
  getItem(k: string) {
    return this.inner.getItem(this.key(k));
  }
  setItem(k: string, v: string) {
    this.inner.setItem(this.key(k), v);
  }
  removeItem(k: string) {
    this.inner.removeItem(this.key(k));
  }
}

/** localStorage when it works (not private mode / disabled), otherwise memory for this session. */
export function pickStorage(): { kv: KV; persistent: boolean; ls: Storage | null } {
  try {
    const ls = window.localStorage;
    ls.setItem('__rc_probe__', '1');
    ls.removeItem('__rc_probe__');
    if (IS_PREVIEW) return { kv: new NamespacedKV(ls, STORAGE_NS), persistent: true, ls };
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
