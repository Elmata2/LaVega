import { describe, expect, test } from "vitest";
import {
  analyzeInterest,
  computeCardAdvice,
  deriveCardRoles,
  emptyPlanPreferences,
  netBenefit,
  type Account,
  type CardAdvice,
  type CardAdviceInput,
  type CardRoles,
  type CardSpendBasis,
  type CatalogueEntryLike,
  type NetBenefit,
  type RateBenchmark,
  transferAll,
} from "@lavega/core";
import { optimiseCopy } from "../../copy/optimise.js";
import {
  buildBestSetup,
  comparisonRole,
  netCell,
  percentOf,
  tipSpendBaseCents,
  type BestSetup,
  type OfferPick,
  type OwnProduct,
  type SavingsPick,
  type SetupInput,
} from "./bestSetupModel.js";
import type { TileFormat } from "./cardTileModel.js";
import type { BankPick } from "./bankPick.js";

const copy = optimiseCopy.nl.optimalisatie;
const fmt: TileFormat = {
  eur: (c) => `€ ${(c / 100).toFixed(2).replace(".", ",")}`,
  pct: (p) => `${String(p).replace(".", ",")}%`,
  num: (n) => String(n),
};

const cv = (value: number) => ({
  value,
  route: "provider-page" as const,
  sourceUrl: "https://example.test/bron",
  checkedAt: "2026-08-20",
  conditions: null,
  conditionsKnown: true,
});
const card = (id: string, fee: number, fx = 0, cb = 0): CatalogueEntryLike =>
  ({
    id,
    product: id.toUpperCase(),
    kind: "creditcard",
    fields: {
      accountFee: { ...cv(fee), period: "jaar" },
      fxFeePct: cv(fx),
      pointsPerEuro: cv(0),
      cashbackPct: cv(cb),
    },
  }) as CatalogueEntryLike;
const adviceInput: CardAdviceInput = {
  spend: { windowCents: 600_000, months: 6, foreignCents: 0, excludedForeignCount: 0 },
  catalogue: [card("held", 240, 2), card("best", 0, 0, 1.5)],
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

const own = (over: Partial<OwnProduct> = {}): OwnProduct => ({
  key: "ing",
  role: "current",
  name: "ING betaalpas",
  balanceCents: 1_000_000,
  spendYearCents: 2_400_000,
  spendable: true,
  feeYearlyCents: 0,
  cashbackPct: 0.5,
  cashbackAssumed: false,
  ratePct: 1,
  rateSource: "manual",
  conditions: null,
  ...over,
});
/** The roles the plan would carry for this advice; the card in use is the baseline card. */
const rolesFor = (advice: CardAdvice | null): CardRoles | null =>
  advice === null
    ? null
    : deriveCardRoles({
        advice,
        foreign: { kind: "unknown", reason: "main-rate" },
        cardInUseId: advice.baseline.kind === "best-held" ? advice.baseline.cardId : null,
        switchTargetFxConditional: false,
      });
const abroadFlag = { label: "Buitenland onbekend", detail: "Toelichting buitenland" };
const payCaveatFlag = { label: "Hangt af van punten", detail: "Toelichting punten" };
const texts = (s: BestSetup) => s.lines.map((l) => l.text);
const input = (over: Partial<SetupInput> = {}): SetupInput => ({
  copy,
  fmt,
  own: [own()],
  cardAccounts: [],
  advice: null,
  roles: rolesFor(over.advice ?? null),
  stated: [],
  savings: null,
  offer: null,
  routing: null,
  bank: null,
  abroadFlag,
  payCaveatFlag,
  ...over,
});

const rate = (bank: string, ratePct: number, productId?: string): RateBenchmark =>
  ({
    bank,
    product: `${bank} Sparen`,
    ratePct,
    freeWithdrawal: true,
    asOf: "2026-08-03",
    sourceUrl: "https://example.test",
    ...(productId === undefined ? {} : { productId }),
  }) as RateBenchmark;
const account = (over: Partial<Account>): Account => ({
  key: "sp",
  iban: "",
  name: "Spaar",
  bank: "ING",
  entity: "BV1",
  currency: "EUR",
  balance: 10_000,
  ...over,
});

/* ── net per product: a unit of arithmetic and three honest states ───────── */

test("percentOf is a rate on a measured base", () => {
  expect(percentOf(2_400_000, 0.5)).toBe(12_000);
  expect(percentOf(1_000_000, 1)).toBe(10_000);
});

test("net: exact, at most (cost unknown), at least (a gain unknown), none (both unknown)", () => {
  expect(netCell([12_000, 10_000], 5_000, "X", copy, fmt)).toMatchObject({
    kind: "exact",
    cents: 17_000,
    text: "€ 170,00",
  });
  expect(netCell([12_000], "unknown", "X", copy, fmt)).toMatchObject({
    kind: "atMost",
    cents: 12_000,
    text: "≤ € 120,00",
  });
  expect(netCell([12_000, "unknown"], 2_000, "X", copy, fmt)).toMatchObject({
    kind: "atLeast",
    cents: 10_000,
    text: "≥ € 100,00",
  });
  expect(netCell([12_000, "unknown"], "unknown", "X", copy, fmt).kind).toBe("unknown");
});

test("a loss reads with a leading minus", () => {
  expect(netCell([0], 24_000, "X", copy, fmt)).toMatchObject({ text: "-€ 240,00" });
});

/* ── the recommendation sentence: each role present and absent ──────────── */

test("nothing recommended: no sentence, so the view says so in one line", () => {
  expect(texts(buildBestSetup(input()))).toEqual([]);
});

test("pay role from the plan's card advice, with cashback, no fee and no FX named", () => {
  const advice = computeCardAdvice(adviceInput);
  expect(advice.verdict.kind).toBe("switch");
  const setup = buildBestSetup(input({ advice }));
  expect(texts(setup)).toEqual([
    "Betaal met BEST (1,5% cashback, geen jaarkosten, geen opslag buitenland).",
  ]);
});

test("a better card that wins on reference points alone is a keep: no pay-with sentence, no recommended column", () => {
  const points = {
    ...card("american-express-test-card", 0),
    fields: { ...card("x", 0).fields, pointsPerEuro: cv(2) },
  } as CatalogueEntryLike;
  const advice = computeCardAdvice({
    ...adviceInput,
    catalogue: [card("held", 0), points],
  });
  expect(advice.verdict).toMatchObject({ kind: "keep", referenceOnly: true });
  const setup = buildBestSetup(input({ advice }));
  expect(texts(setup).join(" ")).not.toContain("Betaal met");
  expect(setup.columns.some((c) => c.tone === "recommended")).toBe(false);
});

test("pay role from the cashback ranking when the plan has no switch", () => {
  const net = netBenefit({
    benefit: { kind: "recurring", cents: 6_000, period: "jaar" },
    cost: {
      kind: "known",
      amount: { cents: 0, period: "jaar", perYearCents: 0, perYearDerived: false },
    },
  } as never);
  const setup = buildBestSetup(
    input({
      offer: {
        product: "Card",
        bank: "Bunq",
        pct: 2,
        conditions: "Staking vereist",
        conditional: false,
        spendMonths: 11,
        sourceUrl: "https://example.test/obs",
        asOf: "2026-08-20",
        ownCashbackCents: 12_000,
        extraPerYearCents: 6_000,
        net,
      },
    }),
  );
  expect(texts(setup)).toEqual(["Betaal met Bunq Card (2% cashback)."]);
  const col = setup.columns.at(-1)!;
  expect(col.tone).toBe("recommended");
  expect(col.conditions).toEqual(["Staking vereist"]);
  expect(col.sourceNote).toBe("Bron: https://example.test/obs · peildatum 2026-08-20");
  // His own best cashback plus the engine's extra, nothing else.
  // re-pinned: exact -> at most: foreign spend is unknown here, so FX cost is an unknown cost.
  expect(col.net).toMatchObject({ kind: "atMost", cents: 12_000 + 6_000 });
});

test("pay role from routing: the own account the engine routes spending to", () => {
  const setup = buildBestSetup(input({ routing: { toKey: "ing", toBank: "ING", toPct: 0.5 } }));
  expect(texts(setup)).toEqual(["Betaal met ING (0,5% cashback)."]);
  expect(setup.columns[0]!.tone).toBe("recommended");
});

test("a keep verdict says to keep paying with the held card", () => {
  const advice = computeCardAdvice({
    ...adviceInput,
    catalogue: [card("held", 0, 0, 1), card("other", 100)],
  });
  expect(advice.baseline.kind).toBe("best-held");
  expect(texts(buildBestSetup(input({ advice })))).toEqual(["Blijf betalen met HELD."]);
});

test("save role: the engine's best savings move, named with its kept rate", () => {
  const accounts = [account({ balance: 10_000 })];
  const rates = [rate("ING", 1), rate("Bunq", 2.5)];
  const interest = analyzeInterest(accounts, [], rates, "2026-10-27", undefined, new Map());
  expect(interest.best?.bank).toBe("Bunq");
  const net = interest.net!;
  const pick: SavingsPick = {
    bank: interest.best!.bank,
    product: interest.best!.product,
    keptPct: 2.5,
    movedBalanceCents: interest.suggestions.reduce((n, s) => n + s.balanceCents, 0),
    ownInterestMovedCents: interest.suggestions.reduce(
      (n, s) => n + percentOf(s.balanceCents, s.ratePct),
      0,
    ),
    extraPerYearCents: interest.totalExtraPerYearCents,
    net,
    ownRateEstimated: false,
    conditions: null,
    sourceUrl: null,
    asOf: null,
    heldKey: null,
  };
  const setup = buildBestSetup(input({ own: [], savings: pick }));
  expect(texts(setup)).toEqual(["Spaar op Bunq (2,5% rente)."]);
  expect(setup.interestBaseCents).toBe(1_000_000);
  const col = setup.columns[0]!;
  expect(col.rate.value).toBe("2,5%");
  // The engine said: extra = 1,5 points on 10.000 = 150 per year. His own 1% on
  // the same balance is 100. The column adds the engine's figure to that base.
  expect(interest.totalExtraPerYearCents).toBe(15_000);
  expect(col.net.kind).toBe("atMost"); // the engine does not know the account's price
  if (col.net.kind === "atMost") expect(col.net.cents).toBe(10_000 + 15_000);
});

test("a savings move that does not pay after its cost is not recommended: no role, no column", () => {
  const loss: NetBenefit = netBenefit({
    benefit: { kind: "recurring", cents: 1_000, period: "jaar" },
    cost: {
      kind: "known",
      amount: { cents: 500, period: "maand", perYearCents: 6_000, perYearDerived: true },
    },
  } as never);
  expect(loss.kind).toBe("no-recommendation");
  const pick: SavingsPick = {
    bank: "Bunq",
    product: "Sparen",
    keptPct: 2.5,
    movedBalanceCents: 100_000,
    ownInterestMovedCents: 1_000,
    extraPerYearCents: 1_000,
    net: loss,
    ownRateEstimated: false,
    conditions: null,
    sourceUrl: null,
    asOf: null,
    heldKey: null,
  };
  const setup = buildBestSetup(input({ savings: pick }));
  expect(texts(setup)).toEqual([]);
  expect(setup.columns.map((c) => c.tone)).toEqual(["held"]);
});

test("both roles together: pay sentence first, then save", () => {
  const advice = computeCardAdvice(adviceInput);
  const accounts = [account({ balance: 10_000 })];
  const interest = analyzeInterest(accounts, [], [rate("ING", 1), rate("Bunq", 2.5)], "2026-10-27");
  const setup = buildBestSetup(
    input({
      advice,
      savings: {
        bank: "Bunq",
        product: "Bunq Sparen",
        keptPct: 2.5,
        movedBalanceCents: 1_000_000,
        ownInterestMovedCents: 10_000,
        extraPerYearCents: interest.totalExtraPerYearCents,
        net: interest.net!,
        ownRateEstimated: false,
        conditions: null,
        sourceUrl: null,
        asOf: null,
        heldKey: null,
      },
    }),
  );
  expect(texts(setup)).toHaveLength(2);
  expect(texts(setup)[0]).toMatch(/^Betaal met BEST/);
  expect(texts(setup)[1]).toBe("Spaar op Bunq (2,5% rente).");
});

/* ── the table: own products first, recommended last, net per product ───── */

test("own products come first, then the plan's held cards, then the recommendation", () => {
  const advice = computeCardAdvice(adviceInput);
  const setup = buildBestSetup(input({ advice }));
  expect(setup.columns.map((c) => c.tone)).toEqual(["held", "held", "recommended"]);
  expect(setup.columns.map((c) => c.name)).toEqual(["ING betaalpas", "HELD", "BEST"]);
});

test("a credit card's net is the plan's own net per year, fee included", () => {
  const advice = computeCardAdvice(adviceInput);
  const setup = buildBestSetup(input({ own: [], advice }));
  const byName = (n: string) => setup.columns.find((c) => c.name === n)!;
  const held = advice.options.find((o) => o.cardId === "held")!;
  const best = advice.options.find((o) => o.cardId === "best")!;
  expect(byName("HELD").net).toMatchObject({ kind: "exact", cents: held.netCents });
  expect(byName("BEST").net).toMatchObject({ kind: "exact", cents: best.netCents });
});

// A plan advice that says: no foreign spend. FX cost is then a known zero.
const noForeign = () => computeCardAdvice(adviceInput);

test("an own account's net is cashback plus interest minus its cost, from the engines' figures", () => {
  const setup = buildBestSetup(
    input({ own: [own({ feeYearlyCents: 3_000 })], advice: noForeign() }),
  );
  const col = setup.columns.find((c) => c.id === "own:ing")!;
  expect(col.net).toMatchObject({
    kind: "exact",
    cents: percentOf(2_400_000, 0.5) + percentOf(1_000_000, 1) - 3_000,
  });
});

test("unknown facts are flags in their cell, never zeros", () => {
  const setup = buildBestSetup(
    input({ own: [own({ feeYearlyCents: null, cashbackPct: null, ratePct: null })] }),
  );
  const col = setup.columns[0]!;
  expect(col.fee.value).toBeNull();
  expect(col.fx.value).toBeNull(); // no per-account FX figure exists in the engines
  expect(col.cashback.value).toBeNull();
  expect(col.rate.value).toBeNull();
  expect(col.fee.flag.label).toBe("Kosten onbekend");
  expect(col.rate.flag.label).toBe("Rente ontbreekt");
  expect(col.net.kind).toBe("unknown");
});

test("an unknown cost marks the net as at most, an unknown gain as at least", () => {
  const at = (o: Partial<OwnProduct>) =>
    buildBestSetup(input({ own: [own(o)], advice: noForeign() })).columns.find(
      (c) => c.id === "own:ing",
    )!;
  expect(at({ feeYearlyCents: null }).net.kind).toBe("atMost");
  expect(at({ cashbackPct: null }).net.kind).toBe("atLeast");
});

test("a card that earns no points keeps the plan's rule: a points-only gain is not 'Aanbevolen'", () => {
  const advice = computeCardAdvice({
    ...adviceInput,
    catalogue: [
      card("held", 0),
      {
        ...card("pts", 0),
        fields: { ...card("pts", 0).fields, pointsPerEuro: cv(1) },
      } as CatalogueEntryLike,
    ],
    rewards: [],
  });
  const setup = buildBestSetup(input({ own: [], advice }));
  expect(setup.columns.every((c) => c.tone !== "recommended")).toBe(true);
});

test("a stated card that is not connected is a placeholder column with a flag", () => {
  const setup = buildBestSetup(
    input({
      own: [],
      stated: [
        { id: "x", kind: "credit", label: "Amex Gold", feeYearlyCents: 24_000, cashbackPct: null },
      ],
    }),
  );
  const col = setup.columns[0]!;
  expect(col.tone).toBe("placeholder");
  expect(col.issues[0]!.label).toBe("Niet gekoppeld");
  expect(col.cashback.value).toBeNull();
  expect(col.net.kind).toBe("unknown");
});

test("the interest base is the balance the rates apply to, and absent without interest", () => {
  expect(buildBestSetup(input()).interestBaseCents).toBe(1_000_000);
  expect(buildBestSetup(input({ own: [own({ ratePct: 0 })] })).interestBaseCents).toBeNull();
});

/* ── review fixes ───────────────────────────────────────────────────────── */

// A gain made of points the user valued himself is a real gain: the plan says switch, so this
// screen must say pay with the card (reference-only gains are keep and never reach here).
test("an own-value, points-only gain is a switch: the screen says pay with the card", () => {
  const points = (id: string, ppe: number): CatalogueEntryLike => {
    const e = card(id, 0);
    return { ...e, fields: { ...e.fields, pointsPerEuro: cv(ppe) } } as CatalogueEntryLike;
  };
  const advice = computeCardAdvice({
    ...adviceInput,
    spend: { windowCents: 1_200_000, months: 12, foreignCents: 0, excludedForeignCount: 0 },
    catalogue: [card("held", 0), points("american-express-test-card", 2)],
    preferences: {
      ...emptyPlanPreferences(),
      redemptionExamples: [
        {
          id: "e1",
          programId: "american express membership rewards",
          pointsSpent: 10_000,
          cashPriceSavedCents: 10_000,
          at: "2026-10-01",
        },
      ],
    },
  });
  expect(advice.verdict.kind).toBe("switch");
  const setup = buildBestSetup(input({ advice }));
  expect(texts(setup).join(" ")).not.toMatch(/alleen op geschatte punten/);
  expect(texts(setup).join(" ")).toMatch(/Betaal met/);
});

test("a rate is not a fact: the Rente cell names its source and the net says 'ca.'", () => {
  const col = buildBestSetup(
    input({
      own: [own({ rateSource: "benchmark", feeYearlyCents: 0 })],
      advice: noForeign(),
    }),
  ).columns.find((c) => c.id === "own:ing")!;
  expect(col.rate.note).toBe("geschat via banktarief");
  expect(col.net).toMatchObject({ kind: "exact" });
  expect((col.net as { text: string }).text).toMatch(/^ca\. /);
  expect(col.rateKey).toBe("ing");
  const manual = buildBestSetup(
    input({ own: [own({ feeYearlyCents: 0 })], advice: noForeign() }),
  ).columns.find((c) => c.id === "own:ing")!;
  expect((manual.net as { text: string }).text).not.toMatch(/^ca\./);
});

test("unknown foreign spend is an unknown cost: own account and offer nets are 'at most'", () => {
  const unknown = buildBestSetup(input({ own: [own({ feeYearlyCents: 0 })] })).columns[0]!;
  expect(unknown.net.kind).toBe("atMost");
  const known = buildBestSetup(
    input({ own: [own({ feeYearlyCents: 0 })], advice: noForeign() }),
  ).columns.find((c) => c.id === "own:ing")!;
  expect(known.net.kind).toBe("exact");
});

test("the savings column has a dash for FX, not a flag, and carries its conditions and source", () => {
  const net = netBenefit({
    benefit: { kind: "recurring", cents: 15_000, period: "jaar" },
    cost: {
      kind: "known",
      amount: { cents: 0, period: "jaar", perYearCents: 0, perYearDerived: false },
    },
  } as never);
  const setup = buildBestSetup(
    input({
      own: [],
      savings: {
        bank: "Bunq",
        product: "Sparen",
        keptPct: 2.5,
        movedBalanceCents: 1_000_000,
        ownInterestMovedCents: 10_000,
        extraPerYearCents: 15_000,
        net,
        ownRateEstimated: false,
        conditions: "Maximaal € 100.000",
        sourceUrl: "https://example.test/rente",
        asOf: "2026-08-03",
        heldKey: null,
      },
    }),
  );
  const col = setup.columns[0]!;
  expect(col.fx.value).toBe("—");
  expect(col.conditions).toEqual(["Maximaal € 100.000"]);
  expect(col.sourceNote).toBe("Bron: https://example.test/rente · peildatum 2026-08-03");
});

test("an own account's price conditions (an age limit) travel with its column", () => {
  const col = buildBestSetup(input({ own: [own({ conditions: "Alleen voor 18 tot 30 jaar." })] }))
    .columns[0]!;
  expect(col.conditions).toEqual(["Alleen voor 18 tot 30 jaar."]);
});

test("a savings winner he already holds is not shown twice: his own column is recommended", () => {
  const net = netBenefit({
    benefit: { kind: "recurring", cents: 15_000, period: "jaar" },
    cost: {
      kind: "known",
      amount: { cents: 0, period: "jaar", perYearCents: 0, perYearDerived: false },
    },
  } as never);
  const setup = buildBestSetup(
    input({
      own: [own({ key: "bunq", name: "Bunq Sparen", spendable: false })],
      savings: {
        bank: "Bunq",
        product: "Bunq Sparen",
        keptPct: 2.5,
        movedBalanceCents: 1_000_000,
        ownInterestMovedCents: 10_000,
        extraPerYearCents: 15_000,
        net,
        ownRateEstimated: false,
        conditions: null,
        sourceUrl: null,
        asOf: null,
        heldKey: "bunq",
      },
    }),
  );
  expect(setup.columns).toHaveLength(1);
  expect(setup.columns[0]!.tone).toBe("recommended");
  expect(texts(setup)).toEqual(["Spaar op Bunq (2,5% rente)."]);
});

test("one gain line from the engines' totals, marked when an input is unknown", () => {
  const advice = computeCardAdvice(adviceInput);
  const v = advice.verdict;
  if (v.kind !== "switch") throw new Error("expected switch");
  const exact = buildBestSetup(input({ own: [], advice }));
  expect(exact.gain).toBe(`+${fmt.eur(v.gainCents - v.parts.pointsCents)} per jaar t.o.v. nu`);
  const none = buildBestSetup(input());
  expect(none.gain).toBeNull();
});

test("the gain line never adds back points the held card earned: it is never above the plan's gain", () => {
  const advice = computeCardAdvice(adviceInput);
  const v = advice.verdict;
  if (v.kind !== "switch") throw new Error("expected switch");
  const heldEarnsMore = {
    ...advice,
    verdict: { ...v, parts: { ...v.parts, pointsCents: -15_000 } },
  } as typeof advice;
  const setup = buildBestSetup(input({ own: [], advice: heldEarnsMore }));
  expect(setup.gain).toBe(`+${fmt.eur(v.gainCents)} per jaar t.o.v. nu`);
});

test("a savings gain that rests on an estimated own rate reads 'ca.' on the gain line", () => {
  const net = netBenefit({
    benefit: { kind: "recurring", cents: 15_000, period: "jaar" },
    cost: {
      kind: "known",
      amount: { cents: 0, period: "jaar", perYearCents: 0, perYearDerived: false },
    },
  } as never);
  const setup = buildBestSetup(
    input({
      savings: {
        bank: "Bunq",
        product: "Bunq Sparen",
        keptPct: 2.5,
        movedBalanceCents: 1_000_000,
        ownInterestMovedCents: 10_000,
        extraPerYearCents: 15_000,
        net,
        ownRateEstimated: true,
        conditions: null,
        sourceUrl: null,
        asOf: null,
        heldKey: null,
      },
    }),
  );
  expect(setup.gain).toBe("ca. +€ 150,00 per jaar t.o.v. nu");
});

/* ── every card-like account gets exactly one column ─────────────────────── */

const two = () =>
  computeCardAdvice({
    ...adviceInput,
    catalogue: [card("held", 240, 2), card("held2", 100, 0), card("best", 0, 0, 1.5)],
    heldIds: ["held", "held2"],
  });

test("comparisonRole: credit, payment and savings accounts compare; investment and the rest do not", () => {
  const role = (type: string) => comparisonRole(account({ type }));
  expect(role("Creditcard")).toBe("credit");
  expect(role("Betaalrekening")).toBe("current");
  expect(role("Spaarrekening")).toBe("savings");
  for (const t of ["Beleggingsrekening", "Lening", "Woning", "Voertuig", "Overig"]) {
    expect(role(t)).toBeNull();
  }
});

test("two credit accounts: the advice matched one, the other still gets its own held column", () => {
  const advice = computeCardAdvice({ ...adviceInput, heldIds: ["held"] });
  const s = buildBestSetup(
    input({
      own: [],
      advice,
      cardAccounts: [
        { key: "A", name: "Kaart A", cardId: "held", identify: false },
        { key: "B", name: "Kaart B", cardId: null, identify: true },
      ],
    }),
  );
  const a = s.columns.filter((c) => c.accountKey === "A");
  const b = s.columns.filter((c) => c.accountKey === "B");
  expect(a).toHaveLength(1);
  expect(a[0]!.id).toBe("card:held:held");
  expect(b).toHaveLength(1);
  expect(b[0]!.tag).toBe("Jouw kaart");
  expect(b[0]!.art).toBeDefined();
  expect(b[0]!.fee.value).toBeNull();
  expect(b[0]!.net.kind).toBe("unknown");
  expect(b[0]!.issues[0]!.fix).toBe("identify");
});

test("an unidentified card with a known baseline still gets one column", () => {
  const advice = computeCardAdvice({ ...adviceInput, heldIds: ["held"] });
  expect(advice.baseline.kind).toBe("best-held");
  const s = buildBestSetup(
    input({
      own: [],
      advice,
      cardAccounts: [
        { key: "A", name: "Kaart A", cardId: "held", identify: false },
        { key: "X", name: "Mystery", cardId: null, identify: true },
      ],
    }),
  );
  expect(s.columns.filter((c) => c.accountKey === "X")).toHaveLength(1);
});

test("placeholder columns change neither the recommendation nor the gain", () => {
  const advice = computeCardAdvice({ ...adviceInput, heldIds: ["held"] });
  const base = buildBestSetup(
    input({
      own: [],
      advice,
      cardAccounts: [{ key: "A", name: "A", cardId: "held", identify: false }],
    }),
  );
  const more = buildBestSetup(
    input({
      own: [],
      advice,
      cardAccounts: [
        { key: "A", name: "A", cardId: "held", identify: false },
        { key: "B", name: "B", cardId: null, identify: true },
      ],
    }),
  );
  expect(texts(more)).toEqual(texts(base));
  expect(more.gain).toBe(base.gain);
  expect(more.columns.filter((c) => c.tone === "recommended").map((c) => c.id)).toEqual(
    base.columns.filter((c) => c.tone === "recommended").map((c) => c.id),
  );
});

test("advice that covers an account is not repeated: two accounts, one cardId, two columns", () => {
  const s = buildBestSetup(
    input({
      own: [],
      advice: two(),
      cardAccounts: [
        { key: "A", name: "A", cardId: "held", identify: false },
        { key: "B", name: "B", cardId: "held2", identify: false },
      ],
    }),
  );
  expect(s.columns.filter((c) => c.accountKey !== undefined)).toHaveLength(2);
  expect(s.columns.filter((c) => c.tone === "held")).toHaveLength(2);
  const dup = buildBestSetup(
    input({
      own: [],
      advice: two(),
      cardAccounts: [
        { key: "A", name: "A", cardId: "held", identify: false },
        { key: "A2", name: "A2", cardId: "held", identify: false },
        { key: "B", name: "B", cardId: "held2", identify: false },
      ],
    }),
  );
  expect(dup.columns.filter((c) => c.accountKey !== undefined)).toHaveLength(3);
});

test("a stated credit card the advice covers is not repeated; one it does not cover stays", () => {
  const advice = computeCardAdvice({ ...adviceInput, heldIds: ["held"] });
  const s = buildBestSetup(
    input({
      own: [],
      advice,
      stated: [
        { id: "held", kind: "credit", label: "HELD", feeYearlyCents: 0, cashbackPct: null },
        { id: "other", kind: "credit", label: "OTHER", feeYearlyCents: 0, cashbackPct: null },
      ],
    }),
  );
  expect(s.columns.some((c) => c.id === "stated:held")).toBe(false);
  expect(s.columns.some((c) => c.id === "stated:other")).toBe(true);
});

test("a payment account at zero is a held column with art and unknown facts as flags", () => {
  const s = buildBestSetup(
    input({
      own: [
        own({
          key: "pay",
          name: "Betaalrekening",
          balanceCents: 0,
          spendable: false,
          spendYearCents: null,
          feeYearlyCents: null,
          ratePct: null,
          rateSource: "unknown",
        }),
      ],
    }),
  );
  const col = s.columns.find((c) => c.id === "own:pay")!;
  expect(col.tone).toBe("held");
  expect(col.art).toBeDefined();
  expect(col.fee.value).toBeNull();
  expect(col.net.kind).toBe("unknown");
});

test("a savings account gets no card art", () => {
  const s = buildBestSetup(input({ own: [own({ key: "sp", role: "savings", spendable: false })] }));
  expect(s.columns.find((c) => c.id === "own:sp")!.art).toBeUndefined();
});

/* ── review follow-ups ───────────────────────────────────────────────────── */

test("a second account on the same catalogue card reuses the card's facts, without a question", () => {
  const s = buildBestSetup(
    input({
      own: [],
      advice: two(),
      cardAccounts: [
        { key: "A", name: "A", cardId: "held", identify: false },
        { key: "A2", name: "A2", cardId: "held", identify: false },
      ],
    }),
  );
  const a = s.columns.find((c) => c.accountKey === "A")!;
  const a2 = s.columns.find((c) => c.accountKey === "A2")!;
  expect(a2.fee.value).toBe(a.fee.value);
  expect(a2.fee.value).not.toBeNull();
  expect(a2.fx.value).toBe(a.fx.value);
  expect(a2.issues).toEqual([]);
  expect(a2.id).not.toBe(a.id);
});

test("interest counts only a positive balance: a credit account's negative balance never makes a negative net", () => {
  const s = buildBestSetup(
    input({
      own: [
        own({
          key: "cc",
          role: "credit",
          balanceCents: -500_000,
          spendable: true,
          spendYearCents: 0,
          cashbackPct: 0,
          feeYearlyCents: 0,
          ratePct: 2,
          rateSource: "manual",
        }),
      ],
    }),
  );
  const net = s.columns.find((c) => c.id === "own:cc")!.net;
  expect(net.kind === "unknown" ? 0 : net.cents).toBeGreaterThanOrEqual(0);
});

test("advice that is not 'ok' (no spend): every credit account is one placeholder column", () => {
  const advice = computeCardAdvice({
    ...adviceInput,
    spend: { windowCents: 0, months: 6, foreignCents: 0, excludedForeignCount: 0 },
  });
  expect(advice.state).not.toBe("ok");
  const s = buildBestSetup(
    input({
      own: [],
      advice,
      cardAccounts: [
        { key: "A", name: "A", cardId: "held", identify: false },
        { key: "B", name: "B", cardId: null, identify: true },
      ],
    }),
  );
  expect(s.columns.filter((c) => c.accountKey === "A")).toHaveLength(1);
  expect(s.columns.filter((c) => c.accountKey === "B")).toHaveLength(1);
  expect(new Set(s.columns.map((c) => c.id)).size).toBe(s.columns.length);
});

test("no sentence but a column whose figures are unknown: the comparison says it lacks data", () => {
  const blocked = buildBestSetup(
    input({
      own: [
        own({
          balanceCents: null,
          ratePct: null,
          rateSource: "unknown",
          feeYearlyCents: null,
          cashbackPct: null,
        }),
      ],
    }),
  );
  expect(texts(blocked)).toEqual([]);
  expect(blocked.notEnoughData).toBe(true);
  expect(buildBestSetup(input({ own: [] })).notEnoughData).toBe(false);
});

test("a stated card that is not connected does not turn 'nothing better' into 'not enough data'", () => {
  const s = buildBestSetup(
    input({
      own: [],
      stated: [
        { id: "x", kind: "credit", label: "Amex Gold", feeYearlyCents: 24_000, cashbackPct: null },
      ],
    }),
  );
  expect(s.columns[0]!.tone).toBe("placeholder");
  expect(s.columns[0]!.net.kind).toBe("unknown");
  expect(s.notEnoughData).toBe(false);
});

/* The fold text is the catalogue text, unmodified, for every kind of column. */
const SYNTH = "Synthetische voorwaarde A. Tweede zin met € 1,00 en een LET OP-regel.";

test("an own account's conditions reach its fold unmodified; none, no conditions", () => {
  const withText = buildBestSetup(input({ own: [own({ conditions: SYNTH })] })).columns[0]!;
  expect(withText.conditions).toEqual([SYNTH]);
  const without = buildBestSetup(input({ own: [own({ conditions: null })] })).columns[0]!;
  expect(without.conditions).toBeUndefined();
});

test("a card column's fee conditions reach its fold unmodified; none, no conditions", () => {
  const withCard = (conditions: string | null) => {
    const held = card("held", 240, 2);
    (held.fields!.accountFee as { conditions: string | null }).conditions = conditions;
    const advice = computeCardAdvice({
      ...adviceInput,
      catalogue: [held, card("best", 0, 0, 1.5)],
    });
    return buildBestSetup(input({ own: [], advice })).columns.filter((c) =>
      c.id.startsWith("card:"),
    );
  };
  expect(withCard(SYNTH).some((c) => c.conditions?.[0] === SYNTH)).toBe(true);
  expect(withCard(null).every((c) => c.conditions === undefined)).toBe(true);
});

test("a savings pick's conditions reach its fold unmodified, with the source line", () => {
  const accounts = [account({ balance: 10_000 })];
  const interest = analyzeInterest(
    accounts,
    [],
    [rate("ING", 1), rate("Bunq", 2.5)],
    "2026-10-27",
    undefined,
    new Map(),
  );
  const pick: SavingsPick = {
    bank: interest.best!.bank,
    product: interest.best!.product,
    keptPct: 2.5,
    movedBalanceCents: 1_000_000,
    ownInterestMovedCents: 0,
    extraPerYearCents: interest.totalExtraPerYearCents,
    net: interest.net!,
    ownRateEstimated: false,
    conditions: SYNTH,
    sourceUrl: "https://example.test/rente",
    asOf: "2026-08-03",
    heldKey: null,
  };
  const col = buildBestSetup(input({ own: [], savings: pick })).columns.at(-1)!;
  expect(col.conditions).toEqual([SYNTH]);
  expect(col.sourceNote).toContain("https://example.test/rente");
});

test("an empty conditions string on a card option gives no fold (guard is truthiness, not null)", () => {
  const advice = computeCardAdvice(adviceInput);
  const emptied = {
    ...advice,
    options: advice.options.map((o) => ({ ...o, feeConditions: "" })),
  };
  const cols = buildBestSetup(input({ own: [], advice: emptied })).columns.filter((c) =>
    c.id.startsWith("card:"),
  );
  expect(cols.length).toBeGreaterThan(0);
  expect(cols.every((c) => c.conditions === undefined)).toBe(true);
});

/* ── C1: one spend basis, and a conditional offer is a ceiling ─────────────── */

const grossNet = (gainCents: number): NetBenefit =>
  netBenefit({
    benefit: { kind: "recurring", cents: gainCents, period: "jaar" },
    cost: {
      kind: "known",
      amount: { cents: 0, period: "jaar", perYearCents: 0, perYearDerived: false },
    },
  } as never);
const gatedOffer = (over: Partial<OfferPick> = {}): OfferPick => ({
  product: "Obsidian",
  bank: "Crypto.com",
  pct: 5,
  conditions: "TIER GATE: 450.000 CRO staking",
  conditional: true,
  spendMonths: 11,
  sourceUrl: "https://example.test/obs",
  asOf: "2026-08-20",
  ownCashbackCents: 0,
  extraPerYearCents: 60_000,
  net: grossNet(60_000),
  ...over,
});

test("a conditional offer reads as 'tot', with the gain as a ceiling and the conditions next to it", () => {
  const setup = buildBestSetup(input({ offer: gatedOffer() }));
  expect(texts(setup)).toEqual(["Tot 5% cashback met Crypto.com Obsidian."]);
  const col = setup.columns.at(-1)!;
  expect(col.net.kind).toBe("atMost");
  expect(col.net).toMatchObject({ cents: 60_000 });
  // The condition sits in the cell beside the figure, not only behind the fold.
  expect(col.net.kind === "atMost" ? col.net.flag?.detail : "").toContain(
    "TIER GATE: 450.000 CRO staking",
  );
  expect(setup.gain).toContain("≤");
  expect(texts(setup).join(" ")).not.toContain("Betaal met");
});

test("with the plan silent and nothing else unknown, only the condition makes the gain a ceiling", () => {
  const advice = computeCardAdvice({ ...adviceInput, heldIds: ["mystery-card"] });
  expect(advice.verdict.kind).toBe("unknown-baseline");
  expect(advice.spend.annualForeignCents).toBe(0);
  const gated = buildBestSetup(input({ advice, offer: gatedOffer() }));
  expect(texts(gated).join(" ")).toContain("Tot 5% cashback met");
  expect(gated.gain).toBe("≤ +€ 600,00 per jaar t.o.v. nu");
  const firm = buildBestSetup(input({ advice, offer: gatedOffer({ conditional: false }) }));
  expect(texts(firm).join(" ")).toContain("Betaal met");
  expect(firm.gain).toBe("+€ 600,00 per jaar t.o.v. nu");
  expect(firm.columns.at(-1)!.net.kind).toBe("exact");
});

test("an estimated gain under a ceiling keeps the bound in front, as the rows do", () => {
  const advice = computeCardAdvice({ ...adviceInput, heldIds: ["mystery-card"] });
  const setup = buildBestSetup(
    input({
      advice,
      offer: gatedOffer(),
      savings: {
        bank: "Bunq",
        product: "Bunq Sparen",
        keptPct: 2.5,
        movedBalanceCents: 1_000_000,
        ownInterestMovedCents: 10_000,
        extraPerYearCents: 15_000,
        net: grossNet(15_000),
        ownRateEstimated: true,
        conditions: null,
        sourceUrl: null,
        asOf: null,
        heldKey: null,
      },
    }),
  );
  expect(setup.gain).toBe("≤ ca. +€ 750,00 per jaar t.o.v. nu");
});

test("the offer column names the months its spend base was measured over", () => {
  const col = buildBestSetup(input({ offer: gatedOffer({ spendMonths: 7 }) })).columns.at(-1)!;
  expect(col.marker).toContain("7");
  const col11 = buildBestSetup(input({ offer: gatedOffer({ spendMonths: 11 }) })).columns.at(-1)!;
  expect(col11.marker).toContain("11");
});

test("an offer never contradicts the plan: a keep verdict says keep paying, no offer", () => {
  const advice = computeCardAdvice({
    ...adviceInput,
    catalogue: [card("held", 0, 0, 1), card("other", 100)],
  });
  expect(advice.verdict.kind).toBe("keep");
  const setup = buildBestSetup(input({ advice, offer: gatedOffer() }));
  expect(texts(setup)).toEqual(["Blijf betalen met HELD."]);
  expect(setup.columns.some((c) => c.id.startsWith("offer:"))).toBe(false);
});

test("an offer never contradicts the plan: a switch verdict names the plan's card, no offer", () => {
  const advice = computeCardAdvice(adviceInput);
  expect(advice.verdict.kind).toBe("switch");
  const setup = buildBestSetup(input({ advice, offer: gatedOffer() }));
  expect(setup.columns.some((c) => c.id.startsWith("offer:"))).toBe(false);
  expect(texts(setup).join(" ")).not.toContain("Obsidian");
});

test("no card worth it in the plan: no offer either, so the two screens say one thing", () => {
  const advice = computeCardAdvice({
    ...adviceInput,
    heldIds: [],
    catalogue: [card("other", 100)],
  });
  expect(advice.verdict.kind).toBe("no-card-worth-it");
  const setup = buildBestSetup(input({ advice, offer: gatedOffer() }));
  expect(setup.columns.some((c) => c.id.startsWith("offer:"))).toBe(false);
});

describe("tipSpendBaseCents: the tip prices the plan's spend, never raw outflow", () => {
  const measured: CardSpendBasis = {
    kind: "measured",
    annualCents: 1_200_000,
    months: 11,
    leftOut: 0,
  };
  test("measured spend is the base", () => {
    expect(tipSpendBaseCents(measured, [])).toBe(1_200_000);
  });
  test("stated and none give no base: an upper bound is never multiplied by a rate", () => {
    expect(
      tipSpendBaseCents({ kind: "stated", annualCents: 1_800_000, months: 0, leftOut: 0 }, []),
    ).toBeNull();
    expect(
      tipSpendBaseCents({ kind: "none", annualCents: 0, months: 0, leftOut: 0 }, []),
    ).toBeNull();
  });
  test("a lower bound (accounts left out) gives no base: no saving is claimed on it", () => {
    expect(tipSpendBaseCents({ ...measured, leftOut: 1 }, [])).toBeNull();
  });
  test("spend that sits on a credit card is not repriced at the debit rate", () => {
    expect(tipSpendBaseCents(measured, [{ perYearCents: 1_100_000, observedDays: 300 }])).toBe(
      100_000,
    );
    expect(
      tipSpendBaseCents(measured, [{ perYearCents: 1_300_000, observedDays: 300 }]),
    ).toBeNull();
  });
  test("a credit account with transactions but no measurable year makes the base unknown", () => {
    expect(tipSpendBaseCents(measured, [{ perYearCents: null, observedDays: 40 }])).toBeNull();
    // A credit account without any transaction costs nothing.
    expect(tipSpendBaseCents(measured, [{ perYearCents: null, observedDays: 0 }])).toBe(1_200_000);
  });
});

/* ── the roles: the same answer as the plan, from the plan's own figures ─── */

describe("setup sentences read the shared roles", () => {
  const held = (heldFee: number, over: Partial<CardAdviceInput> = {}) =>
    computeCardAdvice({
      ...adviceInput,
      catalogue: [card("held", heldFee), card("best", 0, 0, 1.5)],
      ...over,
    });
  const rolesWith = (
    advice: CardAdvice,
    cardInUseId: string | null,
    abroad?: CardRoles["abroad"],
  ) => ({
    ...deriveCardRoles({
      advice,
      foreign: { kind: "unknown", reason: "main-rate" },
      cardInUseId,
      switchTargetFxConditional: false,
    }),
    ...(abroad === undefined ? {} : { abroad }),
  });

  test("control: the card in use is the baseline, so 'Blijf betalen' keeps its exact sentence", () => {
    const advice = held(0, { catalogue: [card("held", 0), card("best", 0)] });
    expect(texts(buildBestSetup(input({ advice, roles: rolesWith(advice, "held") })))).toEqual([
      "Blijf betalen met HELD.",
    ]);
  });

  test("a keep whose baseline is not the card in use is an instruction, never 'blijf'", () => {
    const advice = held(0, { catalogue: [card("held", 0), card("best", 0)] });
    for (const inUse of ["other", null])
      expect(texts(buildBestSetup(input({ advice, roles: rolesWith(advice, inUse) })))).toEqual([
        "Betaal met HELD.",
      ]);
  });

  test("a keep resting on a point's value names the card and marks the caveat, also under a scan", () => {
    const advice = held(0, { catalogue: [card("held", 0), card("best", 0)] });
    const scanned = { ...advice, pointsScan: [] as never } as CardAdvice;
    const setup = buildBestSetup(input({ advice: scanned, roles: rolesWith(scanned, "held") }));
    expect(texts(setup)).toEqual(["Blijf betalen met HELD."]);
    expect(setup.lines[0]!.flag).toEqual(payCaveatFlag);
    const other = buildBestSetup(input({ advice: scanned, roles: rolesWith(scanned, "best") }));
    expect(texts(other)).toEqual(["Betaal met HELD."]);
    expect(other.lines[0]!.flag).toEqual(payCaveatFlag);
    const plain = buildBestSetup(input({ advice, roles: rolesWith(advice, "held") }));
    expect(plain.lines[0]!.flag).toBeNull();
  });

  test("a keep the engine could not check (card interest ignored) prints no flat line and lets no offer speak", () => {
    const advice = held(0, {
      catalogue: [card("held", 0), card("best", 0)],
      cardRepayment: "rarely",
    });
    expect(advice.ignoresInterest).toBe(true);
    const offer: OfferPick = {
      product: "Prepaid X",
      bank: "Bank X",
      pct: 2,
      conditions: null,
      conditional: false,
      spendMonths: 6,
      sourceUrl: "https://example.test",
      asOf: "2026-10-01",
      ownCashbackCents: 0,
      extraPerYearCents: 24_000,
      net: { kind: "net", netCents: 24_000, costCents: 0 } as never,
    };
    const s = texts(buildBestSetup(input({ advice, offer, roles: rolesWith(advice, "held") })));
    expect(s.join(" ")).not.toContain("Blijf betalen");
    expect(s.join(" ")).not.toContain("Betaal met");
    // The offer's own sentence stays silent too.
    expect(s).toEqual([]);
    // A routing pick must not speak after a keep that could not be checked either.
    const routed = texts(
      buildBestSetup(
        input({
          advice,
          routing: { toKey: "ing", toBank: "ING", toPct: 0.5 },
          roles: rolesWith(advice, "held"),
        }),
      ),
    );
    expect(routed).toEqual([]);
  });

  test("the EUR 50 boundary: 4900 keeps, 5000 switches, on the shared pay role", () => {
    const plain = (fee: number) => held(fee, { catalogue: [card("held", fee), card("best", 0)] });
    const keep = plain(49);
    const sw = plain(50);
    expect(texts(buildBestSetup(input({ advice: keep, roles: rolesWith(keep, "held") })))[0]).toBe(
      "Blijf betalen met HELD.",
    );
    expect(texts(buildBestSetup(input({ advice: sw, roles: rolesWith(sw, "held") })))[0]).toMatch(
      /^Betaal met BEST/,
    );
  });

  test("abroad: a product role adds one sentence, a conditional one says so; a flag adds a card-less line", () => {
    const advice = held(0, { catalogue: [card("held", 0), card("best", 0)] });
    const sentenceFor = (abroad: CardRoles["abroad"]) =>
      texts(buildBestSetup(input({ advice, roles: rolesWith(advice, "held", abroad) })));
    expect(
      sentenceFor({
        kind: "product",
        name: "ING",
        pct: 1.4,
        conditional: false,
        savingCents: null,
      }),
    ).toContain("Betaal in het buitenland met ING (1,4% opslag).");
    expect(
      sentenceFor({ kind: "product", name: "ING", pct: 0, conditional: true, savingCents: null }),
    ).toContain("Betaal in het buitenland met ING (0% opslag, onder voorwaarden).");
    expect(
      sentenceFor({
        kind: "product",
        name: "ING",
        pct: 0.5,
        conditional: false,
        savingCents: 3000,
      }),
    ).toContain("Betaal in het buitenland met ING (0,5% opslag, ~€ 30,00 per jaar minder).");
    // A flagged abroad role has its own line, named without a card.
    expect(sentenceFor({ kind: "unknown", reason: "surcharge" })).toEqual([
      "Blijf betalen met HELD.",
      "Kaart voor het buitenland",
    ]);
    expect(sentenceFor({ kind: "none" })).toEqual(["Blijf betalen met HELD."]);
  });

  test("plan and setup name the same pay card for every verdict kind", () => {
    for (const [fee, extra] of [
      [49, {}],
      [50, {}],
      [500, {}],
      [49, { cardRepayment: "rarely" as const }],
    ] as const) {
      const advice = held(fee, extra);
      const roles = rolesWith(advice, "held");
      const sentence = texts(buildBestSetup(input({ advice, roles }))).join(" ");
      if (roles.pay.kind === "product") expect(sentence).toContain(roles.pay.name);
      else expect(sentence).not.toMatch(/Betaal met|Blijf betalen/);
    }
  });
});

test("a payment account whose card is included keeps its package price and net, and adds the note", () => {
  const plain = buildBestSetup(input({ own: [own({ feeYearlyCents: 4800 })] })).columns[0]!;
  const col = buildBestSetup(
    input({ own: [own({ feeYearlyCents: 4800, cardId: "ing-betaalpas" })] }),
  ).columns[0]!;
  expect(col.fee.value).toBe(plain.fee.value);
  expect(col.fee.value).not.toBeNull();
  expect(col.net).toEqual(plain.net);
  expect(col.cardIncluded?.sourceUrl).toMatch(/^https:/);
  expect(plain.cardIncluded).toBeUndefined();
});

test("an included card with an unknown package price: flag names the package, net stays unknown", () => {
  const plain = buildBestSetup(input({ own: [own({ feeYearlyCents: null })] })).columns[0]!;
  const col = buildBestSetup(
    input({ own: [own({ feeYearlyCents: null, cardId: "ing-betaalpas" })] }),
  ).columns[0]!;
  expect(col.fee.value).toBeNull();
  expect(col.fee.flag.label).toBe(copy.setup.feePackageUnknown);
  expect(col.fee.flag.detail).not.toContain("jaarkosten");
  expect(col.net).toEqual(plain.net);
});

test("a held card with a catalogue fx surcharge shows the percentage, not unknown", () => {
  const col = buildBestSetup(
    input({ own: [own({ fxFeePct: 1, cashbackPct: 0 })], advice: noForeign() }),
  ).columns.find((c) => c.id === "own:ing")!;
  expect(col.fx.value).toBe("1%");
  expect(col.fx.flag).toBeDefined();
  expect(col.cashback.value).toBe("0%");
  expect(col.cashback.assumed).toBe(false);
  expect(col.net.kind).not.toBe("unknown");
});

test("a held card without a catalogue fx surcharge keeps the fx flag", () => {
  const col = buildBestSetup(
    input({ own: [own({ fxFeePct: null })], advice: noForeign() }),
  ).columns.find((c) => c.id === "own:ing")!;
  expect(col.fx.value).toBeNull();
});

/* ── typed lines: one per role, each with its figure ─────────────────────── */

describe("typed setup lines", () => {
  const s = copy.setup;
  const keepAdvice = () =>
    computeCardAdvice({
      ...adviceInput,
      catalogue: [card("held", 0, 0, 1), card("other", 100)],
    });
  const savingsPick = (): SavingsPick => {
    const interest = analyzeInterest(
      [account({ balance: 10_000 })],
      [],
      [rate("ING", 1), rate("Bunq", 2.5)],
      "2026-10-27",
      undefined,
      new Map(),
    );
    return {
      bank: interest.best!.bank,
      product: interest.best!.product,
      keptPct: 2.5,
      movedBalanceCents: 1_000_000,
      ownInterestMovedCents: 10_000,
      extraPerYearCents: interest.totalExtraPerYearCents,
      net: interest.net!,
      ownRateEstimated: false,
      conditions: null,
      sourceUrl: null,
      asOf: null,
      heldKey: null,
    };
  };

  test("switch: pay line names the card and carries the gain", () => {
    const advice = computeCardAdvice(adviceInput);
    if (advice.verdict.kind !== "switch") throw new Error("expected a switch");
    const v = advice.verdict;
    const line = buildBestSetup(input({ advice })).lines[0]!;
    const amount =
      v.parts.pointsCents > 0 ? s.estimate("+" + fmt.eur(v.gainCents)) : "+" + fmt.eur(v.gainCents);
    expect(line).toEqual({
      role: "pay",
      text: "Betaal met BEST (1,5% cashback, geen jaarkosten, geen opslag buitenland).",
      figure: s.perYear(amount),
      flag: null,
    });
    expect(line.figure).toBe(s.perYear("+" + fmt.eur(v.gainCents)));
  });

  test("switch with a points part: the figure is an estimate", () => {
    const advice = computeCardAdvice({
      ...adviceInput,
      catalogue: [
        card("held", 240, 2),
        {
          ...card("american-express-test-card", 0),
          fields: { ...card("x", 0).fields, pointsPerEuro: cv(2) },
        } as CatalogueEntryLike,
      ],
    });
    if (advice.verdict.kind !== "switch" || advice.verdict.parts.pointsCents <= 0)
      throw new Error("fixture must switch with a positive points part");
    const line = buildBestSetup(input({ advice })).lines[0]!;
    expect(line.figure).toBe(s.perYear(s.estimate("+" + fmt.eur(advice.verdict.gainCents))));
  });

  test("keep: pay line figure is the kept card's column net, wording net not gain", () => {
    const advice = keepAdvice();
    const roles = rolesFor(advice);
    if (roles?.pay.kind !== "product" || roles.pay.mode !== "keep") throw new Error("keep");
    const heldRef = { key: "held-acct", name: "HELD", cardId: "held", identify: false };
    const withCard = buildBestSetup(input({ advice, roles, own: [], cardAccounts: [heldRef] }));
    const col = withCard.columns.find((c) => c.accountKey === "held-acct")!;
    if (col.net.kind === "unknown") throw new Error("net known");
    expect(col.id.startsWith("card:")).toBe(true);
    expect(withCard.lines[0]).toEqual({
      role: "pay",
      text: "Blijf betalen met HELD.",
      figure: s.netPerYear(col.net.text),
      flag: null,
    });
    expect(withCard.lines[0]!.figure).not.toContain("+");
    // The tile exists without a connected account: the figure is the tile's net all the same.
    expect(buildBestSetup(input({ advice, roles, own: [] })).lines[0]!.figure).toBe(
      s.netPerYear(col.net.text),
    );
  });

  test("keep: the flag is the caveat flag only when the keep rests on a point's value", () => {
    const advice = keepAdvice();
    const roles = rolesFor(advice)!;
    if (roles.pay.kind !== "product" || roles.pay.mode !== "keep") throw new Error("keep");
    const caveat: CardRoles = { ...roles, pay: { ...roles.pay, pointsCaveat: true } };
    expect(buildBestSetup(input({ advice, roles: caveat })).lines[0]!.flag).toEqual(payCaveatFlag);
    expect(buildBestSetup(input({ advice, roles })).lines[0]!.flag).toBeNull();
  });

  test("points scan open: pay line has text and null figure", () => {
    const advice = computeCardAdvice(adviceInput);
    const scanned = { ...advice, pointsScan: [] as never } as CardAdvice;
    const line = buildBestSetup(input({ advice: scanned, roles: rolesFor(scanned) })).lines[0]!;
    expect(line).toEqual({ role: "pay", text: s.pointsDependOpen, figure: null, flag: null });
  });

  test("abroad product: line with saving, null without", () => {
    const advice = keepAdvice();
    const roles = (savingCents: number | null): CardRoles => ({
      ...rolesFor(advice)!,
      abroad: { kind: "product", name: "ING", pct: 0.5, conditional: false, savingCents },
    });
    const saved = buildBestSetup(input({ advice, roles: roles(3000) }));
    expect(saved.lines.find((l) => l.role === "abroad")).toMatchObject({
      figure: s.abroadSaving(fmt.eur(3000)),
      flag: null,
    });
    const none = buildBestSetup(input({ advice, roles: roles(null) }));
    expect(none.lines.find((l) => l.role === "abroad")!.figure).toBeNull();
  });

  test("abroad unknown: line with the given flag, no card name", () => {
    const advice = keepAdvice();
    const roles: CardRoles = {
      ...rolesFor(advice)!,
      abroad: { kind: "unknown", reason: "surcharge" },
    };
    const line = buildBestSetup(input({ advice, roles })).lines.find((l) => l.role === "abroad");
    expect(line).toEqual({ role: "abroad", text: s.abroadUnknown, figure: null, flag: abroadFlag });
    const noFlag = buildBestSetup(input({ advice, roles, abroadFlag: null }));
    expect(noFlag.lines.some((l) => l.role === "abroad")).toBe(false);
  });

  test("save: line with extra per year, ordered after pay and abroad", () => {
    const advice = keepAdvice();
    const roles: CardRoles = {
      ...rolesFor(advice)!,
      abroad: { kind: "product", name: "ING", pct: 0.5, conditional: false, savingCents: null },
    };
    const pick = {
      ...savingsPick(),
      net: { kind: "net", netCents: 15_000, costCents: 0 } as never,
    };
    const setup = buildBestSetup(input({ advice, roles, savings: pick, own: [] }));
    expect(setup.lines.map((l) => l.role)).toEqual(["pay", "abroad", "save"]);
    expect(setup.lines[2]).toEqual({
      role: "save",
      text: "Spaar op Bunq (2,5% rente).",
      figure: s.perYear("+" + fmt.eur(pick.extraPerYearCents)),
      flag: null,
    });
  });

  test("no advice: no pay or abroad line; a savings pick that is no recommendation: no save line", () => {
    const none = buildBestSetup(input());
    expect(none.lines).toEqual([]);
    const pick = savingsPick();
    const notRec = buildBestSetup(
      input({ own: [], savings: { ...pick, net: { kind: "none" } as never } }),
    );
    expect(notRec.lines.some((l) => l.role === "save")).toBe(false);
  });

  test("basis wording: at least counts left-out accounts, not months", () => {
    expect(s.basisMeasured(3, false)).toBe("Gemeten over 3 volle maanden");
    expect(s.basisMeasured(3, true)).toBe(
      "Gemeten over 3 volle maanden, niet alle rekeningen meegeteld",
    );
    expect(optimiseCopy.en.optimalisatie.setup.basisMeasured(3, true)).toBe(
      "Measured over 3 full months, not all accounts counted",
    );
  });

  test("basis: measured months, stated, and null without advice", () => {
    const advice = computeCardAdvice(adviceInput);
    const measured = buildBestSetup(input({ advice })).basis;
    expect(measured).toEqual({
      kind: "measured",
      months: advice.spend.months,
      atLeast: (advice.spend.leftOutCount ?? 0) > 0,
    });
    const left = { ...advice, spend: { ...advice.spend, leftOutCount: 2 } } as CardAdvice;
    expect(buildBestSetup(input({ advice: left })).basis).toMatchObject({ atLeast: true });
    const stated = { ...advice, basis: "stated" } as CardAdvice;
    expect(buildBestSetup(input({ advice: stated })).basis).toEqual({ kind: "stated" });
    expect(buildBestSetup(input()).basis).toBeNull();
  });

  test("offer pay line: figure is the extra per year; a conditional offer has none", () => {
    const net = { kind: "net", netCents: 6_000, costCents: 0 } as never;
    const offer = (conditional: boolean): OfferPick => ({
      product: "Card",
      bank: "Bunq",
      pct: 2,
      conditions: null,
      conditional,
      spendMonths: 11,
      sourceUrl: null,
      asOf: null,
      ownCashbackCents: 12_000,
      extraPerYearCents: 6_000,
      net,
    });
    // Without advice the foreign cost is unpriced, so the figure is a ceiling like the column.
    expect(buildBestSetup(input({ offer: offer(false) })).lines[0]!.figure).toBe(
      s.perYear(s.atMost("+" + fmt.eur(6_000))),
    );
    expect(buildBestSetup(input({ offer: offer(true) })).lines[0]!.figure).toBeNull();
  });

  test("keep: the points caveat takes the flag slot and the figure stays", () => {
    const advice = keepAdvice();
    const roles = rolesFor(advice)!;
    if (roles.pay.kind !== "product" || roles.pay.mode !== "keep") throw new Error("keep");
    const caveat: CardRoles = { ...roles, pay: { ...roles.pay, pointsCaveat: true } };
    const heldRef = { key: "held-acct", name: "HELD", cardId: "held", identify: false };
    const line = buildBestSetup(input({ advice, roles: caveat, own: [], cardAccounts: [heldRef] }))
      .lines[0]!;
    expect(line.flag).toEqual(payCaveatFlag);
    expect(line.figure).toMatch(/netto per jaar$/);
  });

  test("a flag-only abroad line is no recommendation: not enough data, no gain", () => {
    const advice = keepAdvice();
    const base = rolesFor(advice)!;
    const roles: CardRoles = {
      pay: { kind: "unknown", reason: "points-value" },
      abroad: { kind: "unknown", reason: "surcharge" },
    };
    expect(base.pay.kind).toBe("product");
    const setup = buildBestSetup(
      input({
        advice,
        roles,
        own: [own({ feeYearlyCents: null, cashbackPct: null, ratePct: null })],
      }),
    );
    expect(setup.lines.map((l) => l.role)).toEqual(["abroad"]);
    expect(setup.notEnoughData).toBe(true);
    expect(setup.gain).toBeNull();
  });

  test("save: an estimated own rate makes the figure an estimate; no gain, no figure", () => {
    const pick = {
      ...savingsPick(),
      net: { kind: "net", netCents: 15_000, costCents: 0 } as never,
    };
    const est = buildBestSetup(input({ own: [], savings: { ...pick, ownRateEstimated: true } }));
    expect(est.lines[0]!.figure).toBe(s.perYear(s.estimate("+" + fmt.eur(pick.extraPerYearCents))));
    const flat = buildBestSetup(input({ own: [], savings: { ...pick, extraPerYearCents: 0 } }));
    expect(flat.lines[0]!.figure).toBeNull();
  });

  test("save: the row figure is net of the product's own cost and never exceeds the total", () => {
    const pick = savingsPick();
    const withFee = buildBestSetup(
      input({
        own: [],
        savings: { ...pick, net: { kind: "net", netCents: 3_000, costCents: 12_000 } as never },
      }),
    );
    expect(pick.extraPerYearCents).toBe(15_000);
    expect(withFee.lines[0]!.figure).toBe(s.perYear("+" + fmt.eur(3_000)));
    expect(withFee.gain).toContain(fmt.eur(3_000));
    const unknownCost = buildBestSetup(
      input({
        own: [],
        savings: { ...pick, net: { kind: "gross-cost-unknown", grossCents: 15_000 } as never },
      }),
    );
    expect(unknownCost.lines[0]!.figure).toBe(s.perYear(s.atMost("+" + fmt.eur(15_000))));
    expect(unknownCost.gain).toContain(fmt.eur(15_000));
    const underwater = buildBestSetup(
      input({
        own: [],
        savings: { ...pick, net: { kind: "net", netCents: -500, costCents: 15_500 } as never },
      }),
    );
    expect(underwater.lines[0]!.figure).toBeNull();
  });

  test("offer: the row figure is net of the card's fee and never exceeds the total", () => {
    const offer = (extra: number, cost: number): OfferPick => ({
      product: "Card",
      bank: "Bunq",
      pct: 2,
      conditions: null,
      conditional: false,
      spendMonths: 11,
      sourceUrl: null,
      asOf: null,
      ownCashbackCents: 12_000,
      extraPerYearCents: extra,
      net: { kind: "net", netCents: extra - cost, costCents: cost } as never,
    });
    const fee = buildBestSetup(input({ offer: offer(8_000, 6_000) }));
    expect(fee.lines[0]!.figure).toBe(s.perYear(s.atMost("+" + fmt.eur(2_000))));
    expect(fee.gain).toContain(fmt.eur(2_000));
    expect(buildBestSetup(input({ offer: offer(5_000, 6_000) })).lines[0]!.figure).toBeNull();
  });

  test("offer: unknown foreign cost makes the figure a ceiling; a non-positive extra has none", () => {
    const offer = (extra: number): OfferPick => ({
      product: "Card",
      bank: "Bunq",
      pct: 2,
      conditions: null,
      conditional: false,
      spendMonths: 11,
      sourceUrl: null,
      asOf: null,
      ownCashbackCents: 12_000,
      extraPerYearCents: extra,
      net: { kind: "net", netCents: 6_000, costCents: 0 } as never,
    });
    // No advice: foreign spend is not priced, so the net is a ceiling.
    expect(buildBestSetup(input({ offer: offer(6_000) })).lines[0]!.figure).toBe(
      s.perYear(s.atMost("+" + fmt.eur(6_000))),
    );
    expect(buildBestSetup(input({ offer: offer(0) })).lines[0]!.figure).toBeNull();
  });
});

describe("miles as their own row", () => {
  const BGOLD = "american-express-business-gold-card";
  const pts = (id: string, ppe: number, fee = 0): CatalogueEntryLike =>
    ({
      ...card(id, fee),
      fields: { ...card(id, fee).fields, pointsPerEuro: cv(ppe) },
    }) as CatalogueEntryLike;
  const keepOf = (held: string, ppe: number) =>
    computeCardAdvice({
      ...adviceInput,
      catalogue: [pts(held, ppe), card("other", 100)],
      heldIds: [held],
    });
  const payLine = (advice: CardAdvice, over: Partial<SetupInput> = {}) => {
    const setup = buildBestSetup(input({ advice, roles: rolesFor(advice), ...over }));
    return { ...setup.lines.find((l) => l.role === "pay")!, miles: setup.miles };
  };

  test("a held Business Gold keep carries the transfer results and the card name", () => {
    const line = payLine(keepOf(BGOLD, 1))!;
    expect(line.miles).toBeDefined();
    expect(line.miles!.points).toBe(12_000);
    expect(line.miles!.cardName).toBe(BGOLD.toUpperCase());
    expect(line.miles!.cardId).toBe(BGOLD);
    expect(line.miles!.results).toEqual(transferAll(12_000));
    expect(line.miles!.sourceUrl).toMatch(/americanexpress\.com/);
  });

  test("a switch to a Membership Rewards card carries miles from the best card", () => {
    const advice = computeCardAdvice({
      ...adviceInput,
      catalogue: [card("held", 240, 2), pts("american-express-test-card", 2)],
    });
    if (advice.verdict.kind !== "switch") throw new Error("expected a switch");
    const line = payLine(advice)!;
    const bestId = advice.verdict.best.cardId;
    const best = advice.options.find((o) => o.cardId === bestId)!;
    expect(line.miles?.points).toBe(best.pointsEarned);
    expect(line.miles?.cardName).toBe(best.name);
    expect(line.miles?.cardId).toBe(bestId);
  });

  test("an ING pay line with a held Membership Rewards card still shows that card's miles", () => {
    const advice = computeCardAdvice({
      ...adviceInput,
      catalogue: [pts("ing-creditcard-test", 0), pts(BGOLD, 1, 500)],
      heldIds: ["ing-creditcard-test", BGOLD],
    });
    const line = payLine(advice)!;
    expect(line.text).not.toMatch(/AMERICAN/i);
    expect(line.miles?.cardName).toBe(BGOLD.toUpperCase());
    expect(line.miles?.points).toBe(12_000);
  });

  test("the open points-scan line still shows a held Membership Rewards card's miles", () => {
    const advice = computeCardAdvice({
      ...adviceInput,
      catalogue: [pts(BGOLD, 1), card("other", 100)],
      heldIds: [BGOLD],
    });
    const open = { ...advice, pointsScan: advice.pointsScan ?? ({} as never) };
    const line = payLine(open as CardAdvice, { roles: null })!;
    expect(line.text).toBe(copy.setup.pointsDependOpen);
    expect(line.miles?.points).toBe(12_000);
  });

  test("no Membership Rewards card held: no miles", () => {
    const advice = keepOf("ing-creditcard-test", 1);
    expect(payLine(advice)!.miles).toBeUndefined();
  });

  test("no points earned: no miles", () => {
    expect(payLine(keepOf(BGOLD, 0))!.miles).toBeUndefined();
  });

  test("pointsEarned null: no miles", () => {
    const advice = keepOf(BGOLD, 1);
    const nulled = {
      ...advice,
      options: advice.options.map((o) => ({ ...o, pointsEarned: null })),
    };
    expect(payLine(nulled)!.miles).toBeUndefined();
  });
});

describe("bank line", () => {
  const change = (over: Partial<Extract<BankPick, { kind: "change" }>> = {}): BankPick => ({
    kind: "change",
    scope: "sameBank",
    fromName: "Alfa Plus",
    toProduct: "Alfa Basis",
    savingPerYearCents: 7200,
    ...over,
  });
  const s = copy.setup;

  test("bank line comes first", () => {
    const advice = computeCardAdvice({
      ...adviceInput,
      catalogue: [card("held", 0, 0, 1), card("other", 100)],
    });
    const roles: CardRoles = {
      ...rolesFor(advice)!,
      abroad: { kind: "product", name: "ING", pct: 0.5, conditional: false, savingCents: null },
    };
    const interest = analyzeInterest(
      [account({ balance: 10_000 })],
      [],
      [rate("ING", 1), rate("Bunq", 2.5)],
      "2026-10-27",
      undefined,
      new Map(),
    );
    const savings: SavingsPick = {
      bank: interest.best!.bank,
      product: interest.best!.product,
      keptPct: 2.5,
      movedBalanceCents: 1_000_000,
      ownInterestMovedCents: 10_000,
      extraPerYearCents: interest.totalExtraPerYearCents,
      net: { kind: "net", netCents: 15_000, costCents: 0 } as never,
      ownRateEstimated: false,
      conditions: null,
      sourceUrl: null,
      asOf: null,
      heldKey: null,
    };
    const setup = buildBestSetup(input({ advice, roles, savings, own: [], bank: change() }));
    expect(setup.lines.map((l) => l.role)).toEqual(["bank", "pay", "abroad", "save"]);
  });

  test("a bank saving and a pay gain add up in Totaal", () => {
    const advice = computeCardAdvice(adviceInput);
    if (advice.verdict.kind !== "switch") throw new Error("fixture must switch");
    const gain = advice.verdict.gainCents;
    expect(advice.verdict.parts.pointsCents).toBe(0);
    const withBank = buildBestSetup(input({ advice, bank: change({ savingPerYearCents: 7200 }) }));
    expect(withBank.gain).toBe(s.gainLine("+" + fmt.eur(gain + 7200), "exact"));
    const without = buildBestSetup(input({ advice }));
    expect(without.gain).toBe(s.gainLine("+" + fmt.eur(gain), "exact"));
  });

  test("bank change adds to the total", () => {
    const setup = buildBestSetup(input({ bank: change() }));
    expect(setup.lines).toEqual([
      {
        role: "bank",
        text: s.bankChange("Alfa Basis"),
        figure: s.abroadSaving(fmt.eur(7200)),
        flag: null,
      },
    ]);
    expect(setup.gain).toBe(s.gainLine("+" + fmt.eur(7200), "exact"));
  });

  test("a same-bank change carries no flag", () => {
    const line = buildBestSetup(input({ bank: change() })).lines[0]!;
    expect(line.flag).toBeNull();
  });

  test("the keep and Overstapservice copy is the agreed text", () => {
    expect(copy.setup.bankKeep).toBe("Geen pakket scheelt genoeg om over te stappen.");
    expect(copy.setup.bankSwitchFlag.detail).toBe(
      "Overstappen kost een paar uur. Kijk of je nieuwe bank meedoet aan de Overstapservice; die zet je vaste betalingen over.",
    );
    const en = optimiseCopy.en.optimalisatie.setup;
    expect(en.bankKeep).toBe("No package saves enough to be worth switching.");
    expect(en.bankSwitchFlag.detail).toBe(
      "Switching takes a few hours. Check whether your new bank takes part in the Overstapservice, which moves your regular payments.",
    );
  });

  test("keep has no figure", () => {
    const setup = buildBestSetup(input({ bank: { kind: "keep", name: "Alfa Plus" } }));
    expect(setup.lines).toEqual([{ role: "bank", text: s.bankKeep, figure: null, flag: null }]);
    expect(setup.gain).toBeNull();
  });

  test("unknown asks which package and carries the picker", () => {
    const packagePick = { bank: "Alfa", options: [{ id: "alfa-plus", label: "Alfa Plus" }] };
    const line = buildBestSetup(input({ bank: { kind: "unknown", bank: "Alfa", packagePick } }))
      .lines[0]!;
    expect(line).toEqual({
      role: "bank",
      text: s.bankUnknown,
      figure: null,
      flag: { label: s.bankUnknownFlag.label, detail: s.bankUnknownFlag.detail("Alfa") },
      packagePick,
    });
  });

  test("other-bank move carries the Overstapservice flag", () => {
    const line = buildBestSetup(
      input({ bank: change({ scope: "otherBank", toProduct: "Beta Free" }) }),
    ).lines[0]!;
    expect(line.text).toBe(s.bankSwitch("Beta Free"));
    expect(line.flag).toEqual(s.bankSwitchFlag);
  });
});
