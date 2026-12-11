/**
 * Visual themes (art only; rules live in engine/defs). A new ticket = a def + one entry here + a header image.
 * Header images are original generated illustrations in public/scratchers/<theme>.webp (loaded only by this game).
 */
export interface Coating {
  /** metallic gradient stops, light to dark */
  stops: string[];
  /** emboss pattern: tiny shape drawn on the foil */
  pattern: 'star' | 'diamond' | 'snow' | 'coin';
  patternColor: string;
  /** text printed on large scratch areas */
  label: string;
  labelColor: string;
  /** flake colour when scratched */
  flake: string;
}

export interface Theme {
  image: string;
  /** ticket body */
  bg: [string, string, string];
  /** play-area panel */
  panel: [string, string];
  /** gold trim / frame */
  trim: string;
  /** cell background under the foil */
  cell: [string, string];
  cellStroke: string;
  title: { fill: string; stroke: string; glow: string; font: string; size: number };
  accent: string;
  accent2: string;
  text: string;
  coating: Coating;
  /** celebration palette */
  confetti: string[];
  /** label for the shop card */
  type: string;
  /** scratch sound tone (Hz of the noise band) */
  scratchHz: number;
}

const SILVER = ['#f7f9fb', '#aab3be', '#e6ebf0', '#7d8792', '#d9dfe6'];

export const THEMES: Record<string, Theme> = {
  lucky7s: {
    image: 'scratchers/lucky7s.webp',
    bg: ['#4a0610', '#1c0206', '#0b0003'],
    panel: ['#2a0309', '#130104'],
    trim: '#f6c445',
    cell: ['#fff6dc', '#f1d48c'],
    cellStroke: '#a8741a',
    title: { fill: 'gold', stroke: '#4a0a00', glow: '#ff2b6a', font: "Impact, 'Arial Black', sans-serif", size: 74 },
    accent: '#ff2b6a',
    accent2: '#39ff88',
    text: '#fff3d1',
    coating: { stops: SILVER, pattern: 'star', patternColor: 'rgba(120,60,0,0.22)', label: 'SCRATCH', labelColor: 'rgba(90,40,0,0.35)', flake: '#c9d1da' },
    confetti: ['#ffd34d', '#ff2b6a', '#39ff88', '#ffffff'],
    type: 'Match 3',
    scratchHz: 2600,
  },
  neon: {
    image: 'scratchers/neon.webp',
    bg: ['#1e0638', '#0b0320', '#04010e'],
    panel: ['#12052a', '#07021a'],
    trim: '#ff2ea6',
    cell: ['#16083a', '#0b0424'],
    cellStroke: '#39ff88',
    title: { fill: 'pink', stroke: '#2a0040', glow: '#ff2ea6', font: "'Trebuchet MS', 'Arial Black', sans-serif", size: 64 },
    accent: '#ff2ea6',
    accent2: '#39ff88',
    text: '#e9fff3',
    coating: {
      stops: ['#f4e9ff', '#a98ad8', '#e0fff0', '#7a6aa8', '#ffd6f1'],
      pattern: 'diamond',
      patternColor: 'rgba(60,0,90,0.2)',
      label: 'SCRATCH',
      labelColor: 'rgba(60,0,90,0.33)',
      flake: '#d8c6ff',
    },
    confetti: ['#ff2ea6', '#39ff88', '#3df2ff', '#ffffff'],
    type: 'Number Match + Multipliers',
    scratchHz: 3200,
  },
  christmas: {
    image: 'scratchers/christmas.webp',
    bg: ['#0d4a26', '#072a16', '#031409'],
    panel: ['#5a0a14', '#2e040a'],
    trim: '#f6c445',
    cell: ['#fffaf0', '#f0e3c4'],
    cellStroke: '#b8860b',
    title: { fill: 'gold', stroke: '#3a0006', glow: '#ff3b3b', font: "Georgia, 'Times New Roman', serif", size: 66 },
    accent: '#ff3b3b',
    accent2: '#3ddc84',
    text: '#fff8e6',
    coating: {
      stops: ['#fff6d6', '#d8b45a', '#fff0b8', '#a07a26', '#f5dd8f'],
      pattern: 'snow',
      patternColor: 'rgba(255,255,255,0.55)',
      label: 'SCRATCH',
      labelColor: 'rgba(110,70,0,0.35)',
      flake: '#f2d98c',
    },
    confetti: ['#ff3b3b', '#3ddc84', '#ffd34d', '#ffffff'],
    type: 'Match 3 + Christmas Bonus',
    scratchHz: 2300,
  },
  treasure: {
    image: 'scratchers/treasure.webp',
    bg: ['#063a4a', '#03202e', '#020c16'],
    panel: ['#0a2a40', '#041622'],
    trim: '#f6c445',
    cell: ['#f3e5c0', '#d9be7e'],
    cellStroke: '#7a5410',
    title: { fill: 'gold', stroke: '#1a0a30', glow: '#16e0c8', font: "Georgia, 'Times New Roman', serif", size: 66 },
    accent: '#16e0c8',
    accent2: '#b06bff',
    text: '#eafffb',
    coating: {
      stops: ['#e8fff9', '#8fb7c4', '#d6f3ff', '#5f7f92', '#c9e9f2'],
      pattern: 'coin',
      patternColor: 'rgba(0,50,70,0.22)',
      label: 'DIG',
      labelColor: 'rgba(0,50,70,0.35)',
      flake: '#b5d3dd',
    },
    confetti: ['#ffd34d', '#16e0c8', '#b06bff', '#ffffff'],
    type: 'Chest & Gem Combos + Key Bonus',
    scratchHz: 2000,
  },
};

export const themeOf = (id: string): Theme => THEMES[id] ?? THEMES.lucky7s;
