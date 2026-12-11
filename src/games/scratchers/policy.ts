/**
 * Hub wallet policy for Royale Scratchers (registry + tests). Pure: no hub singletons, no rendering.
 *
 * One ticket = one wallet round. reserve() takes the price with the complete, already-decided ticket stored as the
 * round data; settle() accepts only the prize the hub computes itself from that stored ticket (resolveTicket).
 * Rounds are HELD open (holdOpenMs) so an unscratched ticket survives reloads; the game settles it once it is fully
 * revealed. A ticket left unscratched for HOLD_OPEN_MS is settled by the wallet's own recovery with the same prize.
 */
import { ALL_DEFS, getDef, SHOP } from './engine/defs';
import { maxX, metaShapeOk, outcomeValid, prizeOf } from './engine/engine';
import type { TicketDef, TicketMeta } from './engine/types';

export const SCRATCHERS_ID = 'royale-scratchers';
/** An unscratched ticket is held this long before the wallet settles it on its own (7 days). */
export const HOLD_OPEN_MS = 7 * 24 * 60 * 60 * 1000;

const prices = SHOP.map((id) => BigInt(getDef(id)!.price));
const minPrice = prices.reduce((a, b) => (b < a ? b : a));
const maxPrice = prices.reduce((a, b) => (b > a ? b : a));
/** Wallet cap: the best prize multiple of any ticket ever sold. */
export const SCRATCHERS_MAX_RETURN = ALL_DEFS.reduce((m, d) => Math.max(m, maxX(d)), 0);

/** The definition of a stored ticket, if the ticket is well-formed under it. */
export function defForMeta(meta: unknown): TicketDef | null {
  if (!metaShapeOk(meta)) return null;
  const def = getDef(meta.def);
  if (!def || def.price !== meta.price) return null;
  return outcomeValid(def, meta.outcome) ? def : null;
}

/** Exact prize of a stored ticket (throws on unreadable data, so the wallet can only refund it). */
export function resolveTicket(meta: unknown): bigint {
  const def = defForMeta(meta);
  if (!def) throw new Error('bad ticket');
  return prizeOf(def, (meta as TicketMeta).outcome);
}
export function stakeOfTicket(meta: unknown): bigint {
  if (!metaShapeOk(meta)) throw new Error('bad ticket');
  return BigInt(meta.price);
}
/** New purchases: well-formed ticket of a definition the shop sells at its current price. */
export function validateTicket(meta: unknown): boolean {
  const def = defForMeta(meta);
  return !!def && SHOP.includes(def.id);
}

export const SCRATCHERS_BET_CONFIG = {
  minBet: Number(minPrice),
  maxBet: Number(maxPrice),
  maxRoundStake: Number(maxPrice),
  presets: prices.map(Number),
  maxReturnMultiple: SCRATCHERS_MAX_RETURN,
  rules: {
    model: 'one ticket = one round; stake = ticket price; prize = price x the printed prize multiple',
    outcome: 'decided and stored at purchase (crypto RNG draws a prize-table row, then a grid that shows it); scratching only reveals it',
    settlement: 'once, when every area is revealed; unscratched tickets are held open across reloads (wallet holdOpenMs)',
    tickets: SHOP,
  },
};

export const scratchersPolicy = {
  maxReturnMultiple: SCRATCHERS_MAX_RETURN,
  resolve: resolveTicket,
  stakeOf: stakeOfTicket,
  validate: validateTicket,
  holdOpenMs: HOLD_OPEN_MS,
};
