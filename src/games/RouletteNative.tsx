/**
 * Royale Roulette as a native hub module. It renders the SAME source as the standalone game
 * (imported from ../royale-roulette/src, not a copy) and passes it a host whose bank is the shared wallet.
 */
import { useEffect, useMemo } from 'react';
import RouletteApp from '@roulette/App';
import type { RoundBank } from '@roulette/engine/GameEngine';
import '@roulette/styles.css';
import { wallet, useSettings } from '../state/casino';
import { STORAGE_NS } from '../state/storage';
import { PERMANENT_SETTLE_FAILURES } from '../wallet/Wallet';
import { resolvers, getGame, type NativeModuleProps } from './registry';

export default function RouletteNative({ gameId, onExit, onFullscreen }: NativeModuleProps) {
  const hub = useSettings();
  const bank = useMemo<RoundBank>(
    () => ({
      get balance() {
        return wallet.balance;
      },
      async begin({ roundId, stake, meta }) {
        const r = await wallet.reserve(gameId, { roundId, stake, meta });
        return r.ok ? { ok: true } : { ok: false, reason: r.reason };
      },
      async settle(roundId, payout) {
        const r = await wallet.settle(gameId, roundId, payout);
        if (r.ok) return { ok: true, already: r.already };
        // storage / lock-timeout / integrity are worth retrying; a round the wallet does not know never will be.
        return { ok: false, reason: r.reason, retryable: !(PERMANENT_SETTLE_FAILURES as readonly string[]).includes(r.reason) };
      },
      canRefill: () => wallet.canRefill(),
      refill: () => wallet.refill(),
      subscribe: (f) => wallet.subscribe(f),
    }),
    [gameId],
  );
  // Opening the game: a round this tab left open on an earlier visit (its settle kept failing) is settled now.
  // Only rounds created before this mount, so the new game's own first round is never touched.
  // Leaving mid-spin: settle this tab's open round for this game exactly once (idempotent with a late callback).
  useEffect(() => {
    const mountedAt = Date.now();
    void wallet.recover(resolvers(), { gameId, createdBefore: mountedAt });
    return () => {
      window.setTimeout(() => void wallet.recover(resolvers(), { gameId }), 0);
    };
  }, [gameId]);
  const fs = typeof document !== 'undefined' && document.fullscreenEnabled;
  const g = getGame(gameId);
  const limits = g && g.trust === 'native-verified' ? g.betConfig : undefined;
  return (
    <div className="cz-native" data-testid="native-game" data-game={gameId}>
      <RouletteApp
        host={{
          bank,
          storagePrefix: `${STORAGE_NS}:roulette:`,
          settings: { muted: !hub.sound, reducedMotion: hub.reducedMotion, fastSpin: hub.fastMode },
          onExit,
          onFullscreen: fs ? onFullscreen : undefined,
          limits,
        }}
      />
    </div>
  );
}
