/**
 * Original SVG artwork for every Royale Scratchers symbol, drawn in a 100x100 box (no emoji, no external images).
 * Gradients live in <ArtDefs> under a per-ticket prefix so several tickets can be on one page.
 */
import type { ReactElement } from 'react';

export type U = (name: string) => string;
export const makeU =
  (prefix: string): U =>
  (n) =>
    `url(#${prefix}-${n})`;

const OL = '#2a1400';

/** Shared gradients and filters for one ticket instance. */
export function ArtDefs({ p }: { p: string }) {
  const lg = (id: string, stops: [string, string][], x2 = '0', y2 = '1') => (
    <linearGradient id={`${p}-${id}`} x1="0" y1="0" x2={x2} y2={y2}>
      {stops.map(([o, c]) => (
        <stop key={o} offset={o} stopColor={c} />
      ))}
    </linearGradient>
  );
  const rg = (id: string, stops: [string, string][], cx = '35%', cy = '30%') => (
    <radialGradient id={`${p}-${id}`} cx={cx} cy={cy} r="75%">
      {stops.map(([o, c]) => (
        <stop key={o} offset={o} stopColor={c} />
      ))}
    </radialGradient>
  );
  return (
    <defs>
      {lg('gold', [['0', '#fff7c7'], ['0.35', '#f8cf4a'], ['0.62', '#b8800f'], ['1', '#ffe58f']])}
      {lg('goldh', [['0', '#fff4b8'], ['0.5', '#e7a91c'], ['1', '#8a5a06']], '1', '0')}
      {lg('silver', [['0', '#ffffff'], ['0.45', '#c9d2dc'], ['0.7', '#7c8896'], ['1', '#e9eef3']])}
      {lg('red', [['0', '#ff8a8a'], ['0.45', '#e3122e'], ['1', '#6d0010']])}
      {lg('green', [['0', '#a6ffbf'], ['0.45', '#1fb35a'], ['1', '#0a4d25']])}
      {lg('blue', [['0', '#c3f1ff'], ['0.45', '#2b8ff0'], ['1', '#0b2a74']])}
      {lg('purple', [['0', '#f0c8ff'], ['0.45', '#9b3cf0'], ['1', '#3a0b6e']])}
      {lg('pink', [['0', '#ffd0ec'], ['0.45', '#ff2ea6'], ['1', '#7a0049']])}
      {lg('wood', [['0', '#c98a4b'], ['0.5', '#8a5222'], ['1', '#4a2709']])}
      {lg('teal', [['0', '#b9fff6'], ['0.5', '#16b8a6'], ['1', '#05514a']])}
      {lg('orange', [['0', '#ffe0a8'], ['0.5', '#ff8a1c'], ['1', '#9a3c00']])}
      {lg('white', [['0', '#ffffff'], ['1', '#cfe3ff']])}
      {rg('gemr', [['0', '#ffd6dc'], ['0.35', '#ff2b4f'], ['1', '#5a0012']])}
      {rg('geme', [['0', '#d8ffe6'], ['0.35', '#14d36a'], ['1', '#04401f']])}
      {rg('gems', [['0', '#dcecff'], ['0.35', '#2f6dff'], ['1', '#071a5c']])}
      {rg('pearl', [['0', '#ffffff'], ['0.6', '#e8e0f5'], ['1', '#9b8fb5']])}
      {rg('glow', [['0', 'rgba(255,255,255,0.9)'], ['1', 'rgba(255,255,255,0)']], '50%', '50%')}
      <filter id={`${p}-shadow`} x="-20%" y="-20%" width="140%" height="150%">
        <feDropShadow dx="0" dy="3" stdDeviation="2.5" floodColor="#000" floodOpacity="0.45" />
      </filter>
      <filter id={`${p}-neon`} x="-50%" y="-50%" width="200%" height="200%">
        <feGaussianBlur stdDeviation="3" result="b" />
        <feMerge>
          <feMergeNode in="b" />
          <feMergeNode in="b" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
    </defs>
  );
}

const shine = (d: string) => <path d={d} fill="#fff" opacity="0.45" />;

// ---------------- Lucky 7s ----------------
const seven = (u: U) => (
  <g>
    <path d="M18 14 H84 V30 L52 90 H30 L60 32 H18 Z" fill={u('red')} stroke={OL} strokeWidth="4" strokeLinejoin="round" />
    <path d="M22 18 H80 V28 H24 Z" fill="#fff" opacity="0.35" />
    <path d="M18 14 H84 V30 L52 90 H30 L60 32 H18 Z" fill="none" stroke={u('gold')} strokeWidth="2.5" strokeLinejoin="round" transform="translate(0 0)" />
  </g>
);
const cherry = (u: U) => (
  <g>
    <path d="M50 12 C46 30 36 44 30 58 M50 12 C56 30 64 42 70 54" stroke="#2f7a1f" strokeWidth="5" fill="none" strokeLinecap="round" />
    <path d="M50 12 C62 6 76 10 82 20 C70 24 58 20 50 12 Z" fill={u('green')} stroke={OL} strokeWidth="2.5" />
    <circle cx="30" cy="68" r="20" fill={u('red')} stroke={OL} strokeWidth="3.5" />
    <circle cx="70" cy="64" r="20" fill={u('red')} stroke={OL} strokeWidth="3.5" />
    <ellipse cx="24" cy="61" rx="6" ry="4" fill="#fff" opacity="0.6" />
    <ellipse cx="64" cy="57" rx="6" ry="4" fill="#fff" opacity="0.6" />
  </g>
);
const bell = (u: U) => (
  <g>
    <path d="M50 10 C30 10 24 30 24 50 C24 64 18 70 12 76 H88 C82 70 76 64 76 50 C76 30 70 10 50 10 Z" fill={u('gold')} stroke={OL} strokeWidth="3.5" strokeLinejoin="round" />
    <rect x="10" y="74" width="80" height="9" rx="4.5" fill={u('goldh')} stroke={OL} strokeWidth="3" />
    <circle cx="50" cy="88" r="7" fill={u('gold')} stroke={OL} strokeWidth="3" />
    <circle cx="50" cy="9" r="5" fill={u('gold')} stroke={OL} strokeWidth="2.5" />
    {shine('M36 22 C32 32 31 44 31 56 C35 46 37 32 42 22 Z')}
  </g>
);
const bar = (u: U) => (
  <g>
    <rect x="8" y="28" width="84" height="44" rx="8" fill="#141414" stroke={u('gold')} strokeWidth="5" />
    <rect x="13" y="33" width="74" height="34" rx="5" fill={u('red')} />
    <text x="50" y="62" textAnchor="middle" fontFamily="Impact, 'Arial Black', sans-serif" fontWeight="900" fontSize="30" fill="#fff" stroke={OL} strokeWidth="1.5" letterSpacing="2">
      BAR
    </text>
    <rect x="13" y="33" width="74" height="9" rx="4" fill="#fff" opacity="0.25" />
  </g>
);
const clover = (u: U) => (
  <g>
    <path d="M50 52 C46 66 42 78 34 92" stroke="#145a25" strokeWidth="6" fill="none" strokeLinecap="round" />
    {[0, 90, 180, 270].map((a) => (
      <path key={a} transform={`rotate(${a} 50 50)`} d="M50 50 C40 42 24 40 22 26 C20 14 34 8 42 16 C46 8 58 10 58 22 C58 34 54 44 50 50 Z" fill={u('green')} stroke={OL} strokeWidth="3" strokeLinejoin="round" />
    ))}
    <circle cx="50" cy="50" r="5" fill="#d6ffde" />
  </g>
);
const diamond = (u: U) => (
  <g>
    <path d="M20 36 L34 16 H66 L80 36 L50 88 Z" fill={u('blue')} stroke={OL} strokeWidth="3.5" strokeLinejoin="round" />
    <path d="M20 36 H80 M34 16 L42 36 L50 88 L58 36 L66 16 M42 36 L50 16 L58 36" stroke="#e8f8ff" strokeWidth="2" fill="none" opacity="0.8" />
    <path d="M34 16 L42 36 H20 Z" fill="#fff" opacity="0.45" />
  </g>
);
const crown = (u: U) => (
  <g>
    <path d="M12 76 L16 30 L34 52 L50 20 L66 52 L84 30 L88 76 Z" fill={u('gold')} stroke={OL} strokeWidth="3.5" strokeLinejoin="round" />
    <rect x="12" y="72" width="76" height="14" rx="4" fill={u('goldh')} stroke={OL} strokeWidth="3" />
    <circle cx="16" cy="28" r="5" fill={u('red')} stroke={OL} strokeWidth="2" />
    <circle cx="50" cy="18" r="6" fill={u('blue')} stroke={OL} strokeWidth="2" />
    <circle cx="84" cy="28" r="5" fill={u('red')} stroke={OL} strokeWidth="2" />
    <circle cx="32" cy="79" r="3.5" fill={u('gemr')} />
    <circle cx="50" cy="79" r="3.5" fill={u('geme')} />
    <circle cx="68" cy="79" r="3.5" fill={u('gemr')} />
    {shine('M22 66 L24 40 L30 48 L28 66 Z')}
  </g>
);

// ---------------- Christmas ----------------
const snowflake = (u: U) => (
  <g stroke={u('white')} strokeWidth="6" strokeLinecap="round" fill="none">
    <g stroke="#3a6fb0" strokeWidth="10">
      {[0, 60, 120].map((a) => (
        <line key={a} x1="50" y1="10" x2="50" y2="90" transform={`rotate(${a} 50 50)`} />
      ))}
    </g>
    {[0, 60, 120, 180, 240, 300].map((a) => (
      <g key={a} transform={`rotate(${a} 50 50)`}>
        <line x1="50" y1="50" x2="50" y2="10" />
        <polyline points="40,22 50,30 60,22" />
      </g>
    ))}
  </g>
);
const candy = (_u: U) => (
  <g>
    <path d="M62 92 V34 C62 18 50 12 40 12 C28 12 20 20 20 32" stroke={OL} strokeWidth="20" fill="none" strokeLinecap="round" />
    <path d="M62 92 V34 C62 18 50 12 40 12 C28 12 20 20 20 32" stroke="#fff" strokeWidth="14" fill="none" strokeLinecap="round" />
    <path d="M62 92 V34 C62 18 50 12 40 12 C28 12 20 20 20 32" stroke="#e3122e" strokeWidth="14" fill="none" strokeDasharray="7 9" />
    <path d="M58 88 V36" stroke="#fff" strokeWidth="3" opacity="0.6" strokeLinecap="round" />
  </g>
);
const jingle = (u: U) => (
  <g>
    <path d="M50 18 C40 6 26 8 28 18 C30 26 42 24 50 18 C58 24 70 26 72 18 C74 8 60 6 50 18 Z" fill={u('red')} stroke={OL} strokeWidth="2.5" />
    <circle cx="50" cy="58" r="32" fill={u('gold')} stroke={OL} strokeWidth="3.5" />
    <path d="M22 54 H78" stroke={OL} strokeWidth="3" />
    <circle cx="50" cy="70" r="6" fill="#3a2300" />
    <path d="M50 70 V86" stroke="#3a2300" strokeWidth="4" />
    <ellipse cx="38" cy="42" rx="9" ry="6" fill="#fff" opacity="0.5" />
  </g>
);
const stocking = (u: U) => (
  <g>
    <path d="M30 26 H66 V58 C66 64 68 70 74 74 C84 80 82 94 70 94 H40 C26 94 24 80 30 72 Z" fill={u('red')} stroke={OL} strokeWidth="3.5" strokeLinejoin="round" />
    <rect x="24" y="10" width="48" height="20" rx="8" fill="#fff" stroke={OL} strokeWidth="3" />
    <path d="M36 50 L44 44 L52 50 L60 44" stroke="#fff" strokeWidth="3" fill="none" />
    <path d="M36 62 L44 56 L52 62 L60 56" stroke={u('green')} strokeWidth="3" fill="none" />
    <path d="M58 94 C52 86 58 78 70 78 C78 80 80 90 74 94 Z" fill="#fff" opacity="0.85" />
  </g>
);
const ornament = (u: U) => (
  <g>
    <rect x="42" y="8" width="16" height="12" rx="3" fill={u('gold')} stroke={OL} strokeWidth="2.5" />
    <circle cx="50" cy="56" r="36" fill={u('purple')} stroke={OL} strokeWidth="3.5" />
    <path d="M16 50 C30 42 70 42 84 50 M16 62 C30 70 70 70 84 62" stroke={u('gold')} strokeWidth="5" fill="none" />
    {[30, 50, 70].map((x) => (
      <circle key={x} cx={x} cy="56" r="3.5" fill="#fff4b8" />
    ))}
    <ellipse cx="36" cy="38" rx="10" ry="6" fill="#fff" opacity="0.55" transform="rotate(-25 36 38)" />
  </g>
);
const tree = (u: U) => (
  <g>
    <rect x="43" y="80" width="14" height="14" fill={u('wood')} stroke={OL} strokeWidth="2.5" />
    <path d="M50 12 L76 50 H64 L84 80 H16 L36 50 H24 Z" fill={u('green')} stroke={OL} strokeWidth="3.5" strokeLinejoin="round" />
    <path d="M34 44 C46 50 56 48 66 42 M26 70 C42 78 60 76 76 68" stroke={u('gold')} strokeWidth="3" fill="none" />
    {[
      [40, 38, 'red'],
      [60, 56, 'blue'],
      [36, 62, 'gold'],
      [64, 74, 'red'],
      [48, 72, 'purple'],
    ].map(([x, y, c]) => (
      <circle key={`${x}${y}`} cx={x as number} cy={y as number} r="4" fill={u(c as string)} stroke={OL} strokeWidth="1" />
    ))}
    <path d="M50 2 L53 9 L60 9 L54 13 L57 20 L50 16 L43 20 L46 13 L40 9 L47 9 Z" fill={u('gold')} stroke={OL} strokeWidth="1.5" />
  </g>
);
const santa = (u: U) => (
  <g>
    <path d="M22 40 C26 14 60 4 78 22 L86 50 H22 Z" fill={u('red')} stroke={OL} strokeWidth="3" />
    <circle cx="86" cy="52" r="7" fill="#fff" stroke={OL} strokeWidth="2" />
    <circle cx="50" cy="56" r="22" fill="#ffd2b0" stroke={OL} strokeWidth="2.5" />
    <rect x="18" y="38" width="64" height="12" rx="6" fill="#fff" stroke={OL} strokeWidth="2.5" />
    <path d="M24 60 C26 92 74 92 76 60 C70 66 60 64 50 70 C40 64 30 66 24 60 Z" fill="#fff" stroke={OL} strokeWidth="2.5" />
    <circle cx="42" cy="56" r="2.6" fill="#2a1400" />
    <circle cx="58" cy="56" r="2.6" fill="#2a1400" />
    <circle cx="50" cy="62" r="4" fill="#ff8f8f" />
    <circle cx="35" cy="62" r="4" fill="#ff9c9c" opacity="0.6" />
    <circle cx="65" cy="62" r="4" fill="#ff9c9c" opacity="0.6" />
  </g>
);
const goldcoin = (u: U) => (
  <g>
    <circle cx="50" cy="50" r="40" fill={u('goldh')} stroke={OL} strokeWidth="3.5" />
    <circle cx="50" cy="50" r="31" fill={u('gold')} stroke="#8a5a06" strokeWidth="2.5" />
    <path d="M50 26 L56 42 L73 42 L59 52 L64 69 L50 59 L36 69 L41 52 L27 42 L44 42 Z" fill={u('goldh')} stroke="#7a4d00" strokeWidth="2" />
    <ellipse cx="36" cy="30" rx="12" ry="6" fill="#fff" opacity="0.5" transform="rotate(-30 36 30)" />
  </g>
);
const gift = (u: U) => (
  <g>
    <rect x="14" y="40" width="72" height="50" rx="4" fill={u('green')} stroke={OL} strokeWidth="3.5" />
    <rect x="10" y="30" width="80" height="16" rx="4" fill={u('green')} stroke={OL} strokeWidth="3.5" />
    <rect x="44" y="30" width="12" height="60" fill={u('gold')} stroke={OL} strokeWidth="2" />
    <path d="M50 30 C36 10 18 16 26 26 C32 32 44 30 50 30 C56 30 68 32 74 26 C82 16 64 10 50 30 Z" fill={u('gold')} stroke={OL} strokeWidth="2.5" />
    <rect x="18" y="44" width="24" height="5" fill="#fff" opacity="0.3" />
  </g>
);
const holly = (u: U) => (
  <g>
    <path d="M50 50 C40 36 22 40 12 30 C14 40 8 46 14 52 C22 50 28 60 36 58 C40 56 46 54 50 50 Z" fill={u('green')} stroke={OL} strokeWidth="3" />
    <path d="M50 50 C60 36 78 40 88 30 C86 40 92 46 86 52 C78 50 72 60 64 58 C60 56 54 54 50 50 Z" fill={u('green')} stroke={OL} strokeWidth="3" />
    <circle cx="44" cy="60" r="8" fill={u('red')} stroke={OL} strokeWidth="2.5" />
    <circle cx="56" cy="60" r="8" fill={u('red')} stroke={OL} strokeWidth="2.5" />
    <circle cx="50" cy="70" r="8" fill={u('red')} stroke={OL} strokeWidth="2.5" />
  </g>
);
const snowman = (u: U) => (
  <g>
    <circle cx="50" cy="70" r="24" fill={u('white')} stroke="#3a5577" strokeWidth="3" />
    <circle cx="50" cy="36" r="17" fill={u('white')} stroke="#3a5577" strokeWidth="3" />
    <rect x="34" y="8" width="32" height="14" rx="2" fill="#1c1c1c" />
    <rect x="28" y="20" width="44" height="5" rx="2" fill="#1c1c1c" />
    <circle cx="44" cy="34" r="2.5" fill="#1c1c1c" />
    <circle cx="56" cy="34" r="2.5" fill="#1c1c1c" />
    <path d="M50 39 L64 42 L50 44 Z" fill="#ff8a1c" />
    <path d="M34 52 H66" stroke={u('red')} strokeWidth="7" strokeLinecap="round" />
    {[62, 72, 82].map((y) => (
      <circle key={y} cx="50" cy={y} r="2.6" fill="#1c1c1c" />
    ))}
  </g>
);

// ---------------- Treasure ----------------
const chest = (u: U) => (
  <g>
    <path d="M12 44 C12 22 88 22 88 44 Z" fill={u('wood')} stroke={OL} strokeWidth="3.5" />
    <rect x="12" y="44" width="76" height="44" rx="4" fill={u('wood')} stroke={OL} strokeWidth="3.5" />
    <path d="M12 52 H88 M30 28 V88 M70 28 V88" stroke={u('gold')} strokeWidth="6" />
    <rect x="42" y="46" width="16" height="18" rx="3" fill={u('gold')} stroke={OL} strokeWidth="2.5" />
    <circle cx="50" cy="54" r="3" fill="#2a1400" />
    <ellipse cx="50" cy="44" rx="30" ry="4" fill="#ffd34d" opacity="0.8" />
    {shine('M18 40 C20 30 34 26 44 26 C34 30 24 34 22 42 Z')}
  </g>
);
const gem = (u: U, g: string) => (
  <g>
    <path d="M50 8 L84 32 L72 82 L28 82 L16 32 Z" fill={u(g)} stroke={OL} strokeWidth="3.5" strokeLinejoin="round" />
    <path d="M50 22 L70 36 L62 70 H38 L30 36 Z" fill="#fff" opacity="0.18" stroke="#fff" strokeOpacity="0.55" strokeWidth="1.5" />
    <path d="M50 8 L50 22 M84 32 L70 36 M72 82 L62 70 M28 82 L38 70 M16 32 L30 36" stroke="#fff" strokeOpacity="0.55" strokeWidth="1.5" />
    <path d="M50 8 L30 36 L16 32 Z" fill="#fff" opacity="0.45" />
  </g>
);
const anchor = (u: U) => {
  const body = (stroke: string, w: number) => (
    <g fill="none" stroke={stroke} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round">
      <circle cx="50" cy="17" r="8" />
      <line x1="50" y1="25" x2="50" y2="86" />
      <line x1="32" y1="38" x2="68" y2="38" />
      <path d="M17 60 C20 79 36 88 50 88 C64 88 80 79 83 60" />
      <path d="M9 67 L17 56 L26 65 M74 65 L83 56 L91 67" />
    </g>
  );
  return (
    <g>
      {body(OL, 13)}
      {body(u('silver'), 7)}
      <path d="M47 30 V80" stroke="#fff" strokeWidth="2" opacity="0.7" strokeLinecap="round" />
    </g>
  );
};
const shell = (u: U) => (
  <g>
    <path d="M50 88 C22 84 8 60 14 40 C20 20 40 10 50 10 C60 10 80 20 86 40 C92 60 78 84 50 88 Z" fill={u('pink')} stroke={OL} strokeWidth="3.5" />
    {[-36, -18, 0, 18, 36].map((a) => (
      <path key={a} d="M50 86 L50 16" stroke="#fff" strokeOpacity="0.55" strokeWidth="2.5" transform={`rotate(${a} 50 86)`} />
    ))}
    <path d="M38 86 H62 L56 94 H44 Z" fill={u('pink')} stroke={OL} strokeWidth="2.5" />
  </g>
);
const compass = (u: U) => (
  <g>
    <circle cx="50" cy="50" r="40" fill={u('goldh')} stroke={OL} strokeWidth="3.5" />
    <circle cx="50" cy="50" r="31" fill="#f8f1dc" stroke="#8a5a06" strokeWidth="2" />
    <path d="M50 22 L57 50 L50 78 L43 50 Z" fill={u('red')} stroke={OL} strokeWidth="1.5" />
    <path d="M22 50 L50 43 L78 50 L50 57 Z" fill="#2b4b6b" opacity="0.85" />
    <circle cx="50" cy="50" r="4" fill={u('gold')} stroke={OL} strokeWidth="1.5" />
  </g>
);
const starfish = (u: U) => (
  <g>
    <path d="M50 8 C55 30 60 34 90 38 C66 52 64 58 74 88 C54 72 46 72 26 88 C36 58 34 52 10 38 C40 34 45 30 50 8 Z" fill={u('orange')} stroke={OL} strokeWidth="3.5" strokeLinejoin="round" />
    {[
      [50, 30],
      [66, 44],
      [60, 66],
      [40, 66],
      [34, 44],
      [50, 50],
    ].map(([x, y]) => (
      <circle key={`${x}${y}`} cx={x} cy={y} r="3" fill="#fff2d6" />
    ))}
  </g>
);
const bottle = (u: U) => (
  <g transform="rotate(-30 50 50)">
    <rect x="42" y="6" width="16" height="10" rx="2" fill={u('wood')} stroke={OL} strokeWidth="2.5" />
    <path d="M44 16 H56 V28 C70 34 72 44 72 54 V86 C72 92 68 94 62 94 H38 C32 94 28 92 28 86 V54 C28 44 30 34 44 28 Z" fill={u('teal')} stroke={OL} strokeWidth="3.5" opacity="0.95" />
    <rect x="38" y="50" width="24" height="30" rx="3" fill="#f3e3b5" stroke="#8a6a2a" strokeWidth="2" transform="rotate(8 50 65)" />
    <path d="M36 40 C34 54 34 70 36 86" stroke="#fff" strokeWidth="3" opacity="0.5" />
  </g>
);
const keySym = (u: U) => (
  <g>
    <circle cx="28" cy="50" r="18" fill="none" stroke={u('gold')} strokeWidth="9" />
    <circle cx="28" cy="50" r="18" fill="none" stroke={OL} strokeWidth="1.5" />
    <rect x="44" y="45" width="46" height="10" rx="3" fill={u('gold')} stroke={OL} strokeWidth="2" />
    <rect x="72" y="54" width="7" height="14" fill={u('gold')} stroke={OL} strokeWidth="2" />
    <rect x="83" y="54" width="7" height="10" fill={u('gold')} stroke={OL} strokeWidth="2" />
    <circle cx="28" cy="50" r="5" fill={u('gemr')} />
  </g>
);
const lock = (u: U) => (
  <g>
    <path d="M32 44 V32 C32 20 40 12 50 12 C60 12 68 20 68 32 V44" stroke={u('silver')} strokeWidth="9" fill="none" />
    <rect x="20" y="42" width="60" height="46" rx="8" fill={u('silver')} stroke={OL} strokeWidth="3.5" />
    <circle cx="50" cy="60" r="6" fill="#2a2f36" />
    <rect x="47" y="62" width="6" height="14" rx="2" fill="#2a2f36" />
  </g>
);
const kraken = (u: U) => (
  <g>
    <path d="M24 50 C24 22 76 22 76 50 C76 60 70 64 66 66 H34 C30 64 24 60 24 50 Z" fill={u('purple')} stroke={OL} strokeWidth="3.5" />
    {[22, 36, 50, 64, 78].map((x, i) => (
      <path key={x} d={`M${x} 64 C${x + (i % 2 ? 8 : -8)} 76 ${x + (i % 2 ? -6 : 6)} 84 ${x + (i % 2 ? 4 : -4)} 94`} stroke={u('purple')} strokeWidth="8" fill="none" strokeLinecap="round" />
    ))}
    <circle cx="40" cy="46" r="7" fill="#fff" />
    <circle cx="60" cy="46" r="7" fill="#fff" />
    <circle cx="41" cy="47" r="3.5" fill="#1a0030" />
    <circle cx="61" cy="47" r="3.5" fill="#1a0030" />
  </g>
);

/** Neon multiplier symbol (Neon Fortune): a glowing star with "2X"/"5X". */
export function MultSymbol({ u, mult, p }: { u: U; mult: number; p: string }) {
  return (
    <g>
      <path d="M50 4 L61 36 L95 37 L68 57 L78 90 L50 70 L22 90 L32 57 L5 37 L39 36 Z" fill={mult >= 5 ? u('pink') : u('green')} stroke="#fff" strokeWidth="3" filter={`url(#${p}-neon)`} />
      <text x="50" y="62" textAnchor="middle" fontFamily="Impact, 'Arial Black', sans-serif" fontSize="28" fill="#fff" stroke="#300030" strokeWidth="1.2">
        {mult}X
      </text>
    </g>
  );
}

const SYMBOLS: Record<string, (u: U) => ReactElement> = {
  seven,
  cherry,
  bell,
  bar,
  clover,
  diamond,
  crown,
  snowflake,
  candy,
  jingle,
  stocking,
  ornament,
  tree,
  santa,
  goldcoin,
  gift,
  holly,
  snowman,
  chest,
  sapphire: (u) => gem(u, 'gems'),
  emerald: (u) => gem(u, 'geme'),
  ruby: (u) => gem(u, 'gemr'),
  anchor,
  shell,
  compass,
  starfish,
  bottle,
  key: keySym,
  lock,
  kraken,
};

/** A symbol drawn into the box (x, y, size). */
export function Sym({ id, u, x, y, size, p }: { id: string; u: U; x: number; y: number; size: number; p: string }) {
  const f = SYMBOLS[id];
  if (!f) return null;
  return (
    <g transform={`translate(${x} ${y}) scale(${size / 100})`} filter={`url(#${p}-shadow)`}>
      {f(u)}
    </g>
  );
}
export const hasSymbol = (id: string) => !!SYMBOLS[id];
