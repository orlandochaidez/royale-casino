/**
 * Save slots for embedded (untrusted) slot games, without weakening their sandbox.
 *
 * The slots run in `<iframe sandbox="allow-scripts">` (no allow-same-origin), so they have an opaque origin and no
 * localStorage. The hub serves its own byte-for-byte copy of each slot build with one extra classic script
 * (public/slot-save-shim.js) that gives the frame an in-memory localStorage. Writes to the game's own save key are
 * posted to the hub, which keeps them in a per-game "save slot" in ITS storage; on the next visit the hub hands the
 * saved data back through the frame's name (read once, synchronously, before the game boots).
 *
 * Rules (each one is tested):
 *  - only `rc-slot-save` messages, version 1, with exactly the keys {t, v, game, data}
 *  - from that iframe's own contentWindow, with the opaque origin "null"
 *  - `game` must be the game that frame is showing; data keys must start with that game's key prefix
 *  - string values only, at most maxKeys keys and maxBytes in total
 *  - the store is completely separate from the wallet (different key, no shared code path); no message can reach the
 *    wallet, and the hub never posts anything to a frame: it only passes that game's own saved data at load.
 */
import type { KV } from '../wallet/Wallet';

export const SAVE_MSG_TYPE = 'rc-slot-save';
export const SAVE_NAME_PREFIX = 'rcsave1:';
export const SAVE_STORE_PREFIX = 'royale-casino:slot-saves:v1:';
const KEY_RE = /^[A-Za-z0-9._-]{1,64}$/;

export interface SlotSavePolicy {
  /** Keys the game may save, by prefix (Dragon Fortune: "dragonFortune."). */
  keyPrefixes: string[];
  /** Total size cap for one game's saved data (keys + values, UTF-16 code units). */
  maxBytes: number;
  maxKeys: number;
}
export type SaveData = Record<string, string>;
export type Verdict = { ok: true; data: SaveData } | { ok: false; why: string };

function isPlain(o: unknown): o is Record<string, unknown> {
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return false;
  const p = Object.getPrototypeOf(o);
  return p === Object.prototype || p === null;
}

/** Validate a game's save data against its policy and return a clean copy. */
export function validateSaveData(d: unknown, policy: SlotSavePolicy): Verdict {
  if (!isPlain(d)) return { ok: false, why: 'data-not-object' };
  const keys = Object.keys(d);
  if (keys.length > policy.maxKeys) return { ok: false, why: 'too-many-keys' };
  const out: SaveData = {};
  let size = 0;
  for (const k of keys) {
    if (!KEY_RE.test(k)) return { ok: false, why: 'bad-key' };
    if (!policy.keyPrefixes.some((p) => k.startsWith(p))) return { ok: false, why: 'foreign-key' };
    const v = d[k];
    if (typeof v !== 'string') return { ok: false, why: 'bad-value' };
    size += k.length + v.length;
    if (size > policy.maxBytes) return { ok: false, why: 'too-big' };
    out[k] = v;
  }
  return { ok: true, data: out };
}

/** Validate one message event for the frame showing `gameId`. */
export function validateSaveMessage(
  ev: { source: unknown; origin: string; data: unknown },
  expected: { source: unknown; gameId: string; policy: SlotSavePolicy },
): Verdict {
  if (!expected.source || ev.source !== expected.source) return { ok: false, why: 'wrong-source' };
  if (ev.origin !== 'null') return { ok: false, why: 'wrong-origin' };
  const m = ev.data;
  if (!isPlain(m)) return { ok: false, why: 'not-object' };
  const keys = Object.keys(m).sort();
  if (keys.join(',') !== 'data,game,t,v') return { ok: false, why: 'bad-shape' };
  if (m.t !== SAVE_MSG_TYPE) return { ok: false, why: 'bad-type' };
  if (m.v !== 1) return { ok: false, why: 'bad-version' };
  if (m.game !== expected.gameId) return { ok: false, why: 'wrong-game' };
  return validateSaveData(m.data, expected.policy);
}

/** The hub's per-game save slots. Lives beside the wallet in storage but shares nothing with it. */
export class SlotSaveStore {
  constructor(
    private kv: KV,
    private policies: Record<string, SlotSavePolicy>,
  ) {}
  private key(gameId: string) {
    if (!Object.prototype.hasOwnProperty.call(this.policies, gameId)) throw new Error('no save slot for this game');
    return SAVE_STORE_PREFIX + gameId;
  }
  read(gameId: string): SaveData {
    try {
      const raw = this.kv.getItem(this.key(gameId));
      const parsed = raw ? JSON.parse(raw) : null;
      const v = parsed && parsed.v === 1 ? validateSaveData(parsed.data, this.policies[gameId]) : null;
      return v && v.ok ? v.data : {};
    } catch {
      return {};
    }
  }
  /** Data must already be validated for this game. Returns false if storage refused it. */
  write(gameId: string, data: SaveData): boolean {
    const v = validateSaveData(data, this.policies[gameId]);
    if (!v.ok) return false;
    try {
      this.kv.setItem(this.key(gameId), JSON.stringify({ v: 1, savedAt: Date.now(), data: v.data }));
      return true;
    } catch {
      return false;
    }
  }
  /** What the frame reads from window.name at boot: this game's own data, nothing else. */
  frameName(gameId: string): string {
    return SAVE_NAME_PREFIX + JSON.stringify({ game: gameId, data: this.read(gameId) });
  }
}
