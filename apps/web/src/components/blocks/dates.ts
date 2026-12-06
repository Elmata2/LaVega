/* Calendar maths the homescreen blocks share, as pure functions.
 *
 * All dates are ISO "YYYY-MM-DD" and are parsed through Date.UTC, never
 * `new Date(iso)` in a local timezone: a position graph that silently shifts a
 * day west of Greenwich would put a transaction in the wrong bucket, and the
 * weekday block's whole point ("which day costs me money") would be off by one
 * for half the world.
 *
 * Nothing here reads the clock — the caller passes `asOf`, the same rule
 * packages/core follows. */

import { addDays, daysBetween, lastDayOfMonth, shiftMonth as shiftMonthCore } from "@lavega/core";

/** Every date this module handles is read as UTC parts, never `new Date(iso)`
 *  in a local timezone. */
function utc(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

/** "2026-08-16" shifted by n days (negative goes back). */
export const shiftDate = addDays;

export { daysBetween };

/** 0 = maandag … 6 = zondag. Monday-first, because a Dutch week starts there
 *  and the "Friday is expensive" reading depends on the week reading left to
 *  right the way the owner thinks of it. */
export function weekdayIndex(iso: string): number {
  return (new Date(utc(iso)).getUTCDay() + 6) % 7;
}

/** Monday-first weekday names, short and long. */
export const WEEKDAYS_SHORT_NL = ["ma", "di", "wo", "do", "vr", "za", "zo"];
export const WEEKDAYS_NL = [
  "Maandag",
  "Dinsdag",
  "Woensdag",
  "Donderdag",
  "Vrijdag",
  "Zaterdag",
  "Zondag",
];

const MONTHS_SHORT_NL = [
  "jan",
  "feb",
  "mrt",
  "apr",
  "mei",
  "jun",
  "jul",
  "aug",
  "sep",
  "okt",
  "nov",
  "dec",
];

/** "2026-08-11" -> "11 aug". The year is left off on purpose: these labels sit
 *  on an axis or in a list where the year is already established. */
export function dayLabelNL(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  const month = MONTHS_SHORT_NL[m - 1];
  return month ? `${d} ${month}` : iso;
}

/** Step a "YYYY-MM" back by n months. The sign is this module's own: its
 *  callers count months DOWN, so `shiftMonth(m, -1)` is the next month
 *  forward. `@lavega/core` adds, hence the negation. */
export function shiftMonth(ym: string, n: number): string {
  return shiftMonthCore(ym, -n);
}

/** First and last calendar day of a "YYYY-MM". */
export function monthFirstDay(ym: string): string {
  return `${ym}-01`;
}
export const monthLastDay = lastDayOfMonth;

/** The Monday of the week `iso` falls in. Monday-first, like weekdayIndex. */
export function mondayOf(iso: string): string {
  return shiftDate(iso, -weekdayIndex(iso));
}
