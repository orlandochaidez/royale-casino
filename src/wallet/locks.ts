/** Cross-tab exclusion and tab liveness for the wallet. */
import { LockTimeoutError, type KV, type LockLike } from './Wallet';

/** In-process FIFO mutex. */
export class LocalMutex implements LockLike {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T> | T): Promise<T> {
    const next = this.tail.then(() => fn());
    this.tail = next.catch(() => undefined);
    return next;
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Best-effort cross-tab lock in localStorage, for browsers without Web Locks (iOS Safari before 15.4).
 * A tab writes a lease (owner + expiry), waits a moment, and holds the lock only if its lease is still the one
 * stored. Expired leases (a crashed tab) are taken over. localStorage has no compare-and-swap, so two tabs can in
 * theory still both win when their writes cross within the settle window; the wallet's state is written whole,
 * so the worst case is a lost update (a round voided), never a doubled payout (see the wallet tests).
 */
export class StorageLeaseLock implements LockLike {
  private local = new LocalMutex();
  private readonly key: string;
  constructor(
    private kv: KV,
    name: string,
    private owner: string,
    private o: { ttlMs?: number; settleMs?: number; timeoutMs?: number; now?: () => number; wait?: (ms: number) => Promise<void> } = {},
  ) {
    this.key = `${name}:lease`;
  }
  run<T>(fn: () => Promise<T> | T): Promise<T> {
    return this.local.run(async () => {
      const token = await this.acquire();
      try {
        return await fn();
      } finally {
        this.release(token);
      }
    });
  }
  private read(): { o: string; exp: number } | null {
    try {
      const v = JSON.parse(this.kv.getItem(this.key) || 'null');
      return v && typeof v.o === 'string' && typeof v.exp === 'number' ? v : null;
    } catch {
      return null;
    }
  }
  private async acquire(): Promise<string> {
    const now = this.o.now ?? (() => Date.now());
    const wait = this.o.wait ?? sleep;
    const ttl = this.o.ttlMs ?? 4000;
    const settle = this.o.settleMs ?? 30;
    const deadline = now() + (this.o.timeoutMs ?? 8000);
    const token = `${this.owner}:${Math.random().toString(36).slice(2)}`;
    for (;;) {
      const cur = this.read();
      if (!cur || cur.exp < now()) {
        try {
          this.kv.setItem(this.key, JSON.stringify({ o: token, exp: now() + ttl }));
        } catch {
          return token; // storage refuses writes: the wallet write will fail too and report "storage"
        }
        await wait(settle);
        if (this.read()?.o === token) return token;
      }
      if (now() > deadline) throw new LockTimeoutError();
      await wait(10 + Math.floor(Math.random() * 30));
    }
  }
  private release(token: string) {
    try {
      if (this.read()?.o === token) this.kv.removeItem(this.key);
    } catch {
      /* ignore */
    }
  }
}

/** Web Locks: exclusive across every tab and worker of the origin. Falls back to a storage lease without them. */
export class WebLock implements LockLike {
  private fallback: LockLike;
  constructor(
    private name: string,
    fallback?: LockLike,
    private timeoutMs = 8000,
  ) {
    this.fallback = fallback ?? new LocalMutex();
  }
  static available() {
    return typeof navigator !== 'undefined' && !!(navigator as any).locks?.request;
  }
  run<T>(fn: () => Promise<T> | T): Promise<T> {
    if (!WebLock.available()) return this.fallback.run(fn);
    // A tab that hangs while holding the lock must not freeze every other tab: give up after timeoutMs.
    const AS: any = typeof AbortSignal !== 'undefined' ? AbortSignal : null;
    const signal = AS && typeof AS.timeout === 'function' ? AS.timeout(this.timeoutMs) : undefined;
    return (navigator as any).locks.request(this.name, signal ? { mode: 'exclusive', signal } : { mode: 'exclusive' }, async () => fn()).catch((e: unknown) => {
      if ((e as Error)?.name === 'AbortError' || (e as Error)?.name === 'TimeoutError') throw new LockTimeoutError();
      throw e;
    });
  }
}

const TAB_PREFIX = 'royale-casino:tab:';
export const HB_KEY = 'royale-casino:tabs';
/** A heartbeat older than this means the tab is gone. */
export const HB_DEAD_MS = 12_000;

/**
 * Marks this tab alive for as long as the page lives: a held Web Lock (released by the browser when the page
 * goes away), plus a heartbeat in localStorage for browsers without Web Locks. On pagehide the heartbeat is
 * removed at once, so a reload can recover this tab's open round immediately instead of 12 seconds later.
 */
export function holdTabAlive(tabId: string, storage: Storage | null, win: Pick<Window, 'addEventListener'> | null = typeof window !== 'undefined' ? window : null) {
  if (WebLock.available()) {
    void (navigator as any).locks.request(TAB_PREFIX + tabId, () => new Promise(() => {}));
  }
  const edit = (f: (m: Record<string, number>, now: number) => void) => {
    if (!storage) return;
    try {
      const m = JSON.parse(storage.getItem(HB_KEY) || '{}') as Record<string, number>;
      const now = Date.now();
      for (const k of Object.keys(m)) if (now - m[k] > 60_000) delete m[k];
      f(m, now);
      storage.setItem(HB_KEY, JSON.stringify(m));
    } catch {
      /* ignore */
    }
  };
  const beat = () => edit((m, now) => (m[tabId] = now));
  beat();
  const t = setInterval(beat, 4000);
  const gone = () => edit((m) => delete m[tabId]);
  const back = (e: Event) => {
    if ((e as PageTransitionEvent).persisted) beat(); // restored from the back/forward cache
  };
  win?.addEventListener('pagehide', gone);
  win?.addEventListener('pageshow', back);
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
    return !!m[tabId] && Date.now() - m[tabId] < HB_DEAD_MS;
  } catch {
    return false;
  }
}
