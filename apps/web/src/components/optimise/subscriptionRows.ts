/* Pure helpers for the subscription list. Calendar arithmetic on the ISO
 * string, so nothing here reads a clock: the caller passes `asOf`. */

import { addMonths } from "@lavega/core";

const MONTHS_PER_CADENCE: Readonly<Record<number, number>> = {
  30: 1,
  61: 2,
  91: 3,
  182: 6,
  365: 12,
};

/** `date` plus `months` calendar months; the day is clamped to the month's end. */
export const addMonthsIso = addMonths;

/** When the next charge is expected: the last charge plus one cycle. Null when
 *  the cycle is not one the detector knows, or when that date has already
 *  passed (a stream that stopped must not promise a charge). */
export function nextChargeDate(lastDate: string, cadenceDays: number, asOf: string): string | null {
  const months = MONTHS_PER_CADENCE[cadenceDays];
  if (months === undefined) return null;
  const next = addMonthsIso(lastDate, months);
  return next >= asOf ? next : null;
}
