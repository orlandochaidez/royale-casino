import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { wallet, recoverNow, slotSaves, slotSaveStats, migrationDone } from './state/casino';
import { rcForHook } from '@roulette/engine/rc';
import { installMessageGuard, ignoredMessageCount } from './messageGuard';
import './styles.css';

installMessageGuard();
// Settle any round a reload (or a closed tab) left open, exactly once.
const recovered = recoverNow();

// Read-only test hook. Credits cannot be changed through it in production builds.
// Amounts: balance() is a number while exact (below 2^53), else a decimal string; balanceExact() is always the string.
const hook: any = {
  balance: () => rcForHook(wallet.balance),
  balanceExact: () => wallet.balance.toString(),
  storageFormat: () => wallet.storageFormat,
  migration: () => wallet.migrationInfo(),
  migrationDone: () => migrationDone,
  entries: () => wallet.entries().map((e) => ({ ...e, amount: rcForHook(e.amount), balanceAfter: rcForHook(e.balanceAfter) })),
  pending: () => wallet.pendingRounds().map((p) => ({ ...p, stake: rcForHook(p.stake) })),
  pendingCollections: () => wallet.pendingCollections(),
  verify: () => wallet.verify(),
  ignoredMessages: () => ignoredMessageCount(),
  recovered: () => recovered,
  slotSaves: () => ({ ...slotSaveStats }),
  slotSave: (gameId: string) => ({ ...slotSaves.read(gameId) }),
};
if (import.meta.env.DEV || import.meta.env.MODE === 'test') hook.wallet = wallet;
(window as any).__casino = hook;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
