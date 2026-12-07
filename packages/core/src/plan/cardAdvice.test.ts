import { describe, expect, test } from "vitest";
import type { CatalogueEntryLike } from "../catalogRates.js";
import type { RateBenchmark } from "../interest.js";
import { makeRewardsBalance } from "../rewards.js";
import {
  CARD_ADVICE_MIN_GAIN_CENTS,
  carriesCardDebt,
  cardSpendBasis,
  computeCardAdvice,
  programForCard,
  type CardAdviceInput,
} from "./cardAdvice.js";
import { emptyPlanPreferences } from "./preferences.js";
import catalog from "../../../../docs/catalog/catalog.json";
import { FEE_CONDITIONS } from "./cardAdvice.js";
import { closedToNewCustomers, readAccountFee, type AccountFeeEntryLike } from "../accountCosts.js";

const cv = (value: number, extra: Record<string, unknown> = {}) => ({
  value,
  route: "provider-page" as const,
  sourceUrl: "https://example.test/src",
  checkedAt: "2026-08-20",
  conditions: null,
  conditionsKnown: true,
  ...extra,
});
const entry = (
  id: string,
  o: {
    fee?: [number, "maand" | "jaar"];
    /** The catalogue's own words about the fee. */
    feeConditions?: string;
    fx?: number;
    ppe?: number;
    cb?: number;
    uncoveredFx?: boolean;
    /** Default: an ordinary Dutch issuer, so a missing cashback is the typed assumed zero. */
    issuer?: string;
  },
): CatalogueEntryLike => ({
  id,
  product: id.toUpperCase(),
  issuer: o.issuer ?? "ING Bank N.V.",
  kind: "creditcard",
  fields: {
    ...(o.fee === undefined
      ? {}
      : {
          accountFee: cv(o.fee[0], {
            period: o.fee[1],
            ...(o.feeConditions === undefined ? {} : { conditions: o.feeConditions }),
          }),
        }),
    ...(o.fx === undefined
      ? {}
      : { fxFeePct: cv(o.fx, o.uncoveredFx ? { conditionsKnown: false } : {}) }),
    ...(o.ppe === undefined ? {} : { pointsPerEuro: cv(o.ppe) }),
    ...(o.cb === undefined ? {} : { cashbackPct: cv(o.cb) }),
  } as CatalogueEntryLike["fields"],
});

/** A bank package row of the catalogue (kind betaalpakket), the way the engine reads package prices. */
const pkg = (
  id: string,
  fee?: [number, "maand" | "jaar"],
  o: { uncovered?: boolean } = {},
): CatalogueEntryLike => ({
  id,
  product: id.toUpperCase(),
  issuer: "Test Bank N.V.",
  kind: "betaalpakket",
  fields:
    fee === undefined
      ? {}
      : ({
          accountFee: cv(fee[0], {
            period: fee[1],
            ...(o.uncovered ? { conditionsKnown: false } : {}),
          }),
        } as CatalogueEntryLike["fields"]),
});
/** The four packages the old hardcoded table priced, at the catalogue's own figures. */
const OLD_PACKAGES = [
  pkg("rabo-standaard", [3.45, "maand"]),
  pkg("ing-oranjepakket", [4, "maand"]),
  pkg("knab-priverekening", [6, "maand"]),
  pkg("ing-max", [44.99, "maand"]),
];

// 6 months, EUR 6.000 cardable (= EUR 12.000 a year), EUR 600 of it foreign (= EUR 1.200 a year)
const SPEND = { windowCents: 600_000, months: 6, foreignCents: 60_000, excludedForeignCount: 0 };

const CAT: CatalogueEntryLike[] = [
  entry("free-card", { fee: [0, "jaar"], fx: 2, ppe: 0 }), // net = -24
  entry("cheap-card", { fee: [30, "jaar"], fx: 0, ppe: 0 }), // net = -30
  entry("american-express-gold-card", { fee: [20, "maand"], fx: 2.5, ppe: 1 }), // fee 240, fx 30, points 12000
  entry("cashback-card", { fee: [0, "jaar"], fx: 2, ppe: 0, cb: 1 }), // cashback 120, fx 24 => +96
  entry("no-fee-field", { fx: 2, ppe: 0 }),
  entry("no-fx", { fee: [0, "jaar"], ppe: 0 }),
  entry("shaky-fx", { fee: [0, "jaar"], fx: 1, ppe: 0, uncoveredFx: true }),
  entry("no-points", { fee: [0, "jaar"], fx: 0 }),
  entry("ics-visa-world-card-business", { fee: [0, "jaar"], fx: 0, ppe: 0, cb: 9 }),
  { id: "ing-betaalpas", product: "ING betaalpas", kind: "betaalpas", fields: {} },
];

const input = (o: Partial<CardAdviceInput> = {}): CardAdviceInput => ({
  spend: SPEND,
  catalogue: CAT,
  heldIds: [],
  hasOtherCard: false,
  cardBalances: [],
  cardRepayment: null,
  rewards: [],
  preferences: emptyPlanPreferences(),
  rates: [],
  buffer: null,
  asOf: "2026-10-27",
  ...o,
});
const find = (a: ReturnType<typeof computeCardAdvice>, id: string) =>
  [...a.options, ...a.notComparable].find((x) => x.cardId === id);

describe("net yearly value per catalogue card", () => {
  test("annualises the window, then net = points + cashback - fee - fx cost", () => {
    const a = computeCardAdvice(input());
    expect(a.state).toBe("ok");
    expect(a.spend.annualCents).toBe(1_200_000);
    expect(a.spend.annualForeignCents).toBe(120_000);
    expect(find(a, "free-card")).toMatchObject({
      feeCents: 0,
      fxCostCents: 2_400,
      netCents: -2_400,
    });
    expect(find(a, "cheap-card")).toMatchObject({
      feeCents: 3_000,
      fxCostCents: 0,
      netCents: -3_000,
    });
    expect(find(a, "cashback-card")).toMatchObject({
      cashbackCents: 12_000,
      netCents: 12_000 - 2_400,
    });
  });

  test("a monthly fee is multiplied to a year", () => {
    const o = find(computeCardAdvice(input()), "american-express-gold-card")!;
    expect(o.feeCents).toBe(24_000);
    expect(o.fxCostCents).toBe(3_000);
  });

  test("points use the published reference value only for a programme that has one", () => {
    const o = find(computeCardAdvice(input()), "american-express-gold-card")!;
    expect(o.pointsEarned).toBe(12_000);
    expect(o.pointsValueCents).toBe(3_600); // 12.000 x 0,3 cent
    expect(o.pointsUnvalued).toBe(false);
    expect(o.netCents).toBe(3_600 - 24_000 - 3_000);
    expect(o.sources.map((s) => s.field).sort()).toEqual(["fee", "fx", "pointValue", "points"]);
    expect(o.sources.every((s) => s.sourceUrl !== null && s.asOf !== null)).toBe(true);
  });

  test("the user's own redemption examples outrank the reference value", () => {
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
    const o = find(computeCardAdvice(input({ preferences })), "american-express-gold-card")!;
    expect(o.pointsValueCents).toBe(9_600); // 0,8 cent per point
  });

  test("points without any known value stay comparable but are not valued", () => {
    const cat = [
      entry("flying-blue-american-express-gold-card", { fee: [10, "jaar"], fx: 0, ppe: 1 }),
    ];
    const o = computeCardAdvice(input({ catalogue: cat })).options[0]!;
    expect(o.pointsUnvalued).toBe(true);
    expect(o.pointsValueCents).toBeNull();
    expect(o.netCents).toBe(-1_000);
  });

  test("unknown catalogue values are never guessed: the card is listed with the reason", () => {
    const a = computeCardAdvice(input());
    expect(find(a, "no-fee-field")).toMatchObject({
      comparable: false,
      reasons: ["fee-unknown"],
      netCents: null,
    });
    expect(find(a, "no-fx")).toMatchObject({ comparable: false, reasons: ["fx-unknown"] });
    expect(find(a, "shaky-fx")).toMatchObject({ comparable: false, reasons: ["fx-unknown"] });
    expect(find(a, "no-points")).toMatchObject({ comparable: false, reasons: ["points-unknown"] });
    expect(a.options.map((o) => o.cardId)).not.toContain("no-fee-field");
  });

  test("the fx surcharge is only needed when the user has foreign spend", () => {
    const a = computeCardAdvice(input({ spend: { ...SPEND, foreignCents: 0 } }));
    expect(find(a, "no-fx")).toMatchObject({ comparable: true, fxCostCents: null, netCents: 0 });
  });

  test("business cards and non-credit rows are not in the universe", () => {
    const a = computeCardAdvice(input());
    expect(find(a, "ics-visa-world-card-business")).toBeUndefined();
    expect(find(a, "ing-betaalpas")).toBeUndefined();
  });

  test("ranked by net, best first; ties by name", () => {
    const a = computeCardAdvice(input());
    expect(a.options.map((o) => o.cardId)).toEqual([
      "cashback-card",
      "free-card",
      "cheap-card",
      "american-express-gold-card",
    ]);
  });

  test("under three full months or without spend nothing is computed", () => {
    expect(computeCardAdvice(input({ spend: { ...SPEND, months: 2 } })).state).toBe(
      "short-history",
    );
    expect(
      computeCardAdvice(input({ spend: { ...SPEND, windowCents: 0, foreignCents: 0 } })).state,
    ).toBe("no-spend");
    expect(computeCardAdvice(input({ spend: { ...SPEND, months: 2 } })).options).toEqual([]);
  });
});

describe("stated spend when history is short", () => {
  const SHORT = { ...SPEND, months: 1, windowCents: 100_000, foreignCents: 0 };
  const STATED = { annualCents: 1_200_000, foreignShare: 0.1 };

  test("short history with stated spend gives a verdict marked stated", () => {
    const a = computeCardAdvice(input({ spend: SHORT, statedSpend: STATED }));
    expect(a.basis).toBe("stated");
    expect(a.state).toBe("ok");
    expect(a.spend.annualCents).toBe(1_200_000);
    expect(a.spend.annualForeignCents).toBe(120_000);
    expect(a.verdict.kind).not.toBe("no-options");
    expect(a.options.length).toBeGreaterThan(0);
  });

  test("#369-6: real spend over a short history wins when it is higher than the stated figure", () => {
    // EUR 2.000 in 2 months = EUR 12.000 a year real; stated EUR 6.000 (an upper bound that was too low)
    const real = { ...SPEND, months: 2, windowCents: 200_000, foreignCents: 40_000 };
    const a = computeCardAdvice(
      input({ spend: real, statedSpend: { annualCents: 600_000, foreignShare: 0.1 } }),
    );
    expect(a.basis).toBe("stated");
    expect(a.spend.annualCents).toBe(1_200_000);
    expect(a.spend.annualForeignCents).toBe(240_000);
  });

  test("#369-6: real spend over a short history that is lower keeps the stated figure", () => {
    const real = { ...SPEND, months: 2, windowCents: 20_000, foreignCents: 0 };
    const a = computeCardAdvice(input({ spend: real, statedSpend: STATED }));
    expect(a.spend.annualCents).toBe(1_200_000);
    expect(a.spend.annualForeignCents).toBe(120_000);
  });

  test("short history with no stated spend stays short-history", () => {
    for (const statedSpend of [undefined, null, { annualCents: 0, foreignShare: 0.1 }]) {
      const a = computeCardAdvice(input({ spend: SHORT, statedSpend }));
      expect(a.basis).toBe("history");
      expect(a.state).toBe("short-history");
      expect(a.options).toEqual([]);
    }
  });

  test("three full months ignore the stated spend", () => {
    const a = computeCardAdvice(
      input({ spend: { ...SPEND, months: 3, windowCents: 300_000 }, statedSpend: STATED }),
    );
    expect(a.basis).toBe("history");
    expect(a.spend.annualCents).toBe(1_200_000);
    expect(a.spend.annualForeignCents).toBe(240_000);
  });

  test("stated spend with foreign share 0 has fxCostCents 0 on every option", () => {
    const a = computeCardAdvice(
      input({ spend: SHORT, statedSpend: { annualCents: 1_200_000, foreignShare: 0 } }),
    );
    expect(a.basis).toBe("stated");
    expect(a.spend.annualForeignCents).toBe(0);
    for (const o of [...a.options, ...a.notComparable])
      expect(o.fxCostCents === null || o.fxCostCents === 0).toBe(true);
    const nums = JSON.stringify(a, (_k, v) =>
      typeof v === "number" && !Number.isFinite(v) ? "BAD" : v,
    );
    expect(nums).not.toContain("BAD");
  });

  test("a foreign share outside 0..1 or not finite is clamped", () => {
    const at = (foreignShare: number) =>
      computeCardAdvice(
        input({ spend: SHORT, statedSpend: { annualCents: 1_000_000, foreignShare } }),
      ).spend.annualForeignCents;
    expect(at(2)).toBe(1_000_000);
    expect(at(-1)).toBe(0);
    expect(at(Number.NaN)).toBe(0);
  });
});

describe("verdict against the current cards", () => {
  test("a held card that is not the best: recommend the best with the euro gain", () => {
    const a = computeCardAdvice(input({ heldIds: ["american-express-gold-card"] }));
    expect(a.baseline).toMatchObject({ kind: "best-held", cardId: "american-express-gold-card" });
    expect(a.verdict).toMatchObject({
      kind: "switch",
      gainCents: 12_000 - 2_400 - (3_600 - 24_000 - 3_000),
    });
    expect(a.verdict.kind === "switch" && a.verdict.best.cardId).toBe("cashback-card");
  });

  test("keep when the held card is the best", () => {
    const a = computeCardAdvice(input({ heldIds: ["cashback-card"] }));
    expect(a.verdict).toMatchObject({ kind: "keep", gainCents: 0 });
  });

  test("keep when the gain is below the threshold", () => {
    const cat = [
      entry("held", { fee: [100, "jaar"], fx: 0, ppe: 0 }),
      entry("other", {
        fee: [100 - (CARD_ADVICE_MIN_GAIN_CENTS - 1) / 100, "jaar"],
        fx: 0,
        ppe: 0,
      }),
    ];
    const a = computeCardAdvice(input({ catalogue: cat, heldIds: ["held"] }));
    expect(a.verdict.kind).toBe("keep");
  });

  test("no card held: the baseline is zero; recommend only when a card nets enough", () => {
    expect(computeCardAdvice(input()).baseline).toEqual({ kind: "no-card", netCents: 0 });
    expect(computeCardAdvice(input()).verdict).toMatchObject({ kind: "switch", gainCents: 9_600 });
    const none = computeCardAdvice(
      input({ catalogue: CAT.filter((e) => e.id !== "cashback-card") }),
    );
    expect(none.verdict).toEqual({ kind: "no-card-worth-it" });
  });

  test("held cards that cannot be compared leave the baseline unknown, with the options still ranked", () => {
    const a = computeCardAdvice(input({ heldIds: ["no-fee-field"] }));
    expect(a.baseline).toEqual({
      kind: "unknown",
      blockers: [{ name: "NO-FEE-FIELD", reasons: ["fee-unknown"] }],
    });
    expect(a.verdict).toEqual({ kind: "unknown-baseline" });
    expect(a.options.length).toBeGreaterThan(0);
    expect(computeCardAdvice(input({ hasOtherCard: true })).baseline).toEqual({
      kind: "unknown",
      blockers: [{ name: null, reasons: ["not-in-catalogue"] }],
    });
  });

  test("a debit card found in the bank data is not a held credit card", () => {
    const a = computeCardAdvice(input({ heldIds: ["ing-betaalpas"] }));
    expect(a.baseline).toEqual({ kind: "no-card", netCents: 0 });
  });

  test("held flag is set on the held row", () => {
    const a = computeCardAdvice(input({ heldIds: ["cheap-card"] }));
    expect(a.options.find((o) => o.cardId === "cheap-card")!.held).toBe(true);
  });
});

const RATE: RateBenchmark = {
  bank: "Testbank",
  product: "Spaar",
  ratePct: 2,
  freeWithdrawal: true,
  asOf: "2026-10-01",
  sourceUrl: "https://example.test/rate",
};
const BUF = { liquidSavingsCents: 1_000_000, fixedCostsMonthlyCents: 200_000, targetMonths: 3 }; // surplus 400.000

describe("interest on a revolving balance", () => {
  const bal = (balanceCents: number, ratePct?: number, paysInFull = false) => [
    {
      cardId: "american-express-gold-card",
      balanceCents,
      paysInFull,
      ...(ratePct === undefined ? {} : { ratePct }),
    },
  ];

  test("paid in full or empty: no interest advice", () => {
    expect(computeCardAdvice(input({ cardBalances: bal(100_000, 15, true) })).interest).toEqual([]);
    expect(computeCardAdvice(input({ cardBalances: bal(0, 15) })).interest).toEqual([]);
  });

  test("surplus covers the balance: pay off all, net of the savings interest given up", () => {
    const [x] = computeCardAdvice(
      input({ cardBalances: bal(300_000, 15), buffer: BUF, rates: [RATE] }),
    ).interest;
    expect(x).toMatchObject({
      yearlyInterestCents: 45_000,
      surplusCents: 400_000,
      payoffCents: 300_000,
      remainingCents: 0,
      interestSavedCents: 45_000,
      forgoneSavingsCents: 6_000,
      netSavingCents: 39_000,
      recommendation: "payoff-all",
    });
    expect(x!.savingsRate).toMatchObject({
      ratePct: 2,
      bank: "Testbank",
      sourceUrl: "https://example.test/rate",
    });
  });

  test("surplus smaller than the balance: pay off part, move the rest", () => {
    const [x] = computeCardAdvice(
      input({ cardBalances: bal(500_000, 15), buffer: BUF, rates: [RATE] }),
    ).interest;
    expect(x).toMatchObject({
      payoffCents: 400_000,
      remainingCents: 100_000,
      recommendation: "payoff-partial",
    });
  });

  test("no room above the buffer: move to cheaper credit", () => {
    const poor = { ...BUF, liquidSavingsCents: 500_000 };
    const [x] = computeCardAdvice(
      input({ cardBalances: bal(300_000, 15), buffer: poor, rates: [RATE] }),
    ).interest;
    expect(x).toMatchObject({
      surplusCents: -100_000,
      payoffCents: 0,
      recommendation: "move-credit",
    });
  });

  test("unknown buffer: no payoff is invented", () => {
    const [x] = computeCardAdvice(input({ cardBalances: bal(300_000, 15), buffer: null })).interest;
    expect(x).toMatchObject({
      surplusCents: null,
      payoffCents: 0,
      recommendation: "unknown-buffer",
    });
  });

  test("no rate: never guessed; the cost of one percentage point is shown", () => {
    const [x] = computeCardAdvice(input({ cardBalances: bal(300_000), buffer: BUF })).interest;
    expect(x).toMatchObject({
      ratePct: null,
      yearlyInterestCents: null,
      perPointCents: 3_000,
      recommendation: "enter-rate",
    });
  });

  test("a rate at or below the savings rate keeps the balance", () => {
    const [x] = computeCardAdvice(
      input({ cardBalances: bal(300_000, 1.5), buffer: BUF, rates: [RATE] }),
    ).interest;
    expect(x!.recommendation).toBe("keep-balance");
  });

  test("a rate equal to the savings rate gains nothing: keep the balance, but just above it pays off", () => {
    const at = (r: number) =>
      computeCardAdvice(input({ cardBalances: bal(300_000, r), buffer: BUF, rates: [RATE] }))
        .interest[0]!.recommendation;
    expect(at(2)).toBe("keep-balance");
    expect(at(2.1)).toBe("payoff-all");
  });

  test("the card name comes from the catalogue when it is there", () => {
    const [x] = computeCardAdvice(input({ cardBalances: bal(1_000, 10) })).interest;
    expect(x!.name).toBe("AMERICAN-EXPRESS-GOLD-CARD");
    const other = computeCardAdvice(
      input({ cardBalances: [{ cardId: "other", balanceCents: 1_000, paysInFull: false }] }),
    ).interest[0]!;
    expect(other.name).toBeNull();
  });
});

describe("points balances", () => {
  const rw = (points: number) =>
    makeRewardsBalance({
      program: "American Express Membership Rewards",
      points,
      updatedAt: "2026-10-20",
    });

  test("value from the published reference; expiry only from the user's own date", () => {
    const preferences = {
      ...emptyPlanPreferences(),
      pointsExpiry: { "american express membership rewards": "2026-12-01" },
    };
    const [p] = computeCardAdvice(input({ rewards: [rw(50_000)], preferences })).points;
    expect(p).toMatchObject({ points: 50_000, expiresOn: "2026-12-01", expiresSoon: true });
    expect(p!.valueCents).toEqual({ lowCents: 15_000, medianCents: 15_000, highCents: 15_000 });
    expect(p!.valuation).toMatchObject({ basis: "reference", asOf: "2026-08-21" });
  });

  test("a programme without any known value has no value, not zero; no expiry is null", () => {
    const r = makeRewardsBalance({
      program: "Miles & More (Lufthansa)",
      points: 9_000,
      updatedAt: "2026-10-20",
    });
    const [p] = computeCardAdvice(input({ rewards: [r] })).points;
    expect(p).toMatchObject({
      valuation: null,
      valueCents: null,
      expiresOn: null,
      expiresSoon: false,
    });
  });

  test("own examples give a low-median-high range", () => {
    const preferences = {
      ...emptyPlanPreferences(),
      redemptionExamples: [
        {
          id: "a",
          programId: "american express membership rewards",
          pointsSpent: 1_000,
          cashPriceSavedCents: 200,
          at: "2026-10-01",
        },
        {
          id: "b",
          programId: "american express membership rewards",
          pointsSpent: 1_000,
          cashPriceSavedCents: 600,
          at: "2026-10-01",
        },
      ],
    };
    const [p] = computeCardAdvice(input({ rewards: [rw(10_000)], preferences })).points;
    expect(p!.valueCents).toEqual({ lowCents: 2_000, medianCents: 4_000, highCents: 6_000 });
    expect(p!.valuation).toMatchObject({ basis: "own-examples", examples: 2 });
  });
});

test("programForCard knows consumer Amex programmes only", () => {
  expect(programForCard("american-express-gold-card")).toBe("American Express Membership Rewards");
  expect(programForCard("flying-blue-american-express-gold-card")).toBe(
    "Flying Blue (KLM/Air France)",
  );
  expect(programForCard("american-express-business-gold-card")).toBeNull();
  expect(programForCard("abn-amro-creditcard")).toBeNull();
});

describe("review fixes", () => {
  const bal = (cardId: string, balanceCents: number, ratePct: number) => ({
    cardId,
    balanceCents,
    paysInFull: false,
    ratePct,
  });

  test("M1: the savings above the buffer are spent once, highest rate first", () => {
    const buffer = {
      liquidSavingsCents: 1_000_000,
      fixedCostsMonthlyCents: 100_000,
      targetMonths: 3,
    }; // surplus 700.000
    const a = computeCardAdvice(
      input({
        cardBalances: [bal("cheap-card", 500_000, 14), bal("free-card", 500_000, 15)],
        buffer,
        rates: [RATE],
      }),
    );
    const byId = Object.fromEntries(a.interest.map((x) => [x.cardId, x]));
    expect(byId["free-card"]).toMatchObject({
      availableCents: 700_000,
      payoffCents: 500_000,
      remainingCents: 0,
      recommendation: "payoff-all",
    });
    expect(byId["cheap-card"]).toMatchObject({
      availableCents: 200_000,
      payoffCents: 200_000,
      remainingCents: 300_000,
      recommendation: "payoff-partial",
    });
    expect(a.interest.reduce((n, x) => n + x.payoffCents, 0)).toBeLessThanOrEqual(700_000);
    expect(a.interest.map((x) => x.cardId)).toEqual(["free-card", "cheap-card"]);
  });

  test("M1: a card at or below the savings rate and a card without a rate take none of the pot", () => {
    const buffer = {
      liquidSavingsCents: 1_000_000,
      fixedCostsMonthlyCents: 100_000,
      targetMonths: 3,
    };
    const a = computeCardAdvice(
      input({
        cardBalances: [
          bal("cheap-card", 500_000, 1),
          { cardId: "free-card", balanceCents: 500_000, paysInFull: false },
          bal("american-express-gold-card", 600_000, 15),
        ],
        buffer,
        rates: [RATE],
      }),
    );
    const byId = Object.fromEntries(a.interest.map((x) => [x.cardId, x]));
    expect(byId["american-express-gold-card"]!.payoffCents).toBe(600_000);
    expect(byId["cheap-card"]).toMatchObject({ payoffCents: 0, recommendation: "keep-balance" });
    expect(byId["free-card"]).toMatchObject({ payoffCents: 0, recommendation: "enter-rate" });
  });

  test("M2: fixed costs of zero or missing mean the buffer is unknown: no pay-off advice", () => {
    for (const fixed of [0, null]) {
      const [x] = computeCardAdvice(
        input({
          cardBalances: [bal("free-card", 300_000, 15)],
          buffer: { liquidSavingsCents: 300_000, fixedCostsMonthlyCents: fixed, targetMonths: 6 },
          rates: [RATE],
        }),
      ).interest;
      expect(x).toMatchObject({
        surplusCents: null,
        payoffCents: 0,
        recommendation: "unknown-buffer",
      });
    }
  });

  test("M3: a held card whose points cannot be valued is compared on its costs, and no switch is recommended against it", () => {
    const cat = [
      entry("flying-blue-american-express-gold-card", { fee: [198, "jaar"], fx: 0, ppe: 1 }),
      entry("free-card", { fee: [0, "jaar"], fx: 0, ppe: 0 }),
    ];
    const a = computeCardAdvice(
      input({ catalogue: cat, heldIds: ["flying-blue-american-express-gold-card"] }),
    );
    const held = a.options.find((o) => o.cardId === "flying-blue-american-express-gold-card");
    expect(held).toMatchObject({ comparable: true, pointsUnvalued: true, netCents: -19_800 });
    expect(a.baseline).toMatchObject({ kind: "best-held", netCents: -19_800 });
    expect(a.verdict.kind).toBe("points-break-even");
  });

  test("M3: with one held card comparable and another not, there is still no baseline", () => {
    const a = computeCardAdvice(input({ heldIds: ["cheap-card", "no-fee-field"] }));
    expect(a.baseline.kind).toBe("unknown");
    expect(a.verdict.kind).toBe("unknown-baseline");
  });

  test("M4: a minimum-spend fee is applied from the user's own spend", () => {
    const cat = [
      { ...entry("american-express-blue-card", { fee: [0, "jaar"], fx: 0, ppe: 0 }) },
      entry("knab-like", { fee: [28, "jaar"], fx: 0, ppe: 0 }),
    ];
    const low = computeCardAdvice(
      input({ catalogue: cat, spend: { ...SPEND, windowCents: 120_000, foreignCents: 0 } }),
    ); // EUR 2.400 a year, under EUR 3.000
    const blue = low.options.find((o) => o.cardId === "american-express-blue-card")!;
    expect(blue.feeCents).toBe(3_500);
    expect(blue.feeNote).toEqual({
      kind: "min-spend",
      thresholdCents: 300_000,
      otherwiseCents: 3_500,
      met: false,
    });
    expect(low.options[0]!.cardId).toBe("knab-like"); // EUR 28 beats EUR 35
    const high = computeCardAdvice(
      input({ catalogue: cat, spend: { ...SPEND, windowCents: 150_000, foreignCents: 0 } }),
    ); // EUR 3.000 a year exactly
    expect(high.options.find((o) => o.cardId === "american-express-blue-card")).toMatchObject({
      feeCents: 0,
      feeNote: { met: true },
    });
  });

  test("M4: a package the card needs is added for a card the user does not hold, not for one he holds", () => {
    const cat = [
      entry("rabobank-creditcard", { fee: [2, "maand"], fx: 0, ppe: 0 }),
      pkg("rabo-standaard", [3.45, "maand"]),
    ];
    const notHeld = computeCardAdvice(input({ catalogue: cat })).options[0]!;
    expect(notHeld.feeCents).toBe(2_400 + 4_140);
    expect(notHeld.feeNote).toEqual({
      kind: "package",
      name: "Rabo Standaard",
      packageId: "rabo-standaard",
      yearlyCents: 4_140,
      asOf: "2026-08-20",
      sourceUrl: "https://example.test/src",
      applied: true,
      membership: false,
      forRate: false,
      alternative: null,
      seenPlan: null,
      packageSource: null,
    });
    const held = computeCardAdvice(input({ catalogue: cat, heldIds: ["rabobank-creditcard"] }))
      .options[0]!;
    expect(held.feeCents).toBe(2_400);
    expect(held.feeNote).toMatchObject({ applied: false });
  });

  test("#369-4: a package the user already pays through a held card is not added again", () => {
    const cat = [
      entry("ing-creditcard", { fee: [2, "maand"], fx: 0, ppe: 0 }),
      entry("ing-platinumcard", { fee: [10, "maand"], fx: 0, ppe: 0 }),
      entry("rabobank-creditcard", { fee: [2, "maand"], fx: 0, ppe: 0 }),
      ...OLD_PACKAGES,
    ];
    const a = computeCardAdvice(input({ catalogue: cat, heldIds: ["ing-platinumcard"] }));
    const ing = find(a, "ing-creditcard")!;
    expect(ing.feeCents).toBe(2_400);
    expect(ing.feeNote).toMatchObject({ kind: "package", applied: false });
    expect(find(a, "rabobank-creditcard")!.feeCents).toBe(2_400 + 4_140);
  });

  describe("package price is read from the catalogue", () => {
    const CARDS: [string, string, number][] = [
      // card id, package id, package cents a year
      ["rabobank-creditcard", "rabo-standaard", 4_140],
      ["rabo-goldcard", "rabo-standaard", 4_140],
      ["ing-creditcard", "ing-oranjepakket", 4_800],
      ["ing-platinumcard", "ing-oranjepakket", 4_800],
      ["knab-creditcard", "knab-priverekening", 7_200],
      ["ing-creditcard-max", "ing-max", 53_988],
      ["ing-creditcard-more", "ing-go", 4_800],
      ["ing-creditcard-extra", "ing-go", 4_800],
      ["regiobank-creditcard", "regiobank-plus-betalen", 4_800],
    ];
    const packages = [
      ...OLD_PACKAGES,
      pkg("ing-go", [4, "maand"]),
      pkg("regiobank-plus-betalen", [4, "maand"]),
    ];
    const cards = CARDS.map(([id]) => entry(id, { fee: [2, "maand"], fx: 0, ppe: 0 }));

    test.each(CARDS)("%s: fee = card fee + package %s price", (id, _pkg, pkgCents) => {
      const o = find(computeCardAdvice(input({ catalogue: [...cards, ...packages] })), id)!;
      expect(o.comparable).toBe(true);
      expect(o.feeCents).toBe(2_400 + pkgCents);
      expect(o.feeNote).toMatchObject({ kind: "package", yearlyCents: pkgCents, applied: true });
    });

    test("changing the catalogue price of the package changes the result", () => {
      const dearer = packages.map((p) => (p.id === "ing-go" ? pkg("ing-go", [10, "maand"]) : p));
      const o = find(
        computeCardAdvice(input({ catalogue: [...cards, ...dearer] })),
        "ing-creditcard-more",
      )!;
      expect(o.feeCents).toBe(2_400 + 12_000);
    });

    test("a yearly package price is not multiplied", () => {
      const yearly = packages.map((p) => (p.id === "ing-go" ? pkg("ing-go", [48, "jaar"]) : p));
      const o = find(
        computeCardAdvice(input({ catalogue: [...cards, ...yearly] })),
        "ing-creditcard-more",
      )!;
      expect(o.feeCents).toBe(2_400 + 4_800);
    });

    test("package row missing, fee missing or fee not covered: card is not ranked, never priced at 0", () => {
      const without = (id: string) => packages.filter((p) => p.id !== id);
      for (const [label, pk] of [
        ["row missing", without("ing-go")],
        ["fee missing", [...without("ing-go"), pkg("ing-go")]],
        [
          "fee not covered",
          [...without("ing-go"), pkg("ing-go", [4, "maand"], { uncovered: true })],
        ],
      ] as const) {
        const a = computeCardAdvice(input({ catalogue: [...cards, ...pk] }));
        const o = find(a, "ing-creditcard-more")!;
        expect(o, label).toMatchObject({
          comparable: false,
          reasons: ["fee-condition-unknown"],
          netCents: null,
          feeNote: { kind: "unknown", why: "package-price-unknown" },
        });
        expect(
          a.options.map((x) => x.cardId),
          label,
        ).not.toContain("ing-creditcard-more");
        // the other package cards are unaffected
        expect(find(a, "rabobank-creditcard")!.comparable, label).toBe(true);
      }
    });

    test("a held card whose package price is unknown blocks the baseline instead of counting 0", () => {
      const a = computeCardAdvice(
        input({
          catalogue: [...cards, ...packages.filter((p) => p.id !== "ing-go")],
          heldIds: ["ing-creditcard-more"],
        }),
      );
      expect(a.baseline.kind).toBe("unknown");
    });
  });

  describe("ANWB membership is read from the catalogue like a package price", () => {
    const ANWB: [string, number][] = [
      // card id, card fee a year in euro
      ["anwb-visa-classic-card", 31.7],
      ["anwb-visa-silver-card", 41.7],
      ["anwb-visa-gold-card", 53.7],
    ];
    const cards = ANWB.map(([id, f]) => entry(id, { fee: [f, "jaar"], fx: 0, ppe: 0 }));
    const membership = pkg("anwb-lidmaatschap", [17.75, "jaar"]);

    test.each(ANWB)("%s: fee = card fee + membership", (id, f) => {
      const o = find(computeCardAdvice(input({ catalogue: [...cards, membership] })), id)!;
      expect(o.comparable).toBe(true);
      expect(o.feeCents).toBe(Math.round(f * 100) + 1_775);
      expect(o.feeNote).toMatchObject({
        kind: "package",
        packageId: "anwb-lidmaatschap",
        yearlyCents: 1_775,
        applied: true,
      });
    });

    test("the membership price comes from the catalogue row, not a constant", () => {
      const dearer = pkg("anwb-lidmaatschap", [20, "jaar"]);
      const o = find(
        computeCardAdvice(input({ catalogue: [...cards, dearer] })),
        "anwb-visa-classic-card",
      )!;
      expect(o.feeCents).toBe(3_170 + 2_000);
      expect(o.feeNote).toMatchObject({ yearlyCents: 2_000 });
      const monthly = pkg("anwb-lidmaatschap", [2, "maand"]);
      const m = find(
        computeCardAdvice(input({ catalogue: [...cards, monthly] })),
        "anwb-visa-classic-card",
      )!;
      expect(m.feeCents).toBe(3_170 + 2_400);
    });

    test("membership row missing, without fee or not covered: the cards are not ranked, never priced at 0", () => {
      for (const [label, rows] of [
        ["row missing", []],
        ["fee missing", [pkg("anwb-lidmaatschap")]],
        ["fee not covered", [pkg("anwb-lidmaatschap", [17.75, "jaar"], { uncovered: true })]],
      ] as const) {
        const a = computeCardAdvice(input({ catalogue: [...cards, ...rows] }));
        expect(a.options, label).toEqual([]);
        for (const [id] of ANWB)
          expect(find(a, id), `${label} ${id}`).toMatchObject({
            comparable: false,
            reasons: ["fee-condition-unknown"],
            netCents: null,
            feeNote: { kind: "unknown", why: "package-price-unknown" },
          });
      }
    });

    test("one held ANWB card pays the membership once: the other ANWB cards do not add it again", () => {
      const a = computeCardAdvice(
        input({ catalogue: [...cards, membership], heldIds: ["anwb-visa-classic-card"] }),
      );
      expect(find(a, "anwb-visa-classic-card")!.feeCents).toBe(3_170);
      expect(find(a, "anwb-visa-gold-card")!.feeCents).toBe(5_370);
      expect(find(a, "anwb-visa-gold-card")!.feeNote).toMatchObject({ applied: false });
    });
  });

  test("S3: carrying a balance is flagged so the screen can say the comparison ignores card interest", () => {
    expect(computeCardAdvice(input()).ignoresInterest).toBe(false);
    expect(
      computeCardAdvice(input({ cardBalances: [bal("free-card", 100_000, 10)] })).ignoresInterest,
    ).toBe(true);
  });
});

describe("carriesCardDebt", () => {
  const owed = { cardId: "a", balanceCents: 1, paysInFull: false };
  test("true for a global sometimes or rarely, or for any card with an unpaid balance", () => {
    expect(carriesCardDebt({ cardRepayment: "sometimes", cardBalances: [] })).toBe(true);
    expect(carriesCardDebt({ cardRepayment: "rarely", cardBalances: [] })).toBe(true);
    expect(carriesCardDebt({ cardRepayment: "full", cardBalances: [owed] })).toBe(true);
    expect(carriesCardDebt({ cardRepayment: null, cardBalances: [owed] })).toBe(true);
  });
  test("false when unanswered or paid in full, and a zero balance is no debt", () => {
    expect(carriesCardDebt({ cardRepayment: null, cardBalances: [] })).toBe(false);
    expect(
      carriesCardDebt({ cardRepayment: "full", cardBalances: [{ ...owed, paysInFull: true }] }),
    ).toBe(false);
    expect(
      carriesCardDebt({ cardRepayment: "full", cardBalances: [{ ...owed, balanceCents: 0 }] }),
    ).toBe(false);
  });
});

describe("real catalogue", () => {
  type Raw = { id: string; kind: string; fields?: { accountFee?: { conditions?: string | null } } };
  const entries = (catalog as unknown as { entries: CatalogueEntryLike[] }).entries;
  // The eight American Express consumer rows carry a measured 0% cashback (owner decision,
  // 21 Nov 2026: the reward on spending is points or Miles, not cashback), so the golden
  // numbers below come from the unmodified catalogue.
  const withMeasuredZeroCashback = entries;

  test("American Express consumer rows state a measured 0% cashback and are ranked", () => {
    const a = computeCardAdvice(
      input({
        catalogue: entries,
        spend: { windowCents: 1_369_240, months: 6, foreignCents: 0, excludedForeignCount: 0 },
      }),
    );
    const amex = entries.filter(
      (e) =>
        e.kind === "creditcard" &&
        /american-express/.test(e.id) &&
        !/business|corporate/.test(e.id),
    );
    expect(amex).toHaveLength(8);
    for (const e of amex) {
      const o = [...a.options, ...a.notComparable].find((x) => x.cardId === e.id);
      expect(o?.cashbackTier, e.id).toBe("measured");
      expect(o?.cashbackCents, e.id).toBe(0);
      expect(o?.reasons, e.id).not.toContain("cashback-unknown");
    }
    for (const id of ["american-express-blue-card", "american-express-gold-card"])
      expect(
        a.options.find((o) => o.cardId === id),
        id,
      ).toBeDefined();
  });

  test("golden: the evidence example (Amex Blue +41,08, Gold -157,84) and the switch verdict", () => {
    // EUR 13.692,40 over 6 full months, all in euro: EUR 27.384,80 a year.
    const a = computeCardAdvice(
      input({
        catalogue: withMeasuredZeroCashback,
        spend: { windowCents: 1_369_240, months: 6, foreignCents: 0, excludedForeignCount: 0 },
        heldIds: ["american-express-gold-card"],
      }),
    );
    const blue = a.options.find((o) => o.cardId === "american-express-blue-card")!;
    const gold = a.options.find((o) => o.cardId === "american-express-gold-card")!;
    expect(blue.netCents).toBe(4_108);
    expect(gold.netCents).toBe(-15_784);
    expect(blue.feeNote).toMatchObject({ kind: "min-spend", met: true });
    expect(a.verdict).toMatchObject({ kind: "switch", gainCents: 19_892 });
    expect(a.verdict.kind === "switch" && a.verdict.best.cardId).toBe("american-express-blue-card");
  });

  test("golden: the same user spending EUR 2.400 a year no longer gets Blue for free", () => {
    const a = computeCardAdvice(
      input({
        catalogue: withMeasuredZeroCashback,
        spend: { windowCents: 120_000, months: 6, foreignCents: 0, excludedForeignCount: 0 },
      }),
    );
    expect(a.options.find((o) => o.cardId === "american-express-blue-card")!.feeCents).toBe(3_500);
  });

  test("switch: the parts add up to the gain, over the real catalogue", () => {
    let switches = 0;
    for (const cat of [entries, withMeasuredZeroCashback])
      for (const annual of [600_000, 2_400_000, 6_000_000])
        for (const heldIds of [[], ["ics-mastercard-classic"]]) {
          const a = computeCardAdvice(
            input({
              catalogue: cat,
              heldIds,
              spend: {
                windowCents: annual / 2,
                months: 6,
                foreignCents: annual / 20,
                excludedForeignCount: 0,
              },
            }),
          );
          if (a.verdict.kind !== "switch") continue;
          switches++;
          const p = a.verdict.parts;
          expect(p.pointsCents + p.cashbackCents + p.feeCents + p.fxCents).toBe(
            a.verdict.gainCents,
          );
          for (const v of [p.pointsCents, p.cashbackCents, p.feeCents, p.fxCents])
            expect(Number.isInteger(v)).toBe(true);
        }
    expect(switches).toBeGreaterThan(0);
  });

  test("every consumer card whose fee text carries a condition is in FEE_CONDITIONS", () => {
    const CLAUSE =
      /minimale besteding|bovenop de|alleen binnen|alleen aan te vragen|prijs geldt bij|exclusief de kosten|tarief bij/i;
    const missing = (entries as unknown as Raw[])
      .filter((e) => e.kind === "creditcard" && !/business|corporate/.test(e.id))
      .filter((e) => CLAUSE.test(e.fields?.accountFee?.conditions ?? ""))
      .map((e) => e.id)
      .filter((id) => FEE_CONDITIONS[id] === undefined);
    expect(missing).toEqual([]);
  });

  test("every FEE_CONDITIONS id exists in the catalogue", () => {
    const ids = new Set(entries.map((e) => e.id));
    expect(Object.keys(FEE_CONDITIONS).filter((id) => !ids.has(id))).toEqual([]);
  });

  test("every package a fee condition points at is a covered, priced package row of the catalogue", () => {
    const byId = new Map(entries.map((e) => [e.id, e]));
    const bad: string[] = [];
    for (const [cardId, c] of Object.entries(FEE_CONDITIONS)) {
      if (c.kind !== "package") continue;
      const row = byId.get(c.packageId);
      if (row === undefined) bad.push(`${cardId}: no catalogue row ${c.packageId}`);
      else if (readAccountFee(row as AccountFeeEntryLike) === null)
        bad.push(`${cardId}: ${c.packageId} has no covered accountFee`);
    }
    expect(bad).toEqual([]);
  });

  test("the real catalogue ranks the three ANWB cards with the membership price from the catalogue", () => {
    const a = computeCardAdvice(input({ catalogue: entries }));
    const want: [string, number][] = [
      ["anwb-visa-classic-card", 3_170 + 1_775],
      ["anwb-visa-silver-card", 4_170 + 1_775],
      ["anwb-visa-gold-card", 5_370 + 1_775],
    ];
    for (const [id, feeCents] of want) {
      const o = a.options.find((x) => x.cardId === id);
      expect(o, id).toBeDefined();
      expect(o!.feeCents, id).toBe(feeCents);
      expect(o!.feeNote, id).toMatchObject({
        kind: "package",
        packageId: "anwb-lidmaatschap",
        yearlyCents: 1_775,
      });
    }
  });

  test("the real catalogue ranks the three cards that used to wait for a package price", () => {
    const a = computeCardAdvice(input({ catalogue: entries }));
    const ranked = new Set(a.options.map((o) => o.cardId));
    for (const id of ["ing-creditcard-more", "ing-creditcard-extra", "regiobank-creditcard"])
      expect(ranked.has(id), id).toBe(true);
  });
});

describe("bunq creditcard and the closed ING card names, over the real catalogue", () => {
  const entries = (catalog as unknown as { entries: CatalogueEntryLike[] }).entries;
  const SPEND_REAL = {
    windowCents: 600_000,
    months: 6,
    foreignCents: 60_000,
    excludedForeignCount: 0,
  };
  const OLD_ING = ["ing-creditcard", "ing-platinumcard"];

  test("bunq creditcard: card fee 0, plus the bunq Core plan its 0,5% rate needs, sourced and dated", () => {
    const a = computeCardAdvice(input({ catalogue: entries, spend: SPEND_REAL }));
    const o = a.options.find((x) => x.cardId === "bunq-creditcard");
    expect(o).toBeDefined();
    // The card itself costs 0 (owner-confirmed zero); the plan is added on top.
    expect(o!.feeCents).toBe(4_788);
    expect(o!.feeNote).toMatchObject({
      kind: "package",
      packageId: "bunq-core",
      yearlyCents: 4_788,
      applied: true,
      forRate: true,
      alternative: { name: "bunq Free", limitCents: 100_000, overPct: 1.5 },
    });
    expect(o!.sources.find((s) => s.field === "fee")).toEqual({
      field: "fee",
      asOf: "2026-12-02",
      sourceUrl: "https://www.bunq.com/nl-nl/personal/features/credit-cards",
    });
    const fx = o!.sources.find((s) => s.field === "fx");
    expect(fx?.sourceUrl).toBe(
      "https://static.bunq.com/website/documents/bunq-information-sheet-pricing-nl-nl.pdf",
    );
    // 0,5% of the yearly foreign spend: a zero or a wrong figure here must not pass.
    expect(o!.fxCostCents).toBe(Math.round(a.spend.annualForeignCents * 0.005));
    expect(o!.fxCostCents).toBeGreaterThan(0);
  });

  test("the bunq plan price follows the plan, not the card: holding the card does not drop it", () => {
    const fee = (heldIds: string[]) => {
      const o = find(
        computeCardAdvice(input({ catalogue: entries, spend: SPEND_REAL, heldIds })),
        "bunq-creditcard",
      )!;
      return { applied: (o.feeNote as { applied: boolean }).applied, feeCents: o.feeCents };
    };
    // Card alone (it exists on bunq Free), card plus the free plan, and a non-holder: charged.
    for (const heldIds of [
      [],
      ["bunq-creditcard"],
      ["bunq-creditcard", "bunq-free-betaalpas"],
      ["bunq-creditcard", "bunq-free"],
    ])
      expect(fee(heldIds), heldIds.join()).toEqual({ applied: true, feeCents: 4_788 });
    // Any plan the rate holds on, stated or connected: not charged, with or without the card.
    // The plan rows themselves (what an account named like a plan resolves to) count too.
    for (const plan of [
      "bunq-core",
      "bunq-pro",
      "bunq-elite",
      "bunq-core-betaalpas",
      "bunq-pro-betaalpas",
      "bunq-elite-betaalpas",
    ]) {
      expect(fee([plan]), plan).toEqual({ applied: false, feeCents: 0 });
      expect(fee(["bunq-creditcard", plan]), `card + ${plan}`).toEqual({
        applied: false,
        feeCents: 0,
      });
    }
  });

  test("the note says which plan was seen: a paid one, bunq Free, or none", () => {
    const seen = (heldIds: string[]) =>
      (
        find(
          computeCardAdvice(input({ catalogue: entries, spend: SPEND_REAL, heldIds })),
          "bunq-creditcard",
        )!.feeNote as { seenPlan: string | null }
      ).seenPlan;
    expect(seen([])).toBeNull();
    expect(seen(["bunq-creditcard"])).toBeNull();
    for (const id of ["bunq-free", "bunq-free-betaalpas"])
      expect(seen(["bunq-creditcard", id])).toBe("free");
    for (const id of ["bunq-core", "bunq-pro-betaalpas"])
      expect(seen(["bunq-creditcard", id])).toBe("paid");
    // A paid plan wins when both are seen.
    expect(seen(["bunq-free", "bunq-pro"])).toBe("paid");
  });

  test("the old ING card names are never offered to a user who does not hold them", () => {
    for (const heldIds of [[], ["ing-creditcard-more"], ["ics-mastercard-classic"]]) {
      const a = computeCardAdvice(input({ catalogue: entries, spend: SPEND_REAL, heldIds }));
      const shown = [...a.options, ...a.notComparable].map((o) => o.cardId);
      for (const id of OLD_ING) expect(shown, `${id} held=${heldIds}`).not.toContain(id);
      if (a.verdict.kind === "switch") expect(OLD_ING).not.toContain(a.verdict.best.cardId);
    }
  });

  test("a holder of an old ING card name still has that card recognised and compared", () => {
    for (const id of OLD_ING) {
      const a = computeCardAdvice(input({ catalogue: entries, spend: SPEND_REAL, heldIds: [id] }));
      const o = find(a, id);
      expect(o, id).toMatchObject({ cardId: id, held: true });
      if (a.baseline.kind === "unknown")
        for (const b of a.baseline.blockers) expect(b.reasons).not.toContain("not-in-catalogue");
    }
    // ing-creditcard has every figure, so its holder gets a real verdict.
    const a = computeCardAdvice(
      input({ catalogue: entries, spend: SPEND_REAL, heldIds: ["ing-creditcard"] }),
    );
    expect(a.baseline.kind).toBe("best-held");
    expect(a.verdict.kind).not.toBe("unknown-baseline");
  });

  test("the closed marker is read from the catalogue text, so rewording it cannot reopen the cards silently", () => {
    for (const id of OLD_ING) {
      const e = (entries as unknown as AccountFeeEntryLike[]).find((x) => x.id === id)!;
      expect(closedToNewCustomers(e), id).toBe(true);
    }
    const open = (entries as unknown as AccountFeeEntryLike[]).filter(
      (x) => x.kind === "creditcard" && closedToNewCustomers(x),
    );
    expect(open.map((x) => x.id).sort()).toEqual(OLD_ING);
  });

  test("a closed card is offered to nobody and held by one: synthetic rows", () => {
    const closed = entry("old-card", {
      fee: [10, "jaar"],
      fx: 0,
      ppe: 0,
      cb: 0,
      feeConditions: "Niet meer aan te vragen; alleen voor bestaande klanten.",
    });
    const free = entry("free-card2", { fee: [0, "jaar"], fx: 3, ppe: 0, cb: 0 });
    const off = computeCardAdvice(input({ catalogue: [closed, free] }));
    expect([...off.options, ...off.notComparable].map((o) => o.cardId)).toEqual(["free-card2"]);
    const held = computeCardAdvice(input({ catalogue: [closed, free], heldIds: ["old-card"] }));
    expect(find(held, "old-card")).toMatchObject({ held: true, comparable: true });
  });
});

describe("cashback has three states", () => {
  const one = (id: string, issuer: string, cb?: number) =>
    computeCardAdvice(
      input({
        catalogue: [
          entry(id, {
            fee: [0, "jaar"],
            fx: 0,
            ppe: 0,
            issuer,
            ...(cb === undefined ? {} : { cb }),
          }),
        ],
      }),
    );
  test("cashback: a covered 0 is measured and the card stays ranked", () => {
    const o = find(one("zero-cb", "Foo Bank", 0), "zero-cb");
    expect(o).toMatchObject({
      cashbackTier: "measured",
      cashbackPct: 0,
      cashbackCents: 0,
      comparable: true,
    });
    expect(o?.sources.some((s) => s.field === "cashback")).toBe(true);
  });
  test("cashback: an ordinary Dutch issuer with no figure gets the assumed zero", () => {
    expect(find(one("plain", "ING Bank N.V."), "plain")).toMatchObject({
      cashbackTier: "assumed",
      cashbackPct: 0,
      cashbackCents: 0,
      comparable: true,
    });
  });
  test("cashback: any other card with no figure is not ranked", () => {
    const a = one("mystery", "Foo Bank");
    expect(a.options.map((o) => o.cardId)).not.toContain("mystery");
    const o = a.notComparable.find((x) => x.cardId === "mystery");
    expect(o).toMatchObject({
      cashbackTier: "unknown",
      cashbackPct: null,
      cashbackCents: null,
      netCents: null,
    });
    expect(o?.reasons).toContain("cashback-unknown");
  });
});

describe("switch: what the gain is made of", () => {
  test("switch: the parts add up to the gain", () => {
    const a = computeCardAdvice(input({ heldIds: ["free-card"] }));
    expect(a.verdict).toMatchObject({ kind: "switch", gainCents: 12_000 });
    if (a.verdict.kind !== "switch") return;
    // free-card and cashback-card both pay fx 2.400 and no fee; cashback-card adds 12.000 cashback.
    expect(a.verdict.parts).toMatchObject({
      pointsCents: 0,
      cashbackCents: 12_000,
      feeCents: 0,
      fxCents: 0,
      pointsBasis: null,
      centsPerPoint: null,
    });
    const p = a.verdict.parts;
    expect(p.pointsCents + p.cashbackCents + p.feeCents + p.fxCents).toBe(a.verdict.gainCents);
  });

  test("switch from a no-card baseline: parts equal the best card's own figures", () => {
    const a = computeCardAdvice(input());
    expect(a.baseline.kind).toBe("no-card");
    if (a.verdict.kind !== "switch") throw new Error("expected a switch");
    const b = a.verdict.best;
    expect(a.verdict.parts).toMatchObject({
      pointsCents: b.pointsValueCents ?? 0,
      cashbackCents: b.cashbackCents,
      feeCents: 0 - b.feeCents!,
      fxCents: 0 - b.fxCostCents!,
    });
  });

  test("switch away from a points card: the points part is negative and carries no basis", () => {
    const a = computeCardAdvice(
      input({
        catalogue: [
          entry("american-express-a", { fee: [100, "jaar"], fx: 0, ppe: 1 }),
          entry("american-express-b", { fee: [0, "jaar"], fx: 0, ppe: 0 }),
        ],
        heldIds: ["american-express-a"],
      }),
    );
    if (a.verdict.kind !== "switch") throw new Error("expected a switch");
    const p = a.verdict.parts;
    expect(p.pointsCents).toBeLessThan(0);
    expect(p.pointsBasis).toBeNull();
    expect(p.centsPerPoint).toBeNull();
    expect(p.pointsCents + p.cashbackCents + p.feeCents + p.fxCents).toBe(a.verdict.gainCents);
  });

  test("switch on EUR 60 of fee plus Amex points: pointsBasis is reference and centsPerPoint is 0.3", () => {
    const a = computeCardAdvice(
      input({
        catalogue: [
          entry("free-card", { fee: [60, "jaar"], fx: 0, ppe: 0 }),
          entry("american-express-test-card", { fee: [0, "jaar"], fx: 0, ppe: 1 }),
        ],
        heldIds: ["free-card"],
      }),
    );
    if (a.verdict.kind !== "switch") throw new Error("expected a switch");
    expect(a.verdict.best.cardId).toBe("american-express-test-card");
    expect(a.verdict.parts).toMatchObject({
      pointsCents: 3_600,
      cashbackCents: 0,
      feeCents: 6_000,
      fxCents: 0,
      pointsBasis: "reference",
      centsPerPoint: 0.3,
    });
    expect(a.verdict.gainCents).toBe(9_600);
  });
});

describe("ING credit cards in the committed catalogue", () => {
  const entries = (catalog as unknown as { entries: CatalogueEntryLike[] }).entries;
  const ING_IDS = [
    "ing-creditcard",
    "ing-creditcard-more",
    "ing-creditcard-extra",
    "ing-creditcard-max",
  ];
  const spend = { windowCents: 1_200_000, months: 6, foreignCents: 0, excludedForeignCount: 0 };

  test("an ING creditcard holder gets a verdict from the committed catalogue", () => {
    const a = computeCardAdvice(input({ catalogue: entries, spend, heldIds: ["ing-creditcard"] }));
    expect(a.spend.annualCents).toBe(2_400_000);
    expect(a.verdict.kind).not.toBe("unknown-baseline");
    expect(find(a, "ing-creditcard")?.comparable).toBe(true);
  });

  test("ING Creditcard More and Extra are ranked with the ING Go package price from the catalogue", () => {
    const a = computeCardAdvice(input({ catalogue: entries, spend }));
    const go = entries.find((e) => e.id === "ing-go")!;
    const goYearly = Math.round(
      ((go.fields as Record<string, { value: number }>).accountFee!.value * 100 * 12) / 1,
    );
    for (const id of ["ing-creditcard-more", "ing-creditcard-extra"]) {
      const o = a.options.find((x) => x.cardId === id);
      expect(o?.feeNote).toMatchObject({
        kind: "package",
        packageId: "ing-go",
        applied: true,
        yearlyCents: goYearly,
      });
    }
  });

  test("ING Platinumcard has no points figure: it still does not block its holder", () => {
    const row = entries.find((e) => e.id === "ing-platinumcard");
    expect((row!.fields as Record<string, unknown>).pointsPerEuro).toBeUndefined();
    // Closed to new customers: it is only on the comparison for the user who holds it.
    const a = computeCardAdvice(
      input({ catalogue: entries, spend, heldIds: ["ing-platinumcard"] }),
    );
    // ING points have no cash value (owner statement, 2 Dec 2026): an unknown earn
    // rate does not block the card, so its holder gets a verdict.
    expect(a.options.find((x) => x.cardId === "ing-platinumcard")).toMatchObject({
      comparable: true,
      pointsNoCash: true,
    });
  });

  test("every ING credit card row in the ING Punten earn table states 0 points per euro with a source", () => {
    for (const id of ING_IDS) {
      const row = entries.find((e) => e.id === id);
      const f = (
        row!.fields as Record<
          string,
          { value: number; sourceUrl: string; checkedAt: string; conditionsKnown: boolean }
        >
      ).pointsPerEuro;
      expect(f, id).toBeDefined();
      expect(f.value).toBe(0);
      expect(f.conditionsKnown).toBe(true);
      expect(f.sourceUrl).toMatch(/^https:\/\//);
      expect(f.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe("cardSpendBasis: the one spend the card comparison used", () => {
  const STATED = { annualCents: 1_800_000, foreignShare: 0 };
  test("measured: enough history gives the card-payable figure and its months", () => {
    const a = computeCardAdvice(
      input({
        spend: { ...SPEND, months: 11, windowCents: 1_100_000, foreignCents: 0 },
        statedSpend: STATED,
      }),
    );
    expect(cardSpendBasis(a)).toEqual({
      kind: "measured",
      annualCents: 1_200_000,
      months: 11,
      leftOut: 0,
    });
  });
  test("measured with accounts left out is a lower bound and says how many", () => {
    const a = computeCardAdvice(
      input({
        spend: { ...SPEND, months: 11, windowCents: 1_100_000, foreignCents: 0, leftOutCount: 2 },
        statedSpend: STATED,
      }),
    );
    expect(cardSpendBasis(a)).toEqual({
      kind: "measured",
      annualCents: 1_200_000,
      months: 11,
      leftOut: 2,
    });
  });
  test("measured: the months are the advice's own count, not a constant", () => {
    const a = computeCardAdvice(
      input({ spend: { ...SPEND, months: 3, windowCents: 300_000, foreignCents: 0 } }),
    );
    expect(cardSpendBasis(a)).toMatchObject({ kind: "measured", months: 3 });
  });
  test("stated: under three months with a stated figure is never called measured", () => {
    const a = computeCardAdvice(
      input({
        spend: { ...SPEND, months: 2, windowCents: 100_000, foreignCents: 0 },
        statedSpend: STATED,
      }),
    );
    expect(cardSpendBasis(a)).toEqual({
      kind: "stated",
      annualCents: 1_800_000,
      months: 2,
      leftOut: 0,
    });
  });
  test("stated: no transactions at all, stated answers only", () => {
    const a = computeCardAdvice(
      input({
        spend: { ...SPEND, months: 0, windowCents: 0, foreignCents: 0 },
        statedSpend: STATED,
      }),
    );
    expect(cardSpendBasis(a).kind).toBe("stated");
  });
  test("none: short history without a stated figure, and no spend at all", () => {
    const short = computeCardAdvice(
      input({ spend: { ...SPEND, months: 2, windowCents: 100_000 } }),
    );
    expect(cardSpendBasis(short)).toEqual({ kind: "none", annualCents: 0, months: 2, leftOut: 0 });
    const zero = computeCardAdvice(
      input({ spend: { ...SPEND, months: 6, windowCents: 0, foreignCents: 0 } }),
    );
    expect(cardSpendBasis(zero).kind).toBe("none");
  });
});

describe("held packages: one set, read by the engine (real catalogue, synthetic users)", () => {
  const entries = (catalog as unknown as { entries: CatalogueEntryLike[] }).entries;
  const SPEND = { windowCents: 600_000, months: 6, foreignCents: 60_000, excludedForeignCount: 0 };
  const run = (heldIds: string[], statedPackageIds: string[] = []) =>
    computeCardAdvice(input({ catalogue: entries, spend: SPEND, heldIds, statedPackageIds }));
  const row = (a: ReturnType<typeof run>, id: string) =>
    [...a.options, ...a.notComparable].find((o) => o.cardId === id)!;
  const fee = (a: ReturnType<typeof run>, id: string) => row(a, id).feeCents;
  /** The yearly cents of a catalogue row's own fee, read from the row, never typed. */
  const yearlyOf = (id: string) => {
    const f = readAccountFee(entries.find((e) => e.id === id) as AccountFeeEntryLike)!;
    return Math.round((Math.round(f.value * 100) * 12) / { maand: 1, jaar: 12 }[f.period]);
  };
  const note = (a: ReturnType<typeof run>, id: string) =>
    row(a, id).feeNote as {
      applied: boolean;
      packageSource: string | null;
      seenPlan: string | null;
    };

  test("every package the fee conditions name is a package row of the catalogue", () => {
    const ids = new Set(
      Object.values(FEE_CONDITIONS).flatMap((c) =>
        c.kind === "package" ? [c.packageId, ...(c.forRate?.plans ?? [])] : [],
      ),
    );
    for (const id of ids) {
      const e = entries.find((x) => x.id === id);
      expect(e, id).toBeDefined();
      expect(e!.kind, id).not.toBe("creditcard");
    }
    for (const id of ["ing-more", "ing-extra"]) expect(entries.some((x) => x.id === id)).toBe(true);
  });

  test("case 1: an account on ING Go and no card: the ING Go cards carry no package price", () => {
    const a = run(["ing-go"]);
    expect(fee(a, "ing-creditcard-more")).toBe(yearlyOf("ing-creditcard-more"));
    expect(fee(a, "ing-creditcard-extra")).toBe(yearlyOf("ing-creditcard-extra"));
    expect(note(a, "ing-creditcard-more")).toMatchObject({
      applied: false,
      packageSource: "account",
    });
    // The old OranjePakket is another id: a user who holds the old ing-creditcard (no longer
    // offered, so listed only when held) still sees its own package inferred, not ING Go.
    expect(note(run(["ing-go", "ing-creditcard"]), "ing-creditcard").packageSource).toBe("card");
  });

  test("case 2: holding the old ing-creditcard only: its package is inferred from the card, ING Go is not", () => {
    const a = run(["ing-creditcard"]);
    expect(fee(a, "ing-creditcard")).toBe(yearlyOf("ing-creditcard"));
    expect(note(a, "ing-creditcard")).toMatchObject({ applied: false, packageSource: "card" });
    expect(fee(a, "ing-creditcard-more")).toBe(
      yearlyOf("ing-creditcard-more") + yearlyOf("ing-go"),
    );
    expect(note(a, "ing-creditcard-more")).toMatchObject({ applied: true, packageSource: null });
  });

  test("cases 3 and 4: bunq card, plan unknown, then answered with bunq-core", () => {
    const unknown = run(["bunq-creditcard"]);
    expect(fee(unknown, "bunq-creditcard")).toBe(
      yearlyOf("bunq-creditcard") + yearlyOf("bunq-core"),
    );
    expect(note(unknown, "bunq-creditcard")).toMatchObject({ applied: true, seenPlan: null });
    const answered = run(["bunq-creditcard"], ["bunq-core"]);
    expect(fee(answered, "bunq-creditcard")).toBe(0);
    expect(note(answered, "bunq-creditcard")).toMatchObject({
      applied: false,
      seenPlan: "paid",
      packageSource: "stated",
    });
  });

  test("a stated debit plan row counts as a stated plan; an account row is source account", () => {
    const stated = run(["bunq-creditcard"], ["bunq-pro-betaalpas"]);
    expect(note(stated, "bunq-creditcard")).toMatchObject({
      applied: false,
      packageSource: "stated",
    });
    const account = run(["bunq-creditcard", "bunq-elite"]);
    expect(note(account, "bunq-creditcard")).toMatchObject({
      applied: false,
      packageSource: "account",
    });
  });

  test("a stated paid plan loses to an account that shows bunq Free: the price stays", () => {
    const a = run(["bunq-creditcard", "bunq-free"], ["bunq-core"]);
    expect(fee(a, "bunq-creditcard")).toBe(yearlyOf("bunq-creditcard") + yearlyOf("bunq-core"));
    expect(note(a, "bunq-creditcard")).toMatchObject({ applied: true, seenPlan: "free" });
    // an account that shows the paid plan is not overruled
    const both = run(["bunq-creditcard", "bunq-free", "bunq-core"]);
    expect(note(both, "bunq-creditcard")).toMatchObject({
      applied: false,
      packageSource: "account",
    });
  });

  test("case 5 and 6: a Rabo card or an ANWB card gives the package by inference, labelled card", () => {
    const rabo = run(["rabobank-creditcard"]);
    expect(fee(rabo, "rabobank-creditcard")).toBe(yearlyOf("rabobank-creditcard"));
    expect(fee(rabo, "rabo-goldcard")).toBe(yearlyOf("rabo-goldcard"));
    expect(note(rabo, "rabo-goldcard")).toMatchObject({ applied: false, packageSource: "card" });
    const anwb = run(["anwb-visa-classic-card"]);
    expect(fee(anwb, "anwb-visa-classic-card")).toBe(yearlyOf("anwb-visa-classic-card"));
    expect(note(anwb, "anwb-visa-classic-card").packageSource).toBe("card");
  });

  test("a Rabo Standaard account or a stated package drops the price of the Rabo cards", () => {
    expect(fee(run(["rabo-standaard"]), "rabobank-creditcard")).toBe(
      yearlyOf("rabobank-creditcard"),
    );
    expect(note(run(["rabo-standaard"]), "rabobank-creditcard").packageSource).toBe("account");
    expect(note(run([], ["rabo-standaard"]), "rabobank-creditcard").packageSource).toBe("stated");
  });

  test("the held card keeps its own price whatever the set says", () => {
    // `!held` stays: a card the user holds is never charged the package it sits on.
    expect(fee(run(["ing-creditcard-more"]), "ing-creditcard-more")).toBe(
      yearlyOf("ing-creditcard-more"),
    );
    expect(fee(run(["rabobank-creditcard"], []), "rabobank-creditcard")).toBe(
      yearlyOf("rabobank-creditcard"),
    );
  });

  test("a user on ING More or Extra is not charged the ING Go price, and not shown a Go figure", () => {
    for (const tier of ["ing-more", "ing-extra"]) {
      const a = run([tier]);
      const o = row(a, "ing-creditcard-more");
      expect(o.feeCents, tier).toBeNull();
      expect(o.feeNote).toEqual({ kind: "unknown", why: "other-package-held" });
      expect(o.reasons).toContain("other-package-held");
    }
    // ING Go itself, or no ING package: as before
    expect(fee(run(["ing-go"]), "ing-creditcard-more")).toBe(yearlyOf("ing-creditcard-more"));
    expect(fee(run([]), "ing-creditcard-more")).toBe(
      yearlyOf("ing-creditcard-more") + yearlyOf("ing-go"),
    );
  });

  test("a package inferred from a card never beats an account that shows another ING tier, for a card he does not hold", () => {
    const a = run(["ing-creditcard-more", "ing-extra"]);
    // the sibling he does not hold: unknown
    expect(fee(a, "ing-creditcard-extra")).toBeNull();
    expect(row(a, "ing-creditcard-extra").feeNote).toEqual({
      kind: "unknown",
      why: "other-package-held",
    });
    // the held card: its own fee, as before
    expect(fee(a, "ing-creditcard-more")).not.toBeNull();
    // an explicit answer for ING Go still wins over the account
    const stated = run(["ing-creditcard-more", "ing-extra"], ["ing-go"]);
    expect(note(stated, "ing-creditcard-extra").packageSource).toBe("stated");
  });

  describe("a held ING tier card with an account on the matching tier keeps a priced baseline", () => {
    for (const [card, tier] of [
      ["ing-creditcard-more", "ing-more"],
      ["ing-creditcard-extra", "ing-extra"],
      ["ing-creditcard-max", "ing-max"],
    ] as const) {
      test(card, () => {
        const a = run([card, tier]);
        const o = row(a, card);
        expect(o.held).toBe(true);
        expect(o.feeCents).toBe(yearlyOf(card));
        expect(o.feeNote).not.toEqual({ kind: "unknown", why: "other-package-held" });
        expect(a.baseline.kind).toBe("best-held");
        expect(a.verdict.kind).not.toBe("unknown-baseline");
        // the base branch's result: the same fee as without the account
        expect(o.feeCents).toBe(fee(run([card]), card));
      });
    }
    test("the sibling he does not hold, on a More account, stays unknown", () => {
      const a = run(["ing-creditcard-more", "ing-more"]);
      expect(fee(a, "ing-creditcard-extra")).toBeNull();
      expect(row(a, "ing-creditcard-extra").feeNote).toEqual({
        kind: "unknown",
        why: "other-package-held",
      });
    });
  });

  test("an explicit plan answer is not undone by a stated Free debit row", () => {
    const a = run(["bunq-creditcard"], ["bunq-core", "bunq-free-betaalpas"]);
    expect(fee(a, "bunq-creditcard")).toBe(0);
    expect(note(a, "bunq-creditcard")).toMatchObject({ applied: false, packageSource: "stated" });
  });

  test("a paid plan account, a Free account and a stated plan: the Free account does not delete the stated plan", () => {
    const a = run(["bunq-creditcard", "bunq-free", "bunq-pro"], ["bunq-core"]);
    expect(note(a, "bunq-creditcard")).toMatchObject({ applied: false, packageSource: "stated" });
  });

  test("a plan in both an account and a stated answer: the stated answer is the source", () => {
    const a = run(["bunq-creditcard", "bunq-core"], ["bunq-core"]);
    expect(note(a, "bunq-creditcard").packageSource).toBe("stated");
  });

  test("case 7 and 8: nothing held, or an Amex Gold only: every fee is as before the set existed", () => {
    const none = run([]);
    const control = run(["american-express-gold-card"]);
    for (const id of [
      "ing-creditcard-more",
      "rabobank-creditcard",
      "knab-creditcard",
      "regiobank-creditcard",
      "anwb-visa-classic-card",
      "bunq-creditcard",
    ]) {
      expect(fee(none, id), id).toBe(fee(control, id));
      expect((note(none, id) as { applied: boolean }).applied, id).toBe(true);
    }
    expect(fee(none, "bunq-creditcard")).toBe(yearlyOf("bunq-creditcard") + yearlyOf("bunq-core"));
    expect(fee(none, "ing-creditcard-more")).toBe(
      yearlyOf("ing-creditcard-more") + yearlyOf("ing-go"),
    );
  });
});

describe("verdict: a switch needs EUR 50 that holds without reference-valued points", () => {
  const ownValue = (centsPerPoint: number) => ({
    ...emptyPlanPreferences(),
    redemptionExamples: [
      {
        id: "e1",
        programId: "american express membership rewards",
        pointsSpent: 10_000,
        cashPriceSavedCents: Math.round(10_000 * centsPerPoint),
        at: "2026-10-01",
      },
    ],
  });
  const verdict = (
    catalogue: CatalogueEntryLike[],
    heldIds: string[],
    preferences = emptyPlanPreferences(),
  ) => computeCardAdvice(input({ catalogue, heldIds, preferences })).verdict;
  // EUR 12.000 a year: 24.000 points on a card with 2 points per euro, 7.200 cents at the
  // reference of 0,3 cent a point.
  const HELD = entry("held", { fee: [0, "jaar"], fx: 2, ppe: 0 }); // net -2.400
  const REF_ONLY = entry("american-express-test-card", { fee: [0, "jaar"], fx: 2, ppe: 2 }); // net +4.800

  test("the threshold is EUR 50 and every reader takes it from the one constant", () => {
    expect(CARD_ADVICE_MIN_GAIN_CENTS).toBe(5_000);
  });

  test("cash gain 49,99 keeps, 50,00 switches", () => {
    const held = entry("held", { fee: [100, "jaar"], fx: 0, ppe: 0 });
    const cand = (fee: number) => entry("cand", { fee: [fee, "jaar"], fx: 0, ppe: 0 });
    expect(verdict([held, cand(50.01)], ["held"])).toEqual({ kind: "keep", gainCents: 4_999 });
    expect(verdict([held, cand(50)], ["held"])).toMatchObject({ kind: "switch", gainCents: 5_000 });
  });

  test("the 10 percent share of a large baseline still applies on top of EUR 50", () => {
    const held = entry("held", { fee: [800, "jaar"], fx: 0, ppe: 0 }); // net -80.000: need 8.000
    const cand = (fee: number) => entry("cand", { fee: [fee, "jaar"], fx: 0, ppe: 0 });
    expect(verdict([held, cand(720.01)], ["held"]).kind).toBe("keep");
    expect(verdict([held, cand(720)], ["held"])).toMatchObject({
      kind: "switch",
      gainCents: 8_000,
    });
  });

  test("a gain that exists only at the reference point value is a keep that says so", () => {
    const v = verdict([HELD, REF_ONLY], ["held"]);
    expect(v).toEqual({ kind: "keep", gainCents: 7_200, referenceOnly: true });
  });

  test("a gain below the threshold even with the points is a plain keep", () => {
    const small = entry("american-express-test-card", { fee: [0, "jaar"], fx: 2, ppe: 0.5 }); // 1.800
    expect(verdict([HELD, small], ["held"])).toEqual({ kind: "keep", gainCents: 1_800 });
  });

  test("cash gain of EUR 50 plus reference points is a switch", () => {
    const held = entry("held", { fee: [30, "jaar"], fx: 2, ppe: 0 }); // net -5.400
    const cand = entry("american-express-test-card", { fee: [0, "jaar"], fx: 0, ppe: 2 });
    const v = verdict([held, cand], ["held"]);
    expect(v).toMatchObject({ kind: "switch", gainCents: 12_600 });
    expect(v.kind === "switch" && v.parts).toMatchObject({
      pointsCents: 7_200,
      pointsBasis: "reference",
    });
  });

  test("the user's own point value counts as a real gain", () => {
    // 24.000 points at 1,0 cent = 24.000 cents, own examples
    const v = verdict([HELD, REF_ONLY], ["held"], ownValue(1));
    expect(v).toMatchObject({ kind: "switch", gainCents: 24_000 });
    expect(v.kind === "switch" && v.parts.pointsBasis).toBe("own-examples");
  });

  test("an own point value that is low: below EUR 50 in total is a plain keep, not a reference option", () => {
    // 24.000 points at 0,1 cent = 2.400, plus 2.400 less FX cost: gain 4.800
    const v = verdict([HELD, REF_ONLY], ["held"], ownValue(0.1));
    expect(v.kind).toBe("keep");
    expect(v).not.toHaveProperty("referenceOnly");
  });

  test("own value: cash 36,95 plus own points to 48,95 keeps; to 96,95 switches", () => {
    const held = entry("held", { fee: [36.95, "jaar"], fx: 0, ppe: 0 });
    const cand = entry("american-express-test-card", { fee: [0, "jaar"], fx: 0, ppe: 2 });
    expect(verdict([held, cand], ["held"], ownValue(0.05)).kind).toBe("keep"); // 1.200 + 3.695
    expect(verdict([held, cand], ["held"], ownValue(0.25)).kind).toBe("switch"); // 6.000 + 3.695
  });

  test("the reference points of the card he holds are not subtracted from the gain twice", () => {
    // He holds a card that earns reference points (net 4.800). The cashback card is EUR 48
    // ahead in total. Without the reference part of the held card the gap would look like
    // EUR 120: a keep must stay a keep.
    const heldRef = entry("american-express-held-card", { fee: [0, "jaar"], fx: 2, ppe: 2 });
    const cash = entry("cash", { fee: [0, "jaar"], fx: 0, ppe: 0, cb: 0.8 }); // net +9.600
    expect(verdict([heldRef, cash], ["american-express-held-card"])).toEqual({
      kind: "keep",
      gainCents: 4_800,
    });
  });

  test("when the best card by total wins only on points, a card that wins on cash is still the answer", () => {
    const held = entry("held", { fee: [30, "jaar"], fx: 2, ppe: 0 }); // net -5.400
    const points = entry("american-express-test-card", { fee: [100, "jaar"], fx: 0, ppe: 5 }); // +18.000 -10.000
    const cash = entry("cash-card", { fee: [0, "jaar"], fx: 0, ppe: 0 }); // net 0
    const a = computeCardAdvice(input({ catalogue: [held, points, cash], heldIds: ["held"] }));
    expect(a.options[0]!.cardId).toBe("american-express-test-card");
    expect(a.verdict).toMatchObject({ kind: "switch", gainCents: 5_400 });
    expect(a.verdict.kind === "switch" && a.verdict.best.cardId).toBe("cash-card");
  });

  test("no card held: a first card that wins only on reference points is not worth it; on the user's value it is", () => {
    expect(verdict([REF_ONLY], [])).toEqual({ kind: "no-card-worth-it" });
    expect(verdict([REF_ONLY], [], ownValue(1)).kind).toBe("switch");
    expect(
      verdict([entry("cash-card", { fee: [0, "jaar"], fx: 0, ppe: 0, cb: 1 })], []),
    ).toMatchObject({
      kind: "switch",
      gainCents: 12_000,
    });
  });

  test("a held card whose points are unvalued: the cost difference needs the same EUR 50", () => {
    const heldFb = entry("flying-blue-american-express-gold-card", {
      fee: [100, "jaar"],
      fx: 0,
      ppe: 1,
    });
    const rival = (fee: number) => entry("rival", { fee: [fee, "jaar"], fx: 0, ppe: 0 });
    expect(verdict([heldFb, rival(50.01)], [heldFb.id]).kind).toBe("keep");
    expect(verdict([heldFb, rival(50)], [heldFb.id]).kind).toBe("points-break-even");
  });
});

describe("verdict on the committed catalogue", () => {
  const entries = (catalog as unknown as { entries: CatalogueEntryLike[] }).entries;
  const at = (held: string, euro: number, foreign = 0) => {
    const w = euro * 100;
    return computeCardAdvice({
      spend: {
        windowCents: w,
        months: 12,
        foreignCents: Math.round(w * foreign),
        excludedForeignCount: 0,
      },
      catalogue: entries,
      heldIds: [held],
      hasOtherCard: false,
      cardBalances: [],
      cardRepayment: null,
      rewards: [],
      preferences: emptyPlanPreferences(),
      rates: [],
      buffer: null,
      asOf: "2026-12-07",
    });
  };

  test("ICS Visa World, EUR 12.000, 10% foreign: Amex Blue wins on points only, EUR 36,95 in costs: a keep", () => {
    const v = at("ics-visa-world-card", 12_000, 0.1).verdict;
    expect(v).toEqual({ kind: "keep", gainCents: 5_495, referenceOnly: true });
  });

  test("ICS Visa World at EUR 30.000 and bunq or ING at EUR 12.000: costs alone stay under EUR 50: keep", () => {
    expect(at("ics-visa-world-card", 30_000).verdict.kind).toBe("keep");
    expect(at("bunq-creditcard", 12_000, 0.1).verdict.kind).toBe("keep");
    expect(at("ing-creditcard", 12_000, 0.1).verdict.kind).toBe("keep");
  });

  test("EUR 60.000: the Green Card wins only on points, but a plain card saves cash: switch to that card", () => {
    const a = at("ics-visa-world-card", 60_000, 0.1);
    expect(a.verdict).toMatchObject({ kind: "switch" });
    expect(a.verdict.kind === "switch" && a.verdict.best.cardId).toBe("bunq-creditcard");
    expect(a.verdict.kind === "switch" && a.verdict.gainCents).toBe(8_507);
    const b = at("ing-creditcard", 60_000, 0.1);
    expect(b.verdict.kind === "switch" && b.verdict.best.cardId).toBe("bunq-creditcard");
    expect(b.verdict.kind === "switch" && b.verdict.gainCents).toBe(6_612);
  });

  test("a cost gain over EUR 50 is a switch (ICS Mastercard Black)", () => {
    const v = at("ics-mastercard-black", 20_000, 0.1).verdict;
    expect(v).toMatchObject({ kind: "switch", gainCents: 24_500 });
    expect(v.kind === "switch" && v.parts.pointsCents).toBe(3_000);
  });
});
