/**
 * Auto mode rules for Plinko. Pure (no timers, no DOM): the game asks canLaunch() before every drop and reports each
 * reservation and settlement. Portable.
 *
 * - rounds: number of balls to drop (0 = until stopped or a stop condition hits)
 * - stopOnProfit: stop once the SETTLED net of this run reaches +X
 * - stopOnLoss: never start a ball that could take the run below -X. The check counts stakes already in flight as
 *   lost (worst case), so balls in the air can never push the loss past the limit.
 * Stop is immediate for new drops; balls already in the air finish and settle normally (their stakes are reserved).
 */
export interface AutoConfig {
  rounds: number;
  stopOnProfit: bigint | null;
  stopOnLoss: bigint | null;
}
export type AutoStopReason = 'user' | 'rounds' | 'profit' | 'loss' | 'insufficient' | 'error';

export class AutoRun {
  launched = 0;
  settled = 0;
  net = 0n;
  inFlightStake = 0n;
  running = true;
  reason: AutoStopReason | null = null;
  constructor(readonly cfg: AutoConfig) {}
  stop(reason: AutoStopReason) {
    if (!this.running) return;
    this.running = false;
    this.reason = reason;
  }
  /** May the next ball (with this stake) be dropped? Stops the run, with a reason, when not. */
  canLaunch(stake: bigint): boolean {
    if (!this.running) return false;
    if (this.cfg.rounds > 0 && this.launched >= this.cfg.rounds) {
      this.stop('rounds');
      return false;
    }
    if (this.cfg.stopOnProfit !== null && this.net >= this.cfg.stopOnProfit) {
      this.stop('profit');
      return false;
    }
    if (this.cfg.stopOnLoss !== null && this.net - this.inFlightStake - stake < -this.cfg.stopOnLoss) {
      this.stop('loss');
      return false;
    }
    return true;
  }
  onReserved(stake: bigint) {
    this.launched++;
    this.inFlightStake += stake;
  }
  /** A reservation that failed after canLaunch said yes. */
  onReserveFailed(reason: AutoStopReason) {
    this.stop(reason);
  }
  onSettled(stake: bigint, payout: bigint) {
    this.settled++;
    this.inFlightStake -= stake;
    this.net += payout - stake;
    if (this.cfg.stopOnProfit !== null && this.net >= this.cfg.stopOnProfit) this.stop('profit');
    if (this.cfg.rounds > 0 && this.launched >= this.cfg.rounds) this.stop('rounds');
  }
  get done() {
    return !this.running && this.inFlightStake === 0n;
  }
}
