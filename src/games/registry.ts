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
import { payoutForRoundExact, stakeForRoundExact } from '@roulette/engine/GameEngine';
import { HUB_ROULETTE_LIMITS, ROULETTE_MAX_RETURN_MULTIPLE, limitIssue, type BetLimits } from '@roulette/engine/limits';
import { resolveRound as plinkoResolve, stakeOfRound as plinkoStake, validateRound as plinkoValidate } from './plinko/engine';
import { MAX_MULTIPLIER_BP } from './plinko/tables';
// Coin Dozer: pure payout/stake/rule checks only (tiny); three.js + Rapier load when the game opens.
import { DOZER_BET_CONFIG, dozerPolicy } from './coin-dozer/adapter/policy';
// Scratchers: pure ticket rules only (small); the shop, foil and artwork load when the game opens.
import { SCRATCHERS_BET_CONFIG, scratchersPolicy } from './scratchers/policy';
import type { CollectionPolicy, GamePolicy } from '../wallet/Wallet';
import type { SlotSavePolicy } from '../slots/saveBridge';

/**
 * Per-game bet rules, one entry per game (Royale Coins, whole coins). Native games read their own entry; the wallet
 * enforces minStake/maxStake per round and the return cap. Blackjack is configuration only: it is not built yet and
 * cannot bet (the wallet only accepts registered native-verified games).
 */
export interface GameBetConfig extends BetLimits {
  /** Highest total return of one round as a multiple of its stake (wallet cap). */
  maxReturnMultiple: number;
  /** Game-specific rules, kept separate per game. */
  rules: Record<string, string | number | boolean | number[] | string[]>;
}

export const BET_CONFIG: Record<'royale-roulette' | 'blackjack' | 'royale-plinko' | 'royale-coin-dozer' | 'royale-scratchers', GameBetConfig> = {
  'royale-roulette': {
    ...HUB_ROULETTE_LIMITS, // presets 10K, 50K, 100K, 500K, 1M, 5M, 10M, 50M, 100M; 10K-100M per spot; 1B per round
    maxReturnMultiple: ROULETTE_MAX_RETURN_MULTIPLE,
    rules: { wheel: 'european-single-zero', laPartage: false },
  },
  blackjack: {
    minBet: 10_000,
    maxBet: 100_000_000,
    // a hand can be split to 4 and each doubled: up to 8x the base bet staked in one round
    maxRoundStake: 800_000_000,
    presets: [10_000, 50_000, 100_000, 500_000, 1_000_000, 5_000_000, 10_000_000, 50_000_000, 100_000_000],
    // relative to everything staked in the round (splits and doubles add stake): a natural returns 2.5x, other wins 2x
    maxReturnMultiple: 2.5,
    rules: { decks: 6, blackjackPays: '3:2', dealerHitsSoft17: false, maxSplitHands: 4, doubleAfterSplit: true, surrender: 'late', insurance: true },
  },
  // One ball = one round: stake 10K-100M. Highest multiplier anywhere is 1000x (high risk, 16 rows), so the wallet cap
  // is 1000x the stake; every payout is also recomputed exactly from the stored path (resolveRound).
  'royale-plinko': {
    minBet: 10_000,
    maxBet: 100_000_000,
    maxRoundStake: 100_000_000,
    presets: [10_000, 100_000, 500_000, 1_000_000, 5_000_000, 10_000_000, 50_000_000, 100_000_000],
    maxReturnMultiple: MAX_MULTIPLIER_BP / 10_000,
    rules: { rows: [8, 10, 12, 14, 16], risk: ['low', 'medium', 'high'], defaultRows: 12, defaultRisk: 'medium', maxMultiplier: MAX_MULTIPLIER_BP / 10_000, multiplierUnit: 'basis points', rounding: 'floor' },
  },
  // One drop = one round: stake = the drop cost (10K-5M). Coins reaching the tray are paid at once through the wallet's
  // credit-only collection settlement, priced by the wallet from the dozer's payout table (src/games/coin-dozer/economy).
  'royale-coin-dozer': DOZER_BET_CONFIG,
  // One ticket = one round: stake = the ticket price (100K-10M). The prize is recomputed by the hub from the stored
  // ticket (src/games/scratchers/engine); the round stays open until the ticket is fully scratched.
  'royale-scratchers': SCRATCHERS_BET_CONFIG,
};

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
  art: { bg: string; glyph: string; image?: string; logo?: string; svg?: 'roulette' | 'plinko'; thumb?: string };
  badge?: string;
}

export interface NativeGame extends BaseGame {
  trust: 'native-verified';
  /** Highest return per round as a multiple of the stake (wallet sanity cap). */
  maxReturnMultiple: number;
  /** Pure function giving a round's exact return from the data stored with it (recovery and payout verification). */
  resolvePending: (meta: unknown) => bigint;
  /** Exact stake implied by the round data (reserve refuses a mismatch). */
  stakeOf?: (meta: unknown) => bigint;
  /** Bet limits and rules for this game. */
  betConfig: GameBetConfig;
  /** Round data obeys this game's own bet rules (checked by the wallet at reserve). */
  validateRound?: (meta: unknown) => boolean;
  /** Credit-only collections priced by the wallet (Coin Dozer's instant tray payout). Other games have none. */
  collection?: CollectionPolicy;
  /** Rounds held open across reloads until the game settles them (Scratchers tickets). Other games have none. */
  holdOpenMs?: number;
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
    maxReturnMultiple: ROULETTE_MAX_RETURN_MULTIPLE,
    betConfig: BET_CONFIG['royale-roulette'],
    // The hub's own exact (BigInt) calculation: used to settle interrupted rounds AND to verify every live payout.
    resolvePending: (meta) => payoutForRoundExact(meta as any),
    stakeOf: (meta) => stakeForRoundExact(meta as any),
    validateRound: (meta) => limitIssue((meta as any).bets, BET_CONFIG['royale-roulette']) === null,
    load: () => import('./RouletteNative'),
    standaloneUrl: '/arcade/royale-roulette/',
  },
  {
    id: 'royale-plinko',
    name: 'Royale Plinko',
    tagline: 'Drop neon balls through the pegs. Up to 1000×.',
    category: 'Arcade',
    trust: 'native-verified',
    badge: 'Shared wallet',
    art: {
      bg: 'radial-gradient(circle at 18% 85%, rgba(255, 20, 147, 0.38), transparent 42%), radial-gradient(circle at 85% 15%, rgba(0, 255, 102, 0.26), transparent 45%), radial-gradient(circle at 50% 40%, #2a1a5e 0%, #121a35 55%, #080d1a 100%)',
      glyph: '🔻',
      svg: 'plinko',
    },
    maxReturnMultiple: BET_CONFIG['royale-plinko'].maxReturnMultiple,
    betConfig: BET_CONFIG['royale-plinko'],
    // Exact BigInt payout from the stored path, rows and risk: settles interrupted drops and verifies every live payout.
    resolvePending: (meta) => plinkoResolve(meta),
    stakeOf: (meta) => plinkoStake(meta),
    validateRound: (meta) => plinkoValidate(meta),
    load: () => import('./PlinkoNative'),
  },
  {
    id: 'royale-coin-dozer',
    name: 'Royale Coin Dozer',
    tagline: 'Christmas 3D coin pusher. Push coins off the edge.',
    category: 'Arcade',
    trust: 'native-verified',
    badge: 'Shared wallet',
    art: {
      bg: 'radial-gradient(circle at 50% 120%, rgba(255, 215, 80, 0.45), transparent 55%), radial-gradient(circle at 15% 20%, rgba(32, 255, 122, 0.25), transparent 40%), radial-gradient(circle at 50% 35%, #7d0f17 0%, #2a0610 60%, #0b0410 100%)',
      glyph: '🪙',
      thumb: './thumbs/royale-coin-dozer.webp',
    },
    maxReturnMultiple: dozerPolicy.maxReturnMultiple,
    betConfig: BET_CONFIG['royale-coin-dozer'],
    resolvePending: (meta) => dozerPolicy.resolve(meta),
    stakeOf: (meta) => dozerPolicy.stakeOf(meta),
    validateRound: (meta) => dozerPolicy.validate(meta),
    collection: dozerPolicy.collection,
    load: () => import('./coin-dozer/adapter/CoinDozerNative'),
  },
  {
    id: 'royale-scratchers',
    name: 'Royale Scratchers',
    tagline: 'Four scratch-off tickets. Scratch the foil, win up to 50,000×.',
    category: 'Arcade',
    trust: 'native-verified',
    badge: 'Shared wallet',
    art: {
      bg: 'radial-gradient(circle at 20% 80%, rgba(255, 20, 147, 0.35), transparent 45%), radial-gradient(circle at 85% 15%, rgba(0, 255, 102, 0.22), transparent 45%), linear-gradient(135deg, #3a2a08 0%, #1a1030 55%, #080d1a 100%)',
      glyph: '🎟️',
      thumb: './thumbs/royale-scratchers.webp',
    },
    maxReturnMultiple: scratchersPolicy.maxReturnMultiple,
    betConfig: BET_CONFIG['royale-scratchers'],
    resolvePending: (meta) => scratchersPolicy.resolve(meta),
    stakeOf: (meta) => scratchersPolicy.stakeOf(meta),
    validateRound: (meta) => scratchersPolicy.validate(meta),
    holdOpenMs: scratchersPolicy.holdOpenMs,
    load: () => import('./scratchers/ScratchersNative'),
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
  { id: 'crash', name: 'Crash', glyph: '📈' },
];

export const getGame = (id: string) => GAMES.find((g) => g.id === id);

export function walletPolicies(): Record<string, GamePolicy> {
  const out: Record<string, GamePolicy> = {};
  for (const g of GAMES)
    if (g.trust === 'native-verified')
      out[g.id] = {
        maxReturnMultiple: g.maxReturnMultiple,
        resolve: g.resolvePending,
        stakeOf: g.stakeOf,
        limits: { minStake: g.betConfig.minBet, maxStake: g.betConfig.maxRoundStake },
        validate: g.validateRound,
        ...(g.collection ? { collection: g.collection } : {}),
        ...(g.holdOpenMs ? { holdOpenMs: g.holdOpenMs } : {}),
      };
  return out;
}

export function resolvers() {
  const out: Record<string, (meta: unknown) => bigint> = {};
  for (const g of GAMES) if (g.trust === 'native-verified') out[g.id] = g.resolvePending;
  return out;
}

export function savePolicies() {
  const out: Record<string, SlotSavePolicy> = {};
  for (const g of GAMES) if (g.trust === 'embedded-untrusted') out[g.id] = g.save;
  return out;
}
