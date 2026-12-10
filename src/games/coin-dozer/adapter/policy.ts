/** Hub wallet policy for Royale Coin Dozer (registry + tests). Pure: no hub singletons, no rendering. */
import { DROP_COSTS, MAX_RETURN_MULTIPLE } from '../economy/config';
import { resolveRound, stakeOfRound, validateRound } from '../economy/payout';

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
    settlement: 'each drop round pays the tray (collections since the previous drop), recomputed by the wallet from the round data',
  },
};

export const dozerPolicy = {
  maxReturnMultiple: MAX_RETURN_MULTIPLE,
  resolve: (meta: unknown) => resolveRound(meta),
  stakeOf: (meta: unknown) => stakeOfRound(meta),
  limits: { minStake: min, maxStake: max },
  validate: (meta: unknown) => validateRound(meta),
};
