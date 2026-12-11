/**
 * Win celebrations in four levels (small, big, major, top). Brief, skippable (tap, Esc or the button), and with
 * reduced motion they become a still banner with the final amount (no particles, no count-up, no flashing).
 */
import { useEffect, useRef, useState } from 'react';
import { formatRCFull, formatRCCompact } from '@roulette/engine/rc';
import type { Theme } from '../art/themes';

export type Tier = 'small' | 'big' | 'major' | 'top';

const DUR: Record<Tier, number> = { small: 1700, big: 2800, major: 3800, top: 6500 };
const COUNT: Record<Tier, number> = { small: 500, big: 1100, major: 1800, top: 2600 };
const TITLE: Record<Tier, string> = { small: 'WINNER', big: 'BIG WIN', major: 'MAJOR PRIZE', top: 'TOP PRIZE' };

function useCount(amount: bigint, ms: number, instant: boolean) {
  const [v, setV] = useState(instant ? amount : 0n);
  useEffect(() => {
    if (instant) {
      setV(amount);
      return;
    }
    const t0 = performance.now();
    let r = 0;
    const f = () => {
      const p = Math.min(1, (performance.now() - t0) / ms);
      const e = 1 - Math.pow(1 - p, 3);
      setV((amount * BigInt(Math.round(e * 1_000_000))) / 1_000_000n);
      if (p < 1) r = requestAnimationFrame(f);
    };
    r = requestAnimationFrame(f);
    return () => cancelAnimationFrame(r);
  }, [amount, ms, instant]);
  return v;
}

/** Gold coins (and confetti for major/top) on a canvas. */
function Particles({ tier, theme }: { tier: Tier; theme: Theme }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = (c.width = c.clientWidth * dpr);
    const H = (c.height = c.clientHeight * dpr);
    const nCoins = tier === 'top' ? 90 : tier === 'major' ? 55 : 30;
    const nConf = tier === 'top' ? 140 : tier === 'major' ? 70 : 0;
    type P = { x: number; y: number; vx: number; vy: number; r: number; s: number; vr: number; coin: boolean; col: string; spin: number };
    const ps: P[] = [];
    for (let i = 0; i < nCoins; i++)
      ps.push({ x: W / 2 + (Math.random() - 0.5) * W * 0.3, y: H * 0.55, vx: (Math.random() - 0.5) * 16 * dpr, vy: (-Math.random() * 18 - 8) * dpr, r: 0, s: (7 + Math.random() * 7) * dpr, vr: 0, coin: true, col: '#ffd34d', spin: Math.random() * 6 });
    for (let i = 0; i < nConf; i++)
      ps.push({ x: Math.random() * W, y: -Math.random() * H * 0.5, vx: (Math.random() - 0.5) * 3 * dpr, vy: (2 + Math.random() * 3) * dpr, r: Math.random() * 6, s: (4 + Math.random() * 4) * dpr, vr: (Math.random() - 0.5) * 0.3, coin: false, col: theme.confetti[i % theme.confetti.length], spin: 0 });
    let raf = 0;
    const t0 = performance.now();
    const f = () => {
      ctx.clearRect(0, 0, W, H);
      for (const p of ps) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += (p.coin ? 0.7 : 0.05) * dpr;
        p.r += p.vr;
        p.spin += 0.25;
        ctx.save();
        ctx.translate(p.x, p.y);
        if (p.coin) {
          const sx = Math.abs(Math.cos(p.spin));
          ctx.scale(Math.max(0.15, sx), 1);
          const g = ctx.createRadialGradient(-p.s * 0.3, -p.s * 0.3, 1, 0, 0, p.s);
          g.addColorStop(0, '#fff6c4');
          g.addColorStop(0.5, '#f6c445');
          g.addColorStop(1, '#9a6a08');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, p.s, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#7a4d00';
          ctx.lineWidth = 1.2 * dpr;
          ctx.stroke();
        } else {
          ctx.rotate(p.r);
          ctx.fillStyle = p.col;
          ctx.fillRect(-p.s, -p.s * 0.4, p.s * 2, p.s * 0.8);
        }
        ctx.restore();
      }
      if (performance.now() - t0 < 6000) raf = requestAnimationFrame(f);
    };
    raf = requestAnimationFrame(f);
    return () => cancelAnimationFrame(raf);
  }, [tier, theme]);
  return <canvas ref={ref} className="sx-cel-canvas" aria-hidden />;
}

export function Celebration({ tier, amount, theme, themeName, reducedMotion, onDone }: { tier: Tier; amount: bigint; theme: Theme; themeName: string; reducedMotion: boolean; onDone: () => void }) {
  const v = useCount(amount, COUNT[tier], reducedMotion);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const t = window.setTimeout(() => done.current(), reducedMotion ? Math.min(2200, DUR[tier]) : DUR[tier]);
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') done.current();
    };
    window.addEventListener('keydown', k);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', k);
    };
  }, [tier, reducedMotion]);
  const style = { '--sx-a': theme.accent, '--sx-b': theme.accent2 } as React.CSSProperties;
  return (
    <div className={`sx-cel sx-cel-${tier} sx-theme-${themeName}${reducedMotion ? ' still' : ''}`} style={style} onClick={() => onDone()} role="status" aria-live="assertive" data-testid="celebration" data-tier={tier}>
      {(tier === 'major' || tier === 'top') && <div className="sx-cel-art" style={{ backgroundImage: `url("${theme.image}")` }} aria-hidden />}
      {!reducedMotion && tier !== 'small' && <Particles tier={tier} theme={theme} />}
      {tier !== 'small' && <div className="sx-cel-rays" aria-hidden />}
      <div className="sx-cel-box">
        <p className="sx-cel-title">{TITLE[tier]}</p>
        <p className="sx-cel-amt">
          +{formatRCCompact(v)} <span>RC</span>
        </p>
        {tier !== 'small' && <p className="sx-cel-full">{formatRCFull(amount)} RC</p>}
        <button type="button" className="sx-btn sx-btn-ghost sx-cel-skip" onClick={(e) => (e.stopPropagation(), onDone())} data-testid="celebration-skip">
          {tier === 'top' ? 'Collect' : 'Skip'}
        </button>
      </div>
    </div>
  );
}
