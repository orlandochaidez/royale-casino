import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { wallet } from './state/casino';
import { resolvers } from './games/registry';
import { installMessageGuard, ignoredMessageCount } from './messageGuard';
import './styles.css';

installMessageGuard();
// Settle any round a reload (or a closed tab) left open, exactly once.
const recovered = wallet.recover(resolvers());

// Read-only test hook. Credits cannot be changed through it in production builds.
const hook: any = {
  balance: () => wallet.balance,
  entries: () => wallet.entries().map((e) => ({ ...e })),
  pending: () => wallet.pendingRounds().map((p) => ({ ...p })),
  verify: () => wallet.verify(),
  ignoredMessages: () => ignoredMessageCount(),
  recovered: () => recovered,
};
if (import.meta.env.DEV || import.meta.env.MODE === 'test') hook.wallet = wallet;
(window as any).__casino = hook;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
