import { expect, test } from "vitest";
import { heldStatedNames, statedCardRows, statedPackageSet, yearlyFeeTotal } from "./statedCards";

const labels = { credit: "Een andere kaart", debit: "Een andere pas" };
const none = new Set<string>();

test("Amex Gold: monthly fee turned into a yearly figure, fx and points with dates", () => {
  const [row] = statedCardRows(["american-express-gold-card"], [], none, labels, "Onbekende kaart");
  expect(row!.name).toContain("Gold");
  expect(row!.yearlyFee).toMatchObject({
    value: 24000,
    checkedAt: "2024-07-04",
  });
  expect(row!.yearlyFee!.sourceUrl).toContain("americanexpress.com");
  expect(row!.fxFeePct).toMatchObject({ value: 2.5, checkedAt: "2022-03-01" });
  expect(row!.pointsPerEuro).toMatchObject({
    value: 1,
    checkedAt: "2026-08-20",
  });
});

test("other keeps only its name; unknown id gets the fallback", () => {
  const rows = statedCardRows(["other", "gone-card"], ["other"], none, labels, "Onbekende kaart");
  expect(rows.map((r) => [r.kind, r.name])).toEqual([
    ["credit", "Een andere kaart"],
    ["credit", "Onbekende kaart"],
    ["debit", "Een andere pas"],
  ]);
  for (const r of rows)
    expect([r.yearlyFee, r.fxFeePct, r.pointsPerEuro]).toEqual([null, null, null]);
});

test("held catalogue ids are dropped", () => {
  const rows = statedCardRows(
    ["american-express-gold-card", "other"],
    [],
    new Set(["american-express-gold-card"]),
    labels,
    "x",
  );
  expect(rows.map((r) => r.id)).toEqual(["other"]);
});

test("heldStatedNames names the stated cards the bank data already holds, once each", () => {
  const held = new Set(["ing-betaalpas", "american-express-gold-card"]);
  expect(
    heldStatedNames(
      ["american-express-gold-card", "other"],
      ["ing-betaalpas", "ing-betaalpas", "sns-betaalpas"],
      held,
      labels,
    ),
  ).toEqual(["American Express Gold Card", "ING betaalpas"]);
});

test("repeated ids in a list are one row, so the fee is not counted twice", () => {
  const rows = statedCardRows(
    ["american-express-gold-card", "american-express-gold-card"],
    ["other", "other"],
    none,
    labels,
    "x",
  );
  expect(rows.map((r) => r.id)).toEqual(["american-express-gold-card", "other"]);
  expect(yearlyFeeTotal(rows).totalCents).toBe(24000);
});

test("a fee billed per year is kept as it is", () => {
  const [row] = statedCardRows(["sns-creditcard"], [], none, labels, "x");
  expect(row!.yearlyFee).toMatchObject({ value: 3750, billed: { cents: 3750, period: "jaar" } });
});

test("a field the coverage check rejects is null, not a number", () => {
  // ING Platinumcard: the ING Punten earn table does not name it, so the field stays empty.
  const [row] = statedCardRows(["ing-platinumcard"], [], none, labels, "x");
  expect(row!.pointsPerEuro).toBeNull();
});

test("fee total counts known fees and says how many were left out", () => {
  const rows = statedCardRows(
    ["american-express-gold-card", "other", "gone"],
    [],
    none,
    labels,
    "x",
  );
  expect(yearlyFeeTotal(rows)).toEqual({ totalCents: 24000, unknownCount: 2 });
});

test("a stated card whose fee the comparison changes is unknown here, not its base fee, until the plan is held", () => {
  const rows = (ids: string[], packages = new Map<string, "stated">()) =>
    statedCardRows(ids, [], none, labels, "x", packages);
  // bunq: its rate needs a plan. Amex Blue: a minimum spend decides the fee.
  for (const id of ["bunq-creditcard", "american-express-blue-card"])
    expect(rows([id])[0]!.yearlyFee, id).toBeNull();
  // a held bunq plan makes the card's own fee the known base fee (0)
  expect(rows(["bunq-creditcard"], new Map([["bunq-core", "stated"]]))[0]!.yearlyFee).toMatchObject(
    {
      value: 0,
    },
  );
  // the minimum-spend fee stays unknown whatever the packages are
  expect(
    rows(["american-express-blue-card"], new Map([["bunq-core", "stated"]]))[0]!.yearlyFee,
  ).toBeNull();
  // an ordinary package card (Rabo) shows its base fee, as the table does
  expect(rows(["rabobank-creditcard"])[0]!.yearlyFee).toMatchObject({ value: 2400 });
});

test("the upper block's package set carries the picked packages as stated, and the stated debit rows too", () => {
  const set = statedPackageSet({
    statedCredit: ["ing-creditcard-more"],
    statedDebit: ["bunq-pro-betaalpas"],
    heldIds: [],
    statedPackages: ["rabo-standaard"],
  });
  expect(set.get("rabo-standaard")).toBe("stated");
  expect(set.get("bunq-pro")).toBe("stated");
  // dropping statedPackages (the wiring defect) would leave the Rabo package out
  expect(
    statedPackageSet({ statedCredit: [], statedDebit: [], heldIds: [], statedPackages: [] }).has(
      "rabo-standaard",
    ),
  ).toBe(false);
});
