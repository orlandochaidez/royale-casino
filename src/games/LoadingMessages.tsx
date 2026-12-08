/**
 * Reassuring rotating text for the slot loading screens, so nobody refreshes or leaves thinking the game is stuck.
 * The same list (minus the game name) is in public/slot-loading.js, which the hub's own slot copies show on the
 * in-frame boot screen; tests/loadingMessages.test.ts keeps the two in step.
 */
import { useEffect, useState } from 'react';

export const LOADING_ROTATE_MS = 2500;
export const LOADING_MESSAGES = ['Loading…', 'Shuffling the reels…', 'Almost done…', 'Big games take a sec — hang tight!', "Don't refresh, it's coming…"];

/** Message for tick n: the first pass shows every line in order, later passes skip the opening "Loading…". */
export function loadingMessageAt(n: number, start = 0): string {
  const i = start + n;
  const L = LOADING_MESSAGES.length;
  return i < L ? LOADING_MESSAGES[i] : LOADING_MESSAGES[1 + ((i - 1) % (L - 1))];
}

export function LoadingMessages({ name }: { name: string }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setN((x) => x + 1), LOADING_ROTATE_MS);
    return () => window.clearInterval(id);
  }, []);
  const msg = n === 0 ? `Loading ${name}…` : loadingMessageAt(n);
  return (
    <p key={n} className="cz-load-msg" data-testid="loading-message">
      {msg}
    </p>
  );
}
