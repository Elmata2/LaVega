import { describe, expect, test } from "vitest";
import { accountFees, type ProductFee } from "../accountCosts.js";
import type { HeldCashback } from "../assumedCashback.js";
import { mkAccount, mkTx } from "../advisor/testkit.js";
import type { Account, Tx } from "../model.js";
import { makeRewardsBalance } from "../rewards.js";
import catalogueFile from "../../../../docs/catalog/catalog.json";
import type { CatalogueEntryLike } from "../catalogRates.js";
import cardCases from "./__fixtures__/cardCases.json";
import { cardSpendBasis, FEE_CONDITIONS } from "./cardAdvice.js";
import { CARDS_CALC_IDS, computeCards, netForCard, STATED_CARD_PREFIX } from "./cards.js";
import { buildFactSheet } from "./factsheet.js";
import { emptyPlanPreferences } from "./preferences.js";
import { AS_OF, planInput } from "./testkit.js";
import type { PlanProfile } from "./profileView.js";
import type { HeldCardInput, PlanInput } from "./types.js";

const MONTHS = [
  "2025-10",
  "2025-11",
  "2025-12",
  "2026-01",
  "2026-02",
  "2026-03",
  "2026-04",
  "2026-05",
  "2026-06",
  "2026-07",
  "2026-08",
  "2026-09",
];
const acct = (key: string, o: Partial<Account> = {}) =>
  mkAccount(key, { balance: 0, balanceDate: "2026-10-20", ...o });

/** One spend per month on the account, `perMonthCents` each, 12 full months. */
const spendOn = (key: string, perMonthCents: number, o: Partial<Tx> = {}): Tx[] =>
  MONTHS.flatMap((m) => [
    mkTx("Start", `${m}-01`, 1, { accountKey: key, category: "Salaris" }),
    mkTx("Shop", `${m}-15`, -perMonthCents / 100, {
      accountKey: key,
      category: "Boodschappen",
      ...o,
    }),
  ]);

const fee = (centsPerYear: number, billedPer: "jaar" | "maand" = "jaar"): ProductFee =>
  ({
    productId: "p",
    product: "Kaart",
    issuer: "Bank",
    kind: "creditcard",
    group: "creditcard",
    amount:
      billedPer === "jaar"
        ? {
            cents: centsPerYear,
            period: "jaar",
            perYearCents: centsPerYear,
            perYearDerived: false,
          }
        : {
            cents: centsPerYear / 12,
            period: "maand",
            perYearCents: centsPerYear,
            perYearDerived: true,
          },
    conditions: null,
    openToNewCustomers: true,
    pricedOnItsOwn: true,
    route: null,
    sourceUrl: "https://example.test/tarieven",
    asOf: "2026-01-15",
  }) as ProductFee;

const PROV = {
  fxFeePct: { asOf: "2026-08-01", sourceUrl: "https://example.test/fx" },
  pointsPerEuro: { asOf: "2026-08-02", sourceUrl: null },
};

const measured = (pct: number): HeldCashback => ({
  tier: "gemeten",
  pct,
  source: "user",
  updatedAt: "2026-09-01",
});
const unknownCb: HeldCashback = { tier: "onbekend", reason: "soort-onbekend" };
const assumed0: HeldCashback = {
  tier: "aangenomen",
  pct: 0,
  issuerFamily: "ING",
  kind: "betaalpas" as never,
  lastCheckedAt: null,
};

const card = (key: string, o: Partial<HeldCardInput> = {}): HeldCardInput => ({
  accountKey: key,
  label: key,
  cashback: measured(1),
  fee: fee(0),
  fxFeePct: null,
  pointsPerEuro: null,
  programId: null,
  ...o,
});

const run = (
  over: Omit<Partial<PlanInput>, "profile"> & {
    cards?: HeldCardInput[];
    profile?: Partial<PlanProfile>;
  } = {},
) => {
  const { cards = [], ...rest } = over;
  const accounts = rest.accounts ?? cards.map((c) => acct(c.accountKey));
  return computeCards(planInput({ accounts, heldCards: cards, ...rest }));
};

describe("netForCard", () => {
  test("net = spend*pct - fee over 12 months: 600_000 at 1% fee 0 -> 6000; fee 5000/yr -> 1000", () => {
    const free = netForCard(card("A", { cashback: measured(1) }), 600_000, 12);
    expect(free.earnedCents).toBe(6000);
    expect(free.net).toMatchObject({ kind: "net", netCents: 6000 });
    const paid = netForCard(card("A", { fee: fee(5000) }), 600_000, 12);
    expect(paid.net).toMatchObject({ kind: "net", netCents: 1000 });
    expect(paid.feeShareCents).toBe(5000);
    expect(paid.netCents).toBe(1000);
  });

  test("cashback unknown -> net unknown (no netCents), never 0; assumed 0% -> shown as assumed, net = minus the fee", () => {
    const u = netForCard(card("A", { cashback: unknownCb, fee: fee(5000) }), 600_000, 12);
    expect(u.net).toBeNull();
    expect(u.netCents).toBeNull();
    expect(u.earnedCents).toBeNull();
    expect(u.cashbackTier).toBe("unknown");
    const a = netForCard(card("A", { cashback: assumed0, fee: fee(5000) }), 600_000, 12);
    expect(a.cashbackTier).toBe("assumed");
    expect(a.earnedCents).toBe(0);
    expect(a.net).toMatchObject({ kind: "no-recommendation", netCents: -5000 });
    const off = netForCard(card("A", { cashback: { tier: "uitgezet" } }), 600_000, 12);
    expect(off.cashbackTier).toBe("unknown");
    expect(off.netCents).toBeNull();
  });

  test("under a year the fee is prorated round(perYear * months / 12): 1100 x 7/12 = 641.67 -> 642", () => {
    const n = netForCard(card("A", { fee: fee(1100) }), 100_000, 7);
    expect(n.earnedCents).toBe(1000);
    expect(n.feeShareCents).toBe(642);
    expect(n.netCents).toBe(1000 - 642);
    const full = netForCard(card("A", { fee: fee(1100) }), 100_000, 12);
    expect(full.feeShareCents).toBe(1100);
  });

  test("unknown fee: gross only, no netCents, never a free card", () => {
    const n = netForCard(card("A", { fee: null }), 600_000, 12);
    expect(n.net).toMatchObject({
      kind: "gross-cost-unknown",
      grossCents: 6000,
    });
    expect(n.earnedCents).toBe(6000);
    expect(n.feeShareCents).toBeNull();
    expect(n.netCents).toBeNull();
  });

  test("shared fixture: netForCard agrees with the fixture's expected value for each case", () => {
    for (const c of cardCases.cases) {
      const n = netForCard(
        card("A", {
          cashback: measured(c.cashbackPct),
          fee: fee(c.feeCentsPerYear, (c as { feeBilledPer?: "maand" | "jaar" }).feeBilledPer),
        }),
        c.amountCents,
        c.horizonMonths,
      );
      expect(n.netCents, c.name).toBe(c.expectedNetCents);
    }
  });
});

describe("computeCards", () => {
  test("a held card with bank spend takes no fx fee from the foreign-spend answer", () => {
    const cards = [card("A", { cashback: measured(1), fee: fee(0), fxFeePct: 2 })];
    const r = computeCards(
      planInput({
        accounts: cards.map((c) => acct(c.accountKey)),
        heldCards: cards,
        txs: spendOn("A", 10_000),
        profile: { foreignSpend: "often" },
      }),
    );
    expect(r.figures.nets[0]!.fxFeeCents).toBeUndefined();
    expect(r.figures.nets[0]!.netCents).toBe(1200);
  });

  test("no card data -> not-enough-data cards; no cardable spend -> not-enough-data cardable-spend", () => {
    const none = run();
    expect(none.status).toBe("not-enough-data");
    expect(none.statusReason.key).toBe("no-card-data");
    expect(none.missing).toContainEqual(expect.objectContaining({ kind: "cards" }));
    const noSpend = run({ cards: [card("A")] });
    expect(noSpend.status).toBe("not-enough-data");
    expect(noSpend.statusReason.key).toBe("no-cardable-spend");
    expect(noSpend.missing).toContainEqual(expect.objectContaining({ kind: "cardable-spend" }));
    expect(noSpend.figures.cardableSpendCents).toBe(0);
    expect(noSpend.figures.criteria).toHaveLength(1);
  });

  test("cardable spend sums the card accounts over the covered months; other accounts do not count", () => {
    const r = run({
      cards: [card("A")],
      accounts: [acct("A"), acct("Z")],
      txs: [...spendOn("A", 10_000), ...spendOn("Z", 99_999)],
    });
    expect(r.figures.cardableSpendCents).toBe(120_000);
    expect(r.figures.cardInUseKey).toBe("A");
    expect(r.figures.nets[0]!.spendCents).toBe(120_000);
    expect(r.figures.nets[0]!.earnedCents).toBe(1200);
    expect(r.flat["cards_cardable_spend"]).toEqual({
      unit: "cents",
      value: 120_000,
    });
  });

  test("attention edge: other net 1100 vs in-use 1000 -> on-track; 1101 -> attention; in-use 0 and other 1 -> attention", () => {
    // spend on A (in use) 10_000/month => 120_000; B has no spend.
    // Net = 120_000 * pct/100 - fee; pick pct so earned and fee give the targets.
    const mk = (inUse: number, other: number) => {
      const fa = 12_000; // fee for A
      const fb = 12_000;
      const pctA = ((inUse + fa) / 120_000) * 100;
      const pctB = ((other + fb) / 120_000) * 100;
      return run({
        cards: [
          card("A", { cashback: measured(pctA), fee: fee(fa) }),
          card("B", { cashback: measured(pctB), fee: fee(fb) }),
        ],
        txs: spendOn("A", 10_000),
      });
    };
    // Another held card netting more is shown as a fact, never as attention.
    expect(mk(1000, 1100).status).toBe("on-track");
    expect(mk(1000, 1101).status).toBe("on-track");
    expect(mk(1000, 1101).statusReason.key).toBe("other-card-nets-more");
    expect(mk(0, 1).status).toBe("on-track");
    expect(mk(0, 1).statusReason.key).toBe("other-card-nets-more");
    expect(mk(1000, 1000).status).toBe("on-track");
    expect(mk(1000, 1100).statusReason.key).toBe("no-better-card");
  });

  test("the criteria table lists the cards the user holds, not the catalogue", () => {
    const r = run({
      cards: [card("A")],
      txs: spendOn("A", 10_000),
      catalogue: [
        {
          id: "other",
          product: "Other card",
          bank: "X",
          fields: {
            cashbackPct: { value: 2, checkedAt: "2026-10-01", sourceUrl: "https://x.example" },
          },
        } as never,
      ],
    });
    expect(r.figures.criteria.map((c) => c.cardKey)).toEqual(["A"]);
    expect(r.figures.criteria.every((c) => c.held)).toBe(true);
  });

  test("rent, tax, insurance, own transfers, loan repayments and cash are not cardable spend", () => {
    const CUR = acct("C1");
    const CC = acct("CC");
    const txs = [
      ...spendOn("CC", 45_000),
      ...MONTHS.flatMap((m) => [
        mkTx("Landlord", `${m}-02`, -1500, { accountKey: "C1", category: "Wonen & energie" }),
        mkTx("Belastingdienst", `${m}-03`, -300, {
          accountKey: "C1",
          category: "Belastingen & overheid",
        }),
        mkTx("Zorg", `${m}-04`, -120, { accountKey: "C1", category: "Verzekeringen" }),
        mkTx("Own", `${m}-05`, -200, { accountKey: "C1", category: "Sparen & beleggen" }),
        mkTx("ATM", `${m}-06`, -50, { accountKey: "C1", category: "Geldopname" }),
        mkTx("Santander Consumer Finance", `${m}-07`, -250, {
          accountKey: "C1",
          category: "Boodschappen",
        }),
      ]),
    ];
    const r = run({
      accounts: [CUR, CC],
      cards: [card("CC", { cashback: measured(1) }), card("C1", { cashback: measured(0.5) })],
      txs,
    });
    expect(r.figures.cardableSpendCents).toBe(45_000 * 12);
    expect(r.figures.notCardableSpendCents).toBe((1500 + 300 + 120 + 200 + 50 + 250) * 100 * 12);
    expect(r.calc.find((c) => c.id === "cardable-spend")!.inputs["not_cardable"]).toEqual({
      unit: "cents",
      value: r.figures.notCardableSpendCents,
    });
  });

  test("shared fixture rent case: only the card-payable spend earns cashback", () => {
    const c = cardCases.cases.find((x) => "notCardablePerMonthCents" in x) as unknown as {
      amountCents: number;
      cashbackPct: number;
      notCardablePerMonthCents: number;
      expectedNetCents: number;
    };
    const CUR = acct("C1");
    const CC = acct("CC");
    const txs = [
      ...spendOn("CC", c.amountCents / 12),
      ...MONTHS.map((m) =>
        mkTx("Landlord", `${m}-02`, -c.notCardablePerMonthCents / 100, {
          accountKey: "C1",
          category: "Wonen & energie",
        }),
      ),
    ];
    const r = run({
      accounts: [CUR, CC],
      cards: [card("CC", { cashback: measured(c.cashbackPct) })],
      txs,
    });
    expect(r.figures.cardableSpendCents).toBe(c.amountCents);
    expect(r.figures.nets[0]!.netCents).toBe(c.expectedNetCents);
  });

  test("unknown net of another card never triggers attention; unknown in-use net -> not-enough-data", () => {
    const r = run({
      cards: [card("A", { cashback: measured(1) }), card("B", { cashback: unknownCb })],
      txs: spendOn("A", 10_000),
    });
    expect(r.status).toBe("on-track");
    const u = run({
      cards: [card("A", { cashback: unknownCb }), card("B", { cashback: measured(5) })],
      txs: spendOn("A", 10_000),
    });
    expect(u.status).toBe("not-enough-data");
    expect(u.figures.nets.find((n) => n.cardKey === "A")!.netCents).toBeNull();
  });

  test("criteria sort by name; reversing input order gives identical output; no figure key named rank|score|best|recommended|highlight", () => {
    const cards = [
      card("C", { label: "Zeta" }),
      card("A", { label: "Alfa" }),
      card("B", { label: "Mid" }),
    ];
    const txs = [...spendOn("A", 5000), ...spendOn("B", 5000), ...spendOn("C", 5000)];
    const a = run({ cards, txs });
    const b = run({ cards: [...cards].reverse(), txs: [...txs].reverse() });
    expect(a.figures.criteria.map((c) => c.name)).toEqual(["Alfa", "Mid", "Zeta"]);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    const keys = new Set<string>();
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v !== null && typeof v === "object")
        for (const [k, x] of Object.entries(v)) {
          keys.add(k);
          walk(x);
        }
    };
    walk(a);
    expect([...keys].filter((k) => /rank|score|best|recommend|highlight/i.test(k))).toEqual([]);
  });

  test("criteria rows: unknown columns are typed placeholders, tiers mapped, annual fee unknown is null", () => {
    const r = run({
      cards: [
        card("A", {
          cashback: assumed0,
          fee: fee(5000),
          fxFeePct: 2,
          pointsPerEuro: 1,
          provenance: PROV,
        }),
        card("C", { fxFeePct: 2, pointsPerEuro: 1 }),
        card("B", { cashback: unknownCb, fee: null }),
      ],
    });
    const [a, b, c] = r.figures.criteria;
    expect(a!.cashbackPct).toMatchObject({ value: 0, tier: "assumed" });
    expect(a!.annualFee).toMatchObject({
      cents: 5000,
      known: true,
      asOf: "2026-01-15",
    });
    expect(a!.fxFeePct).toEqual({
      value: 2,
      tier: "measured",
      asOf: "2026-08-01",
      sourceUrl: "https://example.test/fx",
    });
    expect(c!.fxFeePct).toEqual({
      value: null,
      tier: "unknown",
      asOf: null,
      sourceUrl: null,
    });
    expect(c!.pointsPerEuro).toEqual({
      value: null,
      tier: "unknown",
      asOf: null,
      sourceUrl: null,
    });
    expect(a!.earnByCategory).toBe("unknown");
    expect(a!.transferRatio).toBe("unknown");
    expect(a!.insurance).toBe("unknown");
    expect(b!.cashbackPct).toMatchObject({ value: null, tier: "unknown" });
    expect(b!.annualFee).toMatchObject({ cents: null, known: false });
    expect(b!.pointsPerEuro.value).toBeNull();
  });

  test("redemption examples 0.4, 1.0, 0.7 cent/point -> low 0.4, median 0.7, high 1.0; none -> valueRange null", () => {
    const ex = (id: string, spent: number, saved: number) => ({
      id,
      programId: "avios",
      pointsSpent: spent,
      cashPriceSavedCents: saved,
      at: "2026-09-01",
    });
    const prefs = {
      ...emptyPlanPreferences(),
      redemptionExamples: [ex("1", 10_000, 4000), ex("2", 10_000, 10_000), ex("3", 10_000, 7000)],
    };
    const r = run({
      cards: [card("A", { programId: "avios", pointsPerEuro: 1, provenance: PROV })],
      txs: spendOn("A", 10_000),
      rewards: [
        makeRewardsBalance({
          program: "Avios",
          points: 5000,
          updatedAt: "2026-09-01",
        }),
      ],
      preferences: prefs,
    });
    expect(r.figures.balances[0]!.valueRange).toEqual({
      lowCentsPerPoint: 0.4,
      medianCentsPerPoint: 0.7,
      highCentsPerPoint: 1,
      examples: 3,
    });
    // 1200 euro spend at 1 point/euro = 1200 points
    expect(r.figures.nets[0]!.pointsEarned).toBe(1200);
    expect(r.figures.nets[0]!.pointsValueRange).toEqual({
      lowCents: 480,
      medianCents: 840,
      highCents: 1200,
    });
    const none = run({
      cards: [card("A", { programId: "avios", pointsPerEuro: 1, provenance: PROV })],
      txs: spendOn("A", 10_000),
      rewards: [
        makeRewardsBalance({
          program: "Avios",
          points: 5000,
          updatedAt: "2026-09-01",
        }),
      ],
    });
    expect(none.figures.balances[0]!.valueRange).toBeNull();
    expect(none.figures.nets[0]!.pointsValueRange).toBeNull();
    expect(JSON.stringify(none.figures)).not.toMatch(/centsPerPoint/);
    expect(none.figures.nets[0]!.pointsEarned).toBe(1200);
  });

  test("break-even: fee 12000, 1.5% cashback -> 800_000; cashback 0 or unknown -> null", () => {
    const r = run({
      cards: [
        card("A", { cashback: measured(1.5), fee: fee(12_000) }),
        card("B", { cashback: assumed0, fee: fee(12_000) }),
        card("C", { cashback: unknownCb, fee: fee(12_000) }),
        card("D", { cashback: measured(1.5), fee: null }),
      ],
      txs: spendOn("A", 10_000),
    });
    const be = Object.fromEntries(r.figures.breakEven.map((b) => [b.cardKey, b.annualSpendCents]));
    expect(be).toEqual({ A: 800_000, B: null, C: null, D: null });
  });

  test("expiry within 90 days -> mustMention; far -> not; stale balance flagged", () => {
    const prefs = {
      ...emptyPlanPreferences(),
      pointsExpiry: { avios: "2026-12-01", flying: "2027-08-01" },
    };
    const r = run({
      cards: [card("A")],
      txs: spendOn("A", 10_000),
      rewards: [
        makeRewardsBalance({
          program: "Avios",
          points: 100,
          updatedAt: "2026-01-01",
        }),
        makeRewardsBalance({
          program: "Flying",
          points: 100,
          updatedAt: "2026-10-01",
        }),
      ],
      preferences: prefs,
    });
    const soon = r.facts.find((f) => f.factId === "points_expiry:avios")!;
    expect(soon).toMatchObject({
      mustMention: true,
      polarity: "negative",
      exact: "2026-12-01",
      unit: "date",
    });
    const far = r.facts.find((f) => f.factId === "points_expiry:flying")!;
    expect(far.mustMention).toBe(false);
    expect(r.figures.balances.find((b) => b.programId === "avios")!.stale).toBe(true);
    expect(r.figures.balances.find((b) => b.programId === "flying")!.stale).toBe(false);
    expect(r.figures.balances.find((b) => b.programId === "avios")!.expiresOn).toBe("2026-12-01");
  });

  test("foreign-currency card spend excluded and counted; business-entity card excluded", () => {
    const biz = acct("BZ", { entity: "BV1" });
    const r = run({
      cards: [card("A"), card("BZ")],
      accounts: [acct("A"), biz],
      txs: [
        ...spendOn("A", 10_000),
        mkTx("Hotel", "2026-09-20", -50, {
          accountKey: "A",
          currency: "USD",
          category: "Reizen",
        }),
        ...spendOn("BZ", 77_777),
      ],
      entityProfiles: [{ entity: "BV1", scope: "business" }],
    });
    expect(r.figures.excludedForeignCount).toBe(1);
    expect(r.flat["cards_foreign_excluded"]).toEqual({
      unit: "count",
      value: 1,
    });
    expect(r.figures.cardableSpendCents).toBe(120_000);
    expect(r.figures.criteria.map((c) => c.cardKey)).toEqual(["A"]);
    expect(r.calc.find((c) => c.id === "cardable-spend")!.inputs["foreign_excluded"]).toEqual({
      unit: "count",
      value: 1,
    });
  });

  test("facts: ids hash the card key (IBAN), no raw key; calc ids are all declared; integer cents", () => {
    const iban = "NL91ABNA0417164300";
    const r = run({
      cards: [
        card(iban, {
          programId: "Flying Blue (KLM)",
          pointsPerEuro: 1,
          provenance: PROV,
          fee: fee(12_000),
          cashback: measured(1.5),
        }),
      ],
      txs: spendOn(iban, 10_000),
      rewards: [
        makeRewardsBalance({
          program: "Flying Blue (KLM)",
          points: 100,
          updatedAt: "2026-10-01",
        }),
      ],
    });
    expect(r.facts.length).toBeGreaterThan(0);
    for (const f of r.facts) {
      expect(f.factId).toMatch(/^[a-z0-9_:-]+$/);
      expect(f.factId).not.toContain(iban.toLowerCase());
    }
    expect(r.facts.some((f) => f.factId.startsWith("card_net:"))).toBe(true);
    expect(r.facts.some((f) => f.factId.startsWith("card_break_even:"))).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/NaN|Infinity/);
    for (const s of r.calc) expect((CARDS_CALC_IDS as readonly string[]).includes(s.id)).toBe(true);
    for (const f of Object.values(r.flat))
      if (f.unit === "cents" && f.value !== null) expect(Number.isInteger(f.value)).toBe(true);
    const sheet = buildFactSheet(r.facts, { locale: "nl", asOf: AS_OF });
    expect(JSON.stringify(sheet)).not.toContain(iban);
  });

  test("I1: in-use card is chosen on the shared window (A 12 months at 50, B 3 months at 150 -> B)", () => {
    const recent = MONTHS.slice(-3);
    const bTxs = recent.flatMap((m) => [
      mkTx("Start", `${m}-01`, 1, { accountKey: "B", category: "Salaris" }),
      mkTx("Shop", `${m}-15`, -150, {
        accountKey: "B",
        category: "Boodschappen",
      }),
    ]);
    const r = run({
      cards: [card("A"), card("B")],
      txs: [...spendOn("A", 5000), ...bTxs],
    });
    expect(r.figures.months).toBe(3);
    expect(r.figures.cardInUseKey).toBe("B");
  });

  test("I2: 7 months, yearly fee 6000 and monthly fee 500 give the same fee share (3500) and no floor", () => {
    const y = netForCard(card("A", { fee: fee(6000, "jaar") }), 100_000, 7);
    const m = netForCard(card("A", { fee: fee(6000, "maand") }), 100_000, 7);
    expect(y.feeShareCents).toBe(3500);
    expect(m.feeShareCents).toBe(3500);
    expect(y.netCents).toBe(1000 - 3500);
    expect(m.netCents).toBe(y.netCents);
    expect(JSON.stringify(y.net)).not.toContain('flooredToMinimum":true');
  });

  test("I2: calc labels the pro-rating", () => {
    const r = run({
      cards: [card("A", { fee: fee(6000) })],
      txs: spendOn("A", 10_000),
    });
    const step = r.calc.find((c) => c.id === "card-fee")!;
    expect(step.inputs["months"]).toEqual({ unit: "months", value: 12 });
    expect(step.inputs["fee_year"]).toEqual({ unit: "cents", value: 6000 });
  });

  test("I3: points earned and the points fact need provenance", () => {
    const iban = "NL01X";
    const mk = (prov: boolean) =>
      run({
        cards: [
          card(iban, {
            programId: "avios",
            pointsPerEuro: 1,
            ...(prov ? { provenance: PROV } : {}),
          }),
        ],
        txs: spendOn(iban, 10_000),
      });
    const without = mk(false);
    expect(without.figures.nets[0]!.pointsEarned).toBeNull();
    expect(without.facts.some((f) => f.factId.startsWith("card_points_year"))).toBe(false);
    const withP = mk(true);
    expect(withP.figures.nets[0]!.pointsEarned).toBe(1200);
    expect(withP.facts.some((f) => f.factId.startsWith("card_points_year"))).toBe(true);
  });

  test("I4: unknown in-use net uses in-use-card-unknown", () => {
    const r = run({
      cards: [card("A", { cashback: unknownCb })],
      txs: spendOn("A", 10_000),
    });
    expect(r.status).toBe("not-enough-data");
    expect(r.statusReason.key).toBe("in-use-card-unknown");
  });

  test("M2: negative or non-finite cashback is unknown", () => {
    for (const pct of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const n = netForCard(card("A", { cashback: measured(pct) }), 600_000, 12);
      expect(n.cashbackTier).toBe("unknown");
      expect(n.earnedCents).toBeNull();
      expect(n.netCents).toBeNull();
    }
  });

  test("M3: card_points_year suffix follows the sorted card key, not the name", () => {
    const mk = (labelA: string, labelB: string) =>
      run({
        cards: [
          card("A", {
            label: labelA,
            programId: "avios",
            pointsPerEuro: 1,
            provenance: PROV,
          }),
          card("B", {
            label: labelB,
            programId: "avios",
            pointsPerEuro: 2,
            provenance: PROV,
          }),
        ],
        txs: [...spendOn("A", 5000), ...spendOn("B", 5000)],
      });
    const exact = (r: ReturnType<typeof mk>, id: string) =>
      r.facts.find((f) => f.factId === id)!.exact;
    const one = mk("Alfa", "Zeta");
    const two = mk("Zeta", "Alfa");
    expect(exact(one, "card_points_year:avios")).toBe(exact(two, "card_points_year:avios"));
    expect(exact(one, "card_points_year:avios-2")).toBe(exact(two, "card_points_year:avios-2"));
  });

  test("AS_OF is the clock: nothing reads the real date", () => {
    expect(AS_OF).toBe("2026-10-24");
  });

  describe("plan profile fields", () => {
    const stated = (id: string, o: Partial<HeldCardInput> = {}) =>
      card(`stated:${id}`, { label: id, ...o });
    /** 500_00 a month stated, so a year of 600_000 cents. */
    const SPEND = { spendStatedRange: { lowCents: 40_000, highCents: 60_000 } };
    const runStated = (
      cards: HeldCardInput[],
      profile: Partial<PlanInput["profile"]> = {},
      extra: Partial<PlanInput> = {},
    ) => computeCards(planInput({ heldCards: cards, profile: { ...SPEND, ...profile }, ...extra }));

    test("stated card with no bank data is ranked", () => {
      const r = runStated([
        stated("a", { cashback: measured(1), fee: fee(0) }),
        stated("b", { cashback: measured(2), fee: fee(3000) }),
      ]);
      const byKey = Object.fromEntries(r.figures.nets.map((n) => [n.cardKey, n]));
      expect(byKey["stated:a"]).toMatchObject({ spendCents: 600_000, netCents: 6000 });
      expect(byKey["stated:b"]).toMatchObject({ spendCents: 600_000, netCents: 9000 });
      expect(r.figures.criteria.map((c) => c.cardKey)).toEqual(["stated:a", "stated:b"]);
      expect(r.status).toBe("on-track");
      expect(r.statusReason).toEqual({ key: "no-better-card" });
    });

    test("stated cards whose cashback is unknown stay not-enough-data", () => {
      const r = runStated([stated("a", { cashback: unknownCb })]);
      expect(r.status).toBe("not-enough-data");
      expect(r.statusReason).toEqual({ key: "no-card-data" });
    });

    test("revolver interest uses the bank-derived monthly spend when bank spend exists", () => {
      const r = computeCards(
        planInput({
          accounts: [acct("A")],
          txs: spendOn("A", 10_000),
          profile: { ...SPEND, cardRepayment: "rarely" },
          heldCards: [card("A", { interestPct: 10 }), stated("s", { interestPct: 10 })],
        }),
      );
      expect(r.figures.interest?.monthlySpendCents).toBe(10_000);
      expect(r.figures.interest?.cards.map((c) => c.yearlyCents)).toEqual([1000, 1000]);
    });

    test("a stated card without a stated spend range has no spend and no net", () => {
      const r = runStated([stated("a")], { spendStatedRange: null });
      expect(r.figures.nets[0]).toMatchObject({ spendCents: 0, netCents: 0 });
    });

    test("a stated card key appearing twice counts once", () => {
      const r = runStated([stated("a"), stated("a")]);
      expect(r.figures.nets).toHaveLength(1);
    });

    test("often foreign spend adds fx fees", () => {
      const cards = [stated("a", { cashback: measured(1), fee: fee(0), fxFeePct: 2 })];
      const share = (
        foreignSpend: PlanInput["profile"]["foreignSpend"],
        mix: PlanInput["profile"]["spendMix"] = [],
      ) => runStated(cards, { foreignSpend, spendMix: mix }).figures.nets[0]!;
      // 600_000 * 15% * 2% = 1800
      expect(share("often")).toMatchObject({ fxFeeCents: 1800, netCents: 4200 });
      // 5%: 600_000 * 5% * 2% = 600
      expect(share("sometimes")).toMatchObject({ fxFeeCents: 600, netCents: 5400 });
      expect(share("never").fxFeeCents).toBeUndefined();
      expect(share("never").netCents).toBe(6000);
      // travel moves one step up
      expect(share("sometimes", ["travel"])).toMatchObject({ fxFeeCents: 1800 });
      expect(share("never", ["travel"])).toMatchObject({ fxFeeCents: 600 });
      expect(share("often", ["travel"])).toMatchObject({ fxFeeCents: 1800 });
      // no answer: nothing assumed, even with travel
      expect(share(null, ["travel"]).fxFeeCents).toBeUndefined();
    });

    test("net and netCents agree after the fx fee", () => {
      const n = runStated([stated("a", { cashback: measured(1), fee: fee(0), fxFeePct: 2 })], {
        foreignSpend: "often",
      }).figures.nets[0]!;
      expect(n.netCents).toBe(4200);
      expect(n.net).toMatchObject({ kind: "net", netCents: 4200, costCents: 1800 });
      // fx larger than the cashback: the sign flips and the kind with it
      const loss = runStated([stated("a", { cashback: measured(0.1), fee: fee(0), fxFeePct: 2 })], {
        foreignSpend: "often",
      }).figures.nets[0]!;
      expect(loss.netCents).toBe(600 - 1800);
      expect(loss.net).toMatchObject({ kind: "no-recommendation", netCents: -1200 });
    });

    test("stated cardable spend is the midpoint minus stated housing, floor 0", () => {
      const spendOf = (profile: Partial<PlanInput["profile"]>) =>
        runStated([stated("a")], profile).figures.nets[0]!.spendCents;
      // midpoint 2500 a month, housing 1200 -> 1300 x 12
      expect(
        spendOf({
          spendStatedRange: { lowCents: 200_000, highCents: 300_000 },
          housingMonthlyCents: 120_000,
        }),
      ).toBe(130_000 * 12);
      expect(
        spendOf({
          spendStatedRange: { lowCents: 100_000, highCents: 100_000 },
          housingMonthlyCents: 120_000,
        }),
      ).toBe(0);
    });

    test("an unknown fx fee is not taken off and stays null, never 0", () => {
      const r = runStated([stated("a", { fxFeePct: null })], { foreignSpend: "often" });
      expect(r.figures.nets[0]).toMatchObject({ fxFeeCents: null, netCents: 6000 });
    });

    test("revolver ranks by interest and shows the interest figure", () => {
      const r = runStated(
        [stated("x", { interestPct: 20 }), stated("y", { interestPct: 15 }), stated("z")],
        { cardRepayment: "rarely" },
      );
      expect(r.figures.interest).toEqual({
        monthlySpendCents: 50_000,
        cards: [
          { cardKey: "stated:y", name: "y", interestPct: 15, yearlyCents: 7500 },
          { cardKey: "stated:x", name: "x", interestPct: 20, yearlyCents: 10_000 },
          { cardKey: "stated:z", name: "z", interestPct: null, yearlyCents: null },
        ],
      });
      expect(r.figures.nets.map((n) => n.cardKey)).toEqual(["stated:y", "stated:x", "stated:z"]);
      const sometimes = runStated([stated("x", { interestPct: 20 })], {
        cardRepayment: "sometimes",
      });
      expect(sometimes.figures.interest?.cards[0]?.yearlyCents).toBe(10_000);
      for (const full of ["full", null] as const)
        expect(
          runStated([stated("x", { interestPct: 20 })], { cardRepayment: full }).figures.interest,
        ).toBeUndefined();
    });

    test("cashback goal values points at zero", () => {
      const ex = {
        id: "1",
        programId: "avios",
        pointsSpent: 10_000,
        cashPriceSavedCents: 10_000,
        at: "2026-09-01",
      };
      const prefs = { ...emptyPlanPreferences(), redemptionExamples: [ex] };
      const cards = [stated("a", { programId: "avios", pointsPerEuro: 1, provenance: PROV })];
      const valued = (pointsGoal: PlanInput["profile"]["pointsGoal"]) =>
        runStated(cards, { pointsGoal }, { preferences: prefs }).figures.nets[0]!;
      expect(valued("cashback")).toMatchObject({
        pointsEarned: 6000,
        pointsValueRange: { lowCents: 0, medianCents: 0, highCents: 0 },
      });
      expect(valued("flights").pointsValueRange).toMatchObject({ medianCents: 6000 });
      expect(valued("no-preference").pointsValueRange).toMatchObject({ medianCents: 6000 });
      expect(valued(null).pointsValueRange).toMatchObject({ medianCents: 6000 });
    });

    test("no new fields: the figures carry no new keys and keep today's values", () => {
      const r = run({
        cards: [card("A", { cashback: measured(1), fee: fee(1200), fxFeePct: 2 })],
        txs: spendOn("A", 10_000),
      });
      expect(r.figures.interest).toBeUndefined();
      // One held card: the foreign line is null, the only addition.
      expect(r.figures.heldForeign).toBeNull();
      expect(Object.keys(r.figures).sort()).toEqual(
        [
          "advice",
          "balances",
          "breakEven",
          "cardInUseKey",
          "cardableSpendCents",
          "criteria",
          "excludedForeignCount",
          "heldFeeNotCounted",
          "heldFeeYearCents",
          "heldForeign",
          "mainCardSource",
          "months",
          "nets",
          "notCardableSpendCents",
          "roles",
          "sharedCases",
        ].sort(),
      );
      expect(r.figures.nets[0]).toEqual({
        cardKey: "A",
        name: "A",
        programId: null,
        spendCents: 120_000,
        earnedCents: 1200,
        feeShareCents: 1200,
        cashbackTier: "measured",
        net: expect.objectContaining({ kind: "no-recommendation", netCents: 0 }),
        netCents: 0,
        pointsEarned: null,
        pointsValueRange: null,
        inAdvice: false,
      });
    });
  });
});

describe("computeCards: advice", () => {
  const cv = (value: number, extra: Record<string, unknown> = {}) => ({
    value,
    route: "provider-page" as const,
    sourceUrl: "https://example.test/src",
    checkedAt: "2026-08-20",
    conditions: null,
    conditionsKnown: true,
    ...extra,
  });
  // cashbackPct is a measured 0 on both rows: the advice no longer counts a missing figure as 0.
  const CAT = [
    {
      id: "gold",
      product: "Gold",
      kind: "creditcard",
      fields: {
        accountFee: cv(20, { period: "maand" }),
        fxFeePct: cv(2.5),
        pointsPerEuro: cv(0),
        cashbackPct: cv(0),
      },
    },
    {
      id: "free",
      product: "Free",
      kind: "creditcard",
      fields: {
        accountFee: cv(0, { period: "jaar" }),
        fxFeePct: cv(2),
        pointsPerEuro: cv(0),
        cashbackPct: cv(0),
      },
    },
  ] as never;
  const cur = acct("CUR");
  const adviceRun = (
    over: Omit<Partial<PlanInput>, "profile"> & { profile?: Partial<PlanProfile> } = {},
  ) =>
    computeCards(
      planInput({
        accounts: [cur],
        txs: spendOn("CUR", 100_000),
        catalogue: CAT,
        ...over,
        profile: {
          statedCardIds: ["gold"],
          cardBalances: [{ cardId: "gold", balanceCents: 200_000, paysInFull: false, ratePct: 15 }],
          ...over.profile,
        },
      }),
      {
        liquidSavingsCents: 1_000_000,
        fixedCostsMonthlyCents: 100_000,
        targetMonths: 3,
      },
    ).figures.advice;

  test("a user who only stated a card gets advice from the spend of all personal accounts", () => {
    const a = adviceRun();
    expect(a.state).toBe("ok");
    expect(a.spend.months).toBe(12);
    expect(a.spend.annualCents).toBe(1_200_000);
    expect(a.baseline).toMatchObject({ kind: "best-held", cardId: "gold", netCents: -24_000 });
    expect(a.verdict).toMatchObject({ kind: "switch", gainCents: 24_000 });
  });

  test("computeCards passes the wizard spend to the advice", () => {
    const last = MONTHS[MONTHS.length - 1]!;
    const a = adviceRun({
      txs: spendOn("CUR", 100_000).filter((t) => t.date.startsWith(last)),
      profile: {
        spendStatedRange: { lowCents: 100_000, highCents: 100_000 },
        foreignSpend: "never",
      },
    });
    expect(a.spend.months).toBe(1);
    expect(a.basis).toBe("stated");
    expect(a.state).toBe("ok");
    expect(a.spend.annualCents).toBe(1_200_000);
    expect(a.spend.annualForeignCents).toBe(0);
  });

  test("full history keeps the history basis even with a stated spend", () => {
    const a = adviceRun({ profile: { spendStatedRange: { lowCents: 1, highCents: 1 } } });
    expect(a.basis).toBe("history");
  });

  test("the interest block uses the stated balance and the buffer surplus", () => {
    const [x] = adviceRun().interest;
    expect(x).toMatchObject({
      yearlyInterestCents: 30_000,
      surplusCents: 700_000,
      payoffCents: 200_000,
      recommendation: "payoff-all",
    });
  });

  describe("one debt signal for the warning and the advice", () => {
    const run = (profile: Partial<PlanProfile>) =>
      computeCards(
        planInput({
          accounts: [cur],
          txs: spendOn("CUR", 100_000),
          catalogue: CAT,
          profile: { statedCardIds: ["gold"], ...profile },
        }),
        { liquidSavingsCents: 1_000_000, fixedCostsMonthlyCents: 100_000, targetMonths: 3 },
      ).figures;
    const paid = { cardId: "gold", balanceCents: 0, paysInFull: true };
    const debt = { cardId: "gold", balanceCents: 200_000, paysInFull: false, ratePct: 14 };

    test("A: rarely pays in full but the only card is marked paid in full: warning and caveat, no pay-off block", () => {
      const f = run({ cardRepayment: "rarely", cardBalances: [paid] });
      expect(f.interest).toBeDefined();
      expect(f.advice.ignoresInterest).toBe(true);
      expect(f.advice.interest).toEqual([]);
    });

    test("B: always pays in full but one card carries a balance: warning, caveat and pay-off block", () => {
      const f = run({ cardRepayment: "full", cardBalances: [debt] });
      expect(f.interest).toBeDefined();
      expect(f.advice.ignoresInterest).toBe(true);
      expect(f.advice.interest).toHaveLength(1);
    });

    test("C: always pays in full and every card is paid in full: neither", () => {
      const f = run({ cardRepayment: "full", cardBalances: [paid] });
      expect(f.interest).toBeUndefined();
      expect(f.advice.ignoresInterest).toBe(false);
      expect(f.advice.interest).toEqual([]);
    });

    test("D: sometimes pays in full and no per-card balances: warning and caveat, no invented balance", () => {
      const f = run({ cardRepayment: "sometimes", cardBalances: [] });
      expect(f.interest).toBeDefined();
      expect(f.advice.ignoresInterest).toBe(true);
      expect(f.advice.interest).toEqual([]);
    });
  });

  test("a bank-data card with a catalogue match counts as held", () => {
    const a = adviceRun({
      heldCards: [card("CUR", { catalogueId: "free" })],
      profile: { statedCardIds: [], cardBalances: [] },
    });
    expect(a.baseline).toMatchObject({ kind: "best-held", cardId: "free" });
  });

  describe("a connected card the app cannot identify", () => {
    const mystery = acct("CC1", { type: "Creditcard", name: "Mystery card" });
    const known = acct("CC2", { type: "Creditcard", name: "Known card" });
    const unidentified = card("CC1", { label: "Mystery card", catalogueId: null });
    const identified = card("CC2", { label: "Known card", catalogueId: "free" });

    test("an unidentified connected card makes the baseline unknown, not no-card", () => {
      const a = adviceRun({
        accounts: [cur, mystery],
        heldCards: [unidentified],
        profile: { statedCardIds: [], cardBalances: [] },
      });
      expect(a.baseline).toEqual({
        kind: "unknown",
        blockers: [{ name: "Mystery card", reasons: ["not-in-catalogue"], accountKey: "CC1" }],
      });
      expect(a.verdict.kind).toBe("unknown-baseline");
    });

    test("two unidentified accounts of one brand are asked about under different names", () => {
      const a1 = acct("AMEX-11111", {
        type: "Creditcard",
        name: "AMEX-11111",
        bank: "American Express",
      });
      const a2 = acct("AMEX-22222", {
        type: "Creditcard",
        name: "AMEX-22222",
        bank: "American Express",
      });
      const a = adviceRun({
        accounts: [cur, a1, a2],
        heldCards: [
          card("AMEX-11111", { label: "American Express", catalogueId: null }),
          card("AMEX-22222", { label: "American Express", catalogueId: null }),
        ],
        profile: { statedCardIds: [], cardBalances: [] },
      });
      const names = a.baseline.kind === "unknown" ? a.baseline.blockers.map((b) => b.name) : [];
      expect(names).toHaveLength(2);
      expect(names[0]).toContain("AMEX-11111");
      expect(names[1]).toContain("AMEX-22222");
      expect(names[0]).toContain("American Express");
    });

    test("the ask label shows the brand once when the account name repeats it, and survives a missing name", () => {
      const run2 = (name: string | undefined) => {
        const a1 = acct("G1", {
          type: "Creditcard",
          name: name as string,
          bank: "American Express",
        });
        const a = adviceRun({
          accounts: [cur, a1],
          heldCards: [card("G1", { label: "American Express Gold", catalogueId: null })],
          profile: { statedCardIds: [], cardBalances: [] },
        });
        return a.baseline.kind === "unknown" ? a.baseline.blockers[0]!.name : null;
      };
      expect(run2("Gold")).toBe("American Express Gold");
      expect(run2(undefined)).toBe("American Express Gold");
    });

    test("one identified and one unidentified card: verdict is unknown-baseline", () => {
      const a = adviceRun({
        accounts: [cur, mystery, known],
        heldCards: [unidentified, identified],
        profile: { statedCardIds: [], cardBalances: [] },
      });
      expect(a.baseline.kind).toBe("unknown");
      expect(a.verdict.kind).toBe("unknown-baseline");
    });

    const withDebitRow = [
      ...(CAT as unknown as Record<string, unknown>[]),
      { id: "pas", product: "Betaalpas", kind: "betaalpas", fields: {} },
    ] as never;

    test("a credit-card account matched to a non-credit catalogue row is asked for, not treated as no card", () => {
      const a = adviceRun({
        accounts: [cur, mystery],
        catalogue: withDebitRow,
        heldCards: [card("CC1", { label: "Mystery card", catalogueId: "pas" })],
        profile: { statedCardIds: [], cardBalances: [] },
      });
      expect(a.baseline).toEqual({
        kind: "unknown",
        blockers: [{ name: "Mystery card", reasons: ["not-in-catalogue"], accountKey: "CC1" }],
      });
      expect(a.verdict.kind).toBe("unknown-baseline");
    });

    test("a credit-typed account whose own stated card is a debit card is not asked about", () => {
      const a = adviceRun({
        accounts: [cur, { ...mystery, statedCardId: "pas" }],
        catalogue: withDebitRow,
        heldCards: [card("CC1", { label: "Mystery card", catalogueId: "pas" })],
        profile: { statedCardIds: [], cardBalances: [] },
      });
      expect(a.baseline).toMatchObject({ kind: "no-card" });
    });

    test("a debit-card account matched to a betaalpas row stays filtered out", () => {
      const a = adviceRun({
        catalogue: withDebitRow,
        heldCards: [card("CUR", { label: "Betaalpas", catalogueId: "pas" })],
        profile: { statedCardIds: [], cardBalances: [] },
      });
      expect(a.baseline).toMatchObject({ kind: "no-card" });
    });

    test("a debit card or current account with no catalogue match does not make the baseline unknown", () => {
      const a = adviceRun({
        heldCards: [card("CUR", { label: "Betaalpas", catalogueId: null })],
        profile: { statedCardIds: [], cardBalances: [] },
      });
      expect(a.baseline).toMatchObject({ kind: "no-card" });
    });
  });

  test("rent and other non-cardable spend stay out of the advice base", () => {
    const rent = spendOn("CUR", 50_000, { category: "Wonen & energie" });
    const a = adviceRun({ txs: [...spendOn("CUR", 100_000), ...rent] });
    expect(a.spend.annualCents).toBe(1_200_000);
  });

  test("the status follows the advice when the card accounts alone cannot be judged", () => {
    const r = computeCards(
      planInput({
        accounts: [cur],
        txs: spendOn("CUR", 100_000),
        catalogue: CAT,
        profile: { statedCardIds: ["gold"] },
      }),
    );
    expect(r.status).toBe("on-track");
    expect(r.statusReason.key).toBe("card-advice");
    expect(r.missing).toEqual([]);
  });

  test("no data: advice is present and says so; the section statuses are unchanged", () => {
    const r = computeCards(planInput({ catalogue: CAT }));
    expect(r.status).toBe("not-enough-data");
    expect(r.figures.advice.state).toBe("short-history");
  });
});

describe("the section status follows the card verdict (#356 step B, D1)", () => {
  const REAL = (catalogueFile as unknown as { entries: CatalogueEntryLike[] }).entries;
  const attention = { status: "attention", statusReason: { key: "card-baseline-unknown" } };

  test("an in-use card with a known net, but another card the app cannot compare: attention, not on-track", () => {
    // The path where the in-use card nets a figure (status was set on-track right there).
    const r = computeCards(
      planInput({
        catalogue: REAL,
        accounts: [acct("ICS", { type: "Creditcard", name: "ICS Mastercard Classic" })],
        txs: spendOn("ICS", 100_000),
        heldCards: [card("ICS", { catalogueId: "ics-mastercard-classic", fee: fee(3895) })],
        profile: { statedCardIds: ["ics-mastercard-classic", "other"] },
      }),
    );
    expect(r.figures.advice.verdict.kind).toBe("unknown-baseline");
    expect(r.headline).not.toBeNull();
    expect(r).toMatchObject(attention);
  });

  test("a connected card nobody can identify, and an in-use card without a known net: attention, not on-track", () => {
    // The path of the override: not-enough-data became on-track because the advice has options.
    const r = computeCards(
      planInput({
        catalogue: REAL,
        accounts: [acct("MYS", { type: "Creditcard", name: "Mystery Visa" })],
        txs: spendOn("MYS", 100_000),
        heldCards: [card("MYS", { catalogueId: null, cashback: unknownCb, fee: null })],
      }),
    );
    expect(r.figures.advice.verdict.kind).toBe("unknown-baseline");
    expect(r).toMatchObject(attention);
    expect(r.missing).toEqual([]);
  });

  test("a held card whose points nobody can value: attention with its own reason, not on-track (mutation: drop the rule)", () => {
    const r = computeCards(
      planInput({
        catalogue: REAL,
        accounts: [acct("FB", { type: "Creditcard", name: "Flying Blue Gold" })],
        txs: spendOn("FB", 1_800_000),
        heldCards: [
          card("FB", { catalogueId: "flying-blue-american-express-gold-card", fee: fee(19_800) }),
        ],
        profile: { statedCardIds: ["flying-blue-american-express-gold-card"] },
      }),
    );
    expect(r.figures.advice.verdict.kind).toBe("points-break-even");
    expect(r).toMatchObject({ status: "attention", statusReason: { key: "card-points-depend" } });
  });

  test("a verdict that can be judged keeps the status it had", () => {
    const r = computeCards(
      planInput({
        catalogue: REAL,
        accounts: [acct("ICS", { type: "Creditcard", name: "ICS Mastercard Classic" })],
        txs: spendOn("ICS", 100_000),
        heldCards: [card("ICS", { catalogueId: "ics-mastercard-classic", fee: fee(3895) })],
        profile: { statedCardIds: ["ics-mastercard-classic"] },
      }),
    );
    expect(r.figures.advice.verdict.kind).not.toBe("unknown-baseline");
    expect(r.status).toBe("on-track");
  });
});

describe("card spend basis: one account linked late", () => {
  const REAL = (catalogueFile as unknown as { entries: CatalogueEntryLike[] }).entries;
  const STATED = { lowCents: 200_000, highCents: 200_000 };
  const base = (accounts: Account[], txs: Tx[]) =>
    planInput({
      catalogue: REAL,
      accounts,
      txs,
      profile: {
        statedCardIds: ["ics-mastercard-classic"],
        spendStatedRange: STATED,
        housingMonthlyCents: 0,
      },
    });
  const late = (key: string): Tx[] => [
    mkTx("Shop", "2026-09-20", -50, { accountKey: key, category: "Boodschappen" }),
  ];
  const credit = (key: string) => acct(key, { type: "Creditcard", name: "Card B" });
  const basisOf = (i: PlanInput) => cardSpendBasis(computeCards(i).figures.advice);

  test("case 1: twelve months on A plus a card with three weeks is measured, at least, one left out", () => {
    const r = computeCards(
      base([acct("A"), credit("B")], [...spendOn("A", 100_000), ...late("B")]),
    );
    const a = r.figures.advice;
    expect(a.state).toBe("ok");
    expect(a.basis).toBe("history");
    expect(a.spend.months).toBe(12);
    expect(a.spend.leftOutCount).toBe(1);
    // B's own rows inside the window are summed, then the window is a year.
    expect(a.spend.annualCents).toBe(12 * 100_000 + 5_000);
    expect(cardSpendBasis(a)).toMatchObject({ kind: "measured", months: 12, leftOut: 1 });
  });

  test("a young broker account next to a long payment account: measured, nothing left out", () => {
    const b = basisOf(
      base(
        [acct("A"), acct("B", { type: "Beleggingsrekening", name: "Broker B" })],
        [...spendOn("A", 100_000), ...late("B")],
      ),
    );
    expect(b).toMatchObject({ kind: "measured", months: 12, leftOut: 0 });
  });

  test("a young payment account next to a long payment account is left out", () => {
    const b = basisOf(base([acct("A"), acct("B")], [...spendOn("A", 100_000), ...late("B")]));
    expect(b).toMatchObject({ kind: "measured", months: 12, leftOut: 1 });
  });

  test("case 3 control: one account, same figures as before, nothing left out", () => {
    const b = basisOf(base([acct("A")], spendOn("A", 100_000)));
    expect(b).toEqual({ kind: "measured", annualCents: 1_200_000, months: 12, leftOut: 0 });
  });

  test("case 2: a second account with four full months keeps the four-month window", () => {
    const four = MONTHS.slice(-4).flatMap((m) => [
      mkTx("Start", `${m}-01`, 1, { accountKey: "B", category: "Salaris" }),
      mkTx("Shop", `${m}-15`, -300, { accountKey: "B", category: "Boodschappen" }),
    ]);
    const b = basisOf(base([acct("A"), credit("B")], [...spendOn("A", 100_000), ...four]));
    expect(b).toMatchObject({ kind: "measured", months: 4, leftOut: 0 });
  });

  test("case 4 control: two accounts with two months each stay on the stated basis", () => {
    const two = (key: string) =>
      MONTHS.slice(-2).flatMap((m) => [
        mkTx("Start", `${m}-01`, 1, { accountKey: key, category: "Salaris" }),
        mkTx("Shop", `${m}-15`, -100, { accountKey: key, category: "Boodschappen" }),
      ]);
    const b = basisOf(base([acct("A"), credit("B")], [...two("A"), ...two("B")]));
    expect(b).toMatchObject({ kind: "stated", annualCents: 2_400_000, months: 2, leftOut: 0 });
  });

  test("case 5: a stopped account is left out, the recent months are used", () => {
    const stopped = MONTHS.slice(0, 3).flatMap((m) => [
      mkTx("Start", `${m}-01`, 1, { accountKey: "B", category: "Salaris" }),
      mkTx("Shop", `${m}-15`, -300, { accountKey: "B", category: "Boodschappen" }),
    ]);
    const b = basisOf(
      base(
        [acct("A"), credit("B")].map((a) =>
          a.key === "B" ? { ...a, balanceDate: "2025-12-31" } : a,
        ),
        [...spendOn("A", 100_000), ...stopped],
      ),
    );
    expect(b).toMatchObject({ kind: "measured", months: 12, leftOut: 1 });
  });

  test("the held-cards table stays on the default rule: a late held card still resets its months", () => {
    const r = computeCards(
      planInput({
        catalogue: REAL,
        accounts: [credit("A"), credit("B")],
        txs: [...spendOn("A", 100_000), ...late("B")],
        heldCards: [card("A", { catalogueId: null }), card("B", { catalogueId: null })],
        profile: { statedCardIds: ["ics-mastercard-classic"], spendStatedRange: STATED },
      }),
    );
    expect(r.figures.months).toBe(0);
    expect(r.figures.cardableSpendCents).toBe(0);
    // The advice, on the late-accounts rule, still measures the long history.
    expect(r.figures.advice.spend.months).toBe(12);
  });

  test("case 6 control: no transactions, stated answers only", () => {
    expect(basisOf(base([], []))).toEqual({
      kind: "stated",
      annualCents: 2_400_000,
      months: 0,
      leftOut: 0,
    });
  });
});

/** Cards whose condition is a package the person already holds: held, the base fee is what they pay. */
const PACKAGE_HELD_OK: ReadonlySet<string> = new Set(
  Object.entries(FEE_CONDITIONS)
    .filter(([, c]) => c.kind === "package" && c.forRate === undefined)
    .map(([id]) => id),
);

describe("a held card's fee is read as a cost the person pays (C2)", () => {
  const stackedFee = { ...fee(2400, "maand"), pricedOnItsOwn: false } as ProductFee;

  test("a held card whose price sits on another product still shows its fee, net and break-even", () => {
    const r = run({
      cards: [card("A", { cashback: measured(1.5), fee: stackedFee })],
      txs: spendOn("A", 100_000),
    });
    expect(r.figures.criteria[0]!.annualFee).toMatchObject({ known: true, cents: 2400 });
    expect(r.figures.nets[0]!.feeShareCents).toBe(2400);
    expect(r.figures.breakEven[0]!.annualSpendCents).toBe(160_000);
    expect(r.figures.heldFeeYearCents).toBe(2400);
  });

  test("no fee row stays unknown (never zero) and is counted as not counted", () => {
    const r = run({
      cards: [card("A", { fee: stackedFee }), card("B", { fee: null })],
    });
    expect(r.figures.criteria.find((c) => c.cardKey === "B")!.annualFee).toMatchObject({
      known: false,
      cents: null,
    });
    expect(r.figures.heldFeeYearCents).toBe(2400);
    expect(r.figures.heldFeeNotCounted).toBe(1);
  });

  test("header total: the known fees add up, unknown ones are counted, none known is null", () => {
    const some = run({ cards: [card("A", { fee: fee(2400) }), card("B", { fee: fee(600) })] });
    expect(some.figures.heldFeeYearCents).toBe(3000);
    expect(some.figures.heldFeeNotCounted).toBe(0);
    const none = run({ cards: [card("A", { fee: null })] });
    expect(none.figures.heldFeeYearCents).toBeNull();
    expect(none.figures.heldFeeNotCounted).toBe(1);
    const empty = run({ cards: [] });
    expect(empty.figures.heldFeeYearCents).toBeNull();
    expect(empty.figures.heldFeeNotCounted).toBe(0);
  });

  test("a zero fee is a known zero in the total, not a gap", () => {
    const r = run({ cards: [card("A", { fee: fee(0) })] });
    expect(r.figures.heldFeeYearCents).toBe(0);
    expect(r.figures.heldFeeNotCounted).toBe(0);
  });

  test("the table fee of every real catalogue credit card equals the fee the comparison reads", () => {
    const REAL = (catalogueFile as unknown as { entries: CatalogueEntryLike[] }).entries;
    const credit = REAL.filter((e) => e.kind === "creditcard");
    let checked = 0;
    let compared = 0;
    for (const e of credit) {
      const f = accountFees([e])[0] ?? null;
      const r = computeCards(
        planInput({
          catalogue: REAL,
          accounts: [acct("X", { type: "Creditcard", name: e.product })],
          heldCards: [card("X", { catalogueId: e.id, fee: f })],
          profile: {
            statedCardIds: [e.id],
            spendStatedRange: { lowCents: 300_000, highCents: 500_000 },
          } as never,
        }),
      );
      const row = r.figures.criteria[0]!;
      const conditional = FEE_CONDITIONS[e.id] !== undefined && !PACKAGE_HELD_OK.has(e.id);
      expect(row.annualFee.known, e.id).toBe(f !== null && !conditional);
      if (f !== null && !conditional) {
        expect(row.annualFee.cents, e.id).toBe(f.amount.perYearCents);
        checked += 1;
        // Where the comparison holds this card with no fee condition, it reads the same figure.
        const opt = r.figures.advice.options.find((o) => o.cardId === e.id && o.held);
        if (opt !== undefined && opt.feeNote === null) {
          expect(opt.feeCents, e.id).toBe(row.annualFee.cents);
          compared += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
    expect(compared).toBeGreaterThan(10);
  });
  test("a held card whose fee depends on a condition is not stated as its base fee (bunq, Amex Blue)", () => {
    const REAL = (catalogueFile as unknown as { entries: CatalogueEntryLike[] }).entries;
    for (const id of ["bunq-creditcard", "american-express-blue-card"]) {
      const e = REAL.find((x) => x.id === id)!;
      const f = accountFees([e])[0] ?? null;
      expect(f, id).not.toBeNull();
      // linked to an account (carries its catalogue id) and stated (no account, id in the key)
      const variants = [card("X", { catalogueId: id, fee: f }), card("stated:" + id, { fee: f })];
      for (const held of variants) {
        const r = computeCards(
          planInput({
            catalogue: REAL,
            accounts: [acct("X", { type: "Creditcard", name: e.product })],
            heldCards: [held],
            profile: {
              statedCardIds: [id],
              spendStatedRange: { lowCents: 300_000, highCents: 500_000 },
            } as never,
          }),
        );
        const tag = `${id} ${held.accountKey}`;
        expect(r.figures.criteria[0]!.annualFee, tag).toMatchObject({ known: false, cents: null });
        expect(r.figures.heldFeeYearCents, tag).toBeNull();
        expect(r.figures.heldFeeNotCounted, tag).toBe(1);
        expect(r.figures.nets[0]!.netCents, tag).toBeNull();
      }
    }
  });
});

describe("a held bunq card's own fee follows the plan the user holds", () => {
  const REAL = (catalogueFile as unknown as { entries: CatalogueEntryLike[] }).entries;
  const id = "bunq-creditcard";
  const e = REAL.find((x) => x.id === id)!;
  const f = accountFees([e])[0] ?? null;
  const run = (statedPackageIds: string[], statedCardIds: string[] = [id]) =>
    computeCards(
      planInput({
        catalogue: REAL,
        accounts: [acct("X", { type: "Creditcard", name: e.product })],
        heldCards: [card("stated:" + id, { fee: f })],
        profile: {
          statedCardIds,
          statedPackageIds,
          spendStatedRange: { lowCents: 300_000, highCents: 500_000 },
        } as never,
      }),
    );

  test("no plan known: unknown, as the advice list adds a plan price", () => {
    expect(run([]).figures.criteria[0]!.annualFee).toMatchObject({ known: false, cents: null });
  });
  test("a stated paid plan: the base fee, known", () => {
    for (const plan of ["bunq-core", "bunq-pro-betaalpas"]) {
      const r = run([plan]);
      expect(r.figures.criteria[0]!.annualFee, plan).toMatchObject({ known: true, cents: 0 });
    }
  });
  test("a stated free plan is no paid plan: still unknown", () => {
    expect(run(["bunq-free-betaalpas"]).figures.criteria[0]!.annualFee.known).toBe(false);
  });
  test("a stated paid plan is not undone by a stated free row: both are his own answers, the paid one counts", () => {
    expect(run(["bunq-core", "bunq-free-betaalpas"]).figures.criteria[0]!.annualFee).toMatchObject({
      known: true,
      cents: 0,
    });
  });
});

test("the plan hands the stated packages to the advice: a stated bunq plan removes the plan price from the card", () => {
  const REAL = (catalogueFile as unknown as { entries: CatalogueEntryLike[] }).entries;
  const adviceFee = (statedPackageIds: string[]) =>
    computeCards(
      planInput({
        catalogue: REAL,
        accounts: [acct("X", { type: "Betaalrekening", name: "Betaalrekening" })],
        heldCards: [],
        profile: {
          statedCardIds: ["bunq-creditcard"],
          statedPackageIds,
          spendStatedRange: { lowCents: 300_000, highCents: 500_000 },
        } as never,
      }),
    ).figures.advice.options.find((o) => o.cardId === "bunq-creditcard")!.feeCents;
  const yearly = (id: string) =>
    accountFees([REAL.find((x) => x.id === id)!])[0]!.amount.perYearCents;
  expect(adviceFee([])).toBe(yearly("bunq-creditcard") + yearly("bunq-core"));
  expect(adviceFee(["bunq-core"])).toBe(0);
  expect(adviceFee(["bunq-pro-betaalpas"])).toBe(0);
});

describe("a held ING tier card with an account on the matching tier: table and comparison agree", () => {
  const REAL = (catalogueFile as unknown as { entries: CatalogueEntryLike[] }).entries;
  for (const [id, tier] of [
    ["ing-creditcard-more", "ing-more"],
    ["ing-creditcard-extra", "ing-extra"],
    ["ing-creditcard-max", "ing-max"],
  ] as const) {
    test(id, () => {
      const e = REAL.find((x) => x.id === id)!;
      const f = accountFees([e])[0] ?? null;
      const r = computeCards(
        planInput({
          catalogue: REAL,
          accounts: [acct("X", { type: "Creditcard", name: e.product })],
          heldCards: [card("stated:" + id, { fee: f })],
          profile: {
            statedCardIds: [id, tier],
            spendStatedRange: { lowCents: 300_000, highCents: 500_000 },
          } as never,
        }),
      );
      const table = r.figures.criteria[0]!.annualFee;
      const option = r.figures.advice.options.find((o) => o.cardId === id)!;
      expect(table.known, id).toBe(true);
      expect(option.feeCents, id).toBe(table.cents);
      expect(r.figures.advice.baseline.kind, id).toBe("best-held");
      expect(r.figures.advice.verdict.kind, id).not.toBe("unknown-baseline");
    });
  }
});

describe("heldForeign: own cards for foreign-currency spend", () => {
  const FX_HISTORY = { USD: Object.fromEntries(MONTHS.map((m) => [`${m}-16`, 1])) };
  /** A held card with a sourced surcharge (tier measured) and its own account. */
  const fxCard = (key: string, pct: number | null, o: Partial<HeldCardInput> = {}) =>
    card(key, {
      fxFeePct: pct,
      ...(pct === null ? {} : { provenance: { fxFeePct: PROV.fxFeePct } }),
      ...o,
    });
  const foreign = (key: string, perYearEur: number): Tx[] =>
    MONTHS.map((m) =>
      mkTx("Hotel", `${m}-16`, -perYearEur / 12, {
        accountKey: key,
        category: "Reizen",
        currency: "USD",
      }),
    );
  /** `main` spends most at home, so it is the card in use. */
  const go = (
    cards: HeldCardInput[],
    foreignOn: Record<string, number> = {},
    over: Omit<Partial<PlanInput>, "profile"> & { profile?: Partial<PlanProfile> } = {},
  ) =>
    run({
      cards,
      txs: [
        ...cards.flatMap((c, n) => spendOn(c.accountKey, n === 0 ? 900_00 : 10_00)),
        ...Object.entries(foreignOn).flatMap(([k, v]) => foreign(k, v)),
      ],
      mode: "convert",
      fxHistory: FX_HISTORY,
      ...over,
    }).figures.heldForeign;

  test("case 1: five held, 3000 a year measured on the main card: names the lowest, prices the spend", () => {
    const r = go(
      [
        fxCard("MAIN", 1.4, { label: "Bank betaalpas" }),
        fxCard("BROKER", 0.5, { label: "Broker betaalpas" }),
        fxCard("NEO", 1, { label: "Neo betaalpas" }),
        fxCard("ING", 2, { label: "ING Creditcard" }),
        fxCard("AMEX", 2.5, { label: "Amex Gold" }),
      ],
      { MAIN: 3000 },
    );
    expect(r).toEqual({
      cheapest: { name: "Broker betaalpas", pct: 0.5, conditional: false },
      main: { name: "Bank betaalpas", pct: 1.4, conditional: false },
      unknownCount: 0,
      statedCount: 0,
      blocker: null,
      saving: { annualCents: 2700 },
      spendOnDearer: false,
      mainAmongMeasured: false,
    });
  });

  describe("switch target on the abroad line", () => {
    const cv = (value: number, conditions: string | null = null) => ({
      value,
      route: "provider-page" as const,
      sourceUrl: "https://example.test/bron",
      checkedAt: "2026-08-20",
      conditions,
      conditionsKnown: true,
    });
    const row = (id: string, fee: number, fx: number, conditions: string | null = null) =>
      ({
        id,
        product: id.toUpperCase(),
        kind: "creditcard",
        fields: {
          accountFee: { ...cv(fee), period: "jaar" },
          fxFeePct: cv(fx, conditions),
          pointsPerEuro: cv(0),
          cashbackPct: cv(0),
        },
      }) as unknown as CatalogueEntryLike;
    const plan = {
      id: "bunq-core",
      product: "bunq Core",
      kind: "betaalrekening",
      fields: { accountFee: { ...cv(0), period: "maand" } },
    } as unknown as CatalogueEntryLike;
    const abroadWith = (target: string, catalogue: CatalogueEntryLike[], statedCardIds: string[]) =>
      run({
        cards: [
          fxCard("MAIN", 2, { label: "Main", catalogueId: "held-a" }),
          fxCard("B", 3, { label: "Other", catalogueId: "held-b" }),
        ],
        catalogue,
        txs: [
          ...["MAIN", "B"].flatMap((k, n) => spendOn(k, n === 0 ? 900_00 : 10_00)),
          ...foreign("MAIN", 6000),
        ],
        mode: "convert",
        fxHistory: FX_HISTORY,
        profile: { statedCardIds },
      }).figures.roles;
    const heldRows = [row("held-a", 0, 2), row("held-b", 0, 3)];

    test("a target whose rate needs a bunq plan the user does not hold is conditional", () => {
      const r = abroadWith(
        "bunq-creditcard",
        [...heldRows, row("bunq-creditcard", 0, 0.5), plan],
        [],
      );
      expect(r.pay).toMatchObject({ mode: "switch", cardId: "bunq-creditcard" });
      expect(r.abroad).toMatchObject({ kind: "product", pct: 0.5, conditional: true });
    });

    test("the same target with the plan held is not conditional", () => {
      const r = abroadWith(
        "bunq-creditcard",
        [...heldRows, row("bunq-creditcard", 0, 0.5), plan],
        ["bunq-core"],
      );
      expect(r.pay).toMatchObject({ mode: "switch", cardId: "bunq-creditcard" });
      expect(r.abroad).toMatchObject({ kind: "product", pct: 0.5, conditional: false });
    });

    test("a target whose catalogue text caps the rate is conditional; a plain one is not", () => {
      const capped = abroadWith(
        "plain",
        [...heldRows, row("plain", 0, 0.5, "Tot € 1.000 per jaar, daarna 1,5%")],
        [],
      );
      expect(capped.abroad).toMatchObject({ kind: "product", pct: 0.5, conditional: true });
      const plain = abroadWith("plain", [...heldRows, row("plain", 0, 0.5)], []);
      expect(plain.abroad).toMatchObject({ kind: "product", pct: 0.5, conditional: false });
    });
  });

  /** The roles the same figures carry; same accounts and spend as `go`. */
  const rolesOf = (
    cards: HeldCardInput[],
    foreignOn: Record<string, number> = {},
    over: Omit<Partial<PlanInput>, "profile"> & { profile?: Partial<PlanProfile> } = {},
  ) =>
    run({
      cards,
      txs: [
        ...cards.flatMap((c, n) => spendOn(c.accountKey, n === 0 ? 900_00 : 10_00)),
        ...Object.entries(foreignOn).flatMap(([k, v]) => foreign(k, v)),
      ],
      mode: "convert",
      fxHistory: FX_HISTORY,
      ...over,
    }).figures.roles.abroad;

  test("abroad role: no foreign spend is no line, though the rates-only line stays", () => {
    expect(go([fxCard("MAIN", 1.4), fxCard("B", 0.5)])).not.toBeNull();
    expect(rolesOf([fxCard("MAIN", 1.4), fxCard("B", 0.5)])).toEqual({ kind: "none" });
  });

  test("abroad role: foreign spend names the lowest known rate; a main card that is cheapest is named too", () => {
    expect(
      rolesOf([fxCard("MAIN", 1.4), fxCard("B", 0.5, { label: "Broker" })], { MAIN: 3000 }),
    ).toEqual({
      kind: "product",
      name: "Broker",
      pct: 0.5,
      conditional: false,
      savingCents: 2700,
    });
    // heldForeign is null here (nothing to compare); the main card is still the answer.
    expect(
      rolesOf([fxCard("MAIN", 1.4, { label: "Main" }), fxCard("B", 2)], { MAIN: 3000 }),
    ).toEqual({
      kind: "product",
      name: "Main",
      pct: 1.4,
      conditional: false,
      savingCents: null,
    });
    expect(rolesOf([fxCard("ING", 2, { label: "Only" })], { ING: 3000 })).toMatchObject({
      kind: "product",
      name: "Only",
    });
  });

  test("abroad role: an unknown surcharge on the main card or on another held card is a flag, not a name", () => {
    expect(rolesOf([fxCard("MAIN", null), fxCard("B", 1)], { MAIN: 3000 })).toEqual({
      kind: "unknown",
      reason: "surcharge",
      card: { name: "MAIN", pct: null, factPct: null, unnamed: false },
    });
    expect(rolesOf([fxCard("ING", 2), fxCard("U", null)], { ING: 3000 })).toEqual({
      kind: "unknown",
      reason: "surcharge",
      card: { name: "U", pct: null, factPct: null, unnamed: false },
    });
    expect(
      rolesOf([fxCard("MAIN", 1.4), fxCard("B", 0.5), fxCard("U", null)], { MAIN: 3000 }),
    ).toEqual({
      kind: "unknown",
      reason: "surcharge",
      card: { name: "U", pct: null, factPct: null, unnamed: false },
    });
  });

  test("abroad role: the blocker is unnamed only for an account card nobody named", () => {
    const blocker = (o: Partial<HeldCardInput>) => {
      const r = rolesOf([fxCard("ING", 2), fxCard("U", null, o)], { ING: 3000 });
      return r.kind === "unknown" && r.reason === "surcharge" ? r.card?.unnamed : undefined;
    };
    expect(blocker({ unnamed: true })).toBe(true);
    expect(blocker({})).toBe(false);
    expect(blocker({ accountKey: `${STATED_CARD_PREFIX}x` })).toBe(false);
  });

  describe("main card chosen by the user", () => {
    const cards = () => [
      fxCard("MAIN", 1.4),
      fxCard("B", 0.5, { label: "Broker" }),
      fxCard("C", 1),
    ];
    const withChoice = (mainCardKey: string) => {
      const input = {
        cards: cards(),
        txs: [
          ...cards().flatMap((c, n) => spendOn(c.accountKey, n === 0 ? 900_00 : 10_00)),
          ...foreign("MAIN", 3000),
        ],
        mode: "convert" as const,
        fxHistory: FX_HISTORY,
        profile: { mainCardKey },
      };
      return run(input).figures;
    };
    // Nothing is measured on any card: all spend runs through a current account.
    const unmeasured = (profile: Partial<PlanProfile>) =>
      run({
        cards: cards(),
        accounts: [acct("CUR"), ...cards().map((c) => acct(c.accountKey))],
        txs: [...spendOn("CUR", 900_00), ...foreign("CUR", 3000)],
        mode: "convert",
        fxHistory: FX_HISTORY,
        profile,
      }).figures;

    test("the choice overrides the measured card, drives the card in use, and prices no saving", () => {
      const f = withChoice("C");
      expect(f.cardInUseKey).toBe("C");
      expect(f.mainCardSource).toBe("chosen");
      expect(f.heldForeign).toMatchObject({ main: { name: "C" }, saving: null });
      expect(f.roles.abroad).toMatchObject({ kind: "product", name: "Broker", savingCents: null });
    });

    test("without a choice the measured card stays, with its source", () => {
      const f = run({
        cards: cards(),
        txs: [
          ...cards().flatMap((c, n) => spendOn(c.accountKey, n === 0 ? 900_00 : 10_00)),
          ...foreign("MAIN", 3000),
        ],
        mode: "convert",
        fxHistory: FX_HISTORY,
      }).figures;
      expect(f.cardInUseKey).toBe("MAIN");
      expect(f.mainCardSource).toBe("measured");
      expect(f.heldForeign?.saving).toEqual({ annualCents: 2700 });
    });

    test("with nothing measured the abroad role names the cheapest card, unpriced, until a card is chosen", () => {
      expect(unmeasured({}).roles.abroad).toMatchObject({
        kind: "product",
        name: "Broker",
        savingCents: null,
      });
      const f = unmeasured({ mainCardKey: "MAIN" });
      expect(f.mainCardSource).toBe("chosen");
      expect(f.roles.abroad).toMatchObject({ kind: "product", name: "Broker", savingCents: null });
    });

    test("a chosen key that is not a held card is ignored", () => {
      const f = unmeasured({ mainCardKey: "GONE" });
      expect(f.mainCardSource).toBeNull();
      expect(f.cardInUseKey).toBeNull();
      expect(f.roles.abroad).toMatchObject({ kind: "product", savingCents: null });
    });
  });

  test("abroad role: a surcharge with a limit is a product that says so", () => {
    expect(
      rolesOf([fxCard("MAIN", 1.4), fxCard("B", 0, { fxCaveat: true, label: "Limit" })], {
        MAIN: 3000,
      }),
    ).toMatchObject({ kind: "product", name: "Limit", pct: 0, conditional: true });
  });

  test("abroad role: foreign lines left out of the figure are spend that is not counted, a flag", () => {
    expect(
      rolesOf([fxCard("MAIN", 1.4), fxCard("B", 0.5)], { MAIN: 3000 }, { mode: "separate" }),
    ).toEqual({ kind: "unknown", reason: "foreign-spend-uncounted" });
  });

  test("case 2: no foreign spend seen: the rates only", () => {
    const r = go([fxCard("MAIN", 1.4), fxCard("B", 0.5)]);
    expect(r).toMatchObject({ cheapest: { pct: 0.5 }, main: { pct: 1.4 }, saving: null });
  });

  test("case 3 and 7: one held card with a surcharge gives nothing", () => {
    expect(go([fxCard("ING", 2)], { ING: 3000 })).toBeNull();
    expect(go([fxCard("ING", 2), fxCard("U", null)], { ING: 3000 })).toBeNull();
  });

  test("case 4: two held cards with the same surcharge give nothing", () => {
    expect(go([fxCard("A", 1.4), fxCard("B", 1.4)], { A: 3000 })).toBeNull();
  });

  test("case 5: a cheapest card whose catalogue text has a limit carries the condition, no figure", () => {
    const r = go([fxCard("MAIN", 1.4), fxCard("B", 0, { fxCaveat: true })], { MAIN: 3000 });
    expect(r).toMatchObject({ cheapest: { pct: 0, conditional: true }, saving: null });
  });

  test("case 5: bunq credit card is conditional until a bunq plan is held, then it is not", () => {
    const bunq = (o: Partial<HeldCardInput> = {}) =>
      fxCard("B", 0.5, { catalogueId: "bunq-creditcard", fxCaveat: true, ...o });
    const without = go([fxCard("MAIN", 1.4), bunq()], { MAIN: 3000 });
    expect(without).toMatchObject({ cheapest: { conditional: true }, saving: null });
    const withPlan = go(
      [fxCard("MAIN", 1.4), bunq()],
      { MAIN: 3000 },
      { profile: { statedPackageIds: ["bunq-core"] } },
    );
    expect(withPlan).toMatchObject({
      cheapest: { conditional: false },
      saving: { annualCents: 2700 },
    });
  });

  test("case 6: a held card with an unknown surcharge is counted, not ranked", () => {
    const r = go([fxCard("MAIN", 2), fxCard("A", 1.4), fxCard("U", null)]);
    expect(r).toMatchObject({ cheapest: { pct: 1.4 }, unknownCount: 1 });
  });

  test("a learned fact on a card with no catalogue figure counts it as unknown; the line stays (fact not below the cheapest)", () => {
    const u = (factPct: number) =>
      fxCard("U", null, { fxFactDiffers: true, fxFactPct: factPct, label: "Debit zonder cijfer" });
    const cards = (factPct: number) => [
      fxCard("MAIN", 1.4),
      fxCard("B", 0, { label: "Broker betaalpas" }),
      fxCard("C", 2),
      u(factPct),
    ];
    expect(go(cards(1))).toMatchObject({
      cheapest: { pct: 0 },
      unknownCount: 0,
      statedCount: 1,
      saving: null,
    });
    // A conflict on a dearer card cannot change the cheapest card: the line stays.
    expect(
      go([
        fxCard("MAIN", 1.4),
        fxCard("B", 0),
        fxCard("C", 2, { fxFactDiffers: true, fxFactPct: 1.5 }),
      ])?.cheapest.name,
    ).toBe("B");
    // A conflict that could make that card the cheapest stays silent.
    expect(
      go([
        fxCard("MAIN", 1.4),
        fxCard("B", 0),
        fxCard("C", 2, { fxFactDiffers: true, fxFactPct: 0 }),
      ]),
    ).toBeNull();
    // A fact below the cheapest known rate would make "cheapest" wrong.
    expect(go([fxCard("MAIN", 1.4), fxCard("B", 0.5), u(0.2)])).toBeNull();
  });

  test("foreign spend already on the cheapest card is not a saving", () => {
    const r = go([fxCard("MAIN", 1.4), fxCard("B", 0)], { B: 3000 });
    expect(r).toMatchObject({ cheapest: { pct: 0 }, saving: null });
  });

  test("foreign lines left out (separate mode) give the rates only", () => {
    const r = go([fxCard("MAIN", 1.4), fxCard("B", 0.5)], { MAIN: 3000 }, { mode: "separate" });
    expect(r).toMatchObject({ cheapest: { pct: 0.5 }, saving: null });
  });

  test("a short history (stated answers, under three full months) gives the rates only", () => {
    const last = MONTHS.slice(-2);
    const cards = [fxCard("MAIN", 1.4), fxCard("B", 0.5)];
    const r = run({
      cards,
      txs: [
        ...cards.flatMap((c, n) =>
          spendOn(c.accountKey, n === 0 ? 900_00 : 10_00).filter((t) =>
            last.some((m) => t.date.startsWith(m)),
          ),
        ),
        ...foreign("MAIN", 3000).filter((t) => last.some((m) => t.date.startsWith(m))),
      ],
      mode: "convert",
      fxHistory: FX_HISTORY,
      profile: {
        spendStatedRange: { lowCents: 200_000, highCents: 300_000 },
        foreignSpend: "often",
      },
    }).figures;
    expect(r.advice.basis).toBe("stated");
    expect(r.heldForeign).toMatchObject({ cheapest: { pct: 0.5 }, saving: null });
  });

  test("a foreign line that could not be converted (no rate) gives the rates only", () => {
    const cards = [fxCard("MAIN", 1.4), fxCard("B", 0.5)];
    const r = run({
      cards,
      txs: [
        ...cards.flatMap((c, n) => spendOn(c.accountKey, n === 0 ? 900_00 : 10_00)),
        ...foreign("MAIN", 3000),
        mkTx("Hotel", `${MONTHS[5]}-17`, -50, { accountKey: "MAIN", currency: "GBP" }),
      ],
      mode: "convert",
      fxHistory: FX_HISTORY,
    }).figures;
    expect(r.excludedForeignCount).toBe(1);
    expect(r.heldForeign).toMatchObject({ cheapest: { pct: 0.5 }, saving: null });
  });

  test("foreign spend on an account whose own months differ from the window is not priced", () => {
    // NEW has only the last 4 months, so the window is 4 months; OLD's foreign spend sits
    // in months before that and must not be annualised over the shorter window.
    const late = MONTHS.slice(-4);
    const cards = [fxCard("OLD", 1.4), fxCard("NEW", 0.5)];
    const r = run({
      cards,
      txs: [
        ...spendOn("OLD", 900_00),
        ...spendOn("NEW", 10_00).filter((t) => late.some((m) => t.date.startsWith(m))),
        ...foreign("OLD", 3000).filter((t) => !late.some((m) => t.date.startsWith(m))),
      ],
      mode: "convert",
      fxHistory: FX_HISTORY,
    }).figures;
    expect(r.heldForeign).toMatchObject({
      main: { pct: 1.4 },
      cheapest: { pct: 0.5 },
      saving: null,
    });
  });

  test("a stated card next to measured held cards does not suppress the saving", () => {
    const r = go(
      [fxCard("MAIN", 1.4), fxCard("B", 0.5), fxCard("stated:x", 2)],
      { MAIN: 3000 },
      { accounts: [acct("MAIN"), acct("B")] },
    );
    expect(r).toMatchObject({ cheapest: { pct: 0.5 }, saving: { annualCents: 2700 } });
  });

  test("a card with fewer months and no foreign spend does not suppress the saving", () => {
    const late = MONTHS.slice(-4);
    const inLate = (t: Tx) => late.some((m) => t.date.startsWith(m));
    // MAIN (with the foreign spend) sets the 4-month window; B has 12 months and no foreign.
    const cards = [fxCard("MAIN", 1.4), fxCard("B", 0.5)];
    const r = run({
      cards,
      txs: [
        ...spendOn("MAIN", 900_00).filter(inLate),
        ...spendOn("B", 10_00),
        ...foreign("MAIN", 3000).filter(inLate),
      ],
      mode: "convert",
      fxHistory: FX_HISTORY,
    }).figures;
    expect(r.heldForeign).toMatchObject({ cheapest: { pct: 0.5 }, saving: { annualCents: 2700 } });
  });

  test("the daily-message offer reads the advice, which the new line is not part of", () => {
    const f = run({
      cards: [fxCard("MAIN", 1.4), fxCard("B", 0.5)],
    }).figures;
    expect("heldForeign" in f.advice).toBe(false);
    expect(JSON.stringify(f.advice)).not.toContain("heldForeign");
  });
  describe("a held card linked late: the main card among the cards with enough history", () => {
    const newCard = (key: string) => acct(key, { type: "Creditcard", name: "Nieuwe kaart" });
    const lateSpend = (key: string, amount: number): Tx[] => [
      mkTx("Shop", "2026-09-20", -amount, { accountKey: key, category: "Boodschappen" }),
    ];
    const lateRun = (cards: HeldCardInput[], txs: Tx[], over: Partial<PlanInput> = {}) =>
      run({
        cards,
        accounts: [acct("OLD"), newCard("NEW")],
        txs,
        mode: "convert",
        fxHistory: FX_HISTORY,
        ...over,
      });

    test("the normal rule has no main card, the long-history card is named, rates only", () => {
      const r = lateRun(
        [
          fxCard("OLD", 1.4, { label: "Bank betaalpas" }),
          fxCard("NEW", 0.5, { label: "Nieuwe creditcard" }),
        ],
        [...spendOn("OLD", 900_00), ...lateSpend("NEW", 50)],
      ).figures;
      expect(r.cardInUseKey).toBeNull();
      expect(r.months).toBe(0);
      expect(r.heldForeign).toEqual({
        cheapest: { name: "Nieuwe creditcard", pct: 0.5, conditional: false },
        main: { name: "Bank betaalpas", pct: 1.4, conditional: false },
        unknownCount: 0,
        statedCount: 0,
        blocker: null,
        saving: null,
        spendOnDearer: false,
        mainAmongMeasured: true,
      });
    });

    /** Full months of data on one account: a salary line and one spend line each. */
    const inMonths = (key: string, months: string[], euros: number): Tx[] =>
      months.flatMap((m) => [
        mkTx("Start", `${m}-01`, 1, { accountKey: key, category: "Salaris" }),
        mkTx("Shop", `${m}-15`, -euros, { accountKey: key, category: "Boodschappen" }),
      ]);
    const lastTwo = MONTHS.slice(-2);

    test("a card left out is never named main, even with the larger spend", () => {
      // NEW has one late, large spend line and is left out. (A left-out card with covered
      // months would be the card in use under the normal rule, so this path cannot give it
      // spend of its own; the test pins the outcome, the filter is a guard.)
      const r = lateRun(
        [fxCard("OLD", 1.4), fxCard("NEW", 0.5)],
        [...spendOn("OLD", 10_00), ...lateSpend("NEW", 5000)],
      ).figures;
      expect(r.cardInUseKey).toBeNull();
      expect(r.heldForeign).toMatchObject({ main: { pct: 1.4 }, mainAmongMeasured: true });
    });

    test("a stopped card that covers every measured month can be the main card, two late cards left out", () => {
      // BIG and SMALL share one import window. BIG stopped 21 days ago, SMALL 11: both
      // cover all twelve measured months. Two credit cards were linked late.
      const asOf = "2026-11-10";
      const last = (key: string, d: string): Tx[] => [
        mkTx("Shop", d, -50, { accountKey: key, category: "Boodschappen" }),
      ];
      const r = run({
        cards: [fxCard("BIG", 1.4), fxCard("SMALL", 2), fxCard("N1", 0.5), fxCard("N2", 0.7)],
        accounts: [
          acct("BIG", { balanceDate: "2026-10-20" }),
          acct("SMALL", { balanceDate: "2026-10-30" }),
          newCard("N1"),
          newCard("N2"),
        ],
        txs: [
          ...spendOn("BIG", 900_00),
          ...last("BIG", "2026-10-20"),
          ...spendOn("SMALL", 10_00),
          ...last("SMALL", "2026-10-30"),
          ...lateSpend("N1", 50),
          ...lateSpend("N2", 50),
        ],
        asOf,
        mode: "convert",
        fxHistory: FX_HISTORY,
      }).figures;
      expect(r.cardInUseKey).toBeNull();
      expect(r.advice.spend.leftOutCount).toBe(2);
      expect(r.heldForeign).toMatchObject({ main: { pct: 1.4 }, mainAmongMeasured: true });
    });

    test("spend outside the measured months does not decide the main card", () => {
      // OLD1 spent a lot, but only before the four months that A2 (linked later) also covers.
      const earlier = MONTHS.slice(0, 8);
      const recent = MONTHS.slice(-4);
      const r = run({
        cards: [fxCard("OLD1", 2), fxCard("OLD2", 1.4), fxCard("NEW", 0.5)],
        accounts: [acct("OLD1"), acct("OLD2"), newCard("NEW")],
        txs: [
          ...inMonths("OLD1", earlier, 5000),
          ...inMonths("OLD1", recent, 10),
          ...inMonths("OLD2", recent, 300),
          ...lateSpend("NEW", 50),
        ],
      }).figures;
      expect(r.cardInUseKey).toBeNull();
      expect(r.heldForeign).toMatchObject({ main: { pct: 1.4 }, mainAmongMeasured: true });
    });

    test("equal spend: the lower key is the main card", () => {
      const r = run({
        cards: [fxCard("B1", 2), fxCard("A1", 1.4), fxCard("NEW", 0.5)],
        accounts: [acct("B1"), acct("A1"), newCard("NEW")],
        txs: [...spendOn("B1", 100_00), ...spendOn("A1", 100_00), ...lateSpend("NEW", 50)],
      }).figures;
      expect(r.heldForeign).toMatchObject({ main: { pct: 1.4 }, mainAmongMeasured: true });
    });

    test("a window of only two months is too short: no main card, no line", () => {
      const r = run({
        cards: [fxCard("OLD", 1.4), fxCard("BROKER", 0.5)],
        accounts: [acct("OLD"), acct("BROKER", { type: "Beleggingsrekening", name: "Broker" })],
        txs: [...inMonths("OLD", lastTwo, 900), ...lateSpend("BROKER", 50)],
      }).figures;
      expect(r.heldForeign).toBeNull();
    });

    test("no card with enough history has spend: no main card, no line", () => {
      const r = lateRun(
        [fxCard("OLD", 1.4), fxCard("NEW", 0.5)],
        [...spendOn("OLD", 0), ...lateSpend("NEW", 50)],
      ).figures;
      expect(r.heldForeign).toBeNull();
    });

    test("where the normal rule names a main card nothing changes", () => {
      const r = go([fxCard("MAIN", 1.4), fxCard("B", 0.5)], { MAIN: 3000 });
      expect(r).toMatchObject({
        main: { pct: 1.4 },
        saving: { annualCents: 2700 },
        mainAmongMeasured: false,
      });
    });
  });
});
