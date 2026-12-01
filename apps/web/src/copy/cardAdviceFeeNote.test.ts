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
