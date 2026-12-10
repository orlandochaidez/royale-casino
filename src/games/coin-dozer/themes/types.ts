/**
 * A skin is looks and sound ONLY. Nothing in here is read by physics/, economy/ or engine/game.ts, and a test
 * (tests/themes.test.ts) proves the same seed gives the same machine and the same payouts under every skin.
 */
import type { CoinType, SpecialCoin } from '../economy/config';
import type { BonusKind } from '../engine/bonuses';

export type Emblem =
  | 'crown' | 'r' | 'heart' | 'question' | 'tree' | 'present' | 'snowflake' | 'bell' | 'star' | 'diamond' | 'bolt'
  | 'lantern' | 'pearl' | 'cloud' | 'shell' | 'trident' | 'wave' | 'pumpkin' | 'bat' | 'moon' | 'web' | 'candy' | 'dragon';

export interface CoinLook {
  /** face colours: light, mid, dark (metal gradient) */
  face: [string, string, string];
  /** rim / edge colour */
  edge: string;
  emblem: Emblem;
  emblemColor: string;
  metalness: number;
  roughness: number;
  /** emissive glow for special coins */
  glow?: string;
}

export type Decoration =
  | 'xmas-tree' | 'candy-pillars' | 'presents' | 'string-lights' | 'snow-ground' | 'bells' | 'ornaments' | 'wreath'
  | 'neon-tubes' | 'neon-grid' | 'lanterns' | 'dragon-pillars' | 'bubbles' | 'coral' | 'pumpkins' | 'bats' | 'moon';

export interface DozerTheme {
  id: string;
  name: string;
  /** full: finished skin; functional: complete but simpler; preview: colours/decor preview, labelled as such */
  status: 'full' | 'functional' | 'preview';
  tagline: string;
  colors: {
    bgTop: string; bgBottom: string; fog: string;
    cabinet: string; trim: string; rail: string;
    floor: string; floorAlt: string; floorLine: string;
    pusher: string; pusherStripe: string;
    marquee: string; marqueeText: string;
    ledA: string; ledB: string; ledC: string;
  };
  cabinet: { metalness: number; roughness: number; trimMetalness: number; trimRoughness: number; glassOpacity: number; glassTint: string };
  coins: Record<CoinType, CoinLook>;
  coinNames: Record<SpecialCoin, string>;
  bonusNames: Record<BonusKind, string>;
  decorations: Decoration[];
  lighting: { ambient: string; ambientI: number; key: string; keyI: number; rimA: string; rimB: string; rimI: number; exposure: number };
  particles: { kind: 'snow' | 'sparks' | 'embers' | 'bubbles' | 'leaves'; color: string; count: number; burst: string[] };
  sound: { pack: 'christmas' | 'neon' | 'dragon' | 'ocean' | 'halloween'; music: boolean; tempo: number };
  ui: { drop: string; special: string; panel: string; text: string; accent: string; title: string };
}

/** Keys a theme may have. A test fails if a theme ever grows physics or payout fields. */
export const THEME_KEYS = ['id', 'name', 'status', 'tagline', 'colors', 'cabinet', 'coins', 'coinNames', 'bonusNames', 'decorations', 'lighting', 'particles', 'sound', 'ui'] as const;
