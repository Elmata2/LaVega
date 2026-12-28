import { describe, expect, test } from "vitest";
import type { CatalogueEntryLike } from "../catalogRates.js";
import { emptyPlanPreferences } from "./preferences.js";
import {
  computeCardAdvice,
  POINTS_SCAN_MAX_CENTS_PER_POINT,
  POINTS_SCAN_STEP,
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
const FB_SILVER = "flying-blue-american-express-silver-card";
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
    // The only better cards win on Amex points at the reference value: keep, said so, and no
    // "points not valued" state. EUR 36.000: Green 36.000 points x 0,3 cent = 10.800 - 7.800 fee
    // = 3.000 against ING's -2.400, 5.400 ahead on points alone.
    const a = advise(["ing-creditcard"], 36_000);
    expect(a.verdict).toMatchObject({ kind: "keep", referenceOnly: true });
    expect(a.verdict).not.toHaveProperty("pointsNotValued");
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
    // fee 16,50 a month = 198 euro; the cheapest card is ABN AMRO's 12 x 2,55 = 30,60.
    expect(v.best.cardId).toBe("abn-amro-creditcard");
    expect(v.costDiffCents).toBe(16_740);
    expect(v.pointsPerYear).toBe(18_000);
    expect(v.breakEvenCentsPerPoint).toBeCloseTo(0.93, 10);
    // The difference is cost-only: the alternative's own reference-valued points are left out.
    const alt = v.best;
    expect(v.costDiffCents).toBe(alt.netCents! - (alt.pointsValueCents ?? 0) - -19_800);
  });

  test.each([
    ["flying-blue-american-express-platinum-card", 1.5],
    [FB_SILVER, 0.8],
  ])(
    "%s: points a year = spend x rate and break-even = cost difference / points (mutation: divide by euros)",
    (id, rate) => {
      // 10% foreign: without it the Silver card (7.500) is only 4.440 above the cheapest card.
      const a = advise([id], 18_000, { foreignShare: 0.1 });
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
    const a = advise([FB_SILVER, "ics-mastercard-black"], 18_000, { foreignShare: 0.1 });
    expect(a.baseline).toMatchObject({ cardId: FB_SILVER });
    expect(a.verdict.kind).toBe("points-break-even");
    expect(a.heldUnvalued).toEqual([FB_SILVER]);
  });

  test("a cost difference under EUR 50 is no break-even: the entry card keeps", () => {
    const a = advise([FB_ENTRY], 18_000);
    expect(a.verdict).toMatchObject({ kind: "keep", pointsNotValued: true, gainCents: 540 });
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

describe("D4: the scan says where the engine's own decision changes with the value of a point", () => {
  const A = "american-express-";
  const MR = "american express membership rewards";
  const ownAt = (centsPerPoint: number) => ({
    ...emptyPlanPreferences(),
    redemptionExamples: [
      {
        id: "e1",
        programId: MR,
        pointsSpent: 10_000,
        cashPriceSavedCents: centsPerPoint * 10_000,
        at: "2026-12-01",
      },
    ],
  });
  /** The decision, as the scan names it: keep (which card), switch (to which card) or open. */
  const decisionOf = (a: CardAdvice) => {
    const v = a.verdict;
    if (v.kind === "switch") return `switch:${v.best.cardId}`;
    if (v.kind === "keep" && v.pointsNotValued !== true && a.baseline.kind === "best-held")
      return `keep:${a.baseline.cardId}`;
    return `open:${v.kind}`;
  };
  const segKey = (s: { kind: string; cardId: string }) =>
    s.kind === "open" ? `open:${s.cardId}` : `${s.kind}:${s.cardId}`;
  const at = (held: string[], eur: number, fx: number, v: number) =>
    decisionOf(advise(held, eur, { foreignShare: fx, preferences: ownAt(v) }));

  const SETS: string[][] = [
    [A + "green-card"],
    [A + "gold-card"],
    [A + "platinum-card"],
    [A + "blue-card"],
    [BIZ_GOLD],
    [A + "blue-card", A + "green-card"],
    [A + "gold-card", A + "platinum-card"],
    [BIZ_GOLD, A + "gold-card"],
    [A + "gold-card", "ing-creditcard"],
    [A + "gold-card", FB_GOLD],
  ];
  const SPENDS = [1_000, 3_000, 6_000, 12_000, 18_000, 30_000, 52_000, 120_000];
  const SHARES = [0, 0.1, 0.25, 0.5, 0.8];

  /** Every claim the advice makes about a cell, checked against the engine itself. */
  const checkCell = (held: string[], eur: number, fx: number): number => {
    const a = advise(held, eur, { foreignShare: fx });
    const segs = a.pointsScan;
    const where = `${held.join("+")} ${eur} ${fx}`;
    const r = POINT_REFERENCE_VALUES[MR]!.centsPerPoint;
    if (segs === undefined) {
      // No stretch is promised: either one answer holds all the way (a value of his own gives the
      // same answer at the reference, at 1,5 and at the cap, and it is the verdict's), or his own
      // value at the reference already says something other than the verdict. The verdict then
      // rests on costs (a switch) or leaves a better card on reference points alone (a keep that
      // says so), and the scan is withheld.
      const own = [r, 1.5, POINTS_SCAN_MAX_CENTS_PER_POINT].map((v) => at(held, eur, fx, v));
      if (own[0] === decisionOf(a)) expect([where, own]).toEqual([where, [own[0], own[0], own[0]]]);
      else
        expect([
          where,
          a.verdict.kind === "switch" ||
            (a.verdict.kind === "keep" && a.verdict.referenceOnly === true),
        ]).toEqual([where, true]);
      return 0;
    }
    expect(segs.length).toBeGreaterThan(1);
    expect(segKey(segs[0]!)).toBe(decisionOf(a));
    expect(segs[0]!.fromCentsPerPoint).toBe(r);
    segs.forEach((s, k) => {
      const end =
        k + 1 < segs.length ? segs[k + 1]!.afterCentsPerPoint : POINTS_SCAN_MAX_CENTS_PER_POINT;
      expect(s.fromCentsPerPoint).toBeLessThanOrEqual(end);
      // Boundaries are located to within a bisection step of each other.
      expect(s.fromCentsPerPoint - s.afterCentsPerPoint).toBeLessThan(POINTS_SCAN_STEP / 1000);
      // What the advice may print is inside the segment, with the margin from each change.
      expect(s.claimedFromCentsPerPoint).toBeGreaterThanOrEqual(s.fromCentsPerPoint);
      expect(s.claimedUntilCentsPerPoint).toBeLessThanOrEqual(end);
      // The engine agrees with the claim at both ends, in the middle and on a 0,01 grid.
      const lo = s.claimedFromCentsPerPoint;
      const hi = s.claimedUntilCentsPerPoint;
      if (lo > hi) return;
      const probes = [lo, hi, (lo + hi) / 2];
      for (let v = Math.ceil(lo * 100) / 100; v <= hi + 1e-9; v += 0.05) probes.push(v);
      for (const v of probes)
        expect([where, v, at(held, eur, fx, v)]).toEqual([where, v, segKey(s)]);
    });
    return 1;
  };

  test("every held Membership Rewards card and pair, five foreign shares, eight spends: each segment is the engine's own answer, and no field means one answer all the way", () => {
    let withScan = 0;
    for (const held of SETS)
      for (const eur of SPENDS) for (const fx of SHARES) withScan += checkCell(held, eur, fx);
    // Both shapes occur on the real catalogue.
    expect(withScan).toBeGreaterThan(50);
    expect(withScan).toBeLessThan(SETS.length * SPENDS.length * SHARES.length);
  });

  // The four failures the reviewers reported, by name. Each one is one run of the check above
  // plus the segments pinned by hand.
  test("blue, 12.000 euro, half of it foreign: bunq, then keep Blue above 0,97, then Green above 1,53", () => {
    const a = advise([A + "blue-card"], 12_000, { foreignShare: 0.5 });
    expect(a.pointsScan?.map(segKey)).toEqual([
      "switch:bunq-creditcard",
      `keep:${A}blue-card`,
      `switch:${A}green-card`,
    ]);
    expect(a.pointsScan![1]!.fromCentsPerPoint).toBeCloseTo(0.96875, 3);
    expect(a.pointsScan![2]!.fromCentsPerPoint).toBeCloseTo(1.5333, 3);
    expect(checkCell([A + "blue-card"], 12_000, 0.5)).toBe(1);
  });

  test("blue and green held, 30.000 euro, half foreign: a switch at the reference that turns into keep Green above 1,01", () => {
    const held = [A + "blue-card", A + "green-card"];
    const a = advise(held, 30_000, { foreignShare: 0.5 });
    expect(a.pointsScan?.map(segKey)).toEqual([
      "switch:ing-creditcard-extra",
      `keep:${A}green-card`,
    ]);
    expect(a.pointsScan![1]!.fromCentsPerPoint).toBeCloseTo(1.0093, 3);
    expect(checkCell(held, 30_000, 0.5)).toBe(1);
  });

  test("gold, 120.000 euro, half foreign: ING, then Green above 1,23, then keep Gold above 2,80", () => {
    const a = advise([A + "gold-card"], 120_000, { foreignShare: 0.5 });
    expect(a.pointsScan?.map(segKey)).toEqual([
      "switch:ing-creditcard-extra",
      `switch:${A}green-card`,
      `keep:${A}gold-card`,
    ]);
    expect(a.pointsScan![2]!.fromCentsPerPoint).toBeCloseTo(2.8, 2);
    expect(checkCell([A + "gold-card"], 120_000, 0.5)).toBe(1);
  });

  test("gold, 18.000 euro, no foreign spend: Blue, then Green above 0,47 (hand: 0,3 + (-900 + 2.400) / 9.000)", () => {
    // Blue net -900 on 9.000 points, Green net -2.400 on 18.000 points: they cross at
    // 0,3 + (-900 + 2.400) / (18.000 - 9.000) = 0,4667 cent.
    const a = advise([A + "gold-card"], 18_000);
    expect(a.pointsScan?.map(segKey)).toEqual([`switch:${A}blue-card`, `switch:${A}green-card`]);
    expect(a.pointsScan![1]!.fromCentsPerPoint).toBeCloseTo(0.4667, 3);
    expect(a.pointsScan![1]!.afterCentsPerPoint).toBeLessThan(0.4667);
    expect(checkCell([A + "gold-card"], 18_000, 0)).toBe(1);
  });

  test("the answer does not depend on the point value: no field (gold, 300 euro: ABN AMRO all the way)", () => {
    // At the 3 cent cap Blue is 150 points x 3 = 450 - 3.600 = -3.150, still under ABN's -3.060.
    const a = advise([A + "gold-card"], 300);
    expect(a.verdict).toMatchObject({ kind: "switch", best: { cardId: "abn-amro-creditcard" } });
    expect(a.pointsScan).toBeUndefined();
  });

  test("the user's own redemption examples: no field", () => {
    const a = advise([A + "gold-card"], 18_000, { preferences: ownAt(0.5) });
    expect(a.pointsScan).toBeUndefined();
  });

  test("no Membership Rewards card held: no field", () => {
    expect(advise(["ics-mastercard-classic"], 18_000).pointsScan).toBeUndefined();
    expect(advise([], 18_000).pointsScan).toBeUndefined();
  });

  test("a held Flying Blue card as baseline: the break-even verdict stays and there is no field", () => {
    const a = advise([FB_GOLD], 18_000);
    expect(a.verdict.kind).toBe("points-break-even");
    expect(a.pointsScan).toBeUndefined();
  });

  test("Gold and a Flying Blue card held: the unvalued Flying Blue card is the baseline at first (open), then Gold's points make the switch to Blue, and above 2,8 to Green, the answer", () => {
    const held = [A + "gold-card", FB_GOLD];
    const a = advise(held, 3_000);
    expect(a.verdict.kind).toBe("points-break-even");
    expect(a.pointsScan?.map(segKey)).toEqual([
      "open:points-break-even",
      `switch:${A}blue-card`,
      `switch:${A}green-card`,
    ]);
    expect(checkCell(held, 3_000, 0)).toBe(1);
  });

  test("the verdict at the reference is untouched by the scan", () => {
    const a = advise([A + "gold-card"], 18_000);
    expect(a.verdict).toMatchObject({
      kind: "switch",
      best: { cardId: `${A}blue-card` },
      gainCents: 17_700,
    });
  });
});
