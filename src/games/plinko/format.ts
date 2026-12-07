/** RC display helpers for Plinko (same rules as the hub's shared formatter: compact, truncated, never rounded up). */
const UNITS: [bigint, string][] = [
  [10n ** 33n, 'Dc'], [10n ** 30n, 'No'], [10n ** 27n, 'Oc'], [10n ** 24n, 'Sp'], [10n ** 21n, 'Sx'], [10n ** 18n, 'Qi'],
  [10n ** 15n, 'Qa'], [10n ** 12n, 'T'], [10n ** 9n, 'B'], [10n ** 6n, 'M'], [10n ** 3n, 'K'],
];
const group = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
export function compact(v: bigint): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  for (const [u, s] of UNITS)
    if (a >= u) {
      const t = (a * 10n) / u;
      return `${neg ? '-' : ''}${group((t / 10n).toString())}${t % 10n ? '.' + (t % 10n).toString() : ''}${s}`;
    }
  return (neg ? '-' : '') + a.toString();
}
export const full = (v: bigint) => (v < 0n ? '-' : '') + group((v < 0n ? -v : v).toString());
export const signed = (v: bigint) => (v > 0n ? '+' : '') + compact(v);

/** Parse a bet typed by the player: "250000", "250,000", "250K", "1.5M", "2b". Null when unreadable. */
export function parseAmount(text: string): bigint | null {
  const t = text.trim().replace(/[,_\s]/g, '').toUpperCase().replace(/RC$/, '');
  const m = /^(\d+)(?:\.(\d+))?([KMBT]?)$/.exec(t);
  if (!m) return null;
  const mult = { '': 1n, K: 10n ** 3n, M: 10n ** 6n, B: 10n ** 9n, T: 10n ** 12n }[m[3] as '' | 'K' | 'M' | 'B' | 'T'];
  const frac = m[2] ?? '';
  if (frac && m[3] === '') return null; // no fractional coins
  const scale = 10n ** BigInt(frac.length);
  const v = (BigInt(m[1] + frac) * mult) / scale;
  if ((BigInt(m[1] + frac) * mult) % scale !== 0n) return null;
  return v;
}
