/** Hub-wide singletons: storage, the shared wallet, global settings, the local player profile. */
import { useSyncExternalStore } from 'react';
import { Wallet } from '../wallet/Wallet';
import { WebLock, StorageLeaseLock, holdTabAlive, isTabAlive } from '../wallet/locks';
import { walletPolicies, resolvers, savePolicies } from '../games/registry';
import { SlotSaveStore } from '../slots/saveBridge';
import { economyConfig } from '../economy/config';
import { pickStorage, loadJSON, saveJSON, STORAGE_NS, IS_PREVIEW } from './storage';

export const store = pickStorage();
export const TAB_ID = crypto.randomUUID();
holdTabAlive(TAB_ID, store.ls);

let channel: BroadcastChannel | null = null;
try {
  channel = new BroadcastChannel(`${STORAGE_NS}-wallet`);
} catch {
  channel = null;
}

const economyCfg = economyConfig();
export const wallet = new Wallet({
  storage: store.kv,
  // Web Locks where available; on older browsers (iOS Safari < 15.4) a localStorage lease shared by every tab.
  lock: new WebLock(`${STORAGE_NS}-wallet`, new StorageLeaseLock(store.kv, 'royale-casino-wallet', TAB_ID)),
  channel,
  tabId: TAB_ID,
  policies: walletPolicies(),
  isTabAlive: (t) => isTabAlive(t, store.ls),
  startingBalance: economyCfg.startingBalance,
  refillBelow: economyCfg.refillBelow,
  migrationMode: economyCfg.migration.mode,
  migrationGrant: economyCfg.migrationGrant,
});

/**
 * Schema migration runs only when configured ('auto'; default 'off'), under the cross-tab lock, with a backup.
 * 'rollback' converts v2 wallets back to v1 on load, ahead of redeploying an older build.
 * The optional one-time grant runs only when enabled (default off) and only for a migrated wallet.
 */
export const migrationDone: Promise<unknown> = wallet
  .applyMigrationMode()
  .then(async (r) => {
    if (economyCfg.migrationGrant.enabled && wallet.storageFormat === 'v2' && wallet.migrationInfo()) return { migrate: r, grant: await wallet.applyMigrationGrant() };
    return { migrate: r };
  })
  .catch(() => null);

// Browsers without BroadcastChannel still get the storage event.
window.addEventListener('storage', (e) => {
  if (e.key === null || e.key.startsWith(`${STORAGE_NS}:wallet`)) wallet.refresh();
});

// Older builds kept every corrupt-wallet backup under its own timestamped key; keep only the newest, in one slot.
try {
  const ls = IS_PREVIEW ? null : store.ls; // a preview build never touches the live keys
  if (ls) {
    const old: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k && k.startsWith('royale-casino:wallet:v1:corrupt:')) old.push(k);
    }
    old.sort();
    if (old.length) {
      try {
        ls.setItem('royale-casino:wallet:v1:corrupt', ls.getItem(old[old.length - 1]) ?? '');
      } catch {
        /* quota */
      }
      old.forEach((k) => ls.removeItem(k));
    }
  }
} catch {
  /* ignore */
}

/**
 * Settle rounds left open by a reload, a closed tab, or a tab that keeps failing to settle: once at load (main.tsx),
 * then whenever the page comes back into view or the network returns, and every 15 s while any round is open in
 * another tab or is stuck. Each round still pays exactly once (settle is idempotent per round id, under the lock).
 */
let recovering: Promise<unknown> | null = null;
/** Rounds settled by recovery, with their game and round data, until the game that owns them shows them. */
const recoveredLog: { roundId: string; gameId: string; meta: unknown; payout: bigint }[] = [];
/** recover(), remembering what each recovered round was (games show "your interrupted drop paid X"). */
export async function recoverLogged(own?: { gameId: string; createdBefore?: number }) {
  wallet.refresh();
  const before = new Map(wallet.pendingRounds().map((p) => [p.roundId, p]));
  const out = await wallet.recover(resolvers(), own);
  for (const r of out) {
    const p = before.get(r.roundId);
    if (p) recoveredLog.push({ roundId: r.roundId, gameId: p.gameId, meta: p.meta, payout: r.payout });
  }
  if (recoveredLog.length > 200) recoveredLog.splice(0, recoveredLog.length - 200);
  return out;
}
/** Recovered rounds of one game, handed over once. */
export function takeRecovered(gameId: string) {
  const mine = recoveredLog.filter((r) => r.gameId === gameId);
  for (let i = recoveredLog.length - 1; i >= 0; i--) if (recoveredLog[i].gameId === gameId) recoveredLog.splice(i, 1);
  return mine;
}
export function recoverNow() {
  if (!recovering) recovering = recoverLogged().finally(() => (recovering = null));
  return recovering;
}
if (typeof window !== 'undefined') {
  const kick = () => {
    if (!document.hidden && wallet.pendingRounds().length) void recoverNow();
  };
  window.addEventListener('online', kick);
  window.addEventListener('focus', kick);
  document.addEventListener('visibilitychange', kick);
  setInterval(() => {
    if (wallet.pendingRounds().some((p) => p.ownerTab !== TAB_ID || Date.now() - p.createdAt > 60_000)) void recoverNow();
  }, 15_000);
}

/** Per-game save slots for the embedded slots' own play money. Separate store, separate keys, no wallet access. */
export const slotSaves = new SlotSaveStore(store.kv, savePolicies());
export const slotSaveStats = { accepted: 0, rejected: 0, lastRejected: '' };

let wv = 0;
wallet.subscribe(() => wv++);
export function useWallet() {
  useSyncExternalStore(
    (f) => wallet.subscribe(f),
    () => wv,
  );
  return wallet;
}

// ---------- settings ----------
export interface HubSettings {
  sound: boolean;
  reducedMotion: boolean;
  fastMode: boolean;
}
const SETTINGS_KEY = 'royale-casino:settings:v1';
function defaults(): HubSettings {
  let rm = false;
  try {
    rm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    /* ignore */
  }
  return { sound: true, reducedMotion: rm, fastMode: false };
}
let settings: HubSettings = { ...defaults(), ...(loadJSON<Partial<HubSettings>>(store.kv, SETTINGS_KEY) ?? {}) };
const sSubs = new Set<() => void>();
export function setSettings(s: HubSettings) {
  settings = s;
  saveJSON(store.kv, SETTINGS_KEY, s);
  sSubs.forEach((f) => f());
}
export function useSettings(): HubSettings {
  return useSyncExternalStore(
    (f) => {
      sSubs.add(f);
      return () => sSubs.delete(f);
    },
    () => settings,
  );
}

// ---------- profile ----------
export interface Profile {
  name: string;
  avatar: string;
}
export const AVATARS = ['🦊', '🐯', '🦁', '🐼', '🐸', '🦉', '🐙', '🦄', '🐲', '🤠', '👑', '🎩'];
const PROFILE_KEY = 'royale-casino:profile:v1';
function cleanProfile(p: Partial<Profile> | null): Profile {
  const name = typeof p?.name === 'string' ? p.name.replace(/[<>]/g, '').trim().slice(0, 20) : '';
  const avatar = typeof p?.avatar === 'string' && AVATARS.includes(p.avatar) ? p.avatar : AVATARS[0];
  return { name: name || 'Player', avatar };
}
let profile = cleanProfile(loadJSON<Profile>(store.kv, PROFILE_KEY));
const pSubs = new Set<() => void>();
export function setProfile(p: Partial<Profile>) {
  profile = cleanProfile({ ...profile, ...p });
  saveJSON(store.kv, PROFILE_KEY, profile);
  pSubs.forEach((f) => f());
}
export function useProfile(): Profile {
  return useSyncExternalStore(
    (f) => {
      pSubs.add(f);
      return () => pSubs.delete(f);
    },
    () => profile,
  );
}
