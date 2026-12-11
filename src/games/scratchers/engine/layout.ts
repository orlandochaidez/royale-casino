/**
 * Ticket geometry in logical units (600 x 900, a portrait scratcher). The art, the foil canvas and the reveal mask
 * all use these coordinates, so a ticket scales to any screen and restores the same scratches after a reload.
 */
import type { TicketDef } from './types';

export const TW = 600;
export const TH = 900;

export interface Area {
  /** '0'..'11' play cells, 'w0'/'w1' winning numbers, 'b' bonus box. */
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** corner radius (w/2 = circle) */
  r: number;
}

export interface Layout {
  areas: Area[];
  /** Labels drawn on the ticket (not scratchable). */
  labels: { text: string; x: number; y: number; size: number; anchor?: 'start' | 'middle' | 'end' }[];
  /** Prize-key strip position. */
  legend: { x: number; y: number; w: number; h: number };
  /** Bonus label box (match3bonus / treasure). */
  bonusLabel?: { x: number; y: number; w: number; h: number; title: string; sub: string };
}

function grid(n: number, cols: number, x: number, y: number, w: number, h: number, gap: number, r: number): Area[] {
  const rows = Math.ceil(n / cols);
  const cw = (w - gap * (cols - 1)) / cols;
  const ch = (h - gap * (rows - 1)) / rows;
  return Array.from({ length: n }, (_, i) => ({ id: String(i), x: x + (i % cols) * (cw + gap), y: y + Math.floor(i / cols) * (ch + gap), w: cw, h: ch, r }));
}

export function layoutFor(def: TicketDef): Layout {
  switch (def.kind) {
    case 'match3':
      return {
        areas: grid(def.cells, def.cols, 70, 322, 460, 460, 14, 18),
        labels: [],
        legend: { x: 30, y: 796, w: 540, h: 66 },
      };
    case 'numbers':
      return {
        areas: [
          { id: 'w0', x: 170, y: 344, w: 104, h: 104, r: 52 },
          { id: 'w1', x: 326, y: 344, w: 104, h: 104, r: 52 },
          ...grid(def.spots, def.cols, 30, 500, 540, 296, 10, 14),
        ],
        labels: [
          { text: 'WINNING NUMBERS', x: 300, y: 334, size: 19 },
          { text: 'YOUR NUMBERS', x: 300, y: 488, size: 19 },
        ],
        legend: { x: 30, y: 806, w: 540, h: 56 },
      };
    case 'match3bonus':
    case 'treasure':
      return {
        areas: [...grid(def.cells, def.cols, 46, 318, 508, 378, 12, 16), { id: 'b', x: 262, y: 708, w: 292, h: 84, r: 16 }],
        labels: [],
        legend: { x: 30, y: 802, w: 540, h: 60 },
        bonusLabel: {
          x: 46,
          y: 708,
          w: 206,
          h: 84,
          title: def.kind === 'treasure' ? 'TREASURE BONUS' : 'CHRISTMAS BONUS',
          sub: def.kind === 'treasure' ? 'Golden Key multiplies wins' : 'Present wins its tag prize',
        },
      };
  }
}

export const areaIds = (def: TicketDef) => layoutFor(def).areas.map((a) => a.id);
