/**
 * Royale Coin Dozer as a native hub module: the portable game (../ui) with a bank backed by the shared RC wallet.
 * Same contract as Plinko/Roulette: a drop is one wallet round (stake = drop cost) whose stored data lists the
 * collections it pays; the wallet recomputes and verifies the payout, once per round id, and recovers interrupted
 * rounds from that data. The game additionally replays its own unfinished drops (see engine/controller.ts).
 */
import { useEffect, useMemo } from 'react';
import CoinDozerGame from '../ui/CoinDozerGame';
import { wallet, useSettings, store, recoverLogged } from '../../../state/casino';
import { IS_PREVIEW } from '../../../state/storage';
import { walletBank } from './walletBank';
import type { NativeModuleProps } from '../../registry';

export default function CoinDozerNative({ gameId, onExit, onFullscreen }: NativeModuleProps) {
  const hub = useSettings();
  const bank = useMemo(() => walletBank(wallet, gameId), [gameId]);
  // leaving: every drop is already settled by the time its coin is in the machine; this is the safety net
  useEffect(() => () => void window.setTimeout(() => void recoverLogged({ gameId }), 0), [gameId]);
  const fs = typeof document !== 'undefined' && document.fullscreenEnabled;
  return (
    <div className="cz-native" data-testid="native-game" data-game={gameId}>
      <CoinDozerGame
        host={{
          bank,
          storage: store.kv,
          storagePrefix: 'royale-casino:coin-dozer:', // store.kv maps this into a preview build's own namespace
          settings: { muted: !hub.sound, reducedMotion: hub.reducedMotion },
          onExit,
          onFullscreen: fs ? onFullscreen : undefined,
          previewLabel: IS_PREVIEW ? 'Preview · demo wallet' : undefined,
        }}
      />
    </div>
  );
}
