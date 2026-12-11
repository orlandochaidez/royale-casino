/**
 * Royale Coins (RC) regressions: 5B starting balance, exact BigInt amounts with string storage, the gated v1 -> v2
 * migration (backup, idempotence, rollback, opt-out), the optional one-time grant, jackpot-scale payouts, concurrent
 * tabs, refresh recovery, verified payouts, bet limits and the shared formatter.
 * Virtual credits only. No monetary value. Not real gambling.
 */
import { describe, it, expect } from 'vitest';
import {
  Wallet,
  WALLET_KEY,
  LEGACY_WALLET_KEY,
  PRE_MIGRATION_BACKUP_KEY,
  ROLLED_BACK_KEY,
  MIGRATION_OPTOUT_KEY,
  MIGRATION_GRANT_ID,
  type KV,
  type LockLike,
  type GamePolicy,
} from '../src/wallet/Wallet';
import { LocalMutex } from '../src/wallet/locks';
import { verifyState, verifyStateV1, type WalletState } from '../src/wallet/ledger';
import { Wallet as WalletV1 } from './fixtures/wallet-v1/Wallet';
import { payoutForRound, payoutForRoundExact, stakeForRoundExact, GameEngine, type RoundBank } from '../../royale-roulette/src/engine/GameEngine';
import { formatRCCompact, formatRCFull, toRC, tryRC, formatRC } from '../../royale-roulette/src/engine/rc';
import { BET_CONFIG, GAMES, walletPolicies, resolvers as hubResolvers } from '../src/games/registry';
import { RC_ECONOMY, economyConfig } from '../src/economy/config';
import { SAVE_STORE_PREFIX } from '../src/slots/saveBridge';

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
class SharedLock implements LockLike {
  constructor(private m: LocalMutex) {}
  run<T>(fn: () => Promise<T> | T) {
    return this.m.run(async () => {
      await new Promise((r) => setTimeout(r, 1));
      return fn();
    });
  }
}

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const rid = () => `round-${uuid()}`;
const plain = { 'royale-roulette': { maxReturnMultiple: 36 } };
const verified = walletPolicies(); // the hub's real policies: exact resolver, stake check, limits
const roulResolvers = { 'royale-roulette': (m: unknown) => payoutForRoundExact(m as any) };
/** A test-only game with jackpot-scale returns (a slot-like native module of the future). */
const jackpot: Record<string, GamePolicy> = { 'big-game': { maxReturnMultiple: 1_000_000_000_000 } };

function tab(kv: KV, opts: Partial<ConstructorParameters<typeof Wallet>[0]> = {}) {
  return new Wallet({ storage: kv, lock: new LocalMutex(), tabId: `tab-${++n}`, policies: plain, uuid, ...opts });
}
/** Real v1 data, written by the frozen v1 wallet (the build currently on the dev branch before this change). */
async function makeV1(kv: KV, rounds = 3) {
  const w = new WalletV1({ storage: kv, lock: new LocalMutex(), tabId: 'old-tab', policies: plain, uuid });
  for (let i = 0; i < rounds; i++) {
    const r = rid();
    await w.reserve('royale-roulette', { roundId: r, stake: 1000, meta: { result: 17, bets: { 'n:17': 1000 } } });
    await w.settle('royale-roulette', r, i % 2 ? 0 : 36_000);
  }
  return w;
}
const meta = (bets: Record<string, number>, result: number) => ({ result, bets });

describe('new players and storage format', () => {
  it('a brand-new wallet starts with 5,000,000,000 RC, stored as exact strings under the v2 key', () => {
    const kv = new MemKV();
    const w = tab(kv);
    expect(w.balance).toBe(5_000_000_000n);
    expect(w.storageFormat).toBe('v2');
    expect(kv.getItem(LEGACY_WALLET_KEY)).toBeNull();
    const s = JSON.parse(kv.getItem(WALLET_KEY)!);
    expect(s.v).toBe(2);
    expect(s.startingBalance).toBe('5000000000');
    expect(s.entries[0]).toMatchObject({ type: 'refill', amount: '5000000000', balanceAfter: '5000000000', note: 'starting credits' });
    expect(verifyState(s)).toEqual([]);
    expect(RC_ECONOMY.startingBalance).toBe('5000000000');
  });

  it('economy switches that touch existing players default OFF; production ignores URL overrides', () => {
    expect(RC_ECONOMY.migration.mode).toBe('off');
    expect(RC_ECONOMY.migrationGrant.enabled).toBe(false);
    // vitest runs in mode "test", where the URL override is honoured (the browser suites rely on it)
    expect(economyConfig('?rcMigration=auto&rcGrant=1').migration.mode).toBe('auto');
    expect(economyConfig('').migration.mode).toBe('off');
  });
});

describe('existing (v1) players without migration', () => {
  it('keep working in v1 format: same balance, writes stay v1 numbers, nothing converted, nothing added', async () => {
    const kv = new MemKV();
    const old = await makeV1(kv);
    const bal = old.balance;
    const raw = kv.getItem(LEGACY_WALLET_KEY)!;
    const w = tab(kv, { migrationMode: 'off' });
    expect(w.storageFormat).toBe('v1');
    expect(w.balance).toBe(BigInt(bal));
    expect(await w.migrateIfEnabled()).toBeNull();
    expect(kv.getItem(LEGACY_WALLET_KEY)).toBe(raw); // untouched by load
    expect(kv.getItem(WALLET_KEY)).toBeNull();
    const r = rid();
    await w.reserve('royale-roulette', { roundId: r, stake: 100, meta: meta({ 'n:17': 100 }, 17) });
    await w.settle('royale-roulette', r, 3600);
    const s1 = JSON.parse(kv.getItem(LEGACY_WALLET_KEY)!);
    expect(s1.v).toBe(1);
    expect(typeof s1.entries.at(-1).amount).toBe('number');
    expect(verifyStateV1(s1)).toEqual([]);
    // and the old build still reads it
    const back = new WalletV1({ storage: kv, lock: new LocalMutex(), tabId: 'old-2', policies: plain, uuid });
    expect(back.integrityIssue).toBeNull();
    expect(back.balance).toBe(bal - 100 + 3600);
  });

  it('a v1 wallet refuses (does not round) a value it cannot store exactly: needs-migration, nothing changes', async () => {
    const kv = new MemKV();
    const old = new WalletV1({ storage: kv, lock: new LocalMutex(), tabId: 'o', policies: jackpot, uuid, startingBalance: Number.MAX_SAFE_INTEGER - 10 });
    expect(old.balance).toBe(Number.MAX_SAFE_INTEGER - 10);
    const w = tab(kv, { policies: jackpot });
    expect(w.storageFormat).toBe('v1');
    const r = rid();
    expect((await w.reserve('big-game', { roundId: r, stake: 10, meta: {} })).ok).toBe(true);
    const before = kv.getItem(LEGACY_WALLET_KEY);
    expect(await w.settle('big-game', r, 1000)).toEqual({ ok: false, reason: 'needs-migration' });
    expect(kv.getItem(LEGACY_WALLET_KEY)).toBe(before);
    expect(w.pendingRounds()).toHaveLength(1); // the round stays open, and pays once after migration
    expect((await w.migrate()).ok).toBe(true);
    expect(await w.settle('big-game', r, 1000)).toMatchObject({ ok: true, already: false });
    expect(w.balance).toBe(BigInt(Number.MAX_SAFE_INTEGER) - 10n - 10n + 1000n);
    expect(w.balance > BigInt(Number.MAX_SAFE_INTEGER)).toBe(true);
  });
});

describe('migration v1 -> v2', () => {
  it('preserves the balance exactly, keeps a byte-identical backup, keeps every hash, and verifies', async () => {
    const kv = new MemKV();
    const old = await makeV1(kv, 5);
    const raw1 = kv.getItem(LEGACY_WALLET_KEY)!;
    const v1 = JSON.parse(raw1);
    const w = tab(kv);
    const r = await w.migrate();
    expect(r).toMatchObject({ ok: true, already: false, balance: BigInt(old.balance), backupKey: PRE_MIGRATION_BACKUP_KEY });
    expect(kv.getItem(PRE_MIGRATION_BACKUP_KEY)).toBe(raw1);
    expect(kv.getItem(LEGACY_WALLET_KEY)).toBe(raw1); // v1 key left as it was
    const s2: WalletState = JSON.parse(kv.getItem(WALLET_KEY)!);
    expect(s2.v).toBe(2);
    expect(verifyState(s2)).toEqual([]);
    expect(s2.entries.map((e) => e.hash)).toEqual(v1.entries.map((e: any) => e.hash));
    expect(s2.entries.map((e) => e.amount)).toEqual(v1.entries.map((e: any) => String(e.amount)));
    expect(s2.migration).toMatchObject({ from: 1, to: 2, backupKey: PRE_MIGRATION_BACKUP_KEY, balanceAtMigration: String(old.balance), entriesAtMigration: v1.entries.length });
    expect(w.storageFormat).toBe('v2');
    expect(w.balance).toBe(BigInt(old.balance));
    expect(w.startingBalance).toBe(1_000_000n); // existing players keep their own refill target
    expect(w.entries().filter((e) => e.note === 'migration grant')).toHaveLength(0); // nothing added
  });

  it('is idempotent and safe across tabs: concurrent migrations produce one v2 wallet, rounds keep paying once', async () => {
    const kv = new MemKV();
    await makeV1(kv, 2);
    const m = new LocalMutex();
    const tabs = [0, 1, 2].map(() => tab(kv, { lock: new SharedLock(m), migrationMode: 'auto' }));
    const res = await Promise.all(tabs.map((t) => t.migrateIfEnabled()));
    expect(res.filter((r) => r && r.ok && !r.already)).toHaveLength(1);
    expect(res.filter((r) => r && r.ok && r.already)).toHaveLength(2);
    const r = rid();
    await tabs[0].reserve('royale-roulette', { roundId: r, stake: 100, meta: meta({ 'n:17': 100 }, 17) });
    const pays = await Promise.all(tabs.map((t) => t.settle('royale-roulette', r, 3600)));
    expect(pays.filter((p) => p.ok && !p.already)).toHaveLength(1);
    expect(new Set(tabs.map((t) => t.balance)).size).toBe(1);
    expect(verifyState(JSON.parse(kv.getItem(WALLET_KEY)!))).toEqual([]);
    expect(await tabs[1].migrate()).toMatchObject({ ok: true, already: true });
  });

  it('carries an open (interrupted) round across the migration; it settles exactly once afterwards', async () => {
    const kv = new MemKV();
    const old = await makeV1(kv, 1);
    const start = BigInt(old.balance);
    const r = rid();
    await old.reserve('royale-roulette', { roundId: r, stake: 500, meta: meta({ red: 500 }, 1) }); // 1 is red: returns 1000
    const w = tab(kv, { isTabAlive: async () => false });
    expect((await w.migrate()).ok).toBe(true);
    expect(w.pendingRounds()[0]).toMatchObject({ roundId: r, stake: '500' });
    expect(await w.recover(roulResolvers)).toEqual([{ roundId: r, payout: 1000n }]);
    expect(await w.recover(roulResolvers)).toEqual([]);
    expect(await w.settle('royale-roulette', r, 1000)).toMatchObject({ ok: true, already: true });
    expect(w.balance).toBe(start - 500n + 1000n);
  });

  it('never migrates a ledger that fails its check, and never reads slot balances (no import exploit)', async () => {
    const kv = new MemKV();
    const old = await makeV1(kv, 2);
    // a slot's own save slot claims a huge balance, and a forged key looks like a wallet: neither is read
    kv.setItem(SAVE_STORE_PREFIX + 'dragon-fortune', JSON.stringify({ v: 1, data: { 'dragonFortune.state': JSON.stringify({ balance: 9e15 }) } }));
    kv.setItem('royale-casino:wallet:v2:import', JSON.stringify({ balance: '999999999999999999' }));
    const w = tab(kv);
    expect((await w.migrate()).ok).toBe(true);
    expect(w.balance).toBe(BigInt(old.balance));
    // a corrupted v1 (edited amount) is not migrated by migrate(); load already replaced it with a fresh wallet
    const kv2 = new MemKV();
    await makeV1(kv2, 2);
    const s = JSON.parse(kv2.getItem(LEGACY_WALLET_KEY)!);
    s.entries[1].amount = 999_999;
    kv2.setItem(LEGACY_WALLET_KEY, JSON.stringify(s));
    const w2 = tab(kv2);
    expect(w2.integrityIssue).toMatch(/integrity/);
    expect(w2.storageFormat).toBe('v2');
    expect(kv2.getItem(`${LEGACY_WALLET_KEY}:corrupt`)).toBe(JSON.stringify(s));
    expect(await w2.migrate()).toMatchObject({ ok: true, already: true });
    expect(kv2.getItem(PRE_MIGRATION_BACKUP_KEY)).toBeNull();
  });

  it('a failed write leaves the wallet on v1, unchanged', async () => {
    const kv = new MemKV();
    await makeV1(kv, 2);
    const raw1 = kv.getItem(LEGACY_WALLET_KEY);
    const w = tab(kv);
    const set = kv.setItem.bind(kv);
    kv.setItem = (k, v) => {
      if (k === WALLET_KEY) throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
      set(k, v);
    };
    expect(await w.migrate()).toEqual({ ok: false, reason: 'storage' });
    expect(kv.getItem(WALLET_KEY)).toBeNull();
    expect(kv.getItem(LEGACY_WALLET_KEY)).toBe(raw1);
    expect(w.storageFormat).toBe('v1');
  });
});

describe('rollback', () => {
  it('rolls a migrated wallet back to v1 WITH its progress; the old build reads it; auto-migration stays off', async () => {
    const kv = new MemKV();
    await makeV1(kv, 2);
    const w = tab(kv, { migrationMode: 'auto' });
    expect((await w.migrateIfEnabled())!.ok).toBe(true);
    const r = rid();
    await w.reserve('royale-roulette', { roundId: r, stake: 100, meta: meta({ 'n:17': 100 }, 17) });
    await w.settle('royale-roulette', r, 3600);
    const bal = w.balance;
    const raw2 = kv.getItem(WALLET_KEY);
    expect(await w.rollbackMigration()).toEqual({ ok: true, balance: bal });
    expect(kv.getItem(WALLET_KEY)).toBeNull();
    expect(kv.getItem(ROLLED_BACK_KEY)).toBe(raw2);
    expect(kv.getItem(MIGRATION_OPTOUT_KEY)).toBe('1');
    const old = new WalletV1({ storage: kv, lock: new LocalMutex(), tabId: 'old', policies: plain, uuid });
    expect(old.integrityIssue).toBeNull();
    expect(old.balance).toBe(Number(bal));
    expect(old.verify()).toEqual([]);
    const again = tab(kv, { migrationMode: 'auto' });
    expect(again.storageFormat).toBe('v1');
    expect(await again.migrateIfEnabled()).toEqual({ ok: false, reason: 'opted-out' });
    expect((await again.migrate('manual')).ok).toBe(true); // an explicit choice still works
  });

  it('refuses a lossy rollback (value above 2^53) and offers the untouched pre-migration backup instead', async () => {
    const kv = new MemKV();
    await makeV1(kv, 1);
    const raw1 = kv.getItem(LEGACY_WALLET_KEY)!;
    const w = tab(kv, { policies: { ...plain, ...jackpot } });
    await w.migrate();
    const r = rid();
    await w.reserve('big-game', { roundId: r, stake: 100_000, meta: {} });
    await w.settle('big-game', r, 100_000_000_000); // 1e11 * ... still safe
    const r2 = rid();
    await w.reserve('big-game', { roundId: r2, stake: 10_000_000_000, meta: {} });
    await w.settle('big-game', r2, 10_000_000_000_000_000n); // 10 quadrillion > 2^53
    expect(w.balance > BigInt(Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(await w.rollbackMigration()).toEqual({ ok: false, reason: 'unsafe-values' });
    expect(kv.getItem(WALLET_KEY)).not.toBeNull();
    expect((await w.restorePreMigrationBackup()).ok).toBe(true);
    expect(kv.getItem(LEGACY_WALLET_KEY)).toBe(raw1);
    expect(kv.getItem(WALLET_KEY)).toBeNull();
    expect(JSON.parse(kv.getItem(ROLLED_BACK_KEY)!).v).toBe(2); // the big v2 ledger is kept, not destroyed
  });

  it("mode 'rollback' converts migrated AND brand-new v2 wallets back to v1 on load, so an older build keeps their progress", async () => {
    const kv = new MemKV();
    const w = tab(kv); // a new player (v2, 5B)
    const r = rid();
    await w.reserve('royale-roulette', { roundId: r, stake: 1_000, meta: meta({ red: 1_000 }, 1) });
    await w.settle('royale-roulette', r, 2_000);
    const rb = tab(kv, { migrationMode: 'rollback' });
    expect(await rb.applyMigrationMode()).toEqual({ ok: true, balance: 5_000_001_000n });
    expect(rb.storageFormat).toBe('v1');
    const old = new WalletV1({ storage: kv, lock: new LocalMutex(), tabId: 'old', policies: plain, uuid });
    expect(old.integrityIssue).toBeNull();
    expect(old.balance).toBe(5_000_001_000);
    expect(await tab(kv, { migrationMode: 'rollback' }).applyMigrationMode()).toBeNull(); // nothing left to do
  });

  it('refuses rollback with a round open', async () => {
    const kv = new MemKV();
    await makeV1(kv, 1);
    const w = tab(kv);
    await w.migrate();
    await w.reserve('royale-roulette', { roundId: rid(), stake: 10, meta: meta({ 'n:1': 10 }, 2) });
    expect(await w.rollbackMigration()).toEqual({ ok: false, reason: 'open-rounds' });
  });
});

describe('one-time migration grant (default OFF)', () => {
  it('is disabled by default and never applies to brand-new or unmigrated wallets', async () => {
    const kv = new MemKV();
    await makeV1(kv, 1);
    const w = tab(kv);
    expect(await w.applyMigrationGrant()).toEqual({ ok: false, reason: 'disabled' });
    const on = tab(kv, { migrationGrant: { enabled: true, target: 5_000_000_000n } });
    expect(await on.applyMigrationGrant()).toEqual({ ok: false, reason: 'not-migrated' });
    const fresh = tab(new MemKV(), { migrationGrant: { enabled: true, target: 5_000_000_000n } });
    expect(await fresh.applyMigrationGrant()).toEqual({ ok: false, reason: 'not-migrated' });
  });

  it('when enabled, tops a migrated wallet up to 5B once, recorded in the ledger, and never again (even after compaction)', async () => {
    const kv = new MemKV();
    const old = await makeV1(kv, 3);
    const w = tab(kv, { maxEntries: 20, migrationGrant: { enabled: true, target: 5_000_000_000n, raiseStartingBalance: true } });
    await w.migrate();
    const g = await w.applyMigrationGrant();
    expect(g).toEqual({ ok: true, already: false, amount: 5_000_000_000n - BigInt(old.balance) });
    expect(w.balance).toBe(5_000_000_000n);
    expect(w.startingBalance).toBe(5_000_000_000n);
    expect(w.entries()[0]).toMatchObject({ type: 'refill', note: 'migration grant', roundId: expect.stringContaining(MIGRATION_GRANT_ID) });
    expect(w.grantsApplied()).toEqual([MIGRATION_GRANT_ID]);
    for (let i = 0; i < 30; i++) {
      const r = rid();
      await w.reserve('royale-roulette', { roundId: r, stake: 10, meta: {} });
      await w.settle('royale-roulette', r, 0);
    }
    expect(w.entries().some((e) => e.note === 'migration grant')).toBe(false); // compacted away
    expect(await w.applyMigrationGrant()).toEqual({ ok: true, already: true, amount: 0n });
    const other = tab(kv, { migrationGrant: { enabled: true, target: 5_000_000_000n } });
    expect(await other.applyMigrationGrant()).toEqual({ ok: true, already: true, amount: 0n });
    expect(w.balance).toBe(5_000_000_000n - 300n);
    expect(verifyState(JSON.parse(kv.getItem(WALLET_KEY)!))).toEqual([]);
  });

  it('never takes coins away: a migrated wallet already above the target is marked done with no entry', async () => {
    const kv = new MemKV();
    new WalletV1({ storage: kv, lock: new LocalMutex(), tabId: 'o', policies: plain, uuid, startingBalance: 7_000_000_000 });
    const w = tab(kv, { migrationGrant: { enabled: true, target: 5_000_000_000n } });
    await w.migrate();
    expect(await w.applyMigrationGrant()).toEqual({ ok: true, already: false, amount: 0n });
    expect(w.balance).toBe(7_000_000_000n);
    expect(w.entries().filter((e) => e.note === 'migration grant')).toHaveLength(0);
  });
});

describe('audit reproduction: the v1 wallet above 2^53', () => {
  it('OLD v1 code: past 2^53 wins are silently rounded away, then compaction fails the integrity check and RESETS the wallet', async () => {
    const kv = new MemKV();
    const w = new WalletV1({ storage: kv, lock: new LocalMutex(), tabId: 'o', policies: jackpot, uuid, startingBalance: Number.MAX_SAFE_INTEGER - 2, maxEntries: 6 });
    const seen: number[] = [];
    let refused = '';
    for (let i = 0; i < 6; i++) {
      const r = rid();
      await w.reserve('big-game', { roundId: r, stake: 1, meta: {} });
      const res = await w.settle('big-game', r, 2); // each round is +1 RC, exactly
      if (!res.ok) refused = res.reason;
      seen.push(w.balance);
    }
    // true balances: MAX-1, MAX, MAX+1, MAX+2, MAX+3 ... the v1 numbers stop at 2^53 (coins lost)
    expect(seen.slice(0, 5)).toEqual([9007199254740990, 9007199254740991, 9007199254740992, 9007199254740992, 9007199254740992]);
    // then the compacted checkpoint holds an unsafe number: the wallet fails its check and starts over
    expect(w.integrityIssue).toMatch(/bad checkpoint/);
    expect(refused).toBe('unknown-round');
    expect(w.balance).toBe(Number.MAX_SAFE_INTEGER - 2);
  });

  it('NEW wallet: the same play is exact and survives compaction and reload', async () => {
    const kv = new MemKV();
    const mk = () => tab(kv, { policies: jackpot, startingBalance: BigInt(Number.MAX_SAFE_INTEGER) - 2n, maxEntries: 6 });
    const w = mk();
    for (let i = 0; i < 6; i++) {
      const r = rid();
      await w.reserve('big-game', { roundId: r, stake: 1, meta: {} });
      await w.settle('big-game', r, 2);
    }
    expect(w.balance).toBe(BigInt(Number.MAX_SAFE_INTEGER) + 4n);
    expect(w.integrityIssue).toBeNull();
    const again = mk();
    expect(again.integrityIssue).toBeNull();
    expect(again.balance).toBe(BigInt(Number.MAX_SAFE_INTEGER) + 4n);
  });
});

describe('exact large numbers', () => {
  it('jackpot-scale payouts (trillions to quintillions) are exact, persist as strings, and verify', async () => {
    const kv = new MemKV();
    const w = tab(kv, { policies: jackpot });
    const wins = [1_500_000_000_000n, 987_654_321_987_654_321n, 2n ** 64n + 7n];
    let expected = 5_000_000_000n;
    for (const win of wins) {
      const r = rid();
      const stake = 1_000_000_000n;
      await w.reserve('big-game', { roundId: r, stake, meta: {} });
      const cap = stake * 1_000_000_000_000n;
      const pay = win > cap ? cap : win;
      expect(await w.settle('big-game', r, pay)).toMatchObject({ ok: true, already: false });
      expected += pay - stake;
    }
    expect(w.balance).toBe(expected);
    expect(w.balance > BigInt(Number.MAX_SAFE_INTEGER)).toBe(true);
    const s = JSON.parse(kv.getItem(WALLET_KEY)!);
    expect(s.entries.at(-1).balanceAfter).toBe(expected.toString());
    expect(verifyState(s)).toEqual([]);
    expect(tab(kv, { policies: jackpot }).balance).toBe(expected); // a reload reads the same exact value
    // a number that is not a safe integer is refused rather than rounded
    const r = rid();
    await w.reserve('big-game', { roundId: r, stake: 1000, meta: {} });
    expect(await w.settle('big-game', r, 2 ** 60)).toEqual({ ok: false, reason: 'bad-payout' });
    expect(await w.settle('big-game', r, '1e9' as any)).toEqual({ ok: false, reason: 'bad-payout' });
    expect(await w.settle('big-game', r, '01000' as any)).toEqual({ ok: false, reason: 'bad-payout' });
  });

  it('balance updates past 2^53 one coin at a time stay exact (no float rounding)', async () => {
    const kv = new MemKV();
    const w = tab(kv, { policies: jackpot, startingBalance: BigInt(Number.MAX_SAFE_INTEGER) - 2n });
    for (let i = 0; i < 6; i++) {
      const r = rid();
      await w.reserve('big-game', { roundId: r, stake: 1, meta: {} });
      await w.settle('big-game', r, 2);
    }
    expect(w.balance).toBe(BigInt(Number.MAX_SAFE_INTEGER) + 4n);
    expect(w.balance.toString()).toBe('9007199254740995');
  });

  it('concurrent rounds across three tabs with huge stakes keep one exact, verified ledger', async () => {
    const kv = new MemKV();
    const m = new LocalMutex();
    const tabs = [0, 1, 2].map(() => tab(kv, { lock: new SharedLock(m), policies: jackpot, startingBalance: 10n ** 20n }));
    const ops: Promise<unknown>[] = [];
    let expected = 10n ** 20n;
    for (let i = 0; i < 30; i++) {
      const t = tabs[i % 3];
      const r = rid();
      const stake = 10n ** 15n + BigInt(i);
      const pay = i % 4 === 0 ? stake * 1000n : 0n;
      expected += pay - stake;
      ops.push(t.reserve('big-game', { roundId: r, stake, meta: {} }).then(() => Promise.all([t.settle('big-game', r, pay), tabs[(i + 1) % 3].settle('big-game', r, pay)])));
    }
    await Promise.all(ops);
    for (const t of tabs) t.refresh();
    expect(tabs.map((t) => t.balance)).toEqual([expected, expected, expected]);
    expect(verifyState(JSON.parse(kv.getItem(WALLET_KEY)!))).toEqual([]);
  });

  it('recovery after a refresh pays a huge interrupted round exactly once', async () => {
    const kv = new MemKV();
    const a = tab(kv, { policies: jackpot, startingBalance: 10n ** 18n });
    const r = rid();
    await a.reserve('big-game', { roundId: r, stake: 10n ** 16n, meta: { win: '123456789012345678901' } });
    // "reload": a new page with the same storage; the old tab is gone
    const b = tab(kv, { policies: jackpot, isTabAlive: async () => false });
    const resolve = { 'big-game': (m: unknown) => BigInt((m as any).win) };
    expect(await b.recover(resolve)).toEqual([{ roundId: r, payout: 123456789012345678901n }]);
    expect(await b.recover(resolve)).toEqual([]);
    expect(await a.settle('big-game', r, 123456789012345678901n)).toMatchObject({ ok: true, already: true });
    expect(b.balance).toBe(10n ** 18n - 10n ** 16n + 123456789012345678901n);
  });

  it('a tampered v2 amount (number, exponent, or recomputed text) is caught like any other edit', () => {
    const kv = new MemKV();
    tab(kv);
    for (const bad of [5e9, '5e9', '05000000000', '-1', '5000000000.0']) {
      const s = JSON.parse(kv.getItem(WALLET_KEY)!);
      s.entries[0].amount = bad;
      expect(verifyState(s).length).toBeGreaterThan(0);
    }
  });
});

describe('verified payouts and bet limits (hub policies)', () => {
  const hubTab = (kv: KV, o: Partial<ConstructorParameters<typeof Wallet>[0]> = {}) => tab(kv, { policies: verified, ...o });

  it('the hub recomputes every roulette payout: a wrong amount is refused, the right one pays once', async () => {
    const w = hubTab(new MemKV());
    const r = rid();
    const m = meta({ 'n:17': 10_000, red: 20_000 }, 17); // 17 is black: straight pays 360,000, red loses
    expect(await w.reserve('royale-roulette', { roundId: r, stake: 30_000, meta: m })).toMatchObject({ ok: true });
    expect(await w.settle('royale-roulette', r, 360_001)).toEqual({ ok: false, reason: 'bad-payout' });
    expect(await w.settle('royale-roulette', r, 400_000)).toEqual({ ok: false, reason: 'bad-payout' });
    expect(await w.settle('royale-roulette', r, 360_000)).toMatchObject({ ok: true, already: false });
    expect(await w.settle('royale-roulette', r, 360_000)).toMatchObject({ ok: true, already: true });
  });

  it('refuses a stake that does not match the round data, and stakes outside the game limits', async () => {
    const w = hubTab(new MemKV());
    expect(await w.reserve('royale-roulette', { roundId: rid(), stake: 5, meta: meta({ red: 10_000 }, 1) })).toEqual({ ok: false, reason: 'bad-round' });
    expect(await w.reserve('royale-roulette', { roundId: rid(), stake: 10_000, meta: { result: 99, bets: { red: 10_000 } } })).toEqual({ ok: false, reason: 'bad-round' });
    expect(await w.reserve('royale-roulette', { roundId: rid(), stake: 4, meta: meta({ red: 4 }, 1) })).toEqual({ ok: false, reason: 'limit' }); // below the 5-coin minimum
    // one spot above the 100M per-spot limit, even though the round total is allowed
    expect(await w.reserve('royale-roulette', { roundId: rid(), stake: 200_000_000, meta: meta({ red: 200_000_000 }, 1) })).toEqual({ ok: false, reason: 'limit' });
    expect(await w.reserve('royale-roulette', { roundId: rid(), stake: 10_008, meta: meta({ red: 10_000, black: 4, odd: 4 }, 1) })).toEqual({ ok: false, reason: 'limit' });
    const bets: Record<string, number> = {};
    for (let i = 1; i <= 11; i++) bets[`n:${i}`] = 100_000_000; // 1.1B > 1B per round
    expect(await w.reserve('royale-roulette', { roundId: rid(), stake: 1_100_000_000, meta: meta(bets, 1) })).toEqual({ ok: false, reason: 'limit' });
  });

  it('round ids are unique: a reused id is refused even after it settled', async () => {
    const w = hubTab(new MemKV());
    const r = rid();
    await w.reserve('royale-roulette', { roundId: r, stake: 10_000, meta: meta({ red: 10_000 }, 1) });
    expect(await w.reserve('royale-roulette', { roundId: r, stake: 10_000, meta: meta({ red: 10_000 }, 1) })).toEqual({ ok: false, reason: 'duplicate-round' });
    await w.settle('royale-roulette', r, 20_000);
    expect(await w.reserve('royale-roulette', { roundId: r, stake: 10_000, meta: meta({ red: 10_000 }, 1) })).toEqual({ ok: false, reason: 'duplicate-round' });
  });

  it('exact and float payout calculations agree for every bet on every number', () => {
    const sample: Record<string, number> = { 'n:0': 10_000, 'sp:17-20': 20_000, 'st:16-17-18': 30_000, 'c:17-18-20-21': 40_000, 'sl:13-14-15-16-17-18': 50_000, 'd:2': 60_000, 'col:2': 70_000, red: 80_000, black: 90_000, odd: 100_000, even: 110_000, low: 120_000, high: 130_000 };
    for (let n = 0; n <= 36; n++) {
      const m = meta(sample, n);
      expect(payoutForRoundExact(m)).toBe(BigInt(payoutForRound(m)));
      expect(stakeForRoundExact(m)).toBe(BigInt(Object.values(sample).reduce((a, b) => a + b, 0)));
    }
    expect(() => payoutForRoundExact({ result: 3, bets: { 'n:99': 10 } })).toThrow();
    expect(() => payoutForRoundExact({ result: 3, bets: { red: 1.5 } })).toThrow();
    expect(hubResolvers()['royale-roulette'](meta({ 'n:3': 100_000_000 }, 3))).toBe(3_600_000_000n);
  });

  it('per-game bet config: roulette presets 5-100M; blackjack and plinko have their own rules; only built games can bet', async () => {
    const r = BET_CONFIG['royale-roulette'];
    expect(r.presets).toEqual([5, 10, 25, 100, 500, 1_000, 10_000, 50_000, 100_000, 500_000, 1_000_000, 5_000_000, 10_000_000, 50_000_000, 100_000_000]);
    expect(r.presets.at(-1)).toBe(100_000_000);
    expect(r).toMatchObject({ minBet: 5, maxBet: 100_000_000, maxRoundStake: 1_000_000_000, maxReturnMultiple: 36 });
    expect(BET_CONFIG.blackjack.rules).toMatchObject({ blackjackPays: '3:2', decks: 6 });
    expect(BET_CONFIG['royale-plinko'].rules).toMatchObject({ rows: [8, 10, 12, 14, 16], risk: ['low', 'medium', 'high'] });
    expect(BET_CONFIG.blackjack.rules).not.toEqual(BET_CONFIG['royale-plinko'].rules);
    // Blackjack is still not built; Plinko is registered as the native game 'royale-plinko' (a bare 'plinko' id cannot bet)
    expect(GAMES.some((g) => g.id === 'blackjack' || g.id === 'plinko')).toBe(false);
    expect(GAMES.find((g) => g.id === 'royale-plinko')?.trust).toBe('native-verified');
    const w = hubTab(new MemKV());
    for (const id of ['blackjack', 'plinko', 'dragon-fortune', 'sirena-bonita'])
      expect(await w.reserve(id, { roundId: rid(), stake: 10_000, meta: {} })).toEqual({ ok: false, reason: 'untrusted-game' });
  });

  it('Roulette in hub mode applies the hub limits and settles through the verified wallet', async () => {
    const kv = new MemKV();
    const w = hubTab(kv);
    const bank: RoundBank = {
      get balance() {
        return w.balance;
      },
      begin: async (x) => {
        const r = await w.reserve('royale-roulette', x);
        return r.ok ? { ok: true } : { ok: false, reason: r.reason };
      },
      settle: async (id, p) => {
        const r = await w.settle('royale-roulette', id, p);
        return r.ok ? { ok: true, already: r.already } : { ok: false, reason: r.reason, retryable: true };
      },
      canRefill: () => w.canRefill(),
      refill: () => w.refill(),
      subscribe: (f) => w.subscribe(f),
    };
    const e = new GameEngine({ bank, limits: BET_CONFIG['royale-roulette'], forcedResults: [17] });
    expect(e.balance).toBe(5_000_000_000n);
    expect(e.place('n:17', 4)).toEqual({ ok: false, reason: 'limit' }); // below the 5-coin minimum
    expect(e.place('n:17', 5)).toEqual({ ok: true });
    e.clear();
    expect(e.place('n:17', 100_000_000)).toEqual({ ok: true });
    expect(e.place('n:17', 10_000)).toEqual({ ok: false, reason: 'limit' }); // spot above 100M
    expect(e.place('red', 10_000)).toEqual({ ok: true });
    expect(e.half()).toEqual({ ok: true }); // red halves to 5K, still above the 5-coin minimum
    expect(e.slip.current).toEqual({ 'n:17': 50_000_000, red: 5_000 });
    e.clear();
    expect(e.place('n:17', 50_000_000)).toEqual({ ok: true });
    expect(e.double()).toEqual({ ok: true });
    const r = await e.beginRound();
    expect(r).toEqual({ ok: true, result: 17 });
    const s = await e.completeRound();
    expect(s?.totalReturn).toBe(3_600_000_000);
    expect(e.balance).toBe(5_000_000_000n - 100_000_000n + 3_600_000_000n);
    expect(verifyState(JSON.parse(kv.getItem(WALLET_KEY)!))).toEqual([]);
  });
});

describe('shared formatter', () => {
  it('compact header values: 5K, 100K, 5M, 20B, 1.5T, never rounded up', () => {
    expect(formatRCCompact(5_000)).toBe('5K');
    expect(formatRCCompact(100_000)).toBe('100K');
    expect(formatRCCompact(5_000_000)).toBe('5M');
    expect(formatRCCompact(20_000_000_000)).toBe('20B');
    expect(formatRCCompact(1_500_000_000_000n)).toBe('1.5T');
    expect(formatRCCompact(5_000_000_000)).toBe('5B');
    expect(formatRCCompact(999)).toBe('999');
    expect(formatRCCompact(999_999)).toBe('999.9K');
    expect(formatRCCompact(1_049_999)).toBe('1M');
    expect(formatRCCompact(12_345_678_901_234_567n)).toBe('12.3Qa');
    expect(formatRCCompact(10n ** 30n)).toBe('1No');
    expect(formatRCCompact(-2_500_000)).toBe('-2.5M');
    expect(formatRCCompact(0)).toBe('0');
  });
  it('exact full values at any size, and strict parsing', () => {
    expect(formatRCFull(5_000_000_000)).toBe('5,000,000,000');
    expect(formatRCFull(2n ** 64n)).toBe('18,446,744,073,709,551,616');
    expect(formatRC(20_000_000_000)).toBe('20B RC');
    expect(formatRC(1_234, 'full')).toBe('1,234 RC');
    expect(toRC('9007199254740993')).toBe(9007199254740993n);
    expect(() => toRC(2 ** 53 + 2)).toThrow();
    for (const bad of ['1e3', '01', '1.5', '', ' 1', '+1', '-0']) expect(tryRC(bad)).toBeNull();
  });
});
