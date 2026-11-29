import { expect, test } from "vitest";
import { addMonthsIso, nextChargeDate } from "./subscriptionRows";

test("a month is added on the calendar and the day is clamped to the month end", () => {
  expect(addMonthsIso("2026-01-31", 1)).toBe("2026-02-28");
  expect(addMonthsIso("2026-11-15", 3)).toBe("2027-02-15");
  expect(addMonthsIso("2026-12-08", 12)).toBe("2027-12-08");
});

test("the next charge is the last one plus one cycle", () => {
  expect(nextChargeDate("2026-08-08", 30, "2026-08-16")).toBe("2026-09-08");
  expect(nextChargeDate("2026-08-06", 91, "2026-08-16")).toBe("2026-11-06");
});

test("no next charge for an unknown cycle or a stream that stopped", () => {
  expect(nextChargeDate("2026-08-08", 45, "2026-08-16")).toBeNull();
  expect(nextChargeDate("2026-03-08", 30, "2026-08-16")).toBeNull();
});
