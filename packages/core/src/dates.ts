import { DateTime } from "effect";

/* The ONE place LaVega does calendar arithmetic on ISO days and YYYY-MM keys.
 *
 * Pure by rule: every function takes the date it works on, so no clock is read
 * and no I/O is touched. All maths goes through Effect `DateTime` (UTC) or
 * `Date.UTC` on parsed parts — never `new Date(str)` — so a DST shift or a
 * machine timezone cannot move a day. */

const DAY_MS = 86_400_000;

/** Whole days from `from` to `to` (negative when `to` is earlier). Both may be
 *  a `YYYY-MM-DD` day or an ISO date-time. `NaN` when either cannot be parsed,
 *  so a caller comparing distances gets a false comparison instead of a throw. */
export function daysBetween(from: string, to: string): number {
  const a = DateTime.make(from);
  const b = DateTime.make(to);
  if (a._tag === "None" || b._tag === "None") return Number.NaN;
  return Math.round((DateTime.toEpochMillis(b.value) - DateTime.toEpochMillis(a.value)) / DAY_MS);
}

/** `iso` plus (or minus) whole days, as `YYYY-MM-DD`. */
export function addDays(iso: string, days: number): string {
  return DateTime.formatIso(DateTime.add(DateTime.makeUnsafe(iso.slice(0, 10)), { days })).slice(
    0,
    10,
  );
}

/** True for a real calendar date written `YYYY-MM-DD`: the day must survive a
 *  round trip through `DateTime` unchanged ("2026-02-30" does not). */
export function isIsoDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = DateTime.make(value);
  if (parsed._tag === "None") return false;
  return DateTime.formatIso(parsed.value).slice(0, 10) === value;
}

/** A `YYYY-MM` key shifted by `delta` months (positive or negative). */
export function shiftMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split("-").map(Number);
  const total = year! * 12 + (monthNumber! - 1) + delta;
  const shiftedYear = Math.floor(total / 12);
  const shiftedMonth = (((total % 12) + 12) % 12) + 1;
  return `${shiftedYear}-${String(shiftedMonth).padStart(2, "0")}`;
}

/** `iso` plus `n` calendar months as `YYYY-MM-DD`; the day clamps to the end of
 *  a shorter month (Jan 31 + 1 month = Feb 28, or 29 in a leap year). */
export function addMonths(iso: string, n: number): string {
  return DateTime.formatIso(DateTime.add(DateTime.makeUnsafe(iso), { months: n })).slice(0, 10);
}

/** The number of days in a calendar month, 1-indexed (`month1` = 2 for
 *  February). Day 0 of the NEXT month is this month's last day. */
export function daysInCalendarMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

/** The true length of a `YYYY-MM` month — the current month is a partial period,
 *  so its own day count is not the divisor. */
export function daysInMonth(month: string): number {
  const [year, monthNumber] = month.split("-").map(Number);
  return daysInCalendarMonth(year!, monthNumber!);
}

/** The last calendar day of a `YYYY-MM`, as `YYYY-MM-DD`. */
export function lastDayOfMonth(month: string): string {
  return `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
}

/** The UTC day and month keys of an instant. */
export function utcDateParts(now: Date = new Date()): { day: string; month: string } {
  const day = now.toISOString().slice(0, 10);
  return { day, month: day.slice(0, 7) };
}
