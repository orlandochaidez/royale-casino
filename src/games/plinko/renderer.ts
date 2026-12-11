/**
 * Canvas 2D renderer for Royale Plinko. No game logic and no imports from the hub.
 * Each ball follows its precomputed path (path.ts) exactly; the renderer only decides how it looks.
 *
 * Performance: pegs and background are drawn once into an offscreen layer (redrawn on resize / rows change);
 * glows are pre-rendered sprites (no per-frame shadowBlur); the loop runs only while something moves.
 * devicePixelRatio aware (capped), lighter effects in `lite` mode, no trails/particles/scaling with reduced motion.
 */
import { buildPath, positionAt, pegs, bucketX, bucketTop, extent, BALL_R, PEG_R, BUCKET_H, DROP_H, type BallPath } from './path';
import { formatMultiplier } from './tables';

export const BALL_COLORS = ['#00FF66', '#FF1493', '#3DF2FF', '#B66DFF', '#FFE45C', '#FF7A3D', '#FFFFFF'];
const GREEN = '#00FF66';
const PINK = '#FF1493';
const CYAN = '#3DF2FF';

export interface BallSpec {
  id: string;
  bits: string;
  color: string;
  multiplierBp: number;
  /** text floated over the bucket on landing ("+1.2M" or "0.5×") */
  label: string;
  hopMs: number;
}
interface Ball extends BallSpec {
  path: BallPath;
  t0: number;
  hopsDone: number;
  landed: boolean;
  trail: { x: number; y: number }[];
}
interface Floater {
  x: number;
  y: number;
  text: string;
  color: string;
  t0: number;
  big: boolean;
}
interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  t0: number;
  life: number;
}

export interface RendererOptions {
  reducedMotion: boolean;
  lite: boolean;
  onPeg?: (row: number, rows: number) => void;
  onLand?: (id: string) => void;
}

function sprite(radius: number, color: string, core: string | null, glow = 2.6): HTMLCanvasElement {
  const R = Math.ceil(radius * glow);
  const c = document.createElement('canvas');
  c.width = c.height = R * 2;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(R, R, 0, R, R, R);
  grad.addColorStop(0, hexA(color, 0.55));
  grad.addColorStop(radius / R, hexA(color, 0.28));
  grad.addColorStop(1, hexA(color, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, R * 2, R * 2);
  if (core) {
    const cg = g.createRadialGradient(R - radius * 0.3, R - radius * 0.3, radius * 0.1, R, R, radius);
    cg.addColorStop(0, '#ffffff');
    cg.addColorStop(0.45, core);
    cg.addColorStop(1, shade(core, -0.25));
    g.fillStyle = cg;
    g.beginPath();
    g.arc(R, R, radius, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}
function hexA(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function shade(hex: string, f: number) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v + (f < 0 ? v * f : (255 - v) * f))));
  return `rgb(${ch((n >> 16) & 255)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}
function mix(a: string, b: string, t: number) {
  const x = parseInt(a.slice(1), 16), y = parseInt(b.slice(1), 16);
  const c = (s: number) => Math.round(((x >> s) & 255) + (((y >> s) & 255) - ((x >> s) & 255)) * t);
  return '#' + ((1 << 24) | (c(16) << 16) | (c(8) << 8) | c(0)).toString(16).slice(1);
}
/** Bucket colour from the centre (purple) through cyan, neon green and amber to hot pink at the edges. */
const STOPS: [number, string][] = [
  [0, '#7B5CFF'],
  [0.3, '#3DF2FF'],
  [0.55, '#00FF66'],
  [0.8, '#FFB13D'],
  [1, '#FF1493'],
];
export function bucketColor(b: number, rows: number) {
  const t = Math.abs(b - rows / 2) / (rows / 2);
  for (let i = 1; i < STOPS.length; i++)
    if (t <= STOPS[i][0]) return mix(STOPS[i - 1][1], STOPS[i][1], (t - STOPS[i - 1][0]) / (STOPS[i][0] - STOPS[i - 1][0]));
  return STOPS[STOPS.length - 1][1];
}

export class PlinkoRenderer {
  private ctx: CanvasRenderingContext2D;
  private layer: HTMLCanvasElement | null = null;
  private rows = 12;
  private mult: readonly number[] = [];
  private balls: Ball[] = [];
  private flashes = new Map<string, number>();
  private pulses = new Map<number, { t0: number; color: string }>();
  private floaters: Floater[] = [];
  private parts: Particle[] = [];
  private raf = 0;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private scale = 1;
  private ox = 0;
  private oy = 0;
  private ro: ResizeObserver | null = null;
  private sprites = new Map<string, HTMLCanvasElement>();
  private dead = false;
  constructor(
    private canvas: HTMLCanvasElement,
    private o: RendererOptions,
  ) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(canvas);
    }
    this.resize();
  }
  setOptions(o: Partial<RendererOptions>) {
    Object.assign(this.o, o);
    this.layer = null;
    this.kick();
  }
  setBoard(rows: number, multipliersBp: readonly number[]) {
    if (rows !== this.rows || multipliersBp !== this.mult) {
      this.rows = rows;
      this.mult = multipliersBp;
      this.layer = null;
      this.pulses.clear();
      this.flashes.clear();
      this.resize();
    }
  }
  get inFlight() {
    return this.balls.filter((b) => !b.landed).length;
  }
  addBall(spec: BallSpec) {
    const path = buildPath(spec.bits, { hopMs: spec.hopMs, seed: spec.id });
    this.balls.push({ ...spec, path, t0: performance.now(), hopsDone: 0, landed: false, trail: [] });
    this.kick();
  }
  /** Board geometry in CSS pixels (tests and layout checks). */
  metrics() {
    return { scale: this.scale, ox: this.ox, oy: this.oy, w: this.w, h: this.h, dpr: this.dpr, rows: this.rows };
  }
  /** Pixel position of a board point. */
  toPx(x: number, y: number) {
    return { x: this.ox + x * this.scale, y: this.oy + y * this.scale };
  }
  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    this.balls = [];
  }

  private resize() {
    const r = this.canvas.getBoundingClientRect();
    const cap = this.o.lite ? 1.5 : 2.5;
    this.dpr = Math.max(1, Math.min(cap, globalThis.devicePixelRatio || 1));
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    const e = extent(this.rows);
    const pad = Math.min(16, this.w * 0.03);
    this.scale = Math.min((this.w - pad * 2) / (e.maxX - e.minX), (this.h - pad * 2) / (e.maxY - e.minY));
    this.ox = this.w / 2;
    // centre vertically within the free space
    const boardH = (e.maxY - e.minY) * this.scale;
    this.oy = (this.h - boardH) / 2 - e.minY * this.scale;
    this.layer = null;
    this.sprites.clear();
    this.draw(performance.now());
  }

  private spr(key: string, make: () => HTMLCanvasElement) {
    let s = this.sprites.get(key);
    if (!s) {
      s = make();
      this.sprites.set(key, s);
    }
    return s;
  }

  private buildLayer() {
    const L = document.createElement('canvas');
    L.width = this.canvas.width;
    L.height = this.canvas.height;
    const g = L.getContext('2d')!;
    g.scale(this.dpr, this.dpr);
    // background: deep navy with a soft purple glow behind the board and a faint green one at the bottom
    g.fillStyle = '#0B1220';
    g.fillRect(0, 0, this.w, this.h);
    const top = this.toPx(0, 0);
    const rg = g.createRadialGradient(top.x, top.y + this.h * 0.25, 10, top.x, top.y + this.h * 0.25, Math.max(this.w, this.h) * 0.7);
    rg.addColorStop(0, 'rgba(123,92,255,0.16)');
    rg.addColorStop(1, 'rgba(123,92,255,0)');
    g.fillStyle = rg;
    g.fillRect(0, 0, this.w, this.h);
    const bg2 = g.createLinearGradient(0, this.h * 0.6, 0, this.h);
    bg2.addColorStop(0, 'rgba(0,255,102,0)');
    bg2.addColorStop(1, 'rgba(0,255,102,0.05)');
    g.fillStyle = bg2;
    g.fillRect(0, 0, this.w, this.h);
    // release notch
    const rel = this.toPx(0, -DROP_H);
    g.strokeStyle = hexA(GREEN, 0.5);
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(rel.x - this.scale * 0.45, rel.y - this.scale * 0.3);
    g.lineTo(rel.x, rel.y - this.scale * 0.05);
    g.lineTo(rel.x + this.scale * 0.45, rel.y - this.scale * 0.3);
    g.stroke();
    // pegs: white, glowing
    const pr = Math.max(1.6, PEG_R * this.scale);
    const glow = sprite(pr * this.dpr, '#CFE8FF', null, this.o.lite ? 2.6 : 3.4);
    const gs = glow.width / this.dpr;
    for (const row of pegs(this.rows))
      for (const p of row) {
        const q = this.toPx(p.x, p.y);
        g.drawImage(glow, q.x - gs / 2, q.y - gs / 2, gs, gs);
        g.fillStyle = '#FFFFFF';
        g.beginPath();
        g.arc(q.x, q.y, pr, 0, Math.PI * 2);
        g.fill();
      }
    this.layer = L;
  }

  private kick() {
    if (this.dead || this.raf) return;
    this.raf = requestAnimationFrame((t) => this.tick(t));
  }
  private tick(now: number) {
    this.raf = 0;
    if (this.dead) return;
    this.step(performance.now());
    this.draw(performance.now());
    if (this.busy(performance.now())) this.kick();
    void now;
  }
  private busy(now: number) {
    return (
      this.balls.length > 0 ||
      this.floaters.length > 0 ||
      this.parts.length > 0 ||
      [...this.flashes.values()].some((t) => now - t < 300) ||
      [...this.pulses.values()].some((p) => now - p.t0 < 700)
    );
  }

  private step(now: number) {
    const trailLen = this.o.reducedMotion ? 0 : this.o.lite ? 4 : 9;
    for (const b of this.balls) {
      const t = now - b.t0;
      const pos = positionAt(b.path, t);
      // fire every peg hit passed since the last frame (several when the tab was in the background)
      const reached = pos.done ? b.path.hops.length : pos.hop;
      while (b.hopsDone < reached) {
        const h = b.path.hops[b.hopsDone];
        if (h.hitRow >= 0) {
          this.flashes.set(`${h.hitRow}:${h.hitPeg}`, now);
          this.o.onPeg?.(h.hitRow, this.rows);
        }
        b.hopsDone++;
      }
      if (trailLen) {
        b.trail.push({ x: pos.x, y: pos.y });
        if (b.trail.length > trailLen) b.trail.shift();
      }
      if (pos.done && !b.landed) {
        b.landed = true;
        this.land(b, now);
      }
    }
    // a landed ball stays a moment in its bucket, then goes
    this.balls = this.balls.filter((b) => !b.landed || now - b.t0 - b.path.total < 220);
    this.floaters = this.floaters.filter((f) => now - f.t0 < (f.big ? 1600 : 1100));
    const dt = 1 / 60;
    for (const p of this.parts) {
      p.vy += 900 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    this.parts = this.parts.filter((p) => now - p.t0 < p.life);
  }

  private land(b: Ball, now: number) {
    const k = b.path.bucket;
    const color = bucketColor(k, this.rows);
    this.pulses.set(k, { t0: now, color });
    const top = this.toPx(bucketX(this.rows, k), bucketTop(this.rows));
    const big = b.multiplierBp >= 100_000;
    this.floaters.push({ x: top.x, y: top.y - 6, text: b.label, color: b.multiplierBp >= 10_000 ? (big ? PINK : GREEN) : '#B8C4E0', t0: now, big });
    if (big && !this.o.reducedMotion) {
      const n = this.o.lite ? 10 : 26;
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
        const sp = 220 + Math.random() * 260;
        this.parts.push({ x: top.x, y: top.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, color: i % 3 ? PINK : i % 2 ? GREEN : CYAN, t0: now, life: 700 + Math.random() * 400 });
      }
    }
    this.o.onLand?.(b.id);
  }

  private draw(now: number) {
    if (this.dead) return;
    const g = this.ctx;
    if (!this.layer) this.buildLayer();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.layer!, 0, 0);
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // peg flashes
    const pr = Math.max(1.6, PEG_R * this.scale);
    const flash = this.spr('flash', () => sprite(pr * 2.2 * this.dpr, CYAN, null, 3));
    const fs = flash.width / this.dpr;
    const P = pegs(this.rows);
    for (const [key, t] of this.flashes) {
      const a = 1 - (now - t) / 300;
      if (a <= 0) {
        this.flashes.delete(key);
        continue;
      }
      const [r, j] = key.split(':').map(Number);
      const p = P[r]?.[j];
      if (!p) continue;
      const q = this.toPx(p.x, p.y);
      g.globalAlpha = a;
      g.drawImage(flash, q.x - fs / 2, q.y - fs / 2, fs, fs);
      g.fillStyle = '#FFFFFF';
      g.beginPath();
      g.arc(q.x, q.y, pr * (1 + 0.5 * a), 0, Math.PI * 2);
      g.fill();
      g.globalAlpha = 1;
    }
    this.drawBuckets(g, now);
    // balls with trails
    const br = BALL_R * this.scale;
    for (const b of this.balls) {
      const sp = this.spr('ball:' + b.color, () => sprite(br * this.dpr, b.color, b.color, this.o.lite ? 2 : 2.6));
      const ss = sp.width / this.dpr;
      b.trail.forEach((t, i) => {
        const q = this.toPx(t.x, t.y);
        const f = (i + 1) / (b.trail.length + 1);
        g.globalAlpha = f * 0.35;
        g.fillStyle = b.color;
        g.beginPath();
        g.arc(q.x, q.y, br * (0.35 + 0.55 * f), 0, Math.PI * 2);
        g.fill();
      });
      g.globalAlpha = b.landed ? Math.max(0, 1 - (now - b.t0 - b.path.total) / 220) : 1;
      const pos = positionAt(b.path, now - b.t0);
      const q = this.toPx(pos.x, pos.y);
      g.drawImage(sp, q.x - ss / 2, q.y - ss / 2, ss, ss);
      g.globalAlpha = 1;
    }
    // particles
    for (const p of this.parts) {
      const a = 1 - (now - p.t0) / p.life;
      g.globalAlpha = Math.max(0, a);
      g.fillStyle = p.color;
      g.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
    }
    g.globalAlpha = 1;
    // floating win amounts
    for (const f of this.floaters) {
      const u = (now - f.t0) / (f.big ? 1600 : 1100);
      const rise = this.o.reducedMotion ? 0 : u * (f.big ? 60 : 40);
      g.globalAlpha = u < 0.75 ? 1 : Math.max(0, 1 - (u - 0.75) / 0.25);
      const size = Math.round(Math.max(12, Math.min(f.big ? 26 : 18, this.scale * (f.big ? 0.9 : 0.62))));
      g.font = `800 ${size}px Inter, system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'bottom';
      g.lineWidth = 4;
      g.strokeStyle = 'rgba(5,10,20,0.85)';
      g.strokeText(f.text, f.x, f.y - rise);
      g.fillStyle = f.color;
      g.fillText(f.text, f.x, f.y - rise);
    }
    g.globalAlpha = 1;
  }

  private drawBuckets(g: CanvasRenderingContext2D, now: number) {
    const n = this.rows;
    const top = bucketTop(n);
    const bw = this.scale * 0.9;
    const bh = BUCKET_H * this.scale;
    const size = Math.min(14, Math.max(8, bw * 0.34));
    for (let b = 0; b <= n; b++) {
      const c = this.toPx(bucketX(n, b), top);
      const color = bucketColor(b, n);
      const pulse = this.pulses.get(b);
      let k = 0;
      if (pulse) {
        k = 1 - (now - pulse.t0) / 700;
        if (k <= 0) {
          this.pulses.delete(b);
          k = 0;
        }
      }
      const lift = this.o.reducedMotion ? 0 : Math.sin(k * Math.PI) * bh * 0.22; // dips down and springs back
      const x = c.x - bw / 2;
      const y = c.y + lift;
      const grad = g.createLinearGradient(0, y, 0, y + bh);
      grad.addColorStop(0, shade(color, k * 0.5));
      grad.addColorStop(1, shade(color, -0.45 + k * 0.4));
      if (k > 0) {
        g.fillStyle = hexA(color, 0.35 * k);
        roundRect(g, x - 4, y - 4, bw + 8, bh + 8, 7);
        g.fill();
      }
      g.fillStyle = grad;
      roundRect(g, x, y, bw, bh, Math.min(6, bw * 0.2));
      g.fill();
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(x + 2, y + bh - 3, bw - 4, 2);
      const fit = this.mult[b] !== undefined ? fitLabel(g, this.mult[b], bw - 3, size) : { text: '', size };
      const label = fit.text;
      g.font = `800 ${fit.size}px Inter, system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = '#081018';
      g.fillText(label, c.x, y + bh / 2 + 0.5);
    }
  }
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** The truthful multiplier that fits the bucket: with ×, then without, then at a smaller font (never below 6px). */
function fitLabel(g: CanvasRenderingContext2D, bp: number, width: number, size: number) {
  const cands = [formatMultiplier(bp), formatMultiplier(bp, ''), formatMultiplier(bp, '').replace(/^0\./, '.')];
  for (let s = size; s >= 6; s -= 0.5) {
    g.font = `800 ${s}px Inter, system-ui, sans-serif`;
    for (const c of cands) if (g.measureText(c).width <= width) return { text: c, size: s };
  }
  return { text: bucketLabel(bp, width, 6), size: 6 };
}

/** Bucket label that fits: "0.75×", "1000×"; drops the × on narrow buckets, "1K" for 1000 on the narrowest. */
export function bucketLabel(bp: number, width: number, size: number) {
  const full = formatMultiplier(bp);
  const chars = width / (size * 0.62);
  if (full.length <= chars) return full;
  const bare = formatMultiplier(bp, '');
  if (bare.length <= chars) return bare;
  if (bp >= 10_000_000) return `${bp / 10_000_000}K`;
  // shorten decimals: 0.75 -> .75
  return bare.replace(/^0\./, '.');
}
