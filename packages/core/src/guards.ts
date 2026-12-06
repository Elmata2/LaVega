/* The ONE place LaVega narrows `unknown` to the shapes almost every parser and
 * scrubber looks for. Pure by rule: no I/O, no allocation beyond the check. */

/** True for a plain object map: an object, not `null`, not an array. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True for a real, finite number (`NaN` and `Infinity` are not numbers a
 *  figure may carry). */
export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
