/**
 * Royale Scratchers game engine. Pure: no DOM, no wallet, no storage. Virtual credits only.
 *
 * generate(): draw ONE prize-table row (crypto RNG, fixed weights; never looks at balance or history), then build a
 * grid that shows exactly that row. Losing tickets and the non-winning part of winning tickets are filled at random
 * from the ticket's symbols with the only rule that they cannot form a win (each symbol at most twice). Nothing is
 * placed to look "almost" like a win; pairs appear only as often as random filling makes them.
 *
 * evaluate(): reads a finished grid by the printed rules (the same function settles the wallet round).
 */
import type {
  Evaluation,
  Match3BonusComp,
  Match3Comp,
  NumbersComp,
  Outcome,
  TicketDef,
  TicketMeta,
  TreasureComp,
  WinLine,
} from './types';
import { pick, pickWeighted, shuffle, type Rng } from './rng';

// ---------- prize table helpers ----------
export type AnyComp = Match3Comp | NumbersComp | Match3BonusComp | TreasureComp;

/** Prize multiple of one table row. */
export function compX(def: TicketDef, comp: AnyComp | null): number {
  if (!comp) return 0;
  switch (def.kind) {
    case 'match3':
      return symX(def.symbols, (comp as Match3Comp).sym);
    case 'numbers':
      return (comp as NumbersComp).spots.reduce((a, s) => a + s.x * (s.mult ?? 1), 0);
    case 'match3bonus': {
      const c = comp as Match3BonusComp;
      return (c.sym ? symX(def.symbols, c.sym) : 0) + (c.bonus ?? 0);
    }
    case 'treasure': {
      const c = comp as TreasureComp;
      const base = (c.chests ? def.chestPays[String(c.chests)] ?? NaN : 0) + (c.gem ? symX(def.gems, c.gem) : 0);
      return base * (c.key ?? 1);
    }
  }
}
function symX(list: { id: string; x?: number }[], id: string): number {
  const s = list.find((v) => v.id === id);
  if (!s || !s.x) throw new Error(`unknown prize symbol ${id}`);
  return s.x;
}

/** Index of the drawn row, or -1 for the losing row. */
export function drawRow(def: TicketDef, rng: Rng): number {
  let r = rng.int(def.total);
  for (let i = 0; i < def.table.length; i++) {
    const w = def.table[i].w;
    if (r < w) return i;
    r -= w;
  }
  return -1;
}

export interface TableStats {
  rows: { x: number; p: number; oneIn: number; label: string }[];
  pWin: number;
  /** Expected return per RC staked (prize / price). */
  rtp: number;
  maxX: number;
  /** Exact RTP as a fraction (numerator / denominator) of integers. */
  rtpExact: { num: bigint; den: bigint };
}

export function tableStats(def: TicketDef): TableStats {
  let wins = 0;
  let num = 0n;
  let maxX = 0;
  const rows = def.table.map((r) => {
    const x = compX(def, r.comp as AnyComp);
    wins += r.w;
    num += BigInt(r.w) * BigInt(x);
    maxX = Math.max(maxX, x);
    return { x, p: r.w / def.total, oneIn: def.total / r.w, label: rowLabel(def, r.comp as AnyComp) };
  });
  return { rows, pWin: wins / def.total, rtp: Number(num) / def.total, maxX, rtpExact: { num, den: BigInt(def.total) } };
}

export function maxX(def: TicketDef) {
  return def.table.reduce((m, r) => Math.max(m, compX(def, r.comp as AnyComp)), 0);
}

const nm = (list: { id: string; name: string }[], id: string) => list.find((s) => s.id === id)?.name ?? id;
export function rowLabel(def: TicketDef, comp: AnyComp): string {
  switch (def.kind) {
    case 'match3':
      return `3 × ${nm(def.symbols, (comp as Match3Comp).sym)}`;
    case 'numbers': {
      const c = comp as NumbersComp;
      return c.spots.map((s) => (s.mult ? `${s.x}× prize with ${s.mult}X symbol` : `${s.x}× prize match`)).join(' + ');
    }
    case 'match3bonus': {
      const c = comp as Match3BonusComp;
      const parts: string[] = [];
      if (c.sym) parts.push(`3 × ${nm(def.symbols, c.sym)}`);
      if (c.bonus) parts.push(`Bonus ${def.bonus.prizeSymbol.name} ${c.bonus}×`);
      return parts.join(' + ');
    }
    case 'treasure': {
      const c = comp as TreasureComp;
      const parts: string[] = [];
      if (c.chests) parts.push(`${c.chests} × ${def.chest.name}`);
      if (c.gem) parts.push(`3 × ${nm(def.gems, c.gem)}`);
      return parts.join(' + ') + (c.key && c.key > 1 ? ` with ${c.key}× Key` : '');
    }
  }
}

// ---------- generation ----------
/** Random non-winning filler: each allowed symbol at most `cap` times, drawn without replacement from a pool. */
function fill(rng: Rng, allowed: { id: string; copies: number }[], n: number): string[] {
  const pool: string[] = [];
  for (const a of allowed) for (let k = 0; k < a.copies; k++) pool.push(a.id);
  if (pool.length < n) throw new Error('symbol pool too small');
  shuffle(rng, pool);
  return pool.slice(0, n);
}

function place(rng: Rng, n: number, fixed: string[], rest: string[]): string[] {
  const all = shuffle(rng, [...fixed, ...rest]);
  if (all.length !== n) throw new Error('bad layout');
  return all;
}

export function generateOutcome(def: TicketDef, rng: Rng, row = drawRow(def, rng)): Outcome {
  const comp = row >= 0 ? (def.table[row].comp as AnyComp) : null;
  switch (def.kind) {
    case 'match3': {
      const c = comp as Match3Comp | null;
      const fixed = c ? [c.sym, c.sym, c.sym] : [];
      const others = def.symbols.filter((s) => s.id !== c?.sym).map((s) => ({ id: s.id, copies: 2 }));
      return { kind: 'match3', cells: place(rng, def.cells, fixed, fill(rng, others, def.cells - fixed.length)) };
    }
    case 'match3bonus': {
      const c = comp as Match3BonusComp | null;
      const fixed = c?.sym ? [c.sym, c.sym, c.sym] : [];
      const others = def.symbols.filter((s) => s.id !== c?.sym).map((s) => ({ id: s.id, copies: 2 }));
      const cells = place(rng, def.cells, fixed, fill(rng, others, def.cells - fixed.length));
      const bonus = c?.bonus ? { sym: def.bonus.prizeSymbol.id, x: c.bonus } : { sym: pick(rng, def.bonus.blanks).id, x: 0 };
      return { kind: 'match3bonus', cells, bonus };
    }
    case 'treasure': {
      const c = comp as TreasureComp | null;
      const fixed: string[] = [];
      for (let i = 0; i < (c?.chests ?? 0); i++) fixed.push(def.chest.id);
      if (c?.gem) fixed.push(c.gem, c.gem, c.gem);
      const allowed = [
        ...(c?.chests ? [] : [{ id: def.chest.id, copies: 2 }]),
        ...def.gems.filter((g) => g.id !== c?.gem).map((g) => ({ id: g.id, copies: 2 })),
        ...def.fillers.map((f) => ({ id: f.id, copies: 3 })),
      ];
      const cells = place(rng, def.cells, fixed, fill(rng, allowed, def.cells - fixed.length));
      const key = c?.key ?? 1;
      return key > 1 ? { kind: 'treasure', cells, key } : { kind: 'treasure', cells, key: 1, keyBlank: pick(rng, def.keyBlanks).id };
    }
    case 'numbers': {
      const c = comp as NumbersComp | null;
      const nums = shuffle(
        rng,
        Array.from({ length: def.maxNumber }, (_, i) => i + 1),
      );
      const win = nums.slice(0, def.winCount);
      const losers = nums.slice(def.winCount);
      const winSpots = c?.spots ?? [];
      const order = shuffle(
        rng,
        Array.from({ length: def.spots }, (_, i) => i),
      );
      const spots: { n: number; x: number; mult?: number }[] = new Array(def.spots);
      let li = 0;
      order.forEach((pos, k) => {
        if (k < winSpots.length) {
          const s = winSpots[k];
          // a multiplier symbol replaces the number (the hidden number is a non-winning one, never shown)
          spots[pos] = s.mult ? { n: losers[li++], x: s.x, mult: s.mult } : { n: pick(rng, win), x: s.x };
        } else spots[pos] = { n: losers[li++], x: pickWeighted(rng, def.decoyPrizes) };
      });
      return { kind: 'numbers', win, spots };
    }
  }
}

// ---------- evaluation (the printed rules) ----------
export function evaluate(def: TicketDef, o: Outcome): Evaluation {
  if (def.kind !== o.kind) throw new Error('outcome does not match ticket');
  const lines: WinLine[] = [];
  const counts = (cells: string[]) => {
    const m = new Map<string, number[]>();
    cells.forEach((c, i) => m.set(c, [...(m.get(c) ?? []), i]));
    return m;
  };
  switch (def.kind) {
    case 'match3': {
      const oo = o as Extract<Outcome, { kind: 'match3' }>;
      for (const [id, idx] of counts(oo.cells)) {
        const s = def.symbols.find((v) => v.id === id);
        if (s?.x && idx.length >= 3) lines.push({ areas: idx.map(String), x: s.x, label: `3 × ${s.name}` });
      }
      return { x: sum(lines), lines, mult: 1 };
    }
    case 'match3bonus': {
      const oo = o as Extract<Outcome, { kind: 'match3bonus' }>;
      for (const [id, idx] of counts(oo.cells)) {
        const s = def.symbols.find((v) => v.id === id);
        if (s?.x && idx.length >= 3) lines.push({ areas: idx.map(String), x: s.x, label: `3 × ${s.name}` });
      }
      if (oo.bonus.sym === def.bonus.prizeSymbol.id && oo.bonus.x > 0) lines.push({ areas: ['b'], x: oo.bonus.x, label: `Bonus ${def.bonus.prizeSymbol.name}` });
      return { x: sum(lines), lines, mult: 1 };
    }
    case 'treasure': {
      const oo = o as Extract<Outcome, { kind: 'treasure' }>;
      const m = counts(oo.cells);
      const ch = m.get(def.chest.id) ?? [];
      if (ch.length >= 3) {
        const k = Math.min(5, ch.length);
        lines.push({ areas: ch.map(String), x: def.chestPays[String(k)], label: `${k} × ${def.chest.name}` });
      }
      for (const g of def.gems) {
        const idx = m.get(g.id) ?? [];
        if (g.x && idx.length >= 3) lines.push({ areas: idx.map(String), x: g.x, label: `3 × ${g.name}` });
      }
      const mult = lines.length && oo.key > 1 ? oo.key : 1;
      return { x: sum(lines) * mult, lines, mult };
    }
    case 'numbers': {
      const oo = o as Extract<Outcome, { kind: 'numbers' }>;
      oo.spots.forEach((s, i) => {
        if (s.mult) lines.push({ areas: [String(i)], x: s.x * s.mult, label: `${s.mult}X symbol` });
        else if (oo.win.includes(s.n)) lines.push({ areas: [String(i), `w${oo.win.indexOf(s.n)}`], x: s.x, label: `Number ${s.n}` });
      });
      return { x: sum(lines), lines, mult: 1 };
    }
  }
}
const sum = (l: WinLine[]) => l.reduce((a, b) => a + b.x, 0);

// ---------- validation (wallet policy) ----------
const isInt = (v: unknown, lo: number, hi: number): v is number => Number.isSafeInteger(v) && (v as number) >= lo && (v as number) <= hi;

/** Structural check of a stored outcome against its definition (symbols, sizes, ranges, allowed totals). */
export function outcomeValid(def: TicketDef, o: unknown): o is Outcome {
  if (!o || typeof o !== 'object' || (o as Outcome).kind !== def.kind) return false;
  const ids = (l: { id: string }[]) => new Set(l.map((s) => s.id));
  const cellsOk = (cells: unknown, set: Set<string>, n: number) => Array.isArray(cells) && cells.length === n && cells.every((c) => typeof c === 'string' && set.has(c));
  switch (def.kind) {
    case 'match3':
      if (!cellsOk((o as any).cells, ids(def.symbols), def.cells)) return false;
      break;
    case 'match3bonus': {
      const b = (o as any).bonus;
      if (!cellsOk((o as any).cells, ids(def.symbols), def.cells) || !b || typeof b !== 'object') return false;
      if (b.sym === def.bonus.prizeSymbol.id) {
        if (!isInt(b.x, 1, 1e9)) return false;
      } else if (!def.bonus.blanks.some((s) => s.id === b.sym) || b.x !== 0) return false;
      break;
    }
    case 'treasure': {
      const oo = o as any;
      if (!cellsOk(oo.cells, ids([def.chest, ...def.gems, ...def.fillers]), def.cells)) return false;
      if (oo.key === 1) {
        if (oo.keyBlank !== undefined && !def.keyBlanks.some((s) => s.id === oo.keyBlank)) return false;
      } else if (!def.keys.includes(oo.key)) return false;
      break;
    }
    case 'numbers': {
      const oo = o as any;
      if (!Array.isArray(oo.win) || oo.win.length !== def.winCount || !oo.win.every((n: unknown) => isInt(n, 1, def.maxNumber))) return false;
      if (new Set(oo.win).size !== oo.win.length) return false;
      if (!Array.isArray(oo.spots) || oo.spots.length !== def.spots) return false;
      for (const s of oo.spots) {
        if (!s || !isInt(s.n, 1, def.maxNumber) || !isInt(s.x, 1, 1e9)) return false;
        if (s.mult !== undefined && !def.multipliers.some((m) => m.mult === s.mult)) return false;
      }
      break;
    }
  }
  // the total must be a prize the table can actually award (0 or one of its rows)
  let ev: Evaluation;
  try {
    ev = evaluate(def, o as Outcome);
  } catch {
    return false;
  }
  return ev.x === 0 || def.table.some((r) => compX(def, r.comp as AnyComp) === ev.x);
}

export function metaShapeOk(m: unknown): m is TicketMeta {
  const t = m as TicketMeta;
  return (
    !!t &&
    typeof t === 'object' &&
    t.v === 1 &&
    typeof t.id === 'string' &&
    t.id.length >= 8 &&
    t.id.length <= 80 &&
    typeof t.def === 'string' &&
    typeof t.price === 'string' &&
    /^[1-9]\d{0,20}$/.test(t.price) &&
    Number.isSafeInteger(t.at) &&
    !!t.outcome
  );
}

/** Exact prize of a ticket in RC. */
export function prizeOf(def: TicketDef, o: Outcome): bigint {
  return BigInt(def.price) * BigInt(evaluate(def, o).x);
}
