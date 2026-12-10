/** Procedural textures (canvas). No image files ship with the game. */
import * as THREE from 'three';
import type { CoinLook } from '../../themes/types';
import { drawEmblem } from './emblems';

function canvas(w: number, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}
function tex(c: HTMLCanvasElement, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Coin face: metal gradient, raised rim, bead ring, embossed emblem. Returns colour + bump maps. */
export function coinFace(look: CoinLook, size = 256) {
  const c = canvas(size), b = canvas(size);
  const g = c.getContext('2d')!, h = b.getContext('2d')!;
  const R = size / 2;
  for (const [ctx, bump] of [[g, false], [h, true]] as const) {
    ctx.save();
    ctx.translate(R, R);
    // body
    const grad = ctx.createRadialGradient(-R * 0.35, -R * 0.4, R * 0.05, 0, 0, R);
    if (bump) {
      grad.addColorStop(0, '#777');
      grad.addColorStop(1, '#666');
    } else {
      grad.addColorStop(0, look.face[0]);
      grad.addColorStop(0.55, look.face[1]);
      grad.addColorStop(1, look.face[2]);
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, 7);
    ctx.fill();
    // brushed rings
    if (!bump) {
      ctx.globalAlpha = 0.08;
      ctx.strokeStyle = '#fff';
      for (let r = R * 0.1; r < R * 0.8; r += 3) {
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, 7);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    // raised rim
    ctx.lineWidth = R * 0.12;
    ctx.strokeStyle = bump ? '#fff' : look.edge;
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.92, 0, 7);
    ctx.stroke();
    ctx.lineWidth = R * 0.03;
    ctx.strokeStyle = bump ? '#333' : 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.84, 0, 7);
    ctx.stroke();
    // bead ring
    ctx.fillStyle = bump ? '#ddd' : look.edge;
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * R * 0.76, Math.sin(a) * R * 0.76, R * 0.025, 0, 7);
      ctx.fill();
    }
    // emblem (embossed): shadow + highlight on the colour map, raised on the bump map
    ctx.scale(R * 0.62, R * 0.62);
    if (bump) {
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#fff';
      drawEmblem(ctx, look.emblem);
    } else {
      ctx.save();
      ctx.translate(0.04, 0.05);
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      drawEmblem(ctx, look.emblem);
      ctx.restore();
      ctx.fillStyle = look.emblemColor;
      ctx.strokeStyle = look.emblemColor;
      drawEmblem(ctx, look.emblem);
    }
    ctx.restore();
  }
  return { map: tex(c), bump: tex(b, false) };
}

/** Reeded coin edge. */
export function coinEdge(look: CoinLook) {
  const c = canvas(256, 16);
  const g = c.getContext('2d')!;
  g.fillStyle = look.face[1];
  g.fillRect(0, 0, 256, 16);
  for (let x = 0; x < 256; x += 4) {
    g.fillStyle = look.face[2];
    g.fillRect(x, 0, 2, 16);
    g.fillStyle = look.face[0];
    g.fillRect(x + 2, 0, 1, 16);
  }
  const t = tex(c);
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

/** Playfield felt / metal plate with a soft pattern and a lane line. */
export function floorTexture(a: string, b: string, line: string) {
  const c = canvas(512);
  const g = c.getContext('2d')!;
  g.fillStyle = a;
  g.fillRect(0, 0, 512, 512);
  // diamond quilting
  g.strokeStyle = b;
  g.lineWidth = 6;
  for (let i = -512; i < 1024; i += 64) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i + 512, 512);
    g.stroke();
    g.beginPath();
    g.moveTo(i, 512);
    g.lineTo(i + 512, 0);
    g.stroke();
  }
  // fine noise
  const img = g.getImageData(0, 0, 512, 512);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 14;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  g.strokeStyle = line;
  g.globalAlpha = 0.55;
  g.lineWidth = 3;
  g.strokeRect(10, 10, 492, 492);
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Diagonal stripes (candy cane, pusher face). */
export function stripes(a: string, b: string, n = 6, size = 256) {
  const c = canvas(size);
  const g = c.getContext('2d')!;
  g.fillStyle = a;
  g.fillRect(0, 0, size, size);
  g.fillStyle = b;
  const w = size / n;
  for (let i = -n; i < n * 2; i++) {
    g.beginPath();
    g.moveTo(i * w, 0);
    g.lineTo(i * w + w / 2, 0);
    g.lineTo(i * w + w / 2 + size, size);
    g.lineTo(i * w + size, size);
    g.closePath();
    g.fill();
  }
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Vertical gradient background. */
export function gradient(top: string, bottom: string) {
  const c = canvas(4, 256);
  const g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, top);
  gr.addColorStop(1, bottom);
  g.fillStyle = gr;
  g.fillRect(0, 0, 4, 256);
  return tex(c);
}

/** Soft round sprite for particles; 'flake' draws a tiny snowflake. */
export function sprite(kind: 'dot' | 'flake' | 'ring' = 'dot') {
  const c = canvas(64);
  const g = c.getContext('2d')!;
  if (kind === 'flake') {
    g.translate(32, 32);
    g.strokeStyle = '#fff';
    g.lineWidth = 3;
    g.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      g.rotate(Math.PI / 3);
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(0, -26);
      g.moveTo(0, -14);
      g.lineTo(-7, -21);
      g.moveTo(0, -14);
      g.lineTo(7, -21);
      g.stroke();
    }
  } else if (kind === 'ring') {
    g.strokeStyle = '#fff';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(32, 32, 26, 0, 7);
    g.stroke();
  } else {
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.4, 'rgba(255,255,255,0.7)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
  }
  return tex(c);
}

/** Marquee / jackpot display: redrawn when the text changes. */
export class MarqueeTexture {
  readonly canvas = canvas(1024, 256);
  readonly texture = tex(this.canvas);
  private last = '';
  draw(o: { title: string; line: string; bg: string; text: string; accent: string; leds: string[]; phase: number }) {
    const key = JSON.stringify({ ...o, phase: Math.floor(o.phase * 4) });
    if (key === this.last) return;
    this.last = key;
    const g = this.canvas.getContext('2d')!;
    const W = 1024, H = 256;
    const gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, o.bg);
    gr.addColorStop(1, '#000');
    g.fillStyle = gr;
    g.fillRect(0, 0, W, H);
    // chase LEDs around the border
    const step = Math.floor(o.phase * 4);
    let i = 0;
    const led = (x: number, y: number) => {
      g.fillStyle = o.leds[(i + step) % o.leds.length];
      g.beginPath();
      g.arc(x, y, 7, 0, 7);
      g.fill();
      i++;
    };
    for (let x = 20; x < W; x += 34) led(x, 16), led(x, H - 16);
    for (let y = 50; y < H - 30; y += 34) led(16, y), led(W - 16, y);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.shadowColor = o.accent;
    g.shadowBlur = 18;
    g.fillStyle = o.text;
    let fs = 64;
    g.font = `bold ${fs}px Georgia, "Times New Roman", serif`;
    while (g.measureText(o.title).width > W - 90 && fs > 30) g.font = `bold ${(fs -= 2)}px Georgia, "Times New Roman", serif`;
    g.fillText(o.title, W / 2, 92);
    g.shadowBlur = 24;
    g.fillStyle = o.accent;
    g.font = 'bold 58px "Courier New", monospace';
    g.fillText(o.line, W / 2, 180);
    g.shadowBlur = 0;
    this.texture.needsUpdate = true;
  }
}

/** Seven-segment style win counter on the chute face. */
export class CounterTexture {
  readonly canvas = canvas(512, 64);
  readonly texture = tex(this.canvas);
  private last = '';
  draw(text: string, color: string, glow: boolean) {
    const key = text + color + glow;
    if (key === this.last) return;
    this.last = key;
    const g = this.canvas.getContext('2d')!;
    g.fillStyle = '#050304';
    g.fillRect(0, 0, 512, 64);
    g.font = 'bold 44px "Courier New", monospace';
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.fillText('8'.repeat(16), 496, 34);
    g.shadowColor = color;
    g.shadowBlur = glow ? 24 : 10;
    g.fillStyle = color;
    g.fillText(text, 496, 34);
    g.textAlign = 'left';
    g.font = 'bold 22px system-ui, sans-serif';
    g.fillText('WIN', 14, 34);
    this.texture.needsUpdate = true;
  }
}
