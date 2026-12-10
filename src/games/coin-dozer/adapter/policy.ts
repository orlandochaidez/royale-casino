/** Hub wallet policy for Royale Coin Dozer (registry + tests). Pure: no hub singletons, no rendering. */
import { DROP_COSTS, MAX_RETURN_MULTIPLE } from '../economy/config';
import { itemValue, resolveRound, stakeOfRound, validateRound, validItem, MAX_ITEM_BP } from '../economy/payout';

const min = DROP_COSTS[0];
const max = DROP_COSTS[DROP_COSTS.length - 1];

export const DOZER_BET_CONFIG = {
  minBet: Number(min),
  maxBet: Number(max),
  maxRoundStake: Number(max),
  presets: DROP_COSTS.map(Number),
  maxReturnMultiple: MAX_RETURN_MULTIPLE,
  rules: {
    model: 'drop cost per coin; coins that fall off the front pay their table value x the denomination they were dropped at',
    payoutUnit: 'basis points of the coin denomination',
    settlement: 'a drop is one round (stake = drop cost); coins reaching the tray are recorded with the wallet and paid at once by id (credit-only), priced by the wallet from the payout table',
  },
};

export const dozerPolicy = {
  maxReturnMultiple: MAX_RETURN_MULTIPLE,
  resolve: (meta: unknown) => resolveRound(meta),
  stakeOf: (meta: unknown) => stakeOfRound(meta),
  limits: { minStake: min, maxStake: max },
  validate: (meta: unknown) => validateRound(meta),
  // Instant tray payout: the wallet records each collection ({id, type, denomination, multiplier}) checked by the
  // dozer's rules and pays it once by id, pricing it itself from the payout table (no amount ever comes from the game).
  collection: {
    validItem: (item: unknown) => validItem(item),
    value: (item: unknown) => {
      if (!validItem(item)) throw new Error('bad item');
      return itemValue(item);
    },
    maxItemValue: (max * BigInt(MAX_ITEM_BP)) / 10_000n,
    maxPending: 1000,
  },
};
