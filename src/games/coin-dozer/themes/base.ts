import type { CoinLook, DozerTheme } from './types';
import type { CoinType } from '../economy/config';

/** Regular coin looks shared by most skins (each skin can override). */
export const baseCoins = (o: Partial<Record<CoinType, Partial<CoinLook>>> = {}): Record<CoinType, CoinLook> => {
  const c: Record<CoinType, CoinLook> = {
    bronze: { face: ['#f3b27a', '#c06a2c', '#6e3410'], edge: '#a2531f', emblem: 'r', emblemColor: '#5a2a0c', metalness: 1, roughness: 0.32 },
    silver: { face: ['#ffffff', '#c9d2dc', '#6d7886'], edge: '#aab4c0', emblem: 'r', emblemColor: '#4a5562', metalness: 1, roughness: 0.22 },
    gold: { face: ['#fff2a8', '#f1c232', '#8a5a00'], edge: '#d4a017', emblem: 'crown', emblemColor: '#7a4a00', metalness: 1, roughness: 0.18 },
    pink: { face: ['#ffd1ec', '#ff3fa4', '#8a0050'], edge: '#ff1493', emblem: 'heart', emblemColor: '#fff0f8', metalness: 0.7, roughness: 0.25, glow: '#ff1493' },
    green: { face: ['#d6ffe6', '#22d36b', '#006b2e'], edge: '#00c853', emblem: 'question', emblemColor: '#f0fff5', metalness: 0.7, roughness: 0.25, glow: '#00ff66' },
    tree: { face: ['#c8ffd8', '#1f9d4a', '#0b4a20'], edge: '#d4a017', emblem: 'tree', emblemColor: '#fff6c8', metalness: 0.6, roughness: 0.3, glow: '#2bff7a' },
    present: { face: ['#ffd0d0', '#e0262f', '#6a0b10'], edge: '#d4a017', emblem: 'present', emblemColor: '#fff6c8', metalness: 0.6, roughness: 0.3, glow: '#ff3b3b' },
    snowflake: { face: ['#ffffff', '#9fd8ff', '#2f6fb0'], edge: '#e8f6ff', emblem: 'snowflake', emblemColor: '#ffffff', metalness: 0.6, roughness: 0.2, glow: '#9fe0ff' },
    bell: { face: ['#fff4b0', '#ffcf33', '#a06800'], edge: '#ffe680', emblem: 'bell', emblemColor: '#7a3d00', metalness: 1, roughness: 0.15, glow: '#ffd54a' },
    star: { face: ['#fffbe0', '#ffe14d', '#b8860b'], edge: '#ffffff', emblem: 'star', emblemColor: '#fff', metalness: 0.9, roughness: 0.15, glow: '#fff07a' },
  };
  for (const k of Object.keys(o) as CoinType[]) c[k] = { ...c[k], ...o[k] };
  return c;
};

export const baseBonusNames: DozerTheme['bonusNames'] = {
  'present-rain': 'Present Rain',
  'gold-rush': "Santa's Gold Rush",
  'candy-cane': 'Candy Cane Multiplier',
  'christmas-round': 'Christmas Bonus Round',
  jackpot: 'Christmas Jackpot',
  celebration: 'Snowfall Celebration',
};
