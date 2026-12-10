/** Original vector emblems for coin faces, drawn on a canvas centred at (0,0) with radius ~1. */
import type { Emblem } from '../../themes/types';

type C = CanvasRenderingContext2D;
const star = (c: C, n: number, ro: number, ri: number, rot = -Math.PI / 2) => {
  c.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 ? ri : ro, a = rot + (i * Math.PI) / n;
    c[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r);
  }
  c.closePath();
};

export function drawEmblem(c: C, e: Emblem) {
  c.lineJoin = 'round';
  c.lineCap = 'round';
  switch (e) {
    case 'r':
      c.font = 'bold 1.25px Georgia, "Times New Roman", serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('R', 0, 0.08);
      break;
    case 'crown':
      c.beginPath();
      c.moveTo(-0.62, 0.38); c.lineTo(-0.7, -0.32); c.lineTo(-0.34, 0.02); c.lineTo(0, -0.5); c.lineTo(0.34, 0.02); c.lineTo(0.7, -0.32); c.lineTo(0.62, 0.38);
      c.closePath(); c.fill();
      c.fillRect(-0.62, 0.44, 1.24, 0.14);
      for (const x of [-0.7, 0, 0.7]) { c.beginPath(); c.arc(x, x ? -0.36 : -0.56, 0.09, 0, 7); c.fill(); }
      break;
    case 'heart':
      c.beginPath();
      c.moveTo(0, 0.6);
      c.bezierCurveTo(-0.9, 0, -0.55, -0.7, 0, -0.3);
      c.bezierCurveTo(0.55, -0.7, 0.9, 0, 0, 0.6);
      c.fill();
      break;
    case 'question':
      c.font = 'bold 1.3px Georgia, serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('?', 0, 0.08);
      break;
    case 'tree':
      for (const [y, w] of [[-0.25, 0.42], [0.08, 0.58], [0.42, 0.74]] as const) {
        c.beginPath(); c.moveTo(0, y - 0.42); c.lineTo(-w, y + 0.12); c.lineTo(w, y + 0.12); c.closePath(); c.fill();
      }
      c.fillRect(-0.1, 0.54, 0.2, 0.2);
      c.save(); c.translate(0, -0.7); star(c, 5, 0.17, 0.07); c.fill(); c.restore();
      break;
    case 'present':
      c.fillRect(-0.58, -0.18, 1.16, 0.78);
      c.fillRect(-0.66, -0.4, 1.32, 0.24);
      c.save(); c.globalCompositeOperation = 'destination-out';
      c.fillRect(-0.1, -0.4, 0.2, 1.0);
      c.restore();
      c.lineWidth = 0.13;
      c.beginPath(); c.ellipse(-0.24, -0.56, 0.24, 0.13, -0.4, 0, 7); c.stroke();
      c.beginPath(); c.ellipse(0.24, -0.56, 0.24, 0.13, 0.4, 0, 7); c.stroke();
      break;
    case 'snowflake':
      c.lineWidth = 0.11;
      for (let i = 0; i < 6; i++) {
        c.save(); c.rotate((i * Math.PI) / 3);
        c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -0.74);
        c.moveTo(0, -0.42); c.lineTo(-0.2, -0.6); c.moveTo(0, -0.42); c.lineTo(0.2, -0.6);
        c.moveTo(0, -0.2); c.lineTo(-0.14, -0.32); c.moveTo(0, -0.2); c.lineTo(0.14, -0.32);
        c.stroke(); c.restore();
      }
      break;
    case 'bell':
      c.beginPath();
      c.moveTo(-0.62, 0.42);
      c.quadraticCurveTo(-0.5, 0.3, -0.46, -0.06);
      c.quadraticCurveTo(-0.4, -0.58, 0, -0.6);
      c.quadraticCurveTo(0.4, -0.58, 0.46, -0.06);
      c.quadraticCurveTo(0.5, 0.3, 0.62, 0.42);
      c.closePath(); c.fill();
      c.beginPath(); c.arc(0, 0.52, 0.14, 0, 7); c.fill();
      c.beginPath(); c.arc(0, -0.68, 0.1, 0, 7); c.fill();
      break;
    case 'star':
      star(c, 5, 0.78, 0.33); c.fill();
      break;
    case 'diamond':
      c.beginPath(); c.moveTo(0, 0.72); c.lineTo(-0.66, -0.14); c.lineTo(-0.36, -0.52); c.lineTo(0.36, -0.52); c.lineTo(0.66, -0.14); c.closePath(); c.fill();
      break;
    case 'bolt':
      c.beginPath(); c.moveTo(0.18, -0.78); c.lineTo(-0.44, 0.08); c.lineTo(-0.02, 0.08); c.lineTo(-0.2, 0.78); c.lineTo(0.46, -0.12); c.lineTo(0.04, -0.12); c.closePath(); c.fill();
      break;
    case 'lantern':
      c.beginPath(); c.ellipse(0, 0.02, 0.5, 0.56, 0, 0, 7); c.fill();
      c.fillRect(-0.3, -0.66, 0.6, 0.14); c.fillRect(-0.3, 0.56, 0.6, 0.14);
      c.lineWidth = 0.06; c.beginPath(); c.moveTo(0, 0.7); c.lineTo(0, 0.86); c.stroke();
      break;
    case 'pearl':
      c.beginPath(); c.arc(0, 0, 0.6, 0, 7); c.fill();
      c.save(); c.globalCompositeOperation = 'destination-out'; c.beginPath(); c.arc(-0.2, -0.22, 0.14, 0, 7); c.fill(); c.restore();
      break;
    case 'cloud':
      for (const [x, y, r] of [[-0.34, 0.08, 0.3], [0.04, -0.12, 0.38], [0.4, 0.1, 0.28], [0, 0.22, 0.3]] as const) { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); }
      break;
    case 'shell':
      c.beginPath(); c.moveTo(0, 0.62);
      for (let i = 0; i <= 8; i++) { const a = Math.PI + (i * Math.PI) / 8; c.lineTo(Math.cos(a) * 0.7, Math.sin(a) * 0.62 + 0.06); }
      c.closePath(); c.fill();
      c.save(); c.globalCompositeOperation = 'destination-out'; c.lineWidth = 0.06;
      for (let i = 1; i < 8; i++) { const a = Math.PI + (i * Math.PI) / 8; c.beginPath(); c.moveTo(0, 0.6); c.lineTo(Math.cos(a) * 0.66, Math.sin(a) * 0.58 + 0.06); c.stroke(); }
      c.restore();
      break;
    case 'trident':
      c.lineWidth = 0.13;
      c.beginPath(); c.moveTo(0, 0.78); c.lineTo(0, -0.7); c.moveTo(-0.46, -0.6); c.lineTo(-0.46, -0.16); c.quadraticCurveTo(-0.46, 0.08, 0, 0.08); c.quadraticCurveTo(0.46, 0.08, 0.46, -0.16); c.lineTo(0.46, -0.6); c.stroke();
      break;
    case 'wave':
      c.lineWidth = 0.14;
      for (const y of [-0.3, 0.05, 0.4]) { c.beginPath(); c.moveTo(-0.7, y); c.bezierCurveTo(-0.35, y - 0.3, -0.1, y + 0.3, 0.2, y); c.bezierCurveTo(0.4, y - 0.2, 0.6, y - 0.1, 0.7, y); c.stroke(); }
      break;
    case 'pumpkin':
      for (const [x, r] of [[-0.3, 0.36], [0.3, 0.36], [0, 0.42]] as const) { c.beginPath(); c.ellipse(x, 0.12, r, 0.5, 0, 0, 7); c.fill(); }
      c.fillRect(-0.06, -0.62, 0.12, 0.24);
      c.save(); c.globalCompositeOperation = 'destination-out';
      c.beginPath(); c.moveTo(-0.34, -0.04); c.lineTo(-0.18, 0.08); c.lineTo(-0.38, 0.12); c.fill();
      c.beginPath(); c.moveTo(0.34, -0.04); c.lineTo(0.18, 0.08); c.lineTo(0.38, 0.12); c.fill();
      c.beginPath(); c.moveTo(-0.34, 0.3); c.quadraticCurveTo(0, 0.5, 0.34, 0.3); c.quadraticCurveTo(0, 0.4, -0.34, 0.3); c.fill();
      c.restore();
      break;
    case 'bat':
      c.beginPath();
      c.moveTo(0, -0.18);
      c.quadraticCurveTo(0.3, -0.5, 0.82, -0.2); c.quadraticCurveTo(0.6, -0.1, 0.62, 0.16); c.quadraticCurveTo(0.44, 0.0, 0.3, 0.2); c.quadraticCurveTo(0.14, 0.06, 0, 0.3);
      c.quadraticCurveTo(-0.14, 0.06, -0.3, 0.2); c.quadraticCurveTo(-0.44, 0.0, -0.62, 0.16); c.quadraticCurveTo(-0.6, -0.1, -0.82, -0.2); c.quadraticCurveTo(-0.3, -0.5, 0, -0.18);
      c.fill();
      break;
    case 'moon':
      c.beginPath(); c.arc(0, 0, 0.62, 0, 7); c.fill();
      c.save(); c.globalCompositeOperation = 'destination-out'; c.beginPath(); c.arc(0.3, -0.18, 0.54, 0, 7); c.fill(); c.restore();
      break;
    case 'web':
      c.lineWidth = 0.06;
      for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; c.beginPath(); c.moveTo(0, 0); c.lineTo(Math.cos(a) * 0.74, Math.sin(a) * 0.74); c.stroke(); }
      for (const r of [0.22, 0.44, 0.66]) { c.beginPath(); for (let i = 0; i <= 8; i++) { const a = (i * Math.PI) / 4; c[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); } c.stroke(); }
      break;
    case 'candy':
      c.beginPath(); c.arc(0, 0, 0.34, 0, 7); c.fill();
      c.beginPath(); c.moveTo(-0.32, 0); c.lineTo(-0.74, -0.26); c.lineTo(-0.74, 0.26); c.closePath(); c.fill();
      c.beginPath(); c.moveTo(0.32, 0); c.lineTo(0.74, -0.26); c.lineTo(0.74, 0.26); c.closePath(); c.fill();
      break;
    case 'dragon':
      c.lineWidth = 0.16;
      c.beginPath(); c.moveTo(-0.6, 0.5); c.bezierCurveTo(-0.9, -0.2, -0.1, -0.1, 0, 0.2); c.bezierCurveTo(0.1, 0.5, 0.8, 0.4, 0.5, -0.3); c.stroke();
      c.beginPath(); c.arc(0.5, -0.38, 0.17, 0, 7); c.fill();
      break;
  }
}
