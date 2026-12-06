import { expect, test } from "vitest";
import type { HeldForeign } from "@lavega/core";
import { cardAdviceCopy } from "./cardAdvice";
import { planFmt } from "./plan/shared";

const base: HeldForeign = {
  cheapest: { name: "Broker betaalpas", pct: 0.5, conditional: false },
  main: { name: "Bank betaalpas", pct: 1.4, conditional: false },
  unknownCount: 0,
  saving: null,
};
const line = (locale: "nl" | "en", h: HeldForeign = base) =>
  cardAdviceCopy[locale].heldForeign.line(h, planFmt(locale));

test("the rates line names both cards, with the locale's decimal", () => {
  expect(line("nl")).toBe(
    "Buitenland: Broker betaalpas rekent 0,5% opslag, je hoofdkaart Bank betaalpas 1,4%.",
  );
  expect(line("en")).toBe(
    "Abroad: Broker betaalpas charges 0.5% against 1.4% on your main card, Bank betaalpas.",
  );
});

test("a saving says it is measured and a past what-if, in both languages", () => {
  const h = { ...base, saving: { annualCents: 2700 } };
  expect(line("nl", h)).toContain("gemeten");
  expect(line("nl", h)).toContain("€27");
  expect(line("en", h)).toContain("measured");
  expect(line("en", h)).toContain("€27");
  expect(line("nl", h)).not.toMatch(/\d\.\d/);
});

test("no saving: the line carries no euro amount", () => {
  for (const l of ["nl", "en"] as const) expect(line(l)).not.toContain("€");
});

test("the flags are complete in both languages and the count is a kind, not a sentence of figures", () => {
  for (const l of ["nl", "en"] as const) {
    const c = cardAdviceCopy[l].heldForeign;
    expect(c.conditionFlag.label.length).toBeGreaterThan(0);
    expect(c.conditionFlag.detail.length).toBeGreaterThan(0);
    const u = c.unknownFlag(2);
    expect(u.label).toContain("2");
    expect(u.detail.length).toBeGreaterThan(0);
  }
});

test("no ranking word, no imperative opening", () => {
  const h = { ...base, saving: { annualCents: 2700 } };
  expect(line("nl", h)).not.toMatch(/\bbeste?\b/i);
  expect(line("en", h)).not.toMatch(/\bbest\b/i);
  expect(line("nl", h)).not.toMatch(/^(gebruik|betaal)/i);
  expect(line("en", h)).not.toMatch(/^(use|pay)\b/i);
});

test("the conditions flag names the condition, not a reason for a missing amount", () => {
  // The flag also shows when no foreign spend is known, so it cannot claim why no amount is shown.
  expect(cardAdviceCopy.nl.heldForeign.conditionFlag.detail).not.toMatch(/bedrag/i);
  expect(cardAdviceCopy.en.heldForeign.conditionFlag.detail).not.toMatch(/amount/i);
});
