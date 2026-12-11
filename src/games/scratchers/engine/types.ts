/**
 * Royale Scratchers: ticket definitions and outcomes. Virtual credits only. No monetary value. Not real gambling.
 *
 * A ticket definition is DATA: id, price, mechanic, symbols, prize table, theme. The engine (./engine.ts) turns a
 * definition into a ticket by FIRST drawing one prize-table row with a crypto RNG, THEN building a grid that shows
 * exactly that row's result. The scratch UI only uncovers an outcome that is already fixed and stored.
 *
 * Every prize is an integer multiple of the ticket price ("x"), so payouts are exact BigInt: price * x.
 */

/** The four reusable mechanics. A new ticket picks one and supplies its own symbols, table and theme. */
export type MechanicKind = 'match3' | 'numbers' | 'match3bonus' | 'treasure';

export interface SymbolDef {
  id: string;
  /** Spoken / printed name, used in rules and for screen readers. */
  name: string;
  /** Prize multiple for 3 of this symbol (match mechanics); 0 or absent for filler symbols. */
  x?: number;
}

/** One row of a prize table. `w` is its weight out of the table's `total`; the rest of `total` is the losing row. */
export interface PrizeRow<C> {
  w: number;
  comp: C;
}

// ---- compositions (what a winning row contains) ----
/** match3: three of one symbol. */
export interface Match3Comp {
  sym: string;
}
/** numbers: one or more winning spots, each with its printed prize multiple and an optional multiplier symbol. */
export interface NumbersComp {
  spots: { x: number; mult?: number }[];
}
/** match3bonus: an optional match-3 and an optional bonus-box prize. */
export interface Match3BonusComp {
  sym?: string;
  bonus?: number;
}
/** treasure: optional chest count (3-5), optional gem match-3, optional key multiplier on the total. */
export interface TreasureComp {
  chests?: number;
  gem?: string;
  key?: number;
}

interface DefBase {
  /** Versioned id, stored with every ticket: change the math, add a new id (old tickets keep their own rules). */
  id: string;
  /** Short family id for art/theme lookup (two versions of one ticket share a theme). */
  theme: string;
  name: string;
  tagline: string;
  /** Exact price in RC (decimal string). */
  price: string;
  /** Prize table denominator. */
  total: number;
  /** Shown in rules. */
  rules: string[];
  /** Celebration thresholds (prize multiple): >= big, >= major; the table's top prize is "top". */
  celebrate: { big: number; major: number };
}

export interface Match3Def extends DefBase {
  kind: 'match3';
  cells: number;
  cols: number;
  symbols: SymbolDef[];
  table: PrizeRow<Match3Comp>[];
}
export interface NumbersDef extends DefBase {
  kind: 'numbers';
  /** Winning numbers drawn per ticket. */
  winCount: number;
  /** Player spots per ticket. */
  spots: number;
  cols: number;
  /** Numbers are 1..maxNumber. */
  maxNumber: number;
  /** Multiplier symbols that can replace a number: the spot wins its prize times this. */
  multipliers: { mult: number; name: string }[];
  /** Printed prize multiples on losing spots (fixed distribution, independent of the outcome): [x, weight]. */
  decoyPrizes: [number, number][];
  table: PrizeRow<NumbersComp>[];
}
export interface Match3BonusDef extends DefBase {
  kind: 'match3bonus';
  cells: number;
  cols: number;
  symbols: SymbolDef[];
  /** The bonus box: a prize symbol (wins the printed prize) or one of the blank symbols. */
  bonus: { prizeSymbol: SymbolDef; blanks: SymbolDef[] };
  table: PrizeRow<Match3BonusComp>[];
}
export interface TreasureDef extends DefBase {
  kind: 'treasure';
  cells: number;
  cols: number;
  /** Chest count -> prize multiple. Counts 3..5. */
  chestPays: Record<string, number>;
  chest: SymbolDef;
  /** Gems: 3 of one gem wins its x. */
  gems: SymbolDef[];
  /** Symbols that never pay. */
  fillers: SymbolDef[];
  /** Key multipliers the bonus box can show (multiply the whole ticket). */
  keys: number[];
  /** What the bonus box shows when there is no key. */
  keyBlanks: SymbolDef[];
  table: PrizeRow<TreasureComp>[];
}

export type TicketDef = Match3Def | NumbersDef | Match3BonusDef | TreasureDef;

// ---- outcomes (stored with the ticket and in the wallet round) ----
export interface Match3Outcome {
  kind: 'match3';
  cells: string[];
}
export interface NumbersOutcome {
  kind: 'numbers';
  win: number[];
  /** n: the number under the foil; x: printed prize multiple; mult: multiplier symbol shown instead of the number. */
  spots: { n: number; x: number; mult?: number }[];
}
export interface Match3BonusOutcome {
  kind: 'match3bonus';
  cells: string[];
  /** Bonus box: a symbol id and, for the prize symbol, its prize multiple. */
  bonus: { sym: string; x: number };
}
export interface TreasureOutcome {
  kind: 'treasure';
  cells: string[];
  /** Key multiplier in the bonus box (1 = no key, the box shows keyBlank). */
  key: number;
  keyBlank?: string;
}
export type Outcome = Match3Outcome | NumbersOutcome | Match3BonusOutcome | TreasureOutcome;

/** The round data stored in the wallet at purchase, and the ticket record. */
export interface TicketMeta {
  v: 1;
  /** Ticket id = wallet round id. */
  id: string;
  /** Versioned definition id. */
  def: string;
  /** Exact price (decimal string) = the round's stake. */
  price: string;
  outcome: Outcome;
  /** Purchase time (ms). */
  at: number;
}

/** One way a ticket pays, for highlighting and the result panel. */
export interface WinLine {
  /** Areas that make up the win (cell indexes, 'w0', 'b' ...). */
  areas: string[];
  /** Prize multiple of this line (already including any multiplier applied to it). */
  x: number;
  label: string;
}
export interface Evaluation {
  /** Total prize as a multiple of the price. */
  x: number;
  lines: WinLine[];
  /** Ticket-wide multiplier applied after the lines (treasure key), 1 if none. */
  mult: number;
}
