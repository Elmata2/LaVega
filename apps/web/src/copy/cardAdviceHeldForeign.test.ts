import { expect, test } from "vitest";
import type { HeldForeign } from "@lavega/core";
import { cardAdviceCopy } from "./cardAdvice";
import { planFmt } from "./plan/shared";

const base: HeldForeign = {
  cheapest: { name: "Broker betaalpas", pct: 0.5, conditional: false },
  main: { name: "Bank betaalpas", pct: 1.4, conditional: false },
  unknownCount: 0,
  statedCount: 0,
  saving: null,
  spendOnDearer: false,
  mainAmongMeasured: false,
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
    expect(c.conditionFlag("X").label.length).toBeGreaterThan(0);
    expect(c.conditionFlag("X").detail.length).toBeGreaterThan(0);
    const u = c.unknownFlag(2);
    expect(u.label).toContain("2");
    expect(u.detail.length).toBeGreaterThan(0);
    const s = c.statedFlag(2);
    expect(s.label).toContain("2");
    expect(s.detail).not.toBe(u.detail);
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
  expect(cardAdviceCopy.nl.heldForeign.conditionFlag("X").detail).not.toMatch(/bedrag/i);
  expect(cardAdviceCopy.en.heldForeign.conditionFlag("X").detail).not.toMatch(/amount/i);
});

test("the conditions flag names the card it belongs to, in label and detail", () => {
  for (const l of ["nl", "en"] as const) {
    const f = cardAdviceCopy[l].heldForeign.conditionFlag("Broker betaalpas");
    expect(f.label).toContain("Broker betaalpas");
    expect(f.detail).toContain("Broker betaalpas");
  }
});

test("main card already cheapest: the line says spend sits on a dearer card, names the cheapest and the measured figure", () => {
  const h: HeldForeign = {
    cheapest: { name: "Bank betaalpas", pct: 1.4, conditional: false },
    main: { name: "Bank betaalpas", pct: 1.4, conditional: false },
    unknownCount: 0,
    statedCount: 0,
    saving: { annualCents: 1800 },
    spendOnDearer: true,
    mainAmongMeasured: false,
  };
  for (const l of ["nl", "en"] as const) {
    const t = line(l, h);
    expect(t).toContain("Bank betaalpas");
    expect(t).toContain("€18");
    expect(t).not.toMatch(/hoofdkaart|main card/);
  }
  expect(line("nl", h)).toContain("Buitenlandse uitgaven stonden op een duurdere kaart.");
  expect(line("en", h)).toContain("Foreign spending went on a dearer card.");
  for (const l of ["nl", "en"] as const) expect(line(l, h)).not.toMatch(/\b(nu|now)\b/i);
});

test("a main card named among the cards with enough history says so, in both languages", () => {
  const h = { ...base, mainAmongMeasured: true };
  expect(line("nl", h)).toContain(
    "Je hoofdkaart is gekozen onder de kaarten met genoeg historie; een kaart die je kort hebt, telt hier nog niet mee.",
  );
  expect(line("en", h)).toContain(
    "Your main card was chosen among the cards with enough history; a card you have had only a short while does not count here yet.",
  );
  expect(line("nl", h)).not.toContain("€");
  for (const l of ["nl", "en"] as const) {
    expect(line(l)).not.toMatch(/genoeg historie|enough history/);
  }
});
