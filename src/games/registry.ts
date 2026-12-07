/**
 * Game registry: one entry per game. Adding Blackjack, Plinko, etc. later is one new entry here
 * (plus, for a native game, a module that implements the same host contract as Roulette).
 *
 * Trust levels:
 *  - native-verified: runs inside the hub from source the hub builds, settles through the shared wallet.
 *    Only these may bet or settle (the wallet refuses every other game id).
 *  - embedded-untrusted: an isolated iframe. Keeps its own balance; nothing it sends can move hub credits.
 */
import type { ComponentType } from 'react';
// Pure settlement function only (tiny); the roulette UI itself loads when the game opens.
import { payoutForRound } from '@roulette/engine/GameEngine';
import type { SlotSavePolicy } from '../slots/saveBridge';

export type TrustLevel = 'native-verified' | 'embedded-untrusted';

export interface NativeModuleProps {
  gameId: string;
  onExit: () => void;
  onFullscreen: () => void;
}

interface BaseGame {
  id: string;
  name: string;
  tagline: string;
  category: 'Table' | 'Slots' | 'Arcade';
  /** Card art: a CSS background (gradient, optionally over an image the game already ships), a glyph for menus,
   * and optionally the game's own logo image or a built-in SVG. `thumb` is a real screenshot of the game
   * (public/thumbs, made by scripts/make_thumbs.py) shown on top; if it fails to load, the art underneath shows. */
  art: { bg: string; glyph: string; image?: string; logo?: string; svg?: 'roulette'; thumb?: string };
  badge?: string;
}

export interface NativeGame extends BaseGame {
  trust: 'native-verified';
  /** Highest return per round as a multiple of the stake (wallet sanity cap). */
  maxReturnMultiple: number;
  /** Pure function that settles a round left pending by a reload, from the data the game stored with it. */
  resolvePending: (meta: unknown) => number;
  load: () => Promise<{ default: ComponentType<NativeModuleProps> }>;
  /** The game's own standalone page, for reference. */
  standaloneUrl?: string;
}

export interface EmbeddedGame extends BaseGame {
  trust: 'embedded-untrusted';
  /** The page the hub frames: its own copy of the slot build (public/slots/<id>/, made by scripts/sync-slots.mjs). */
  url: string;
  /** The game's own standalone page (untouched), linked from the frame bar. */
  standaloneUrl: string;
  /** Save slot for the game's own play-money progress, kept by the hub. Never connected to the wallet. */
  save: SlotSavePolicy;
  /** iframe sandbox tokens. Never both allow-scripts and allow-same-origin for untrusted content. */
  sandbox: string;
  /** Feature policy for the frame. */
  allow: string;
  /** Ms to wait for the frame before showing the error/retry screen. */
  timeoutMs: number;
  ownBalanceNote: string;
}

export type GameConfig = NativeGame | EmbeddedGame;


export const GAMES: GameConfig[] = [
  {
    id: 'royale-roulette',
    name: 'Royale Roulette',
    tagline: 'European single-zero roulette. Every bet, full table.',
    category: 'Table',
    trust: 'native-verified',
    badge: 'Shared wallet',
    art: { bg: 'radial-gradient(circle at 50% 45%, #1f6f3a 0%, #0f3b24 45%, #0b1c26 100%)', glyph: '🎯', svg: 'roulette', thumb: './thumbs/royale-roulette.webp' },
    maxReturnMultiple: 36,
    resolvePending: (meta) => payoutForRound(meta as any),
    load: () => import('./RouletteNative'),
    standaloneUrl: '/arcade/royale-roulette/',
  },
  {
    id: 'dragon-fortune',
    name: 'Dragon Fortune',
    tagline: 'Lucky Lights 5-reel slot with four jackpots.',
    category: 'Slots',
    trust: 'embedded-untrusted',
    badge: 'Own balance',
    art: {
      bg: 'radial-gradient(circle at 30% 30%, #b3261e 0%, #5a0f12 55%, #1a0608 100%)',
      glyph: '🐉',
      image: '/arcade/lucky-lights-slots/assets/bg.webp',
      logo: '/arcade/lucky-lights-slots/assets/logo.webp',
      thumb: './thumbs/dragon-fortune.webp',
    },
    url: './slots/dragon-fortune/',
    standaloneUrl: '/arcade/lucky-lights-slots/',
    save: { keyPrefixes: ['dragonFortune.'], maxBytes: 64 * 1024, maxKeys: 4 },
    sandbox: 'allow-scripts allow-pointer-lock',
    allow: 'autoplay; fullscreen; gamepad',
    timeoutMs: 20000,
    ownBalanceNote: 'Dragon Fortune has its own play-money balance, separate from casino credits. Its progress in the lobby saves on this device.',
  },
  {
    id: 'sirena-bonita',
    name: 'Sirena Bonita',
    tagline: 'Fiesta Cash: mermaid mariachi slot.',
    category: 'Slots',
    trust: 'embedded-untrusted',
    badge: 'Own balance',
    art: {
      bg: 'radial-gradient(circle at 70% 30%, #12a3a8 0%, #075763 50%, #02141c 100%)',
      glyph: '🧜‍♀️',
      image: '/arcade/sirena-bonita-slots/assets/bg.webp',
      logo: '/arcade/sirena-bonita-slots/assets/logo.webp',
      thumb: './thumbs/sirena-bonita.webp',
    },
    url: './slots/sirena-bonita/',
    standaloneUrl: '/arcade/sirena-bonita-slots/',
    save: { keyPrefixes: ['sirenaBonita.'], maxBytes: 64 * 1024, maxKeys: 4 },
    sandbox: 'allow-scripts allow-pointer-lock',
    allow: 'autoplay; fullscreen; gamepad',
    timeoutMs: 20000,
    ownBalanceNote: 'Sirena Bonita has its own play-money balance, separate from casino credits. Its progress in the lobby saves on this device.',
  },
];

export const COMING_SOON = [
  { id: 'blackjack', name: 'Blackjack', glyph: '🂡' },
  { id: 'plinko', name: 'Plinko', glyph: '🔻' },
  { id: 'crash', name: 'Crash', glyph: '📈' },
];

export const getGame = (id: string) => GAMES.find((g) => g.id === id);

export function walletPolicies() {
  const out: Record<string, { maxReturnMultiple: number }> = {};
  for (const g of GAMES) if (g.trust === 'native-verified') out[g.id] = { maxReturnMultiple: g.maxReturnMultiple };
  return out;
}

export function resolvers() {
  const out: Record<string, (meta: unknown) => number> = {};
  for (const g of GAMES) if (g.trust === 'native-verified') out[g.id] = g.resolvePending;
  return out;
}

export function savePolicies() {
  const out: Record<string, SlotSavePolicy> = {};
  for (const g of GAMES) if (g.trust === 'embedded-untrusted') out[g.id] = g.save;
  return out;
}
