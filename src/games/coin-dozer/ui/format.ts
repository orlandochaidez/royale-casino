/** Compact RC display (truncates, never rounds up). Same rules as the hub formatter; kept local so the module stays portable. */
const UNITS: [bigint, string][] = [[10n ** 15n, 'Qa'], [10n ** 12n, 'T'], [10n ** 9n, 'B'], [10n ** 6n, 'M'], [10n ** 3n, 'K']];
const group = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
export function rc(v: bigint): string {
  const neg = v < 0n, a = neg ? -v : v;
  for (const [u, s] of UNITS)
    if (a >= u) {
      const t = (a * 100n) / u;
      const frac = (t % 100n).toString().padStart(2, '0').replace(/0+$/, '');
      return `${neg ? '-' : ''}${group((t / 100n).toString())}${frac ? '.' + frac : ''}${s}`;
    }
  return (neg ? '-' : '') + a.toString();
}
export const fullRC = (v: bigint) => (v < 0n ? '-' : '') + group((v < 0n ? -v : v).toString());
