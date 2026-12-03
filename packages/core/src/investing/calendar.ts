/* Calendar arithmetic on price-bar dates. Every string entry point parses a
 * strict `YYYY-MM-DD` day through integer Gregorian math, so a timestamp, an
 * empty string or a day that does not exist (2026-02-30) is rejected instead of
 * silently becoming Invalid Date. */

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAYS_PER_WEEK = 7;
const BUSINESS_DAYS_PER_WEEK = 5;
const SATURDAY = 6;
const SUNDAY = 0;
/** 1970-01-01 is a Thursday, so epoch day 0 has Sunday-based weekday 4. */
const EPOCH_WEEKDAY = 4;
const CIVIL_EPOCH_OFFSET = 719_468;

function floorDivide(value: number, divisor: number): number {
  return Math.floor(value / divisor);
}

/** Days from 1970-01-01 to a proleptic-Gregorian civil date (Howard Hinnant's
 *  algorithm). Integer math only: no Date, no timezone, no two-digit-year
 *  remapping. */
function daysFromCivil(year: number, month: number, day: number): number {
  const shiftedYear = month <= 2 ? year - 1 : year;
  const era = floorDivide(shiftedYear, 400);
  const yearOfEra = shiftedYear - era * 400;
  const monthOfYear = (month + 9) % 12;
  const dayOfYear = floorDivide(153 * monthOfYear + 2, 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 + floorDivide(yearOfEra, 4) - floorDivide(yearOfEra, 100) + dayOfYear;
  return era * 146_097 + dayOfEra - CIVIL_EPOCH_OFFSET;
}

/** Inverse of `daysFromCivil`. */
function civilFromDays(days: number): [year: number, month: number, day: number] {
  const shifted = days + CIVIL_EPOCH_OFFSET;
  const era = floorDivide(shifted, 146_097);
  const dayOfEra = shifted - era * 146_097;
  const yearOfEra = floorDivide(
    dayOfEra -
      floorDivide(dayOfEra, 1_460) +
      floorDivide(dayOfEra, 36_524) -
      floorDivide(dayOfEra, 146_096),
    365,
  );
  const year = yearOfEra + era * 400;
  const dayOfYear =
    dayOfEra - (365 * yearOfEra + floorDivide(yearOfEra, 4) - floorDivide(yearOfEra, 100));
  const monthIndex = floorDivide(5 * dayOfYear + 2, 153);
  const day = dayOfYear - floorDivide(153 * monthIndex + 2, 5) + 1;
  const month = monthIndex < 10 ? monthIndex + 3 : monthIndex - 9;
  return [month <= 2 ? year + 1 : year, month, day];
}

/** Epoch day for a strict `YYYY-MM-DD` day, or null when the string is not
 *  exactly that shape or does not name a real calendar day. The round trip
 *  through `civilFromDays` is what rejects 2026-02-30 and 2026-13-01. */
function parseDay(value: string): number | null {
  const match = ISO_DAY.exec(value);
  if (!match) return null;
  const year = Number(match[1]!);
  const month = Number(match[2]!);
  const day = Number(match[3]!);
  const epochDay = daysFromCivil(year, month, day);
  const [roundYear, roundMonth, roundDay] = civilFromDays(epochDay);
  return roundYear === year && roundMonth === month && roundDay === day ? epochDay : null;
}

function formatDay(epochDay: number): string {
  const [year, month, day] = civilFromDays(epochDay);
  const paddedYear = String(year).padStart(4, "0");
  return `${paddedYear}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function weekdayOf(epochDay: number): number {
  const shifted = (epochDay + EPOCH_WEEKDAY) % DAYS_PER_WEEK;
  return shifted < 0 ? shifted + DAYS_PER_WEEK : shifted;
}

function isWeekendDay(epochDay: number): boolean {
  const weekday = weekdayOf(epochDay);
  return weekday === SUNDAY || weekday === SATURDAY;
}

function isWeekday(epochDay: number): boolean {
  return !isWeekendDay(epochDay);
}

/** Weekdays in the inclusive day window `first`..`last` (`last >= first`), in
 *  closed form: whole weeks contribute five each, and at most six remainder
 *  days are checked. */
function countWeekdaysInclusive(first: number, last: number): number {
  const length = last - first + 1;
  const wholeWeeks = floorDivide(length, DAYS_PER_WEEK);
  const remainder = length - wholeWeeks * DAYS_PER_WEEK;
  const firstWeekday = weekdayOf(first);
  let count = wholeWeeks * BUSINESS_DAYS_PER_WEEK;
  for (let offset = 0; offset < remainder; offset += 1) {
    const weekday = (firstWeekday + offset) % DAYS_PER_WEEK;
    if (weekday !== SUNDAY && weekday !== SATURDAY) count += 1;
  }
  return count;
}

export function isBusinessDay(date: Date): boolean {
  const day = date.getUTCDay();
  return day !== SUNDAY && day !== SATURDAY;
}

/** Weekday days in `from`..`to`, both dates included. Empty, reversed or
 *  malformed bounds yield no dates rather than a wrong range. */
export function businessDateRange(from: string, to: string): string[] {
  const first = parseDay(from);
  const last = parseDay(to);
  if (first === null || last === null || first > last) return [];
  const dates: string[] = [];
  for (let epochDay = first; epochDay <= last; epochDay += 1) {
    if (isWeekday(epochDay)) dates.push(formatDay(epochDay));
  }
  return dates;
}

/** Count Monday-to-Friday dates after `from`, through and including `to`.
 *  NaN when either bound is not a strict `YYYY-MM-DD` day, so an unreadable
 *  price date can never be read as fresh. A `to` at or before `from` is 0. */
export function businessDaysAfter(from: string, to: string): number {
  const first = parseDay(from);
  const last = parseDay(to);
  if (first === null || last === null) return Number.NaN;
  if (last <= first) return 0;
  return countWeekdaysInclusive(first + 1, last);
}

/** Bars older than this many business days stop backing a value. */
export const MAX_MISSED_BUSINESS_DAYS = 5;

/** A bar still backs a value on `asOf` when at most five business days old.
 *  An unreadable date is never fresh. A bar dated after `asOf` counts as zero
 *  business days old, which the call sites already prevent by only ever
 *  passing a bar at or before the date being valued. */
export function isPriceFresh(
  barDate: string,
  asOfDate: string,
  maxBusinessDays = MAX_MISSED_BUSINESS_DAYS,
): boolean {
  const missed = businessDaysAfter(barDate, asOfDate);
  return Number.isFinite(missed) && missed <= maxBusinessDays;
}
