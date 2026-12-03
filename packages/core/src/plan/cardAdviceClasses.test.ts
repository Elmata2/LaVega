import { describe, expect, test } from "vitest";
import type { CatalogueEntryLike } from "../catalogRates.js";
import { emptyPlanPreferences } from "./preferences.js";
import {
  computeCardAdvice,
  POINT_REFERENCE_VALUES,
  POINTS_PROGRAMME_CLASS,
  type CardAdvice,
  type CardAdviceInput,
} from "./cardAdvice.js";
import catalog from "../../../../docs/catalog/catalog.json";

/* Step B of #356: held business cards are compared, three classes of points
 * programme (valued at a reference, no cash value, real but not verified), and a
 * held card whose points are not valued never gets a firm "switch". Every case
 * runs on the committed catalogue, because the failures this guards against sit
 * in the real rows (ing-platinumcard has no points figure, the Business Gold row
 * has no cashback figure, Flying Blue earns miles nobody prices). */

const CATALOGUE = (catalog as unknown as { entries: CatalogueEntryLike[] }).entries;

const FB_GOLD = "flying-blue-american-express-gold-card";
const FB_ENTRY = "flying-blue-american-express-entry-card";
const BIZ_GOLD = "american-express-business-gold-card";

const advise = (
  heldIds: string[],
  annualEuro: number,
  o: Partial<CardAdviceInput> & {
    foreignShare?: number;
    catalogue?: readonly CatalogueEntryLike[];
  } = {},
): CardAdvice => {
  const { foreignShare = 0, ...rest } = o;
  const annual = annualEuro * 100;
  return computeCardAdvice({
    spend: {
      windowCents: annual,
      months: 12,
      foreignCents: Math.round(annual * foreignShare),
      excludedForeignCount: 0,
    },
    catalogue: CATALOGUE,
    heldIds,
    hasOtherCard: false,
    cardBalances: [],
    cardRepayment: null,
    rewards: [],
    preferences: emptyPlanPreferences(),
    rates: [],
    buffer: null,
    asOf: "2026-10-27",
    ...rest,
  });
};
const cv = (value: number, extra: Record<string, unknown> = {}) => ({
  value,
  route: "provider-page" as const,
  sourceUrl: "https://example.test/src",
  checkedAt: "2026-08-20",
  conditions: null,
  conditionsKnown: true,
  ...extra,
});
const optionOf = (a: CardAdvice, id: string) =>
  [...a.options, ...a.notComparable].find((o) => o.cardId === id);

describe("the programme-class table", () => {
  test("a programme has a reference class exactly when the issuer publishes a value per point", () => {
    const referenced = Object.keys(POINT_REFERENCE_VALUES).sort();
    const classed = Object.entries(POINTS_PROGRAMME_CLASS)
      .filter(([, c]) => c === "reference")
      .map(([id]) => id)
      .sort();
    expect(classed).toEqual(referenced);
  });
});

describe("D2: a held business card is compared, a business card you do not hold is not offered", () => {
  test("the business and corporate rows are not offered to a user who holds none (mutation: universe = every credit card)", () => {
    const a = advise([], 52_000);
    const ids = [...a.options, ...a.notComparable].map((o) => o.cardId);
    expect(ids.filter((id) => /business|corporate/.test(id))).toEqual([]);
    expect(ids).toContain("american-express-gold-card");
  });

  test("a held business card is compared and gives a verdict (mutation: drop the held-or-consumer rule)", () => {
    const a = advise([BIZ_GOLD], 52_000);
    const o = optionOf(a, BIZ_GOLD)!;
    expect(o).toMatchObject({ held: true, comparable: true });
    expect(a.baseline).toMatchObject({ kind: "best-held", cardId: BIZ_GOLD });
    expect(a.verdict.kind).not.toBe("unknown-baseline");
  });

  test("a held business card with missing data gives its real reason, never 'card unknown'", () => {
    const a = advise(["american-express-business-entry-card"], 52_000);
    const o = optionOf(a, "american-express-business-entry-card")!;
    expect(o.comparable).toBe(false);
    expect(o.reasons).toContain("fee-unknown");
    expect(o.reasons).not.toContain("not-in-catalogue");
    expect(a.baseline).toMatchObject({ kind: "unknown" });
    if (a.baseline.kind === "unknown")
      expect(a.baseline.blockers.flatMap((b) => b.reasons)).not.toContain("not-in-catalogue");
  });

  test("other business and corporate rows stay out when one business card is held", () => {
    const a = advise([BIZ_GOLD], 52_000);
    const others = [...a.options, ...a.notComparable]
      .map((o) => o.cardId)
      .filter((id) => /business|corporate/.test(id) && id !== BIZ_GOLD);
    expect(others).toEqual([]);
  });
});

describe("D3 (i): a figure that rests on the issuer's reference value says so", () => {
  test("Membership Rewards points carry the reference basis, a card without points carries none", () => {
    const a = advise([], 52_000);
    expect(optionOf(a, "american-express-gold-card")).toMatchObject({
      pointsBasis: "reference",
      pointsNoCash: false,
    });
    expect(optionOf(a, "american-express-blue-card")?.pointsBasis).toBe("reference");
    expect(optionOf(a, "ics-mastercard-classic")?.pointsBasis).toBeNull();
  });

  test("the user's own redemption examples change the basis to own-examples", () => {
    const preferences = {
      ...emptyPlanPreferences(),
      redemptionExamples: [
        {
          id: "e1",
          programId: "american express membership rewards",
          pointsSpent: 10_000,
          cashPriceSavedCents: 8_000,
          at: "2026-10-01",
        },
      ],
    };
    const a = advise([], 52_000, { preferences });
    expect(optionOf(a, "american-express-gold-card")?.pointsBasis).toBe("own-examples");
  });

  test("a Business Gold card earns Membership Rewards (Amex NL's own page) and is valued at the reference", () => {
    const o = optionOf(advise([BIZ_GOLD], 52_000), BIZ_GOLD)!;
    expect(o.pointsBasis).toBe("reference");
    expect(o.pointsUnvalued).toBe(false);
    // 52.000 euro x 1 point x 0,3 cent
    expect(o.pointsValueCents).toBe(15_600);
  });
});

describe("D3 (ii): ING points have no cash value and never block", () => {
  test("a held ing-platinumcard, whose points figure is missing, gets a verdict again (mutation: class ii blocks on unknown points)", () => {
    const a = advise(["ing-platinumcard"], 18_000);
    const o = optionOf(a, "ing-platinumcard")!;
    expect(o.comparable).toBe(true);
    expect(o.reasons).toEqual([]);
    expect(o.pointsNoCash).toBe(true);
    expect(o.pointsValueCents).toBeNull();
    expect(a.baseline).toMatchObject({ kind: "best-held", cardId: "ing-platinumcard" });
    expect(["switch", "keep"]).toContain(a.verdict.kind);
  });

  test("every ING credit card is flagged, no other card is", () => {
    const ing = [
      "ing-creditcard",
      "ing-creditcard-extra",
      "ing-creditcard-max",
      "ing-creditcard-more",
      "ing-platinumcard",
    ];
    const a = advise(ing, 18_000);
    const all = [...a.options, ...a.notComparable];
    expect(
      all
        .filter((o) => o.pointsNoCash)
        .map((o) => o.cardId)
        .sort(),
    ).toEqual(ing);
    expect(all.length).toBeGreaterThan(ing.length);
  });

  test("ING points count as exactly 0, even with redemption examples for them", () => {
    const base = advise(["ing-creditcard-more"], 18_000);
    const withExamples = advise(["ing-creditcard-more"], 18_000, {
      preferences: {
        ...emptyPlanPreferences(),
        redemptionExamples: [
          {
            id: "e1",
            programId: "ing punten",
            pointsSpent: 1_000,
            cashPriceSavedCents: 5_000,
            at: "2026-10-01",
          },
        ],
      },
    });
    const net = (a: CardAdvice) => optionOf(a, "ing-creditcard-more")!.netCents;
    expect(net(withExamples)).toBe(net(base));
    expect(optionOf(base, "ing-creditcard-more")?.pointsUnvalued).toBe(false);
  });

  test("a points figure on an ING row, and the user's own examples, still count as exactly 0 (mutation: ING valued like other points)", () => {
    const row = (id: string, ppe: number): CatalogueEntryLike => ({
      id,
      product: id,
      issuer: "ING Bank N.V.",
      kind: "creditcard",
      fields: {
        accountFee: cv(0, { period: "jaar" }),
        fxFeePct: cv(0),
        cashbackPct: cv(0),
        pointsPerEuro: cv(ppe),
      },
    });
    const a = advise(["ing-platinumcard"], 18_000, {
      catalogue: [
        row("ing-platinumcard", 1),
        {
          id: "ing-oranjepakket",
          product: "ing-oranjepakket",
          kind: "betaalpakket",
          fields: { accountFee: cv(4, { period: "maand" }) },
        },
      ],
      preferences: {
        ...emptyPlanPreferences(),
        redemptionExamples: [
          {
            id: "e1",
            programId: "ing punten",
            pointsSpent: 1_000,
            cashPriceSavedCents: 5_000,
            at: "2026-10-01",
          },
        ],
      },
    });
    const o = optionOf(a, "ing-platinumcard")!;
    expect(o.pointsEarned).toBe(18_000);
    expect(o).toMatchObject({ pointsValueCents: null, pointsUnvalued: false, pointsNoCash: true });
    expect(o.netCents).toBe(0);
  });

  test("an ING holder keeps a firm verdict: switch with a gain figure, no 'points not valued' state", () => {
    const a = advise(["ing-creditcard"], 18_000);
    expect(a.verdict.kind).toBe("switch");
    expect(a.heldUnvalued).toBeUndefined();
  });
});

describe("D3 (iii): a held card with real but unverified points never gets a firm switch", () => {
  test("Flying Blue Gold held: the verdict is a break-even, with no gain figure (mutation: emit a normal switch)", () => {
    const a = advise([FB_GOLD], 18_000);
    expect(a.baseline).toMatchObject({ kind: "best-held", cardId: FB_GOLD, netCents: -19_800 });
    const v = a.verdict;
    expect(v.kind).toBe("points-break-even");
    if (v.kind !== "points-break-even") return;
    expect("gainCents" in v).toBe(false);
    // fee 16,50 a month = 198 euro; the Amex Blue Card costs nothing at this spend.
    expect(v.best.cardId).toBe("american-express-blue-card");
    expect(v.costDiffCents).toBe(19_800);
    expect(v.pointsPerYear).toBe(18_000);
    expect(v.breakEvenCentsPerPoint).toBeCloseTo(1.1, 10);
    // The difference is cost-only: the alternative's own reference-valued points are left out.
    const alt = v.best;
    expect(v.costDiffCents).toBe(alt.netCents! - (alt.pointsValueCents ?? 0) - -19_800);
  });

  test.each([
    ["flying-blue-american-express-platinum-card", 1.5],
    ["flying-blue-american-express-silver-card", 0.8],
    [FB_ENTRY, 0.5],
  ])(
    "%s: points a year = spend x rate and break-even = cost difference / points (mutation: divide by euros)",
    (id, rate) => {
      const a = advise([id], 18_000);
      const v = a.verdict;
      if (v.kind !== "points-break-even") throw new Error(`got ${v.kind}`);
      expect(v.pointsPerYear).toBe(Math.round(18_000 * rate));
      expect(v.breakEvenCentsPerPoint).toBeCloseTo(v.costDiffCents / v.pointsPerYear, 10);
    },
  );

  test("the break-even names the best alternative on costs, not on points", () => {
    const a = advise([FB_GOLD], 120_000);
    const v = a.verdict;
    if (v.kind !== "points-break-even") throw new Error(`got ${v.kind}`);
    const costOnly = (o: { netCents: number | null; pointsValueCents: number | null }) =>
      o.netCents! - (o.pointsValueCents ?? 0);
    const rival = a.options
      .filter((o) => !o.held && !o.pointsUnvalued)
      .reduce((m, o) => (costOnly(o) > costOnly(m) ? o : m));
    expect(costOnly(v.best)).toBe(costOnly(rival));
  });

  test("the verdict also holds while the Flying Blue card is the held card among several", () => {
    const a = advise([FB_ENTRY, "ics-mastercard-black"], 18_000);
    expect(a.baseline).toMatchObject({ cardId: FB_ENTRY });
    expect(a.verdict.kind).toBe("points-break-even");
    expect(a.heldUnvalued).toEqual([FB_ENTRY]);
  });

  test("baseline not in class iii, another held card is: the normal verdict stands and the result says so", () => {
    const a = advise([FB_ENTRY, "ing-creditcard"], 18_000);
    expect(a.baseline).toMatchObject({ kind: "best-held", cardId: "ing-creditcard" });
    expect(a.verdict.kind).not.toBe("points-break-even");
    expect(["switch", "keep"]).toContain(a.verdict.kind);
    expect(a.heldUnvalued).toEqual([FB_ENTRY]);
  });

  test("a held class iii card that is already cheapest on costs: keep, flagged as not including its points", () => {
    const row = (id: string, fee: number, ppe: number): CatalogueEntryLike => ({
      id,
      product: id,
      issuer: "American Express",
      kind: "creditcard",
      fields: {
        accountFee: cv(fee, { period: "jaar" }),
        fxFeePct: cv(0),
        cashbackPct: cv(0),
        pointsPerEuro: cv(ppe),
      },
    });
    const a = advise([FB_GOLD], 18_000, {
      catalogue: [row(FB_GOLD, 0, 1), row("rival-card", 30, 0)],
    });
    expect(a.baseline).toMatchObject({ kind: "best-held", cardId: FB_GOLD, netCents: 0 });
    expect(a.verdict).toEqual({ kind: "keep", gainCents: 0, pointsNotValued: true });
    expect(a.heldUnvalued).toEqual([FB_GOLD]);
  });

  test("not held, the same card is ranked on costs alone with the existing flag, as before", () => {
    const a = advise([], 18_000);
    const o = optionOf(a, FB_GOLD)!;
    expect(o).toMatchObject({ comparable: true, held: false, pointsUnvalued: true });
    expect(o.pointsValueCents).toBeNull();
    expect(a.heldUnvalued).toBeUndefined();
  });

  test("a consumer who holds none of these gets no new verdict kind or flag", () => {
    for (const held of [[], ["american-express-gold-card"], ["ics-mastercard-classic"]]) {
      const a = advise(held, 52_000);
      expect(a.verdict.kind).not.toBe("points-break-even");
      expect(a.heldUnvalued).toBeUndefined();
    }
  });
});
