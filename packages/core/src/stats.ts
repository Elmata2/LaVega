/* The ONE place LaVega computes the two descriptive statistics its detectors
 * share. Pure by rule: no I/O, no clock. */

/** Arithmetic mean. `NaN` on an empty list, which is what a caller dividing by
 *  a count it never checked should get — not a silent zero. */
export function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Sample standard deviation, Bessel-corrected (`n - 1` denominator) — the
 *  standard convention for a spread estimated from a sample, and the stricter
 *  bias at the minimum n=3 case. Returns 0 for fewer than two values. */
export function std(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const average = mean(values);
  const variance =
    values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}
