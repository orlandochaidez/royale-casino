/**
 * The scratch-off foil: a high-DPI canvas over the ticket art. Pointer events (mouse, pen, one finger), coalesced
 * points for smooth strokes, touch-action:none so the page never scrolls while scratching. The scratch is recorded in
 * a coarse mask (engine/mask) that is saved with the ticket, so a reload redraws the same scratches. An area whose
 * foil is mostly gone snaps fully open. Purely visual: the outcome underneath was fixed at purchase.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import { layoutFor, TW, type Area } from '../engine/layout';
import { brush, CELL, coverage, decodeMask, encodeMask, fillArea, getBit, MH, MW, REVEAL_AT } from '../engine/mask';
import type { TicketDef } from '../engine/types';
import { themeOf, type Coating } from '../art/themes';
import type { ScratchSound } from './sound';

export interface ScratchHandle {
  revealAll(): Promise<void>;
  revealNext(): void;
}
interface Props {
  def: TicketDef;
  ticketId: string;
  initialMask?: string;
  initialRevealed: string[];
  reducedMotion: boolean;
  disabled?: boolean;
  sound: ScratchSound;
  /** Newly revealed areas (may be empty) and the current mask. */
  onProgress: (areas: string[], mask: string) => void;
}

/** Brush radius in ticket units (600 wide): about a fingertip on a phone. */
const R = 23;
const MAX_FLAKES = 180;

interface Flake {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  rot: number;
  vr: number;
  s: number;
}

let noiseTile: HTMLCanvasElement | null = null;
function noise(): HTMLCanvasElement {
  if (noiseTile) return noiseTile;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d')!;
  const img = x.createImageData(128, 128);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() * 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = Math.random() < 0.5 ? 26 : 10;
  }
  x.putImageData(img, 0, 0);
  noiseTile = c;
  return c;
}

function shapePath(ctx: CanvasRenderingContext2D, a: Area, k: number) {
  ctx.beginPath();
  if (a.r * 2 >= a.w) ctx.arc((a.x + a.w / 2) * k, (a.y + a.h / 2) * k, (a.w / 2) * k, 0, Math.PI * 2);
  else if (typeof ctx.roundRect === 'function') ctx.roundRect(a.x * k, a.y * k, a.w * k, a.h * k, a.r * k);
  else {
    const x = a.x * k, y = a.y * k, w = a.w * k, h = a.h * k, r = a.r * k;
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}

function drawPattern(ctx: CanvasRenderingContext2D, a: Area, k: number, c: Coating) {
  ctx.fillStyle = c.patternColor;
  ctx.strokeStyle = c.patternColor;
  const step = 26;
  for (let y = a.y + 10; y < a.y + a.h; y += step)
    for (let x = a.x + 10 + ((Math.round((y - a.y) / step) % 2) * step) / 2; x < a.x + a.w; x += step) {
      const px = x * k;
      const py = y * k;
      const s = 4.2 * k;
      ctx.beginPath();
      if (c.pattern === 'diamond') {
        ctx.moveTo(px, py - s);
        ctx.lineTo(px + s * 0.7, py);
        ctx.lineTo(px, py + s);
        ctx.lineTo(px - s * 0.7, py);
        ctx.fill();
      } else if (c.pattern === 'coin') {
        ctx.lineWidth = 1.2 * k;
        ctx.arc(px, py, s * 0.8, 0, Math.PI * 2);
        ctx.stroke();
      } else if (c.pattern === 'snow') {
        ctx.lineWidth = 1.3 * k;
        for (let i = 0; i < 3; i++) {
          const an = (i * Math.PI) / 3;
          ctx.moveTo(px - Math.cos(an) * s, py - Math.sin(an) * s);
          ctx.lineTo(px + Math.cos(an) * s, py + Math.sin(an) * s);
        }
        ctx.stroke();
      } else {
        for (let i = 0; i < 10; i++) {
          const an = (i * Math.PI) / 5 - Math.PI / 2;
          const rr = i % 2 ? s * 0.42 : s;
          ctx.lineTo(px + Math.cos(an) * rr, py + Math.sin(an) * rr);
        }
        ctx.fill();
      }
    }
}

/** Paint the metallic coating over one area. */
function paintFoil(ctx: CanvasRenderingContext2D, a: Area, k: number, c: Coating) {
  ctx.save();
  shapePath(ctx, a, k);
  ctx.clip();
  const g = ctx.createLinearGradient(a.x * k, a.y * k, (a.x + a.w) * k, (a.y + a.h) * k);
  c.stops.forEach((s, i) => g.addColorStop(i / (c.stops.length - 1), s));
  ctx.fillStyle = g;
  ctx.fillRect(a.x * k, a.y * k, a.w * k, a.h * k);
  // brushed-metal noise
  const pat = ctx.createPattern(noise(), 'repeat');
  if (pat) {
    ctx.fillStyle = pat;
    ctx.fillRect(a.x * k, a.y * k, a.w * k, a.h * k);
  }
  // diagonal light sheen
  const sh = ctx.createLinearGradient(a.x * k, a.y * k, (a.x + a.w) * k, (a.y + a.h * 0.6) * k);
  sh.addColorStop(0, 'rgba(255,255,255,0)');
  sh.addColorStop(0.42, 'rgba(255,255,255,0)');
  sh.addColorStop(0.5, 'rgba(255,255,255,0.55)');
  sh.addColorStop(0.58, 'rgba(255,255,255,0)');
  sh.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sh;
  ctx.fillRect(a.x * k, a.y * k, a.w * k, a.h * k);
  drawPattern(ctx, a, k, c);
  if (a.w >= 100) {
    ctx.font = `900 ${Math.round((a.h >= 100 ? 17 : 15) * k)}px Inter, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillText(c.label, (a.x + a.w / 2) * k, (a.y + a.h / 2 + 1.2) * k);
    ctx.fillStyle = c.labelColor;
    ctx.fillText(c.label, (a.x + a.w / 2) * k, (a.y + a.h / 2) * k);
  }
  ctx.restore();
  // bevel
  ctx.save();
  shapePath(ctx, a, k);
  ctx.lineWidth = 2.2 * k;
  ctx.strokeStyle = 'rgba(0,0,0,0.38)';
  ctx.stroke();
  ctx.translate(-0.8 * k, -0.8 * k);
  shapePath(ctx, a, k);
  ctx.lineWidth = 1.2 * k;
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.stroke();
  ctx.restore();
}

export const ScratchLayer = forwardRef<ScratchHandle, Props>(function ScratchLayer({ def, ticketId, initialMask, initialRevealed, reducedMotion, disabled, sound, onProgress }, ref) {
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const fx = useRef<HTMLCanvasElement>(null);
  const mask = useRef<Uint8Array>(decodeMask(initialMask));
  const revealed = useRef<Set<string>>(new Set(initialRevealed));
  const k = useRef(1); // device px per ticket unit
  const dpr = useRef(1);
  const flakes = useRef<Flake[]>([]);
  const raf = useRef(0);
  const saveT = useRef(0);
  const last = useRef<{ x: number; y: number; t: number } | null>(null);
  const props = useRef({ reducedMotion, disabled, onProgress, sound });
  props.current = { reducedMotion, disabled, onProgress, sound };
  const L = layoutFor(def);
  const th = themeOf(def.theme);

  // a new ticket in the same view
  useEffect(() => {
    mask.current = decodeMask(initialMask);
    revealed.current = new Set(initialRevealed);
    redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticketId]);

  const redraw = useCallback(() => {
    const c = cv.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, c.width, c.height);
    const kk = k.current;
    for (const a of L.areas) if (!revealed.current.has(a.id)) paintFoil(ctx, a, kk, th.coating);
    // re-apply the saved scratches
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000';
    ctx.beginPath();
    for (let cy = 0; cy < MH; cy++)
      for (let cx = 0; cx < MW; cx++)
        if (getBit(mask.current, cx, cy)) {
          const x = (cx * CELL + CELL / 2) * kk;
          const y = (cy * CELL + CELL / 2) * kk;
          ctx.moveTo(x + CELL * 0.85 * kk, y);
          ctx.arc(x, y, CELL * 0.85 * kk, 0, Math.PI * 2);
        }
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }, [L, th]);

  // size to the element, high-DPI
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const fit = () => {
      const w = el.clientWidth;
      if (!w) return;
      dpr.current = Math.min(3, window.devicePixelRatio || 1);
      const px = Math.round(w * dpr.current);
      const ph = Math.round(((w * 900) / TW) * dpr.current);
      k.current = px / TW;
      for (const c of [cv.current, fx.current]) {
        if (!c) continue;
        if (c.width !== px || c.height !== ph) {
          c.width = px;
          c.height = ph;
        }
      }
      redraw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [redraw]);

  const persist = useCallback((areas: string[], now = false) => {
    window.clearTimeout(saveT.current);
    const send = () => props.current.onProgress(areas, encodeMask(mask.current));
    if (now || areas.length) send();
    else saveT.current = window.setTimeout(send, 350);
  }, []);

  const openArea = useCallback(
    (a: Area) => {
      const c = cv.current;
      const ctx = c?.getContext('2d');
      if (ctx) {
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        shapePath(ctx, a, k.current);
        ctx.lineWidth = 6 * k.current;
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      fillArea(mask.current, a);
      revealed.current.add(a.id);
      props.current.sound.reveal();
    },
    [],
  );

  // flakes
  const tick = useCallback(() => {
    const c = fx.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    const kk = k.current;
    const live: Flake[] = [];
    for (const f of flakes.current) {
      f.vy += 0.55;
      f.x += f.vx;
      f.y += f.vy;
      f.rot += f.vr;
      f.life -= 1;
      if (f.life <= 0 || f.y > 920) continue;
      live.push(f);
      ctx.save();
      ctx.translate(f.x * kk, f.y * kk);
      ctx.rotate(f.rot);
      ctx.globalAlpha = Math.min(1, f.life / 14);
      ctx.fillStyle = th.coating.flake;
      ctx.fillRect(-f.s * kk, -f.s * 0.5 * kk, f.s * 2 * kk, f.s * kk);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.fillRect(-f.s * kk, -f.s * 0.5 * kk, f.s * kk, f.s * 0.35 * kk);
      ctx.restore();
    }
    flakes.current = live;
    raf.current = live.length ? requestAnimationFrame(tick) : 0;
  }, [th]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const spawn = (x: number, y: number, n: number) => {
    if (props.current.reducedMotion) return;
    for (let i = 0; i < n && flakes.current.length < MAX_FLAKES; i++)
      flakes.current.push({ x: x + (Math.random() - 0.5) * R, y: y + (Math.random() - 0.5) * R, vx: (Math.random() - 0.5) * 5, vy: -Math.random() * 4 - 1, life: 22 + Math.random() * 18, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.5, s: 1.6 + Math.random() * 2.4 });
    if (!raf.current) raf.current = requestAnimationFrame(tick);
  };

  /** One stroke segment in ticket units. */
  const stroke = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const c = cv.current;
    const ctx = c?.getContext('2d');
    if (!ctx) return [];
    const kk = k.current;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = R * 2 * kk;
    ctx.beginPath();
    ctx.moveTo(a.x * kk, a.y * kk);
    ctx.lineTo(b.x * kk + 0.01, b.y * kk);
    ctx.stroke();
    // rough, scratched edge
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.min(6, 1 + Math.floor(d / 8));
    for (let i = 0; i < n; i++) {
      const t = Math.random();
      const an = Math.random() * Math.PI * 2;
      const rr = R * (0.9 + Math.random() * 0.35);
      ctx.beginPath();
      ctx.arc((a.x + (b.x - a.x) * t + Math.cos(an) * rr) * kk, (a.y + (b.y - a.y) * t + Math.sin(an) * rr) * kk, (2 + Math.random() * 3) * kk, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    const changed = brush(mask.current, a.x, a.y, b.x, b.y, R);
    if (changed) spawn(b.x, b.y, Math.min(6, 1 + Math.floor(d / 10)));
    const opened: string[] = [];
    if (changed)
      for (const ar of L.areas) {
        if (revealed.current.has(ar.id)) continue;
        if (Math.max(a.x, b.x) + R < ar.x || Math.min(a.x, b.x) - R > ar.x + ar.w || Math.max(a.y, b.y) + R < ar.y || Math.min(a.y, b.y) - R > ar.y + ar.h) continue;
        if (coverage(mask.current, ar) >= REVEAL_AT) {
          openArea(ar);
          opened.push(ar.id);
        }
      }
    return opened;
  };

  const toTicket = (e: { clientX: number; clientY: number }) => {
    const r = cv.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * TW, y: ((e.clientY - r.top) / r.width) * TW };
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (props.current.disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try {
      cv.current!.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    props.current.sound.unlock();
    const p = toTicket(e);
    last.current = { ...p, t: performance.now() };
    const opened = stroke(p, p);
    persist(opened);
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!last.current || props.current.disabled) return;
    e.preventDefault();
    const evs = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [];
    const pts = evs.length ? evs : [e.nativeEvent];
    const opened: string[] = [];
    for (const pe of pts) {
      const p = toTicket(pe);
      const now = performance.now();
      const l = last.current;
      opened.push(...stroke(l, p));
      const dist = Math.hypot(p.x - l.x, p.y - l.y);
      props.current.sound.scratch(dist / Math.max(1, now - l.t), th.scratchHz);
      last.current = { ...p, t: now };
    }
    persist(opened);
  };
  const onUp = () => {
    if (!last.current) return;
    last.current = null;
    props.current.sound.scratchStop();
    persist([], true);
  };

  useImperativeHandle(
    ref,
    () => ({
      revealNext() {
        const a = L.areas.find((x) => !revealed.current.has(x.id));
        if (!a) return;
        openArea(a);
        persist([a.id], true);
      },
      async revealAll() {
        const rest = L.areas.filter((x) => !revealed.current.has(x.id));
        if (!rest.length) return;
        if (props.current.reducedMotion) {
          rest.forEach((a) => {
            fillArea(mask.current, a);
            revealed.current.add(a.id);
          });
          redraw();
          persist(
            rest.map((a) => a.id),
            true,
          );
          return;
        }
        for (const a of rest) {
          openArea(a);
          const cx = a.x + a.w / 2;
          spawn(cx, a.y + a.h / 2, 10);
          await new Promise((r) => setTimeout(r, 55));
        }
        persist(
          rest.map((a) => a.id),
          true,
        );
      },
    }),
    [L, openArea, persist, redraw],
  );

  return (
    <div ref={wrap} className="sx-foil-wrap">
      <canvas
        ref={cv}
        className={`sx-foil${disabled ? ' off' : ''}`}
        data-testid="scratch-canvas"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onLostPointerCapture={onUp}
      />
      <canvas ref={fx} className="sx-flakes" aria-hidden />
    </div>
  );
});
