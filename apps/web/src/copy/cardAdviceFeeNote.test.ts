import { expect, test } from "vitest";
import type { FeeNote } from "@lavega/core";
import { cardAdviceCopy } from "./cardAdvice";
import type { PlanFmt } from "./plan/shared.js";

const f = { eurExact: (c: number) => `EUR ${(c / 100).toFixed(2)}` } as unknown as PlanFmt;
const note = (o: Partial<Extract<FeeNote, { kind: "package" }>> = {}): FeeNote => ({
  kind: "package",
  name: "ANWB-lidmaatschap",
  packageId: "anwb-lidmaatschap",
  yearlyCents: 1_775,
  asOf: "2026-01-01",
  sourceUrl: null,
  applied: true,
  membership: true,
  forRate: false,
  alternative: null,
  seenPlan: null,
  ...o,
});

test("a membership note says membership, not package, in Dutch and English", () => {
  for (const locale of ["nl", "en"] as const) {
    for (const applied of [true, false]) {
      const t = cardAdviceCopy[locale].feeNoteLine(note({ applied }), 0, f);
      expect(t, `${locale} ${applied}`).toContain(
        locale === "nl" ? "ANWB-lidmaatschap" : "ANWB membership",
      );
      expect(t, `${locale} ${applied}`).toContain("EUR 17.75");
      expect(t, `${locale} ${applied}`).not.toMatch(/pakket|package/i);
    }
  }
});

test("the English membership note reads as English", () => {
  for (const applied of [true, false]) {
    const t = cardAdviceCopy.en.feeNoteLine(note({ applied }), 0, f);
    expect(t).toContain("needs an ANWB membership");
    expect(t).not.toMatch(/lidmaatschap/i);
  }
});

test("a bank package note still says package", () => {
  const t = cardAdviceCopy.nl.feeNoteLine(
    note({ name: "Rabo Standaard", membership: false }),
    0,
    f,
  );
  expect(t).toMatch(/pakket Rabo Standaard/);
});

test("a plan the card's rate needs: neutral about plans the engine cannot see, and the free way in is named", () => {
  const free = { name: "bunq Free", limitCents: 100_000, overPct: 1.5 };
  const rate = (applied: boolean, seenPlan: "paid" | "free" | null) =>
    note({
      name: "bunq Core",
      membership: false,
      forRate: true,
      alternative: free,
      yearlyCents: 4_788,
      applied,
      seenPlan,
    });
  const f2 = {
    eurExact: (c: number) => `EUR ${(c / 100).toFixed(2)}`,
    eur: (c: number) => `EUR ${Math.round(c / 100)}`,
    points: (pp: number) => `PCT(${pp})`,
  } as unknown as PlanFmt;
  for (const locale of ["nl", "en"] as const) {
    const line = (n: FeeNote) => cardAdviceCopy[locale].feeNoteLine(n, 0, f2);
    // No plan seen: price added, subtract-if-you-pay hint, Free named as the way in.
    const none = line(rate(true, null));
    expect(none, locale).toContain("bunq Core");
    expect(none, locale).toContain("EUR 47.88");
    expect(none, locale).toContain("bunq Free");
    expect(none, locale).toContain("EUR 1000");
    expect(none, locale).toContain("PCT(1.5)");
    expect(none, locale).toMatch(locale === "nl" ? /trek dat bedrag er dan af/ : /subtract/);
    expect(none, locale).not.toMatch(/hoort bij|comes with/);
    // A paid plan seen: no plan price is named or added, since it may be Pro or Elite.
    const paid = line(rate(false, "paid"));
    expect(paid, locale).not.toContain("EUR 47.88");
    expect(paid, locale).not.toMatch(/subtract|trek dat bedrag/);
    expect(paid, locale).toMatch(locale === "nl" ? /al voor/ : /already pay/);
    // Free seen: he is on Free; no subtract hint, no Free offered as an alternative.
    const onFree = line(rate(true, "free"));
    expect(onFree, locale).not.toMatch(/subtract|trek dat bedrag/);
    expect(onFree, locale).toContain("bunq Free");
    expect(onFree, locale).toContain("EUR 1000");
    expect(onFree, locale).toContain("PCT(1.5)");
    expect(onFree, locale).toContain("EUR 47.88");
    expect(onFree, locale).not.toMatch(/goedkoper uit|that is cheaper/);
    expect(onFree, locale).toMatch(locale === "nl" ? /je zit op/i : /you are on/i);
  }
});
