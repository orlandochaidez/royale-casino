import { Wallet, type KV } from '../../../wallet/Wallet';
import { LocalMutex } from '../../../wallet/locks';
import { DOZER_GAME_ID } from '../economy/config';
import { dozerPolicy } from '../adapter/policy';
import { walletBank } from '../adapter/walletBank';

export class MemKV implements KV {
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
let n = 0;
export const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

export function hubWallet(kv: KV, start: bigint = 5_000_000_000n, tab = `tab-${++n}`) {
  return new Wallet({ storage: kv, lock: new LocalMutex(), tabId: tab, policies: { [DOZER_GAME_ID]: dozerPolicy }, uuid, startingBalance: start });
}
export function bankFor(w: Wallet) {
  return walletBank(w, DOZER_GAME_ID);
}
/** fake clock for rate limiting */
export function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, tick: (ms: number) => (t += ms) };
}
