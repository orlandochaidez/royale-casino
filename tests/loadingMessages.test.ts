import { describe, expect, it } from 'vitest';
import { LOADING_MESSAGES, LOADING_ROTATE_MS, loadingMessageAt } from '../src/games/LoadingMessages';
import frameScript from '../public/slot-loading.js?raw';

describe('slot loading messages', () => {
  it('has the reassuring lines and rotates every 2.5 s', () => {
    expect(LOADING_MESSAGES).toContain('Shuffling the reels…');
    expect(LOADING_MESSAGES).toContain("Don't refresh, it's coming…");
    expect(LOADING_ROTATE_MS).toBe(2500);
  });
  it('shows every line once, then cycles without the opening "Loading…"', () => {
    const seq = Array.from({ length: 13 }, (_, n) => loadingMessageAt(n));
    expect(seq.slice(0, 5)).toEqual(LOADING_MESSAGES);
    expect(seq.slice(5)).not.toContain('Loading…');
    expect(seq.slice(5, 9)).toEqual(LOADING_MESSAGES.slice(1));
    expect(loadingMessageAt(0, 1)).toBe('Shuffling the reels…');
  });
  it('the in-frame boot screen script uses the same list and timing', () => {
    const m = /var MESSAGES = (\[.*?\]);/.exec(frameScript);
    expect(m).not.toBeNull();
    expect(eval(m![1])).toEqual(LOADING_MESSAGES);
    expect(frameScript).toContain('var ROTATE_MS = 2500;');
  });
});
