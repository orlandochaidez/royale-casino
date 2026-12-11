/**
 * Royale Plinko as a native hub module: the portable game (./plinko) with a bank backed by the shared RC wallet.
 * Same contract as Roulette: reserve before the ball is drawn, settle the predetermined payout once on landing,
 * and recover interrupted rounds (reload, closed tab, leaving mid-drop) exactly once.
 */
import { useEffect, useMemo } from 'react';
import PlinkoGame from './plinko/PlinkoGame';
import type { PlinkoBank } from './plinko/bank';
import { wallet, useSettings, store, recoverNow, recoverLogged, takeRecovered } from '../state/casino';
import { PERMANENT_SETTLE_FAILURES } from '../wallet/Wallet';
import { BET_CONFIG, type NativeModuleProps } from './registry';

export const PLINKO_MAX_BALLS = 10;

export default function PlinkoNative({ gameId, onExit, onFullscreen }: NativeModuleProps) {
  const hub = useSettings();
  const mountedAt = useMemo(() => Date.now(), []);
  const bank = useMemo<PlinkoBank>(
    () => ({
      get balance() {
        return wallet.balance;
      },
      async reserve({ roundId, stake, meta }) {
        const r = await wallet.reserve(gameId, { roundId, stake, meta });
        return r.ok ? { ok: true } : { ok: false, reason: r.reason };
      },
      async settle(roundId, payout) {
        const r = await wallet.settle(gameId, roundId, payout);
        if (r.ok) return { ok: true, already: r.already };
        return { ok: false, reason: r.reason, retryable: !(PERMANENT_SETTLE_FAILURES as readonly string[]).includes(r.reason) };
      },
      canRefill: () => wallet.canRefill(),
      refill: () => wallet.refill(),
      subscribe: (f) => wallet.subscribe(f),
      // rounds settled by the load-time recovery, plus this tab's own rounds left open before this visit
      async takeRecovered() {
        await recoverNow();
        await recoverLogged({ gameId, createdBefore: mountedAt });
        return takeRecovered(gameId).map((r) => ({ roundId: r.roundId, meta: r.meta, payout: r.payout }));
      },
    }),
    [gameId, mountedAt],
  );
  // Leaving mid-drop: the game settles its balls in the air itself; this is the safety net (idempotent).
  useEffect(
    () => () => {
      window.setTimeout(() => void recoverLogged({ gameId }), 0);
    },
    [gameId],
  );
  const cfg = BET_CONFIG['royale-plinko'];
  const limits = useMemo(
    () => ({ minBet: BigInt(cfg.minBet), maxBet: BigInt(cfg.maxBet), presets: cfg.presets.map((p) => BigInt(p)) }),
    [cfg],
  );
  const fs = typeof document !== 'undefined' && document.fullscreenEnabled;
  return (
    <div className="cz-native" data-testid="native-game" data-game={gameId}>
      <PlinkoGame
        host={{
          bank,
          settings: { muted: !hub.sound, reducedMotion: hub.reducedMotion, fast: hub.fastMode },
          limits,
          onExit,
          onFullscreen: fs ? onFullscreen : undefined,
          storage: store.kv,
          storagePrefix: 'royale-casino:plinko:', // store.kv maps this into a preview build's own namespace
          maxBallsCap: PLINKO_MAX_BALLS,
        }}
      />
    </div>
  );
}
