/**
 * One scratcher ticket drawn as a single SVG (600 x 900 logical units): body, header illustration, title, play
 * spots with their symbols, prize key and fine print. The foil is a canvas on top (ui/ScratchLayer); in `cover`
 * mode (shop cards) a static SVG foil covers the play spots instead.
 */
import { memo, useId } from 'react';
import { formatRCCompact } from '@roulette/engine/rc';
import { ArtDefs, makeU, MultSymbol, Sym } from './symbols';
import { themeOf } from './themes';
import { layoutFor, TH, TW, type Area } from '../engine/layout';
import { maxX } from '../engine/engine';
import type { Outcome, TicketDef } from '../engine/types';

interface Props {
  def: TicketDef;
  outcome?: Outcome;
  /** Areas that are fully revealed (get the pop-in). */
  revealed?: ReadonlySet<string>;
  /** Areas that are part of a win (glow once the ticket is complete). */
  wins?: ReadonlySet<string>;
  cover?: boolean;
  ticketNo?: string;
  className?: string;
}

const amt = (def: TicketDef, x: number) => formatRCCompact(BigInt(def.price) * BigInt(x));

export const TicketArt = memo(function TicketArt({ def, outcome, revealed, wins, cover, ticketNo, className }: Props) {
  const raw = useId().replace(/[^a-zA-Z0-9]/g, '');
  const p = `sx${raw}`;
  const u = makeU(p);
  const th = themeOf(def.theme);
  const L = layoutFor(def);
  const top = maxX(def);
  const titleFill = th.title.fill === 'pink' ? u('pink') : u('gold');

  return (
    <svg className={`sx-art ${className ?? ''}`} viewBox={`0 0 ${TW} ${TH}`} aria-hidden="true" focusable="false">
      <ArtDefs p={p} />
      <defs>
        <linearGradient id={`${p}-body`} x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stopColor={th.bg[0]} />
          <stop offset="0.55" stopColor={th.bg[1]} />
          <stop offset="1" stopColor={th.bg[2]} />
        </linearGradient>
        <linearGradient id={`${p}-panel`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={th.panel[0]} />
          <stop offset="1" stopColor={th.panel[1]} />
        </linearGradient>
        <linearGradient id={`${p}-cell`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={th.cell[0]} />
          <stop offset="1" stopColor={th.cell[1]} />
        </linearGradient>
        <linearGradient id={`${p}-fade`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.45" stopColor={th.bg[1]} stopOpacity="0" />
          <stop offset="1" stopColor={th.bg[1]} stopOpacity="0.95" />
        </linearGradient>
        <linearGradient id={`${p}-foil`} x1="0" y1="0" x2="1" y2="1">
          {th.coating.stops.map((c, i) => (
            <stop key={i} offset={i / (th.coating.stops.length - 1)} stopColor={c} />
          ))}
        </linearGradient>
        <pattern id={`${p}-sheen`} width="40" height="40" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
          <rect width="40" height="40" fill="none" />
          <rect width="6" height="40" fill="#fff" opacity="0.18" />
        </pattern>
        <clipPath id={`${p}-head`}>
          <rect x="16" y="16" width="568" height="290" rx="18" />
        </clipPath>
        <filter id={`${p}-titleglow`} x="-20%" y="-50%" width="140%" height="200%">
          <feDropShadow dx="0" dy="0" stdDeviation="6" floodColor={th.title.glow} floodOpacity="0.9" />
          <feDropShadow dx="0" dy="4" stdDeviation="2" floodColor="#000" floodOpacity="0.6" />
        </filter>
      </defs>

      {/* body + trim */}
      <rect x="0" y="0" width={TW} height={TH} rx="26" fill={u('body')} />
      <rect x="6" y="6" width={TW - 12} height={TH - 12} rx="22" fill="none" stroke={u('gold')} strokeWidth="5" />
      <rect x="12" y="12" width={TW - 24} height={TH - 24} rx="18" fill="none" stroke={th.accent} strokeOpacity="0.55" strokeWidth="1.5" />

      {/* header art */}
      <g clipPath={`url(#${p}-head)`}>
        <image href={th.image} x="16" y="16" width="568" height="290" preserveAspectRatio="xMidYMid slice" />
        <rect x="16" y="16" width="568" height="290" fill={u('fade')} />
      </g>
      <text
        x="300"
        y="282"
        textAnchor="middle"
        fontFamily={th.title.font}
        fontWeight="900"
        fontSize={th.title.size}
        fill={titleFill}
        stroke={th.title.stroke}
        strokeWidth="2.5"
        filter={`url(#${p}-titleglow)`}
        letterSpacing="1"
        {...(def.name.length * th.title.size * 0.66 > 540 ? { textLength: 540, lengthAdjust: 'spacingAndGlyphs' } : {})}
      >
        {def.name.toUpperCase()}
      </text>
      {/* price + top prize badges */}
      <g>
        <rect x="28" y="28" width="150" height="44" rx="22" fill="rgba(0,0,0,0.62)" stroke={u('gold')} strokeWidth="2.5" />
        <text x="103" y="58" textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontWeight="900" fontSize="22" fill="#fff">
          {formatRCCompact(BigInt(def.price))} RC
        </text>
        <rect x="372" y="28" width="200" height="44" rx="22" fill="rgba(0,0,0,0.62)" stroke={th.accent} strokeWidth="2.5" />
        <text x="472" y="49" textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontWeight="800" fontSize="12" fill={th.accent} letterSpacing="2">
          TOP PRIZE
        </text>
        <text x="472" y="66" textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontWeight="900" fontSize="18" fill="#fff">
          {amt(def, top)} RC
        </text>
      </g>

      {/* play panel */}
      <rect x="22" y="306" width="556" height={L.legend.y + L.legend.h - 300} rx="18" fill={u('panel')} stroke={u('gold')} strokeWidth="2" />

      {L.labels.map((l) => (
        <text key={l.text} x={l.x} y={l.y} textAnchor={l.anchor ?? 'middle'} fontFamily="Inter, system-ui, sans-serif" fontWeight="900" fontSize={l.size} fill={th.accent2} letterSpacing="3" filter={`url(#${p}-neon)`}>
          {l.text}
        </text>
      ))}

      {L.bonusLabel && (
        <g>
          <rect x={L.bonusLabel.x} y={L.bonusLabel.y} width={L.bonusLabel.w} height={L.bonusLabel.h} rx="16" fill="rgba(0,0,0,0.35)" stroke={u('gold')} strokeWidth="2" />
          <text x={L.bonusLabel.x + L.bonusLabel.w / 2} y={L.bonusLabel.y + 36} textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontWeight="900" fontSize="17" fill={u('gold')} letterSpacing="0.5">
            {L.bonusLabel.title}
          </text>
          <text x={L.bonusLabel.x + L.bonusLabel.w / 2} y={L.bonusLabel.y + 60} textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontWeight="600" fontSize="11.5" fill={th.text} opacity="0.85">
            {L.bonusLabel.sub}
          </text>
        </g>
      )}

      {L.areas.map((a) => (
        <AreaArt key={a.id} a={a} def={def} outcome={outcome} p={p} u={u} on={!!revealed?.has(a.id)} win={!!wins?.has(a.id)} />
      ))}

      {cover &&
        L.areas.map((a) => (
          <g key={`f${a.id}`}>
            <rect x={a.x} y={a.y} width={a.w} height={a.h} rx={a.r} fill={u('foil')} stroke="rgba(0,0,0,0.35)" strokeWidth="1.5" />
            <rect x={a.x} y={a.y} width={a.w} height={a.h} rx={a.r} fill={`url(#${p}-sheen)`} />
            {a.w >= 100 && (
              <text x={a.x + a.w / 2} y={a.y + a.h / 2 + 6} textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontWeight="900" fontSize="16" fill={th.coating.labelColor} letterSpacing="2">
                {th.coating.label}
              </text>
            )}
          </g>
        ))}

      <Legend def={def} p={p} u={u} />

      <text x="300" y="884" textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontSize="12" fill={th.text} opacity="0.6" letterSpacing="1">
        {ticketNo ? `TICKET ${ticketNo.slice(0, 8).toUpperCase()} · ` : ''}VIRTUAL CREDITS ONLY · NO CASH VALUE
      </text>
    </svg>
  );
});

function AreaArt({ a, def, outcome, p, u, on, win }: { a: Area; def: TicketDef; outcome?: Outcome; p: string; u: (n: string) => string; on: boolean; win: boolean }) {
  const th = themeOf(def.theme);
  const cx = a.x + a.w / 2;
  const cy = a.y + a.h / 2;
  const base =
    a.r * 2 >= a.w ? (
      <circle cx={cx} cy={cy} r={a.w / 2} fill={u('cell')} stroke={th.cellStroke} strokeWidth="3" />
    ) : (
      <rect x={a.x} y={a.y} width={a.w} height={a.h} rx={a.r} fill={u('cell')} stroke={th.cellStroke} strokeWidth="3" />
    );
  let content: React.ReactNode = null;
  if (outcome) {
    if (outcome.kind === 'numbers') {
      if (a.id.startsWith('w')) {
        const n = outcome.win[Number(a.id.slice(1))];
        content = (
          <text x={cx} y={cy + 17} textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontWeight="900" fontSize="50" fill="#fff" stroke={th.accent} strokeWidth="1.5" filter={`url(#${p}-neon)`}>
            {n}
          </text>
        );
      } else {
        const s = outcome.spots[Number(a.id)];
        content = (
          <g>
            {s.mult ? (
              <g transform={`translate(${cx - 32} ${a.y + 10}) scale(0.64)`}>
                <MultSymbol u={u} mult={s.mult} p={p} />
              </g>
            ) : (
              <text x={cx} y={a.y + 66} textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontWeight="900" fontSize="46" fill={th.accent2} filter={`url(#${p}-neon)`}>
                {s.n}
              </text>
            )}
            <text x={cx} y={a.y + a.h - 16} textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontWeight="800" fontSize="19" fill="#fff">
              {amt(def, s.x)}
            </text>
          </g>
        );
      }
    } else if (a.id === 'b') {
      if (outcome.kind === 'match3bonus') {
        const won = outcome.bonus.x > 0;
        content = (
          <g>
            <Sym id={outcome.bonus.sym} u={u} p={p} x={a.x + 14} y={a.y + 8} size={68} />
            <text x={a.x + 96} y={cy + 9} fontFamily="Inter, system-ui, sans-serif" fontWeight="900" fontSize={won ? 28 : 20} fill={won ? '#7a0010' : '#6b5a3a'}>
              {won ? `${amt(def, outcome.bonus.x)} RC` : 'NO BONUS'}
            </text>
          </g>
        );
      } else if (outcome.kind === 'treasure') {
        const k = outcome.key > 1;
        content = (
          <g>
            <Sym id={k ? 'key' : outcome.keyBlank ?? 'lock'} u={u} p={p} x={a.x + 14} y={a.y + 8} size={68} />
            <text x={a.x + 100} y={cy + 11} fontFamily="Inter, system-ui, sans-serif" fontWeight="900" fontSize={k ? 34 : 20} fill={k ? '#7a4d00' : '#5a4a2a'}>
              {k ? `${outcome.key}× KEY` : 'NO KEY'}
            </text>
          </g>
        );
      }
    } else {
      const id = (outcome as { cells: string[] }).cells[Number(a.id)];
      const size = Math.min(a.w, a.h) * 0.74;
      content = <Sym id={id} u={u} p={p} x={cx - size / 2} y={cy - size / 2} size={size} />;
    }
  }
  return (
    <g className={`sx-area${on ? ' on' : ''}${win ? ' win' : ''}`} data-area={a.id}>
      {base}
      <g className="sx-sym">{content}</g>
      {win &&
        (a.r * 2 >= a.w ? (
          <circle className="sx-glow" cx={cx} cy={cy} r={a.w / 2 + 3} fill="none" stroke={th.accent2} strokeWidth="6" filter={`url(#${p}-neon)`} />
        ) : (
          <rect className="sx-glow" x={a.x - 3} y={a.y - 3} width={a.w + 6} height={a.h + 6} rx={a.r + 3} fill="none" stroke={th.accent2} strokeWidth="6" filter={`url(#${p}-neon)`} />
        ))}
    </g>
  );
}

function Legend({ def, p, u }: { def: TicketDef; p: string; u: (n: string) => string }) {
  const L = layoutFor(def).legend;
  const th = themeOf(def.theme);
  const items: { sym?: string; label: string; sub?: string }[] = [];
  if (def.kind === 'match3' || def.kind === 'match3bonus') for (const s of [...def.symbols].reverse()) items.push({ sym: s.id, label: amt(def, s.x ?? 0) });
  if (def.kind === 'treasure') {
    for (const k of ['5', '4', '3']) items.push({ sym: 'chest', label: `${k}× ${amt(def, def.chestPays[k])}` });
    for (const g of [...def.gems].reverse()) items.push({ sym: g.id, label: `3× ${amt(def, g.x ?? 0)}` });
  }
  if (def.kind === 'numbers') {
    return (
      <g>
        <rect x={L.x} y={L.y} width={L.w} height={L.h} rx="12" fill="rgba(0,0,0,0.35)" stroke={th.accent} strokeOpacity="0.6" strokeWidth="1.5" />
        <text x="300" y={L.y + 24} textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontWeight="800" fontSize="15" fill="#fff">
          Match either winning number: win the prize below it
        </text>
        <text x="300" y={L.y + 45} textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontWeight="800" fontSize="15" fill={th.accent2}>
          2X / 5X symbol: win that prize × 2 or × 5
        </text>
      </g>
    );
  }
  const w = L.w / items.length;
  return (
    <g>
      <rect x={L.x} y={L.y} width={L.w} height={L.h} rx="12" fill="rgba(0,0,0,0.38)" stroke={u('gold')} strokeOpacity="0.7" strokeWidth="1.5" />
      {items.map((it, i) => {
        const x = L.x + i * w;
        const s = Math.min(34, w * 0.5);
        return (
          <g key={`${it.sym}${i}`}>
            {it.sym && <Sym id={it.sym} u={u} p={p} x={x + (w - s) / 2} y={L.y + 4} size={s} />}
            {it.sub && (
              <text x={x + w / 2 + s / 2 + 1} y={L.y + 16} textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontWeight="900" fontSize="11" fill="#fff">
                {it.sub}
              </text>
            )}
            <text x={x + w / 2} y={L.y + L.h - 8} textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontWeight="800" fontSize={items.length > 7 ? 12 : 13.5} fill={th.text}>
              {it.label}
            </text>
          </g>
        );
      })}
    </g>
  );
}
