/** Session statistics for Plinko. Informational only: past drops say nothing about the next one. Portable. */
export interface DropRecord {
  roundId: string;
  rows: number;
  risk: string;
  bucket: number;
  multiplierBp: number;
  stake: bigint;
  payout: bigint;
}

export class PlinkoStats {
  recent: DropRecord[] = [];
  drops = 0;
  wagered = 0n;
  returned = 0n;
  largestMultiplierBp = 0;
  biggestPayout = 0n;
  /** bucket counts per rows setting */
  histogram: Record<number, number[]> = {};
  private seen = new Set<string>();
  constructor(private keep = 30) {}
  /** Record one settled drop. A round id is counted once, however many times it is reported. */
  record(d: DropRecord): boolean {
    if (this.seen.has(d.roundId)) return false;
    this.seen.add(d.roundId);
    this.drops++;
    this.wagered += d.stake;
    this.returned += d.payout;
    if (d.multiplierBp > this.largestMultiplierBp) this.largestMultiplierBp = d.multiplierBp;
    if (d.payout > this.biggestPayout) this.biggestPayout = d.payout;
    const h = (this.histogram[d.rows] ??= Array(d.rows + 1).fill(0));
    h[d.bucket]++;
    this.recent.unshift(d);
    if (this.recent.length > this.keep) this.recent.length = this.keep;
    return true;
  }
  get net() {
    return this.returned - this.wagered;
  }
  reset() {
    Object.assign(this, new PlinkoStats(this.keep));
  }
}
