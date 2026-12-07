/** Hub-wide singletons: storage, the shared wallet, global settings, the local player profile. */
import { useSyncExternalStore } from 'react';
import { Wallet } from '../wallet/Wallet';
import { WebLock, holdTabAlive, isTabAlive } from '../wallet/locks';
import { walletPolicies } from '../games/registry';
import { pickStorage, loadJSON, saveJSON } from './storage';

export const store = pickStorage();
export const TAB_ID = crypto.randomUUID();
holdTabAlive(TAB_ID, store.ls);

let channel: BroadcastChannel | null = null;
try {
  channel = new BroadcastChannel('royale-casino-wallet');
} catch {
  channel = null;
}

export const wallet = new Wallet({
  storage: store.kv,
  lock: new WebLock('royale-casino-wallet'),
  channel,
  tabId: TAB_ID,
  policies: walletPolicies(),
  isTabAlive: (t) => isTabAlive(t, store.ls),
});

// Browsers without BroadcastChannel still get the storage event.
window.addEventListener('storage', (e) => {
  if (e.key === null || e.key.startsWith('royale-casino:wallet')) wallet.refresh();
});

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
