/**
 * Royale Coin Dozer economy: the ONE place drop costs, the payout table, special odds and bonus rules live.
 * Royale Coins are free virtual credits (no real money, no purchases, no cash-out).
 *
 * Model: a drop costs `cost` RC and puts one physical coin into the machine. The coin you drop is not the coin you
 * win: coins fall off the front edge when the pusher shoves the pile. Every coin carries the denomination (drop cost)
 * it entered the machine at, and pays `table[type] x denom` when it falls off the FRONT edge. Coins that fall off the
 * sides (drains) pay nothing. Values are basis points of the denomination (10_000 bp = 1x).
 *
 * Skins never read this file's numbers differently: themes change looks and sound only.
 */
export const DOZER_GAME_ID = 'royale-coin-dozer';

/** Drop costs (RC), selectable denominations. */
export const DROP_COSTS: readonly bigint[] = [10_000n, 50_000n, 100_000n, 500_000n, 1_000_000n, 5_000_000n];
export const DEFAULT_COST = 100_000n;
/** Denomination of the coins the machine is pre-filled with (a brand-new machine only). */
export const FILL_DENOM = 10_000n;

export type RegularCoin = 'bronze' | 'silver' | 'gold' | 'pink' | 'green';
export type SpecialCoin = 'tree' | 'present' | 'snowflake' | 'bell' | 'star';
export type CoinType = RegularCoin | SpecialCoin;
export const REGULAR: readonly RegularCoin[] = ['bronze', 'silver', 'gold', 'pink', 'green'];
export const SPECIAL: readonly SpecialCoin[] = ['tree', 'present', 'snowflake', 'bell', 'star'];
export const COIN_TYPES: readonly CoinType[] = [...REGULAR, ...SPECIAL];
export const COIN_INDEX: Record<CoinType, number> = Object.fromEntries(COIN_TYPES.map((t, i) => [t, i])) as Record<CoinType, number>;

/** Payout when a coin falls off the front, in basis points of its denomination. */
export const PAYOUT_BP: Record<CoinType, number> = {
  bronze: 4_200, // 0.42x
  silver: 10_000, // 1x
  gold: 25_000, // 2.5x
  pink: 180_000, // 18x  jackpot coin
  green: 0, // mystery: see MYSTERY_BP (picked from the collection id, verifiable)
  tree: 80_000, // 8x festive bonus
  present: 0, // mystery reward: see PRESENT_OUTCOMES
  snowflake: 20_000, // 2x + Candy Cane Multiplier
  bell: 30_000, // 3x + Santa's Gold Rush
  star: 20_000, // 2x + a star toward the Christmas bonus round
};

/** Green mystery coin: one of these (bp), chosen by hashing the collection id. Mean 3.2x. */
export const MYSTERY_BP: readonly number[] = [6_000, 12_500, 25_000, 37_500, 62_500, 12_500, 25_000, 75_000];

/** Present: cash (bp) or Present Rain (bp 0 + free coins). Chosen by hashing the collection id. */
export const PRESENT_OUTCOMES: readonly ({ kind: 'cash'; bp: number } | { kind: 'rain' })[] = [
  { kind: 'cash', bp: 30_000 },
  { kind: 'cash', bp: 50_000 },
  { kind: 'cash', bp: 100_000 },
  { kind: 'rain' },
  { kind: 'cash', bp: 50_000 },
  { kind: 'rain' },
  { kind: 'cash', bp: 200_000 },
  { kind: 'cash', bp: 30_000 },
];

/** Odds of the coin a drop puts in (weights). Same for every skin and every quality level. */
export const DROP_WEIGHTS: Record<RegularCoin, number> = { bronze: 8_200, silver: 1_300, gold: 400, green: 80, pink: 20 };
/** Per drop: chance (out of 10_000) that the bonus slot also releases one special coin, and which. */
export const SPECIAL_CHANCE = 300;
export const SPECIAL_WEIGHTS: Record<SpecialCoin, number> = { tree: 30, present: 25, snowflake: 20, bell: 15, star: 10 };

export const BONUS = {
  /** Candy Cane Multiplier (Snowflake): the next N regular coins collected pay x mult. */
  candyCane: { coins: 15, mult: 2 },
  /** Santa's Gold Rush (Golden Bell): this many gold coins released onto the playfield. */
  goldRush: { coins: 6 },
  /** Present Rain (some presents): this many free coins (regular drop odds) rain down. */
  presentRain: { coins: 10 },
  /** Stars: collect this many for the Christmas bonus round (free coins + Candy Cane). */
  stars: { needed: 3, roundCoins: 12 },
  /** Christmas Jackpot: collect one of each special (a full set) -> this many bp of the completing coin's denomination. */
  jackpotBp: 500_000, // 50x
  /** A single collection at or above this many bp triggers the Snowfall Celebration (visuals only). */
  celebrateBp: 150_000,
} as const;

/** One wallet round may return at most this multiple of its stake (hub wallet cap). Big enough that the largest single
 * item (a 50x jackpot on a 5M coin) always fits in a 10K drop; items are rule-checked one by one anyway. */
export const MAX_RETURN_MULTIPLE = 25_000;
/** Items per round (keeps the stored round small). */
export const MAX_ITEMS_PER_ROUND = 200;

/** Drop rate limits (per second). */
export const RATE = { maxDropsPerSec: 6, holdDropsPerSec: 5, autoDropsPerSec: 2 } as const;
