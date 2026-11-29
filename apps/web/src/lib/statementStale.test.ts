import { describe, expect, it } from "vitest";
import type { Account } from "@lavega/core";
import { isOlderThan, needsNewStatement, STATEMENT_STALE_DAYS } from "./statementStale.js";

const acc = (p: Partial<Account>): Account =>
  ({
    key: "k",
    name: "Amex",
    bank: "American Express",
    entity: "",
    balance: null,
    ...p,
  }) as Account;

const TODAY = "2026-11-29";

describe("needsNewStatement", () => {
  it("is 35 days", () => expect(STATEMENT_STALE_DAYS).toBe(35));

  it("is false for an account that is not fed by a file", () => {
    expect(needsNewStatement(acc({}), null, TODAY)).toBe(false);
    expect(needsNewStatement(acc({ source: undefined }), "2020-01-01", TODAY)).toBe(false);
  });

  it("is true when a file account has no transaction and no balance date", () => {
    expect(needsNewStatement(acc({ source: "file" }), null, TODAY)).toBe(true);
  });

  it("is false when the newest transaction is 35 days old or less", () => {
    expect(needsNewStatement(acc({ source: "file" }), "2026-10-25", TODAY)).toBe(false);
  });

  it("is true when the newest transaction is 36 days old", () => {
    expect(needsNewStatement(acc({ source: "file" }), "2026-10-24", TODAY)).toBe(true);
  });

  it("uses the balance date when it is newer than the newest transaction", () => {
    expect(
      needsNewStatement(acc({ source: "file", balanceDate: "2026-11-20" }), "2026-08-01", TODAY),
    ).toBe(false);
  });

  it("uses the transaction when it is newer than the balance date", () => {
    expect(
      needsNewStatement(acc({ source: "file", balanceDate: "2026-08-01" }), "2026-11-20", TODAY),
    ).toBe(false);
  });

  it("is true when both dates are old", () => {
    expect(
      needsNewStatement(acc({ source: "file", balanceDate: "2026-08-01" }), "2026-09-01", TODAY),
    ).toBe(true);
  });

  it("is true for an unreadable date, and false for a date in the future", () => {
    expect(needsNewStatement(acc({ source: "file", balanceDate: "xx" }), null, TODAY)).toBe(true);
    expect(needsNewStatement(acc({ source: "file" }), "2027-01-01", TODAY)).toBe(false);
  });
});

describe("isOlderThan", () => {
  it("compares whole days", () => {
    expect(isOlderThan("2026-10-25", TODAY, 35)).toBe(false);
    expect(isOlderThan("2026-10-24", TODAY, 35)).toBe(true);
  });
  it("is false for unreadable input", () => {
    expect(isOlderThan("xx", TODAY, 35)).toBe(false);
    expect(isOlderThan("2026-01-01", "xx", 35)).toBe(false);
  });
});
