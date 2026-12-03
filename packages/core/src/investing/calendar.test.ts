import { expect, test } from "vitest";
import {
  MAX_MISSED_BUSINESS_DAYS,
  businessDateRange,
  businessDaysAfter,
  isPriceFresh,
} from "./calendar.js";

const DAY_MS = 86_400_000;

/* Independent oracle: walk the real UTC calendar one day at a time. Nothing
 * here shares code with the closed-form implementation under test. */
function startOf(iso: string): number {
  return Date.parse(`${iso}T00:00:00Z`);
}

function isoOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function isWeekendAt(ms: number): boolean {
  const weekday = new Date(ms).getUTCDay();
  return weekday === 0 || weekday === 6;
}

function bruteDates(from: string, to: string): string[] {
  const dates: string[] = [];
  for (let ms = startOf(from); ms <= startOf(to); ms += DAY_MS) {
    if (!isWeekendAt(ms)) dates.push(isoOf(ms));
  }
  return dates;
}

function bruteBusinessDaysAfter(from: string, to: string): number {
  return bruteDates(from, to).filter((date) => date > from).length;
}

/** Prefix-count oracle over one window, so every day pair can be checked
 *  without re-walking the calendar per pair. */
function pairOracle(first: string, last: string): (from: string, to: string) => number {
  const days: string[] = [];
  const cumulative: number[] = [0];
  for (let ms = startOf(first); ms <= startOf(last); ms += DAY_MS) {
    days.push(isoOf(ms));
    cumulative.push(cumulative.at(-1)! + (isWeekendAt(ms) ? 0 : 1));
  }
  const index = new Map(days.map((day, position) => [day, position]));
  return (from, to) =>
    Math.max(0, cumulative[index.get(to)! + 1]! - cumulative[index.get(from)! + 1]!);
}

function steps(start: string, days: number): string {
  return isoOf(startOf(start) + days * DAY_MS);
}

/** One Monday per weekday, 2026-09-07 is a Monday. */
function weekdayStarts(): string[] {
  return [0, 1, 2, 3, 4, 5, 6].map((offset) => steps("2026-09-07", offset));
}

test("the seven weekday starts really are seven different weekdays", () => {
  const weekdays = weekdayStarts().map((day) => new Date(startOf(day)).getUTCDay());
  expect(weekdays).toEqual([1, 2, 3, 4, 5, 6, 0]);
});

test("businessDaysAfter matches the day walk from every weekday across 0..400 day spans", () => {
  for (const from of weekdayStarts()) {
    for (let span = 0; span <= 400; span += 1) {
      const to = steps(from, span);
      expect(businessDaysAfter(from, to), `${from} -> ${to}`).toBe(
        bruteBusinessDaysAfter(from, to),
      );
    }
  }
});

test("businessDaysAfter matches the day walk for every pair across three years", () => {
  const oracle = pairOracle("2024-01-01", "2026-12-31");
  const days: string[] = [];
  for (let ms = startOf("2024-01-01"); ms <= startOf("2026-12-31"); ms += DAY_MS) {
    days.push(isoOf(ms));
  }
  for (const from of days) {
    for (const to of days) {
      if (businessDaysAfter(from, to) !== oracle(from, to)) {
        throw new Error(`businessDaysAfter(${from}, ${to}) drifted from the day walk`);
      }
    }
  }
});

test("businessDaysAfter matches the day walk across sampled multi-decade pairs", () => {
  const oracle = pairOracle("2000-01-01", "2020-12-31");
  const days: string[] = [];
  for (let ms = startOf("2000-01-01"); ms <= startOf("2020-12-31"); ms += DAY_MS) {
    days.push(isoOf(ms));
  }
  const starts = days.filter((_, position) => position % 11 === 0);
  const ends = days.filter((_, position) => position % 13 === 0);
  for (const from of starts) {
    for (const to of ends) {
      if (businessDaysAfter(from, to) !== oracle(from, to)) {
        throw new Error(`businessDaysAfter(${from}, ${to}) drifted from the day walk`);
      }
    }
  }
});

test("leap days count like any other weekday", () => {
  // 2024-02-28 is a Wednesday: Thu 29th, Fri 1st, Mon 4th, Tue 5th.
  expect(businessDaysAfter("2024-02-28", "2024-03-05")).toBe(4);
  expect(businessDaysAfter("2024-02-28", "2024-02-29")).toBe(1);
  expect(businessDaysAfter("2023-02-28", "2023-03-01")).toBe(1);
  // A century that is not a leap year has no 29 February.
  expect(businessDateRange("2100-02-28", "2100-03-01")).toHaveLength(
    bruteDates("2100-02-28", "2100-03-01").length,
  );
});

test("a five-business-day gap is fresh and six is not", () => {
  // 2026-09-07 (Mon) -> 2026-09-14 (Mon) is five sessions.
  expect(businessDaysAfter("2026-09-07", "2026-09-14")).toBe(5);
  expect(isPriceFresh("2026-09-07", "2026-09-14")).toBe(true);
  expect(businessDaysAfter("2026-09-04", "2026-09-14")).toBe(6);
  expect(isPriceFresh("2026-09-04", "2026-09-14")).toBe(false);
  expect(MAX_MISSED_BUSINESS_DAYS).toBe(5);
});

test("the freshness window can be overridden without changing the calendar", () => {
  expect(isPriceFresh("2026-09-04", "2026-09-14", 6)).toBe(true);
  expect(isPriceFresh("2026-09-14", "2026-09-14", 0)).toBe(true);
  expect(isPriceFresh("2026-09-11", "2026-09-14", 0)).toBe(false);
});

test("a bar dated after the as-of day is zero business days old, as before", () => {
  // Call sites filter out bars after the date being valued, so this only
  // documents the existing ordering rule: nothing is missed in the future.
  expect(businessDaysAfter("2026-09-21", "2026-09-14")).toBe(0);
  expect(isPriceFresh("2026-09-21", "2026-09-14")).toBe(true);
});

test("a range with no weekday is empty", () => {
  // 2026-09-12 is a Saturday, 2026-09-13 a Sunday.
  expect(businessDateRange("2026-09-12", "2026-09-13")).toEqual([]);
  expect(businessDaysAfter("2026-09-12", "2026-09-13")).toBe(0);
  expect(businessDaysAfter("2026-09-11", "2026-09-12")).toBe(0);
});

test("a one-day range keeps the weekday and drops the weekend", () => {
  expect(businessDateRange("2026-09-14", "2026-09-14")).toEqual(["2026-09-14"]);
  expect(businessDateRange("2026-09-13", "2026-09-13")).toEqual([]);
  expect(businessDateRange("2026-09-12", "2026-09-12")).toEqual([]);
  expect(businessDaysAfter("2026-09-14", "2026-09-14")).toBe(0);
});

test("a reversed range is empty and counts nothing", () => {
  expect(businessDateRange("2026-09-14", "2026-09-07")).toEqual([]);
  expect(businessDaysAfter("2026-09-14", "2026-09-07")).toBe(0);
});

test("a multi-decade range matches the day walk", () => {
  const from = "2000-01-03";
  const to = "2020-01-03";
  const range = businessDateRange(from, to);
  expect(range).toEqual(bruteDates(from, to));
  expect(range[0]).toBe(from);
  expect(range.at(-1)).toBe(to);
  expect(businessDaysAfter(from, to)).toBe(range.length - 1);
});

test("every weekday range matches the day walk", () => {
  for (const from of weekdayStarts()) {
    for (let span = 0; span <= 40; span += 1) {
      const to = steps(from, span);
      expect(businessDateRange(from, to), `${from} -> ${to}`).toEqual(bruteDates(from, to));
    }
  }
});

const MALFORMED = [
  "",
  "garbage",
  "2026-02-30",
  "2026-01-02T10:00:00Z",
  "2026-13-01",
  "2026-00-10",
  "2026-01-00",
  "2026-04-31",
  "2026-2-3",
  " 2026-01-02",
  "2026-01-02 ",
  "0000-00-00",
  "2026/01/02",
];

test("a malformed day yields no range, no count and no fresh price", () => {
  for (const bad of MALFORMED) {
    expect(businessDateRange(bad, "2026-01-02"), bad).toEqual([]);
    expect(businessDateRange("2026-01-02", bad), bad).toEqual([]);
    expect(businessDaysAfter(bad, "2026-01-02"), bad).toBeNaN();
    expect(businessDaysAfter("2026-01-02", bad), bad).toBeNaN();
    expect(isPriceFresh(bad, "2026-01-02"), bad).toBe(false);
    expect(isPriceFresh("2026-01-02", bad), bad).toBe(false);
  }
});

test("the reported silent-freshness hole stays closed", () => {
  expect(isPriceFresh("garbage", "2026-01-02")).toBe(false);
  expect(businessDateRange("garbage", "2026-01-02")).toEqual([]);
});

test("a valid day is still accepted, including month and year edges", () => {
  expect(businessDateRange("2024-02-29", "2024-02-29")).toEqual(["2024-02-29"]);
  expect(businessDateRange("2026-01-01", "2026-01-02")).toEqual(["2026-01-01", "2026-01-02"]);
  expect(businessDateRange("2026-12-31", "2026-12-31")).toEqual(["2026-12-31"]);
  expect(businessDateRange("9999-12-31", "9999-12-31")).toEqual(["9999-12-31"]);
  expect(businessDateRange("1000-01-01", "1000-01-01")).toEqual(["1000-01-01"]);
});
