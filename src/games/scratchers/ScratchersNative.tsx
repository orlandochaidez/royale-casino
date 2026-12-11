/**
 * Royale Scratchers as a native hub module: the ticket service over the shared Royale Coins wallet.
 * A ticket purchase is one wallet round (reserve = price, round data = the complete ticket); the round stays open
 * (held) until every spot is scratched, then settles once with the prize the hub computes from the stored ticket.
 */
import { useMemo } from 'react';
import ScratchersApp from './ui/ScratchersApp';
import { ScratchService, type ScratchBank } from './service';
import { TicketStore } from './store';
import { wallet, useSettings, store } from '../../state/casino';
import { PERMANENT_SETTLE_FAILURES } from '../../wallet/Wallet';
import { IS_PREVIEW } from '../../state/storage';
import type { NativeModuleProps } from '../registry';
import { CryptoRng, type Rng } from './engine/rng';

/**
 * Test builds only (`vite build --mode test`): `?sxDraw=<n>` fixes the prize-table draw (0..9,999,999) of every ticket
 * bought, so the browser suite can show each celebration level. Production builds ignore the URL and always use crypto.
 */
function ticketRng(): Rng {
  const live = new CryptoRng();
  if (!(import.meta.env?.DEV || import.meta.env?.MODE === 'test')) return live;
  const m = /[?&]sxDraw=(\d{1,8})(&|$)/.exec(typeof location !== 'undefined' ? location.search : '');
  if (!m) return live;
  const draw = Number(m[1]);
  return { int: (n: number) => (n === 10_000_000 ? draw : live.int(n)) };
}

export default function ScratchersNative({ gameId, onExit }: NativeModuleProps) {
  const hub = useSettings();
  const service = useMemo(() => {
    const bank: ScratchBank = {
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
      pending: () =>
        wallet
          .pendingRounds()
          .filter((p) => p.gameId === gameId)
          .map((p) => ({ roundId: p.roundId, meta: p.meta })),
      subscribe: (f) => wallet.subscribe(f),
    };
    return new ScratchService(bank, new TicketStore(store.kv), ticketRng());
  }, [gameId]);
  return (
    <div className="cz-native" data-testid="native-game" data-game={gameId}>
      <ScratchersApp
        host={{
          service,
          muted: !hub.sound,
          reducedMotion: hub.reducedMotion,
          onExit,
          canRefill: () => wallet.canRefill(),
          refill: () => wallet.refill(),
          kv: store.kv,
          isPreview: IS_PREVIEW,
        }}
      />
    </div>
  );
}
