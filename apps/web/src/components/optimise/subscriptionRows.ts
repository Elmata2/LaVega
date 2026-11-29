/* Pure helpers for the subscription list. Calendar arithmetic on the ISO
 * string, so nothing here reads a clock: the caller passes `asOf`. */

const MONTHS_PER_CADENCE: Readonly<Record<number, number>> = {
  30: 1,
  61: 2,
  91: 3,
  182: 6,
  365: 12,
};

const pad = (n: number) => String(n).padStart(2, "0");

function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

/** `date` plus `months` calendar months; the day is clamped to the month's end. */
export function addMonthsIso(date: string, months: number): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const d = Number(date.slice(8, 10));
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${pad(nm)}-${pad(Math.min(d, daysInMonth(ny, nm)))}`;
}

/** When the next charge is expected: the last charge plus one cycle. Null when
 *  the cycle is not one the detector knows, or when that date has already
 *  passed (a stream that stopped must not promise a charge). */
export function nextChargeDate(lastDate: string, cadenceDays: number, asOf: string): string | null {
  const months = MONTHS_PER_CADENCE[cadenceDays];
  if (months === undefined) return null;
  const next = addMonthsIso(lastDate, months);
  return next >= asOf ? next : null;
}
