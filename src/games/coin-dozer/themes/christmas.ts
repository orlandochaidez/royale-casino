import type { DozerTheme } from './types';
import { baseBonusNames, baseCoins } from './base';

export const christmas: DozerTheme = {
  id: 'christmas',
  name: 'Royale Christmas',
  status: 'full',
  tagline: 'Snow, candy canes, presents and a glowing tree.',
  colors: {
    bgTop: '#0b1a3a', bgBottom: '#24060c', fog: '#140a1e',
    cabinet: '#7d0f17', trim: '#e7b53c', rail: '#f4d27a',
    floor: '#0f5a2c', floorAlt: '#0b4422', floorLine: '#e7b53c',
    pusher: '#f6f1ea', pusherStripe: '#d0142c',
    marquee: '#3a0710', marqueeText: '#ffe9a3',
    ledA: '#ff2a3d', ledB: '#20ff7a', ledC: '#ffd84a',
  },
  cabinet: { metalness: 0.35, roughness: 0.32, trimMetalness: 1, trimRoughness: 0.2, glassOpacity: 0.12, glassTint: '#cfe8ff' },
  coins: baseCoins(),
  coinNames: { tree: 'Tree', present: 'Present', snowflake: 'Snowflake', bell: 'Golden Bell', star: 'Star' },
  bonusNames: baseBonusNames,
  decorations: ['xmas-tree', 'candy-pillars', 'presents', 'string-lights', 'snow-ground', 'bells', 'ornaments', 'wreath'],
  lighting: { ambient: '#3a2b4a', ambientI: 0.6, key: '#fff1dc', keyI: 2.6, rimA: '#ff3046', rimB: '#2bff8a', rimI: 1.4, exposure: 1.1 },
  particles: { kind: 'snow', color: '#ffffff', count: 900, burst: ['#ffd84a', '#ff2a3d', '#20ff7a', '#ffffff'] },
  sound: { pack: 'christmas', music: true, tempo: 112 },
  ui: { drop: '#00ff66', special: '#ff1493', panel: 'rgba(40,6,14,0.78)', text: '#fff6e0', accent: '#e7b53c', title: 'Royale Christmas Dozer' },
};
