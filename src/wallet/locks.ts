/** Cross-tab exclusion and tab liveness for the wallet. */
import type { LockLike } from './Wallet';

/** In-process FIFO mutex (also the fallback where Web Locks are missing, e.g. iOS < 15.4). */
export class LocalMutex implements LockLike {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T> | T): Promise<T> {
    const next = this.tail.then(() => fn());
    this.tail = next.catch(() => undefined);
    return next;
  }
}

/** Web Locks: exclusive across every tab and worker of the origin. */
export class WebLock implements LockLike {
  private local = new LocalMutex();
  constructor(private name: string) {}
  static available() {
    return typeof navigator !== 'undefined' && !!(navigator as any).locks?.request;
  }
  run<T>(fn: () => Promise<T> | T): Promise<T> {
    if (!WebLock.available()) return this.local.run(fn);
    return (navigator as any).locks.request(this.name, { mode: 'exclusive' }, async () => fn());
  }
}

const TAB_PREFIX = 'royale-casino:tab:';
const HB_KEY = 'royale-casino:tabs';

/**
 * Marks this tab alive for as long as the page lives: a held Web Lock (released by the browser when the page
 * goes away), plus a heartbeat in localStorage for browsers without Web Locks.
 */
export function holdTabAlive(tabId: string, storage: Storage | null) {
  if (WebLock.available()) {
    void (navigator as any).locks.request(TAB_PREFIX + tabId, () => new Promise(() => {}));
  }
  const beat = () => {
    if (!storage) return;
    try {
      const m = JSON.parse(storage.getItem(HB_KEY) || '{}') as Record<string, number>;
      const now = Date.now();
      for (const k of Object.keys(m)) if (now - m[k] > 60_000) delete m[k];
      m[tabId] = now;
      storage.setItem(HB_KEY, JSON.stringify(m));
    } catch {
      /* ignore */
    }
  };
  beat();
  const t = setInterval(beat, 4000);
  return () => clearInterval(t);
}

export async function isTabAlive(tabId: string, storage: Storage | null): Promise<boolean> {
  if (WebLock.available()) {
    try {
      const q = await (navigator as any).locks.query();
      return (q.held ?? []).some((l: { name: string }) => l.name === TAB_PREFIX + tabId);
    } catch {
      /* fall through to the heartbeat */
    }
  }
  try {
    const m = JSON.parse(storage?.getItem(HB_KEY) || '{}') as Record<string, number>;
    return !!m[tabId] && Date.now() - m[tabId] < 12_000;
  } catch {
    return false;
  }
}
