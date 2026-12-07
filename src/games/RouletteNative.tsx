/**
 * Royale Roulette as a native hub module. It renders the SAME source as the standalone game
 * (imported from ../royale-roulette/src, not a copy) and passes it a host whose bank is the shared wallet.
 */
import { useEffect, useMemo } from 'react';
import RouletteApp from '@roulette/App';
import type { RoundBank } from '@roulette/engine/GameEngine';
import '@roulette/styles.css';
import { wallet, useSettings } from '../state/casino';
import { resolvers, type NativeModuleProps } from './registry';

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
        return r.ok ? { ok: true, already: r.already } : { ok: false };
      },
      canRefill: () => wallet.canRefill(),
      refill: () => wallet.refill(),
      subscribe: (f) => wallet.subscribe(f),
    }),
    [gameId],
  );
  // Leaving mid-spin: settle this tab's open round for this game exactly once (idempotent with a late callback).
  useEffect(
    () => () => {
      window.setTimeout(() => void wallet.recover(resolvers(), { gameId }), 0);
    },
    [gameId],
  );
  const fs = typeof document !== 'undefined' && document.fullscreenEnabled;
  return (
    <div className="cz-native" data-testid="native-game" data-game={gameId}>
      <RouletteApp
        host={{
          bank,
          storagePrefix: 'royale-casino:roulette:',
          settings: { muted: !hub.sound, reducedMotion: hub.reducedMotion, fastSpin: hub.fastMode },
          onExit,
          onFullscreen: fs ? onFullscreen : undefined,
        }}
      />
    </div>
  );
}
