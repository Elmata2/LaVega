import { describe, expect, test } from "vitest";
import type { CatalogueEntryLike } from "../catalogRates.js";
import { computeCardAdvice, type CardAdvice, type CardAdviceInput } from "./cardAdvice.js";
import { deriveCardRoles } from "./cardRoles.js";
import type { ForeignState, HeldForeign } from "./heldForeign.js";
import { emptyPlanPreferences } from "./preferences.js";

/* Synthetic catalogue and spend only: no real person's figures. */
const cv = (value: number) => ({
  value,
  route: "provider-page" as const,
  sourceUrl: "https://example.test/bron",
  checkedAt: "2026-08-20",
  conditions: null,
  conditionsKnown: true,
});
const card = (id: string, fee: number, fx = 0): CatalogueEntryLike =>
  ({
    id,
    product: id.toUpperCase(),
    kind: "creditcard",
    fields: {
      accountFee: { ...cv(fee), period: "jaar" },
      fxFeePct: cv(fx),
      pointsPerEuro: cv(0),
      cashbackPct: cv(0),
    },
  }) as CatalogueEntryLike;
const base: CardAdviceInput = {
  spend: { windowCents: 600_000, months: 6, foreignCents: 0, excludedForeignCount: 0 },
  catalogue: [],
  heldIds: ["held"],
  hasOtherCard: false,
  cardBalances: [],
  cardRepayment: null,
  rewards: [],
  preferences: emptyPlanPreferences(),
  rates: [],
  buffer: { liquidSavingsCents: 1_000_000, fixedCostsMonthlyCents: 200_000, targetMonths: 3 },
  asOf: "2026-10-27",
};
const BLOCKER = { name: "Blocker", pct: null, factPct: null, unnamed: false };
const advise = (heldFee: number, over: Partial<CardAdviceInput> = {}): CardAdvice =>
  computeCardAdvice({ ...base, catalogue: [card("held", heldFee), card("best", 0)], ...over });
const NO_SPEND: ForeignState = { kind: "unknown", reason: "main-rate", card: BLOCKER };
const pay = (a: CardAdvice, cardInUseId: string | null = "held") =>
  deriveCardRoles({
    advice: a,
    foreign: NO_SPEND,
    cardInUseId,
    switchTargetFxConditional: false,
  }).pay;

describe("pay role follows the engine's verdict and never re-applies the EUR 50 rule", () => {
  test("a gain of EUR 49 is keep, EUR 50 is switch (the threshold lives in the engine)", () => {
    expect(pay(advise(49))).toMatchObject({ kind: "product", mode: "keep", name: "HELD" });
    expect(pay(advise(50))).toEqual({
      kind: "product",
      mode: "switch",
      cardId: "best",
      name: "BEST",
      gainCents: 5000,
    });
  });

  test("keep: inUse is true when the main card is the baseline, false when it is another card, null when no main card is named", () => {
    const a = advise(49);
    expect(pay(a, "held")).toMatchObject({ mode: "keep", inUse: true });
    expect(pay(a, "best")).toMatchObject({ mode: "keep", inUse: false });
    expect(pay(a, null)).toMatchObject({ mode: "keep", inUse: null });
  });

  test("keep resting on a point's value names the card with a pointsCaveat", () => {
    const a = advise(49);
    const named = (over: Partial<CardAdvice>) => ({
      kind: "product",
      mode: "keep",
      cardId: "held",
      name: "HELD",
      inUse: true,
      pointsCaveat: true,
      ...over,
    });
    expect(pay(a)).toMatchObject({ mode: "keep", pointsCaveat: false });
    expect(pay({ ...a, pointsScan: [] as never })).toEqual(named({}));
    expect(pay({ ...a, verdict: { kind: "keep", gainCents: 0, pointsNotValued: true } })).toEqual(
      named({}),
    );
    expect(pay({ ...a, verdict: { kind: "keep", gainCents: 6000, referenceOnly: true } })).toEqual(
      named({}),
    );
    expect(pay({ ...a, pointsScan: [] as never }, "best")).toMatchObject({
      inUse: false,
      pointsCaveat: true,
    });
  });

  test("a points caveat on a keep whose card cannot be named stays the points-value flag", () => {
    const a = advise(49);
    const unnamed = { ...a, baseline: { kind: "none" } } as unknown as CardAdvice;
    expect(pay({ ...unnamed, pointsScan: [] as never })).toEqual({
      kind: "unknown",
      reason: "points-value",
    });
    expect(
      pay({ ...unnamed, verdict: { kind: "keep", gainCents: 0, referenceOnly: true } }),
    ).toEqual({ kind: "unknown", reason: "points-value" });
    expect(pay(unnamed)).toEqual({ kind: "none" });
  });

  test("held-points-unvalued and card-interest-ignored still win over a points caveat", () => {
    const a = advise(49);
    expect(pay({ ...a, pointsScan: [] as never, heldUnvalued: ["held"] })).toEqual({
      kind: "unknown",
      reason: "held-points-unvalued",
    });
    // The engine itself sets ignoresInterest from a stated repayment habit.
    const debt = advise(49, { cardRepayment: "rarely" });
    expect(debt.ignoresInterest).toBe(true);
    expect(pay(debt)).toEqual({ kind: "unknown", reason: "card-interest-ignored" });
    expect(pay({ ...debt, pointsScan: [] as never })).toEqual({
      kind: "unknown",
      reason: "card-interest-ignored",
    });
  });

  test("a switch under a points scan is a flag (the answer changes with a point's value)", () => {
    expect(pay({ ...advise(50), pointsScan: [] as never })).toEqual({
      kind: "unknown",
      reason: "points-value",
    });
  });

  test("an unidentified held card is a flag; no options, nothing worth it and no spend are no line", () => {
    const unknown = advise(49, { hasOtherCard: true });
    expect(unknown.verdict.kind).toBe("unknown-baseline");
    expect(pay(unknown)).toEqual({ kind: "unknown", reason: "card-unidentified" });
    const none = advise(49, { heldIds: [] });
    expect(["no-card-worth-it", "switch"]).toContain(none.verdict.kind);
    expect(pay({ ...none, verdict: { kind: "no-card-worth-it" } })).toEqual({ kind: "none" });
    expect(pay({ ...none, verdict: { kind: "no-options" } })).toEqual({ kind: "none" });
    expect(pay({ ...advise(49), state: "no-spend" })).toEqual({ kind: "none" });
  });

  test("points break-even is a flag", () => {
    const a = advise(49);
    const v = {
      kind: "points-break-even" as const,
      best: a.options[0]!,
      costDiffCents: 100,
      pointsPerYear: 1,
      breakEvenCentsPerPoint: 1,
    };
    expect(pay({ ...a, verdict: v })).toEqual({ kind: "unknown", reason: "points-value" });
  });
});

const hf = (o: Partial<HeldForeign> = {}): HeldForeign => ({
  cheapest: { name: "ING", pct: 1.4, conditional: false },
  main: { name: "ICS", pct: 2, conditional: false },
  unknownCount: 0,
  statedCount: 0,
  blocker: null,
  saving: { annualCents: 1800 },
  spendOnDearer: false,
  mainAmongMeasured: false,
  ...o,
});
const withSpend = (a: CardAdvice, annualForeignCents: number, excludedForeignCount = 0) => ({
  ...a,
  spend: { ...a.spend, annualForeignCents, excludedForeignCount },
});
const abroad = (foreign: ForeignState, annual = 300_000, excluded = 0) =>
  deriveCardRoles({
    advice: withSpend(advise(49), annual, excluded),
    foreign,
    cardInUseId: "held",
    switchTargetFxConditional: false,
  }).abroad;

describe("abroad role", () => {
  test("no foreign spend counted and none left out: no line, whatever the rates say", () => {
    expect(abroad({ kind: "advice", value: hf() }, 0, 0)).toEqual({ kind: "none" });
  });

  test("the lowest known rate is the answer, with the held-card saving a year", () => {
    expect(abroad({ kind: "advice", value: hf() })).toEqual({
      kind: "product",
      name: "ING",
      pct: 1.4,
      conditional: false,
      savingCents: 1800,
    });
  });

  test("no saving when none is priced, or the main card is already the cheapest", () => {
    expect(abroad({ kind: "advice", value: hf({ saving: null }) })).toMatchObject({
      savingCents: null,
    });
    expect(
      abroad({
        kind: "main-cheapest",
        main: { name: "ICS", pct: 1, conditional: false },
        unknownCount: 0,
        statedCount: 0,
        blocker: null,
      }),
    ).toMatchObject({ savingCents: null });
  });

  test("a conditional rate is a product that says so, never firm", () => {
    expect(
      abroad({
        kind: "advice",
        value: hf({ cheapest: { name: "ING", pct: 0, conditional: true } }),
      }),
    ).toMatchObject({ kind: "product", conditional: true });
  });

  test("a held card with an unknown or only stated surcharge makes 'cheapest' unproven: a flag", () => {
    const unknown = { name: "Revolut", pct: null, factPct: null, unnamed: false };
    const stated = { name: "Wise", pct: null, factPct: 1.5, unnamed: false };
    expect(abroad({ kind: "advice", value: hf({ unknownCount: 1, blocker: unknown }) })).toEqual({
      kind: "unknown",
      reason: "surcharge",
      card: unknown,
    });
    expect(abroad({ kind: "advice", value: hf({ statedCount: 1, blocker: stated }) })).toEqual({
      kind: "unknown",
      reason: "surcharge",
      card: stated,
    });
    expect(
      abroad({
        kind: "main-cheapest",
        main: { name: "ICS", pct: 1, conditional: false },
        unknownCount: 1,
        statedCount: 0,
        blocker: BLOCKER,
      }),
    ).toEqual({ kind: "unknown", reason: "surcharge", card: BLOCKER });
  });

  test("the main card is already the cheapest: it is the answer", () => {
    expect(
      abroad({
        kind: "main-cheapest",
        main: { name: "ICS", pct: 1, conditional: false },
        unknownCount: 0,
        statedCount: 0,
        blocker: null,
      }),
    ).toEqual({ kind: "product", name: "ICS", pct: 1, conditional: false, savingCents: null });
  });

  test("a disputed fact or an unknown main-card surcharge is a flag", () => {
    const disputed = { name: "ICS", pct: 2, factPct: 0.5, unnamed: false };
    expect(abroad({ kind: "unknown", reason: "disputed", card: disputed })).toEqual({
      kind: "unknown",
      reason: "surcharge",
      card: disputed,
    });
    expect(abroad({ kind: "unknown", reason: "main-rate", card: BLOCKER })).toEqual({
      kind: "unknown",
      reason: "surcharge",
      card: BLOCKER,
    });
  });

  test("no main card named is its own flag: every surcharge may be known", () => {
    expect(abroad({ kind: "unknown", reason: "no-main" })).toEqual({
      kind: "unknown",
      reason: "no-main-card",
    });
  });

  test("no main card but a known cheapest card: it is named, with no saving", () => {
    const cheapest = { name: "Broker", pct: 0, conditional: false };
    expect(
      abroad({ kind: "cheapest-only", cheapest, unknownCount: 0, statedCount: 0, blocker: null }),
    ).toEqual({
      kind: "product",
      ...cheapest,
      savingCents: null,
    });
    // A held card with an unknown surcharge still blocks naming.
    expect(
      abroad({
        kind: "cheapest-only",
        cheapest,
        unknownCount: 1,
        statedCount: 0,
        blocker: BLOCKER,
      }),
    ).toEqual({ kind: "unknown", reason: "surcharge", card: BLOCKER });
  });

  test("when the pay switch target is as cheap abroad as the held pick or cheaper, it is the abroad card too", () => {
    const sw = (bestFx: number) =>
      deriveCardRoles({
        advice: withSpend(
          advise(50, { catalogue: [card("held", 50), card("best", 0, bestFx)] }),
          300_000,
        ),
        foreign: { kind: "advice", value: hf() },
        cardInUseId: "held",
        switchTargetFxConditional: false,
      });
    expect(sw(0.5).pay).toMatchObject({ mode: "switch", name: "BEST" });
    expect(sw(0.5).abroad).toEqual({
      kind: "product",
      name: "BEST",
      pct: 0.5,
      conditional: false,
      savingCents: null,
    });
    // Same rate: one card for both roles.
    expect(sw(1.4).abroad).toMatchObject({ kind: "product", name: "BEST" });
    // The target is dearer abroad: the held pick stays the abroad card.
    expect(sw(3).abroad).toMatchObject({ kind: "product", name: "ING", pct: 1.4 });
    // The target's own surcharge is unknown: the flag names the target.
    expect(sw(null as unknown as number).abroad).toEqual({
      kind: "unknown",
      reason: "surcharge",
      card: { name: "BEST", pct: null, factPct: null, unnamed: false },
    });
  });

  test("foreign lines left out and nothing counted: spend exists but is not counted, a flag", () => {
    expect(abroad({ kind: "advice", value: hf() }, 0, 12)).toEqual({
      kind: "unknown",
      reason: "foreign-spend-uncounted",
    });
    // Something is counted: the rate ranking does not depend on the part left out.
    expect(abroad({ kind: "advice", value: hf() }, 300_000, 1)).toMatchObject({ kind: "product" });
  });
});
