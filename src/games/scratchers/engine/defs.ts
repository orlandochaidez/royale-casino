/**
 * Ticket catalogue: pure data. Each ticket = one mechanic + symbols + prize table + price + theme id.
 * Prize tables are integer weights out of `total` (10,000,000): P(row) = w / total; every other draw is a losing ticket.
 * Prizes are multiples ("x") of the ticket price. Expected return and hit rate are computed from these numbers
 * (tableStats) and checked by simulation in tests/scratchers.sim.test.ts; see src/games/scratchers/README.md.
 *
 * To change odds or prizes, add a NEW versioned id (e.g. 'lucky7s@2') and point the shop at it; tickets already
 * bought keep the rules they were bought under.
 */
import type { Match3BonusDef, Match3Def, NumbersDef, TicketDef, TreasureDef } from './types';

const TOTAL = 10_000_000;

export const LUCKY7S: Match3Def = {
  id: 'lucky7s@1',
  theme: 'lucky7s',
  kind: 'match3',
  name: 'Lucky 7s',
  tagline: 'Match 3 symbols. Three 7s pay 5,000×.',
  price: '100000',
  total: TOTAL,
  cells: 9,
  cols: 3,
  symbols: [
    { id: 'cherry', name: 'Cherry', x: 1 },
    { id: 'bell', name: 'Bell', x: 2 },
    { id: 'bar', name: 'BAR', x: 5 },
    { id: 'clover', name: 'Clover', x: 10 },
    { id: 'diamond', name: 'Diamond', x: 50 },
    { id: 'crown', name: 'Crown', x: 500 },
    { id: 'seven', name: 'Lucky 7', x: 5000 },
  ],
  table: [
    { w: 1_780_000, comp: { sym: 'cherry' } },
    { w: 1_000_000, comp: { sym: 'bell' } },
    { w: 420_000, comp: { sym: 'bar' } },
    { w: 180_000, comp: { sym: 'clover' } },
    { w: 22_000, comp: { sym: 'diamond' } },
    { w: 800, comp: { sym: 'crown' } },
    { w: 25, comp: { sym: 'seven' } },
  ],
  rules: [
    'Scratch all 9 spaces.',
    'Find 3 matching symbols to win the prize shown for that symbol in the prize key.',
    'A ticket can win at most once. Three Lucky 7s win the top prize: 5,000× the ticket price.',
  ],
  celebrate: { big: 10, major: 100 },
};

export const NEON_FORTUNE: NumbersDef = {
  id: 'neon@1',
  theme: 'neon',
  kind: 'numbers',
  name: 'Neon Fortune',
  tagline: 'Match the winning numbers. 2X and 5X symbols multiply.',
  price: '1000000',
  total: TOTAL,
  winCount: 2,
  spots: 10,
  cols: 5,
  maxNumber: 36,
  multipliers: [
    { mult: 2, name: '2X' },
    { mult: 5, name: '5X' },
  ],
  decoyPrizes: [
    [1, 30],
    [2, 24],
    [5, 16],
    [10, 12],
    [20, 8],
    [50, 5],
    [100, 3],
    [500, 1],
    [1000, 1],
    [2000, 1],
  ],
  table: [
    { w: 1_500_000, comp: { spots: [{ x: 1 }] } },
    { w: 800_000, comp: { spots: [{ x: 2 }] } },
    { w: 300_000, comp: { spots: [{ x: 1 }, { x: 1 }] } },
    { w: 200_000, comp: { spots: [{ x: 1 }, { x: 2 }] } },
    { w: 150_000, comp: { spots: [{ x: 2, mult: 2 }] } },
    { w: 250_000, comp: { spots: [{ x: 5 }] } },
    { w: 60_000, comp: { spots: [{ x: 5 }, { x: 5 }] } },
    { w: 60_000, comp: { spots: [{ x: 5, mult: 2 }] } },
    { w: 25_000, comp: { spots: [{ x: 20 }] } },
    { w: 8_000, comp: { spots: [{ x: 10, mult: 5 }] } },
    { w: 3_000, comp: { spots: [{ x: 100 }] } },
    { w: 1_000, comp: { spots: [{ x: 50, mult: 2 }, { x: 50, mult: 2 }] } },
    { w: 400, comp: { spots: [{ x: 500 }] } },
    { w: 150, comp: { spots: [{ x: 500, mult: 2 }] } },
    { w: 15, comp: { spots: [{ x: 2000, mult: 5 }] } },
  ],
  rules: [
    'Scratch the 2 WINNING NUMBERS, then your 10 numbers.',
    'Each of your numbers that matches either winning number wins the prize printed under it.',
    'Reveal a 2X or 5X symbol instead of a number: win the prize under it times 2 or times 5, automatically.',
    'Every winning spot pays, so one ticket can win more than once. Top prize: 10,000× the ticket price.',
  ],
  celebrate: { big: 10, major: 100 },
};

export const CHRISTMAS_CASH: Match3BonusDef = {
  id: 'christmas@1',
  theme: 'christmas',
  kind: 'match3bonus',
  name: 'Christmas Cash',
  tagline: 'Match 3 holiday icons, plus a Christmas Bonus box.',
  price: '5000000',
  total: TOTAL,
  cells: 12,
  cols: 4,
  symbols: [
    { id: 'snowflake', name: 'Snowflake', x: 1 },
    { id: 'candy', name: 'Candy Cane', x: 2 },
    { id: 'jingle', name: 'Jingle Bell', x: 4 },
    { id: 'stocking', name: 'Stocking', x: 10 },
    { id: 'ornament', name: 'Ornament', x: 25 },
    { id: 'tree', name: 'Christmas Tree', x: 100 },
    { id: 'santa', name: 'Santa', x: 1000 },
    { id: 'goldcoin', name: 'Gold Coin', x: 20000 },
  ],
  bonus: {
    prizeSymbol: { id: 'gift', name: 'Present' },
    blanks: [
      { id: 'holly', name: 'Holly' },
      { id: 'snowman', name: 'Snowman' },
    ],
  },
  table: [
    { w: 1_300_000, comp: { sym: 'snowflake' } },
    { w: 500_000, comp: { bonus: 1 } },
    { w: 700_000, comp: { sym: 'candy' } },
    { w: 250_000, comp: { bonus: 2 } },
    { w: 350_000, comp: { sym: 'jingle' } },
    { w: 100_000, comp: { sym: 'snowflake', bonus: 5 } },
    { w: 110_000, comp: { sym: 'stocking' } },
    { w: 40_000, comp: { bonus: 20 } },
    { w: 20_000, comp: { sym: 'ornament' } },
    { w: 6_000, comp: { sym: 'stocking', bonus: 50 } },
    { w: 4_000, comp: { sym: 'tree' } },
    { w: 400, comp: { bonus: 500 } },
    { w: 150, comp: { sym: 'santa' } },
    { w: 8, comp: { sym: 'goldcoin' } },
  ],
  rules: [
    'Scratch all 12 holiday icons. Find 3 matching icons to win that icon’s prize from the prize key.',
    'CHRISTMAS BONUS: scratch the bonus box. A Present wins the prize printed on its tag, added to any match win. Holly or a Snowman means no bonus.',
    'Three Gold Coins win the top prize: 20,000× the ticket price.',
  ],
  celebrate: { big: 10, major: 100 },
};

export const TREASURE_HUNT: TreasureDef = {
  id: 'treasure@1',
  theme: 'treasure',
  kind: 'treasure',
  name: 'Treasure Hunt',
  tagline: 'Find chests and gems. A golden key multiplies it all.',
  price: '10000000',
  total: TOTAL,
  cells: 12,
  cols: 4,
  chest: { id: 'chest', name: 'Treasure Chest' },
  chestPays: { '3': 5, '4': 50, '5': 5000 },
  gems: [
    { id: 'sapphire', name: 'Sapphire', x: 1 },
    { id: 'emerald', name: 'Emerald', x: 2 },
    { id: 'ruby', name: 'Ruby', x: 10 },
  ],
  fillers: [
    { id: 'anchor', name: 'Anchor' },
    { id: 'shell', name: 'Shell' },
    { id: 'compass', name: 'Compass' },
    { id: 'starfish', name: 'Starfish' },
    { id: 'bottle', name: 'Message Bottle' },
  ],
  keys: [2, 3, 5, 10],
  keyBlanks: [
    { id: 'lock', name: 'Locked' },
    { id: 'kraken', name: 'Kraken' },
  ],
  table: [
    { w: 1_600_000, comp: { gem: 'sapphire' } },
    { w: 900_000, comp: { gem: 'emerald' } },
    { w: 200_000, comp: { gem: 'sapphire', key: 2 } },
    { w: 420_000, comp: { chests: 3 } },
    { w: 80_000, comp: { chests: 3, gem: 'sapphire' } },
    { w: 120_000, comp: { gem: 'ruby' } },
    { w: 30_000, comp: { chests: 3, key: 3 } },
    { w: 6_000, comp: { gem: 'ruby', key: 5 } },
    { w: 8_000, comp: { chests: 4 } },
    { w: 1_500, comp: { chests: 4, gem: 'ruby', key: 2 } },
    { w: 400, comp: { chests: 4, key: 10 } },
    { w: 20, comp: { chests: 5 } },
    { w: 3, comp: { chests: 5, key: 10 } },
  ],
  rules: [
    'Scratch all 12 dig sites.',
    'CHESTS: 3 Treasure Chests anywhere win 5×, 4 win 50×, 5 win 5,000×.',
    'GEMS: 3 matching gems win: Sapphires 1×, Emeralds 2×, Rubies 10×. Chest and gem wins add up.',
    'TREASURE BONUS: scratch the key box. A Golden Key multiplies your total win by the number on it (2×, 3×, 5× or 10×). A lock or the Kraken means no multiplier.',
    'Top prize: 5 chests with a 10× key, 50,000× the ticket price.',
  ],
  celebrate: { big: 10, major: 100 },
};

/** Every definition ever sold (old versions stay so their tickets can still be read and settled). */
export const ALL_DEFS: TicketDef[] = [LUCKY7S, NEON_FORTUNE, CHRISTMAS_CASH, TREASURE_HUNT];
/** What the shop sells, in display order. */
export const SHOP: string[] = ['lucky7s@1', 'neon@1', 'christmas@1', 'treasure@1'];

const byId = new Map(ALL_DEFS.map((d) => [d.id, d]));
export const getDef = (id: string): TicketDef | undefined => byId.get(id);
