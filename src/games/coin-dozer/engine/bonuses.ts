/**
 * Christmas bonus rules (pure, deterministic, saved with the machine). Every bonus is triggered by a coin that
 * physically fell off the front edge; payouts still go through economy/payout.ts.
 *
 *  - Snowflake      -> Candy Cane Multiplier: the next N bronze/silver/gold coins collected pay x2.
 *  - Golden Bell    -> Santa's Gold Rush: gold coins are released onto the playfield.
 *  - Present        -> mystery: cash, or Present Rain (free coins rain down).
 *  - Star           -> star meter; a full meter starts the Christmas bonus round (free coins + Candy Cane).
 *  - One of each special (tree, present, snowflake, bell, star) -> Christmas Jackpot.
 *  - Any single collection worth >= BONUS.celebrateBp -> Snowfall Celebration (visuals and sound only).
 */
import { BONUS, SPECIAL, type CoinType, type SpecialCoin } from '../economy/config';
import { isMultEligible, itemBp, presentOutcome, type PayItem } from '../economy/payout';

export interface SpawnReq {
  /** coin type, or 'drop-odds' to draw a regular coin with the normal drop odds at spawn time */
  t: CoinType | 'drop-odds';
  d: string;
  why: BonusKind;
}
export type BonusKind = 'present-rain' | 'gold-rush' | 'candy-cane' | 'christmas-round' | 'jackpot' | 'celebration';
export interface BonusState {
  candy: number;
  stars: number;
  set: SpecialCoin[];
  queue: SpawnReq[];
}
export const newBonusState = (): BonusState => ({ candy: 0, stars: 0, set: [], queue: [] });

export interface CollectResult {
  items: PayItem[];
  triggered: BonusKind[];
}

/** Apply one front-edge collection to the bonus state; returns what it pays (items) and what it triggered. */
export function collect(st: BonusState, coin: { uid: string; t: CoinType; d: string }): CollectResult {
  const triggered: BonusKind[] = [];
  let m = 1;
  if (isMultEligible(coin.t) && st.candy > 0) {
    m = BONUS.candyCane.mult;
    st.candy--;
  }
  const items: PayItem[] = [{ id: coin.uid, t: coin.t, d: coin.d, m }];
  switch (coin.t) {
    case 'snowflake':
      st.candy = Math.min(st.candy + BONUS.candyCane.coins, BONUS.candyCane.coins * 4);
      triggered.push('candy-cane');
      break;
    case 'bell':
      for (let i = 0; i < BONUS.goldRush.coins; i++) st.queue.push({ t: 'gold', d: coin.d, why: 'gold-rush' });
      triggered.push('gold-rush');
      break;
    case 'present':
      if (presentOutcome(coin.uid).kind === 'rain') {
        for (let i = 0; i < BONUS.presentRain.coins; i++) st.queue.push({ t: 'drop-odds', d: coin.d, why: 'present-rain' });
        triggered.push('present-rain');
      }
      break;
    case 'star':
      st.stars++;
      if (st.stars >= BONUS.stars.needed) {
        st.stars -= BONUS.stars.needed;
        for (let i = 0; i < BONUS.stars.roundCoins; i++) st.queue.push({ t: 'drop-odds', d: coin.d, why: 'christmas-round' });
        st.candy = Math.min(st.candy + BONUS.candyCane.coins, BONUS.candyCane.coins * 4);
        triggered.push('christmas-round');
      }
      break;
  }
  if ((SPECIAL as readonly string[]).includes(coin.t)) {
    const s = coin.t as SpecialCoin;
    if (!st.set.includes(s)) st.set.push(s);
    if (st.set.length === SPECIAL.length) {
      st.set = [];
      items.push({ id: coin.uid + ':jp', t: 'jackpot', d: coin.d, m: 1 });
      triggered.push('jackpot');
    }
  }
  if (items.some((it) => itemBp(it) >= BONUS.celebrateBp)) triggered.push('celebration');
  return { items, triggered };
}

export function validBonusState(b: unknown): b is BonusState {
  if (!b || typeof b !== 'object') return false;
  const x = b as BonusState;
  return (
    Number.isInteger(x.candy) && x.candy >= 0 && x.candy <= 1000 &&
    Number.isInteger(x.stars) && x.stars >= 0 && x.stars < 100 &&
    Array.isArray(x.set) && x.set.every((s) => (SPECIAL as readonly string[]).includes(s)) &&
    Array.isArray(x.queue) && x.queue.length < 2000
  );
}
