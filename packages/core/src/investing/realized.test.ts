import { describe, expect, test } from "vitest";
import { Schema } from "effect";
import {
  buildRealizedReport,
  emptyRealizedReport,
  summarizeDisposals,
  wrapperTaxTreatment,
  REALIZED_REPORT_NOTICE,
} from "./realized.js";
import { buildInvestingDashboard, InvestingDashboardDataSchema } from "./dashboard.js";
import { calculatePositionReturn } from "./positions.js";
import { toCents } from "../money.js";
import type { Dividend } from "./dividend.js";
import type { FxRate } from "../fx.js";
import {
  validateDisposalLabels,
  type CashFlow,
  type Position,
  type PriceBar,
  type Trade,
} from "./model.js";

/* WS4.3/WS4.4 acceptance (#296):
 *  - every disposal reconciles to broker-reported cash minus fees where the
 *    broker reports both;
 *  - missing FX shows unknown, never 1:1;
 *  - dividends/interest group by symbol and period and the totals tie to the
 *    cash movements;
 *  - realised/unrealised group by tax treatment, with an unknown default.
 */

const EUR = "EUR";

function rate(date: string, rates: Record<string, number> = { USD: 1.1, GBP: 0.85 }): FxRate {
  return { base: EUR, date, rates };
}

/** Every event date has its own observation, so an exact-date conversion is
 *  available and a missing one is genuinely missing. */
const FX_RATES: FxRate[] = [
  rate("2026-03-02"),
  rate("2026-04-01"),
  rate("2026-04-15"),
  rate("2026-04-20"),
  rate("2026-05-15"),
  rate("2026-06-01"),
];

const AAPL_POSITION: Position = {
  entity: "personal",
  broker: "trading212",
  account: "ISA",
  symbol: "AAPL",
  quantity: 5,
  currency: "USD",
  averagePrice: 100.1,
  marketPrice: 130,
  marketValue: 650,
  asOf: "2026-04-01",
  brokerCost: { status: "known", amount: 500.5, currency: "USD" },
};

const BUY: Trade = {
  id: "buy-1",
  entity: "personal",
  broker: "trading212",
  account: "ISA",
  date: "2026-03-02",
  symbol: "AAPL",
  side: "buy",
  quantity: 10,
  price: 100,
  amount: 1000,
  currency: "USD",
  commission: 1,
};

const SELL: Trade = {
  id: "sell-1",
  entity: "personal",
  broker: "trading212",
  account: "ISA",
  date: "2026-04-01",
  symbol: "AAPL",
  side: "sell",
  quantity: 5,
  price: 120,
  amount: 600,
  currency: "USD",
  commission: 1,
  settlement: { currency: "USD", amount: 599 },
};

const DIVIDEND: Dividend = {
  id: "div-1",
  entity: "personal",
  broker: "trading212",
  account: "ISA",
  date: "2026-04-15",
  symbol: "AAPL",
  amount: 6.25,
  currency: "USD",
};

const INTEREST: CashFlow = {
  id: "interest-1",
  entity: "personal",
  broker: "trading212",
  account: "ISA",
  date: "2026-04-20",
  currency: EUR,
  amount: 2.5,
  kind: "interest",
};

const PRICE_BARS: PriceBar[] = [
  { symbol: "AAPL", date: "2026-06-01", close: 130, currency: "USD" },
];

const WRAPPERS = [{ broker: "trading212", account: "ISA", wrapper: "isa" as const }];

/** A snapshot row with no basis of its own, so a test states the one source it
 *  wants the report to read. */
function blankPosition(overrides: Partial<Position> = {}): Position {
  return {
    entity: "personal",
    broker: "trading212",
    account: "ISA",
    symbol: "AAPL",
    quantity: 5,
    currency: "EUR",
    averagePrice: null,
    marketPrice: null,
    marketValue: null,
    asOf: "2026-04-01",
    ...overrides,
  };
}

const EUR_SNAPSHOT_POSITION = blankPosition({ quantity: 10 });

const EUR_SNAPSHOT_SELL: Trade = {
  id: "sell-snapshot",
  entity: "personal",
  broker: "trading212",
  account: "ISA",
  date: "2026-04-01",
  symbol: "AAPL",
  side: "sell",
  quantity: 5,
  price: 40,
  amount: 200,
  currency: "EUR",
  commission: 0,
};

function otherMovement(quantity: number, date = "2026-03-15"): Trade {
  return {
    id: `other-${quantity}`,
    entity: "personal",
    broker: "trading212",
    account: "ISA",
    date,
    symbol: "AAPL",
    side: "other",
    quantity,
    price: null,
    amount: null,
    currency: "USD",
    commission: null,
  };
}

function chfSell(id: string, symbol: string): Trade {
  return {
    id,
    entity: "personal",
    broker: "trading212",
    account: "ISA",
    date: "2026-04-01",
    symbol,
    side: "sell",
    quantity: 1,
    price: 100,
    amount: 100,
    currency: "CHF",
    commission: 0,
  };
}

function report(
  overrides: Partial<Parameters<typeof buildRealizedReport>[0]> = {},
): ReturnType<typeof buildRealizedReport> {
  return buildRealizedReport({
    positions: [AAPL_POSITION],
    trades: [BUY, SELL],
    dividends: [DIVIDEND],
    cashFlows: [INTEREST],
    priceBars: PRICE_BARS,
    presentationCurrency: EUR,
    fxRates: FX_RATES,
    accountWrappers: WRAPPERS,
    today: "2026-06-01",
    ...overrides,
  });
}

describe("realised disposals", () => {
  test("a disposal reconciles to broker-reported cash minus fees", () => {
    const result = report();
    expect(result.disposals).toHaveLength(1);
    const [disposal] = result.disposals;
    // Gross 600 USD at 1.10 = 545.4545 EUR, fee 1 USD = 0.9091 EUR.
    expect(disposal!.grossProceedsCents).toBe(54_545);
    expect(disposal!.feesCents).toBe(91);
    expect(disposal!.netProceedsCents).toBe(54_455);
    // Basis: (1000 + 1) / 10 = 100.1 USD per unit, 5 units at 1.10 = 455 EUR.
    expect(disposal!.costBasisCents).toBe(45_500);
    expect(disposal!.realizedGainCents).toBe(8_955);
    expect(disposal!.basisSource).toBe("calculated");
    expect(disposal!.reason).toBeNull();
    expect(disposal!.reconciliation).toEqual({
      status: "reconciled",
      brokerCashCents: 54_455,
      netProceedsCents: 54_455,
      differenceCents: 0,
    });
  });

  test("the disposal fee converts from the currency the broker booked it in", () => {
    /* The fill is USD; DeGiro's 1.00 fee row is EUR. Converting the fee as USD
     * would shave 9 cents off the cost and overstate the realised gain. */
    const { settlement: _settlement, ...sellWithoutSettlement } = SELL;
    const result = report({
      trades: [BUY, { ...sellWithoutSettlement, commission: 1, commissionCurrency: "EUR" }],
    });
    const [disposal] = result.disposals;
    expect(disposal!.feesCents).toBe(100);
    // 600 USD at 1.10 = 545.4545 EUR gross, less the 1 EUR fee as booked.
    expect(disposal!.netProceedsCents).toBe(54_445);
    expect(disposal!.realizedGainCents).toBe(8_945);
  });

  test("a broker cash figure that disagrees is a visible difference, not a silent pass", () => {
    const result = report({
      trades: [BUY, { ...SELL, settlement: { currency: "USD", amount: 580 } }],
    });
    expect(result.disposals[0]!.reconciliation.status).toBe("difference");
    expect(result.problems.join(" ")).toMatch(/does not reconcile to broker-reported cash/);
  });

  test("a broker that reports no settled cash is not claimed as reconciled", () => {
    const { settlement: _settlement, ...withoutSettlement } = SELL;
    const result = report({ trades: [BUY, withoutSettlement] });
    expect(result.disposals[0]!.reconciliation).toEqual({ status: "broker-not-reported" });
  });

  test("the realised gain agrees with the existing returns replay digit for digit", () => {
    const returns = calculatePositionReturn(5, null, [BUY, SELL], [DIVIDEND], EUR, FX_RATES);
    expect(returns.status).toBe("unpriced");
    expect(toCents(returns.realizedGain!)).toBe(report().disposals[0]!.realizedGainCents);
  });

  test("a partial trade history takes the basis from the broker snapshot", () => {
    const result = report({
      positions: [{ ...AAPL_POSITION, asOf: "2026-03-02" }],
      trades: [SELL],
    });
    const [disposal] = result.disposals;
    expect(disposal!.basisSource).toBe("provider");
    expect(disposal!.costBasisCents).toBe(45_500);
    expect(disposal!.realizedGainCents).toBe(8_955);
  });

  test("a disposal with no trade history and no snapshot basis is unknown, not zero", () => {
    const result = report({ positions: [], trades: [SELL] });
    const [disposal] = result.disposals;
    expect(disposal!.basisSource).toBeNull();
    expect(disposal!.costBasisCents).toBeNull();
    expect(disposal!.realizedGainCents).toBeNull();
    expect(disposal!.reason).toBe("no-history");
  });

  test("missing FX shows unknown and never a 1:1 conversion", () => {
    const chfSell: Trade = {
      ...SELL,
      id: "sell-chf",
      symbol: "NESN",
      currency: "CHF",
      price: 100,
      amount: 200,
      commission: 0,
      settlement: { currency: "CHF", amount: 200 },
    };
    const chfBuy: Trade = {
      ...BUY,
      id: "buy-chf",
      symbol: "NESN",
      currency: "CHF",
      price: 90,
      amount: 180,
      quantity: 2,
      commission: 0,
    };
    const result = report({
      positions: [
        {
          ...AAPL_POSITION,
          symbol: "NESN",
          currency: "CHF",
          averagePrice: 90,
          quantity: 0,
          marketValue: 0,
        },
      ],
      trades: [chfBuy, chfSell],
    });
    const disposal = result.disposals.find((row) => row.id === "sell-chf")!;
    expect(disposal.netProceedsCents).toBeNull();
    expect(disposal.realizedGainCents).toBeNull();
    expect(disposal.reason).toBe("missing-fx");
    expect(disposal.reconciliation).toEqual({ status: "missing-fx" });
    // The 1:1 figure would have been 20000 cents. It is never produced.
    expect(disposal.netProceedsCents).not.toBe(20_000);
  });
});

describe("income", () => {
  test("dividends and interest group by symbol and period and tie to the cash movements", () => {
    const mayDividend: Dividend = { ...DIVIDEND, id: "div-2", date: "2026-05-15" };
    const result = report({ dividends: [DIVIDEND, mayDividend] });
    const { income } = result;
    expect(income.rows).toHaveLength(3);
    expect(income.groups).toEqual([
      {
        kind: "dividend",
        symbol: "AAPL",
        period: "2026-04",
        amountCents: 568,
        rows: 1,
        unknownRows: 0,
      },
      {
        kind: "interest",
        symbol: null,
        period: "2026-04",
        amountCents: 250,
        rows: 1,
        unknownRows: 0,
      },
      {
        kind: "dividend",
        symbol: "AAPL",
        period: "2026-05",
        amountCents: 568,
        rows: 1,
        unknownRows: 0,
      },
    ]);
    // 6.25 USD / 1.10 = 5.6818 EUR twice, plus 2.50 EUR interest.
    expect(income.tieOut).toMatchObject({
      dividendTotalCents: 1_136,
      interestTotalCents: 250,
      totalCents: 1_386,
      sourceTotalCents: 250,
      differenceCents: 0,
      status: "tied",
    });
  });

  test("an income row with no exact-date FX keeps the total unknown", () => {
    const chfDividend: Dividend = {
      ...DIVIDEND,
      id: "div-chf",
      symbol: "NESN",
      amount: 10,
      currency: "CHF",
    };
    const result = report({ dividends: [DIVIDEND, chfDividend] });
    const row = result.income.rows.find((entry) => entry.id === "div-chf")!;
    expect(row.amountCents).toBeNull();
    expect(row.reason).toBe("missing-fx");
    expect(result.income.tieOut.status).toBe("missing-fx");
  });
});

describe("tax treatment grouping", () => {
  test("the wrapper labels map to the four treatments plus unknown", () => {
    expect(wrapperTaxTreatment("brokerage")).toBe("taxable");
    expect(wrapperTaxTreatment("isa")).toBe("tax-exempt");
    expect(wrapperTaxTreatment("sipp")).toBe("tax-deferred");
    expect(wrapperTaxTreatment("pea")).toBe("tax-exempt");
    expect(wrapperTaxTreatment("pillar-3a")).toBe("tax-deferred");
    expect(wrapperTaxTreatment("assurance-vie")).toBe("tax-advantaged");
    expect(wrapperTaxTreatment("unknown")).toBe("unknown");
    // Every remaining label, so a wrong mapping cannot hide behind a default.
    expect(wrapperTaxTreatment("pillar-3b")).toBe("taxable");
    expect(wrapperTaxTreatment("private-pension")).toBe("tax-deferred");
    expect(wrapperTaxTreatment("ira")).toBe("tax-deferred");
    expect(wrapperTaxTreatment("401k")).toBe("tax-deferred");
    expect(wrapperTaxTreatment("lisa")).toBe("tax-exempt");
    expect(wrapperTaxTreatment("roth-ira")).toBe("tax-exempt");
  });

  test("realised and unrealised group by treatment with an unknown default", () => {
    const ibkrSell: Trade = {
      ...SELL,
      id: "sell-ibkr",
      broker: "ibkr",
      account: "Main",
      date: "2026-04-01",
      amount: 600,
      currency: "USD",
      commission: 1,
    };
    const ibkrBuy: Trade = { ...BUY, id: "buy-ibkr", broker: "ibkr", account: "Main" };
    const result = report({ trades: [BUY, SELL, ibkrBuy, ibkrSell] });

    const isa = result.byTreatment.find((group) => group.treatment === "tax-exempt")!;
    const unknown = result.byTreatment.find((group) => group.treatment === "unknown")!;
    expect(isa.realizedGainCents).toBe(8_955);
    expect(unknown.realizedGainCents).toBe(8_955);
    expect(unknown.unknownDisposals).toBe(0);

    // Unrealised is grouped too: the ISA holding is priced at today's close.
    const isaHolding = result.holdings.find((row) => row.broker === "trading212")!;
    expect(isaHolding.marketValueCents).toBe(59_091);
    expect(isaHolding.costBasisCents).toBe(45_500);
    expect(isaHolding.unrealizedGainCents).toBe(13_591);
    expect(isaHolding.treatment).toBe("tax-exempt");
    expect(
      result.byTreatment.find((group) => group.treatment === "tax-exempt")!.unrealizedGainCents,
    ).toBe(13_591);
  });

  test("an account with no wrapper entry is grouped as unknown, never as taxable", () => {
    const result = report({ accountWrappers: [] });
    expect(result.accounts[0]!.wrapper).toBe("unknown");
    expect(result.accounts[0]!.treatment).toBe("unknown");
    expect(result.byTreatment.some((group) => group.treatment === "taxable")).toBe(false);
  });
});

describe("report contract", () => {
  test("no tax-filing claim appears anywhere in the copy", () => {
    expect(REALIZED_REPORT_NOTICE).toMatch(/does not file taxes/);
    expect(REALIZED_REPORT_NOTICE).toMatch(/not tax advice/);
    const result = report();
    expect(result.notice).toBe(REALIZED_REPORT_NOTICE);
    expect(JSON.stringify(result)).not.toMatch(/tax return|tax filing|file your taxes/i);
  });

  test("an empty snapshot produces an empty report, not invented rows", () => {
    const result = report({ positions: [], trades: [], dividends: [], cashFlows: [] });
    expect(result.disposals).toEqual([]);
    expect(result.holdings).toEqual([]);
    expect(result.byTreatment).toEqual([]);
    expect(result.accounts).toEqual([]);
    expect(result.income.tieOut.status).toBe("no-income");
  });
});

describe("dashboard integration", () => {
  test("the dashboard carries the report and the selected position's realised summary", () => {
    const dashboard = buildInvestingDashboard({
      positions: [AAPL_POSITION],
      trades: [BUY, SELL],
      dividends: [DIVIDEND],
      cashFlows: [INTEREST],
      priceBars: PRICE_BARS,
      benchmarkBars: [],
      presentationCurrency: EUR,
      fxRates: FX_RATES,
      accountWrappers: WRAPPERS,
      selectedSymbol: "AAPL",
      today: "2026-06-01",
    });
    expect(dashboard.realized?.disposals).toHaveLength(1);
    expect(dashboard.realized?.byTreatment[0]?.treatment).toBe("tax-exempt");
    expect(dashboard.position?.realized).toEqual({
      disposals: 1,
      unknownDisposals: 0,
      netProceedsCents: 54_455,
      realizedGainCents: 8_955,
    });
    // The wire contract encodes the new section, so the client decodes it.
    const encoded = Schema.encodeSync(InvestingDashboardDataSchema)(dashboard);
    expect((encoded as { realized?: { disposals: unknown[] } }).realized?.disposals).toHaveLength(
      1,
    );
  });
});

describe("disposal labels", () => {
  test("normalizes valid disposal labels, deduplicates by disposalId, trims notes, and drops invalid entries", () => {
    expect(
      validateDisposalLabels([
        {
          disposalId: " sell-1 ",
          category: "fx-difference",
          note: "  Broker converted at spot  ",
          updatedAt: "2026-04-02T10:00:00.000Z",
        },
        { disposalId: "sell-1", category: "verified" },
        { disposalId: "", category: "verified" },
        { disposalId: "sell-2", category: "not-a-category" },
        null,
      ]),
    ).toEqual([
      {
        disposalId: "sell-1",
        category: "fx-difference",
        note: "Broker converted at spot",
        updatedAt: "2026-04-02T10:00:00.000Z",
      },
    ]);
  });
});

describe("empty report and disposal summary", () => {
  test("an empty report carries the full shape and the fixed notice", () => {
    const expected = {
      currency: "EUR",
      asOf: "2026-06-01",
      disposals: [],
      holdings: [],
      byTreatment: [],
      accounts: [],
      income: {
        rows: [],
        groups: [],
        byTreatment: [],
        tieOut: {
          dividendTotalCents: null,
          interestTotalCents: null,
          totalCents: null,
          sourceTotalCents: null,
          differenceCents: null,
          status: "no-income",
        },
      },
      problems: [],
      notice: REALIZED_REPORT_NOTICE,
    };
    expect(emptyRealizedReport("EUR", "2026-06-01")).toEqual(expected);
    expect(emptyRealizedReport("EUR", "2026-06-01", ["p1"])).toEqual({
      ...expected,
      problems: ["p1"],
    });
    expect(emptyRealizedReport("EUR", "2026-06-01").notice).toBe(REALIZED_REPORT_NOTICE);
  });

  test("the summary counts unknown disposals and sums only known cents", () => {
    const chfBuy: Trade = {
      ...BUY,
      id: "buy-chf",
      symbol: "NESN",
      currency: "CHF",
      amount: 180,
      price: 90,
      quantity: 2,
      commission: 0,
    };
    const result = report({
      positions: [],
      trades: [BUY, SELL, chfBuy, chfSell("sell-chf", "NESN")],
    });
    expect(summarizeDisposals(result.disposals)).toEqual({
      disposals: 2,
      unknownDisposals: 1,
      netProceedsCents: 54_455,
      realizedGainCents: 8_955,
    });
  });
});

describe("realised disposal edge cases", () => {
  test("a sale without an amount falls back to price times quantity", () => {
    const result = report({ trades: [BUY, { ...SELL, amount: null }] });
    expect(result.disposals[0]!.grossProceedsCents).toBe(54_545);
  });

  test("a reported amount wins over the price times quantity", () => {
    // The broker's amount (700) disagrees with price * quantity (600).
    const result = report({ trades: [BUY, { ...SELL, amount: 700 }] });
    expect(result.disposals[0]!.grossProceedsCents).toBe(63_636);
  });

  test("a sale with neither amount nor price is unknown and not computable", () => {
    const result = report({
      positions: [],
      trades: [{ ...SELL, amount: null, price: null }],
    });
    const [disposal] = result.disposals;
    expect(disposal!.grossProceedsCents).toBeNull();
    expect(disposal!.netProceedsCents).toBeNull();
    expect(disposal!.realizedGainCents).toBeNull();
    expect(disposal!.reason).toBe("missing-price");
    expect(disposal!.reconciliation).toEqual({ status: "not-computable" });
  });

  test("a sale with no commission keeps proceeds unknown and marks the fee missing", () => {
    const result = report({ trades: [BUY, { ...SELL, commission: null }] });
    const [disposal] = result.disposals;
    expect(disposal!.feesCents).toBeNull();
    expect(disposal!.netProceedsCents).toBeNull();
    expect(disposal!.realizedGainCents).toBeNull();
    expect(disposal!.reason).toBe("missing-fee");
    expect(disposal!.reconciliation).toEqual({ status: "not-computable" });
  });

  test("a positive other movement is a transfer-in for the later sale", () => {
    const result = report({ positions: [], trades: [BUY, otherMovement(5), SELL] });
    const [disposal] = result.disposals;
    expect(disposal!.reason).toBe("transfer-in");
    expect(disposal!.costBasisCents).toBeNull();
  });

  test("a negative other movement leaves fewer units than the sale claims", () => {
    const result = report({ positions: [], trades: [BUY, otherMovement(-6), SELL] });
    const [disposal] = result.disposals;
    expect(disposal!.reason).toBe("quantity-mismatch");
    expect(disposal!.costBasisCents).toBeNull();
  });

  test("a buy with no commission is a transfer-in cost", () => {
    const result = report({
      positions: [],
      trades: [{ ...BUY, commission: null }, SELL],
    });
    expect(result.disposals[0]!.reason).toBe("transfer-in");
    expect(result.disposals[0]!.costBasisCents).toBeNull();
  });

  test("a buy with missing FX is a transfer-in cost", () => {
    const chfBuy: Trade = {
      ...BUY,
      id: "buy-chf",
      symbol: "NESN",
      currency: "CHF",
      amount: 180,
      price: 90,
      quantity: 2,
      commission: 0,
    };
    const usdSell: Trade = {
      ...SELL,
      id: "sell-nesn",
      symbol: "NESN",
      quantity: 1,
      price: 500,
      amount: 500,
      currency: "USD",
      commission: 0,
    };
    const result = report({ positions: [], trades: [chfBuy, usdSell] });
    expect(result.disposals[0]!.reason).toBe("transfer-in");
    expect(result.disposals[0]!.costBasisCents).toBeNull();
  });

  test("a sale carries isin and description only when the trade does", () => {
    const labelled = report({
      trades: [BUY, { ...SELL, isin: "US0378331005", description: "Apple Inc." }],
    });
    expect(labelled.disposals[0]!.isin).toBe("US0378331005");
    expect(labelled.disposals[0]!.description).toBe("Apple Inc.");
    const plain = report();
    expect(plain.disposals[0]).not.toHaveProperty("isin");
    expect(plain.disposals[0]).not.toHaveProperty("description");
  });

  test("a settlement currency with no FX rate is missing FX", () => {
    const result = report({
      trades: [BUY, { ...SELL, settlement: { currency: "CHF", amount: 599 } }],
    });
    expect(result.disposals[0]!.reconciliation).toEqual({ status: "missing-fx" });
  });

  test("a sale with missing FX and no settlement is missing FX, not unreported", () => {
    const result = report({ positions: [], trades: [chfSell("sell-chf-none", "NESN")] });
    const [disposal] = result.disposals;
    expect(disposal!.reason).toBe("missing-fx");
    expect(disposal!.reconciliation).toEqual({ status: "missing-fx" });
  });

  test("a one-cent difference sits inside the reconciliation floor", () => {
    const eurBuy: Trade = {
      ...BUY,
      id: "buy-eur",
      currency: "EUR",
      price: 0.05,
      amount: 0.05,
      quantity: 1,
      commission: 0,
    };
    const eurSell = (amount: number): Trade => ({
      ...SELL,
      id: `sell-eur-${amount}`,
      currency: "EUR",
      price: 0.02,
      amount: 0.02,
      quantity: 1,
      commission: 0,
      settlement: { currency: "EUR", amount },
    });
    // 0.5% of two cents is 0.0001, so only the one-cent floor can reconcile.
    const reconciled = report({ positions: [], trades: [eurBuy, eurSell(0.01)] });
    expect(reconciled.disposals[0]!.reconciliation).toEqual({
      status: "reconciled",
      brokerCashCents: 1,
      netProceedsCents: 2,
      differenceCents: 1,
    });
    const beyond = report({ positions: [], trades: [eurBuy, eurSell(0)] });
    expect(beyond.disposals[0]!.reconciliation).toEqual({
      status: "difference",
      brokerCashCents: 0,
      netProceedsCents: 2,
      differenceCents: 2,
    });
  });

  test("a sale of the whole position keeps its calculated basis", () => {
    const fullSell: Trade = { ...SELL, id: "sell-all", quantity: 10, amount: 1_200, price: 120 };
    const result = report({ positions: [], trades: [BUY, fullSell] });
    const [disposal] = result.disposals;
    expect(disposal!.basisSource).toBe("calculated");
    expect(disposal!.costBasisCents).toBe(91_000);
    expect(disposal!.reason).toBeNull();
  });

  test("a known basis with unknown proceeds keeps its reason null", () => {
    const { settlement: _settlement, ...sellWithoutSettlement } = SELL;
    const result = report({
      positions: [],
      trades: [BUY, { ...sellWithoutSettlement, currency: "CHF" }],
    });
    const [disposal] = result.disposals;
    expect(disposal!.costBasisCents).toBe(45_500);
    expect(disposal!.netProceedsCents).toBeNull();
    expect(disposal!.reason).toBeNull();
  });

  test("a sale with no history and no fee keeps no-history", () => {
    const result = report({
      positions: [],
      trades: [{ ...SELL, commission: null }],
    });
    const [disposal] = result.disposals;
    expect(disposal!.netProceedsCents).toBeNull();
    expect(disposal!.reason).toBe("no-history");
  });

  test("the lot book remembers an earlier sale", () => {
    const firstSell: Trade = { ...SELL, id: "sell-first", quantity: 6, amount: 720, price: 120 };
    const secondSell: Trade = {
      ...SELL,
      id: "sell-second",
      date: "2026-05-15",
      quantity: 5,
      amount: 600,
      price: 120,
    };
    const result = report({ positions: [], trades: [BUY, firstSell, secondSell] });
    const second = result.disposals.find((row) => row.id === "sell-second")!;
    expect(second.reason).toBe("quantity-mismatch");
    expect(second.costBasisCents).toBeNull();
  });

  test("disposals are sorted by date even when the trades arrive unsorted", () => {
    const laterSell: Trade = { ...SELL, id: "sell-later", symbol: "MSFT", date: "2026-05-15" };
    const earlierSell: Trade = { ...SELL, id: "sell-earlier", date: "2026-04-01" };
    const result = report({ positions: [], trades: [laterSell, earlierSell] });
    expect(result.disposals.map((row) => row.date)).toEqual(["2026-04-01", "2026-05-15"]);
  });
});

describe("snapshot basis fallbacks", () => {
  test("manual basis beats provider cost and average price", () => {
    const result = report({
      positions: [
        {
          ...EUR_SNAPSHOT_POSITION,
          manualCostBasis: { amountCents: 50_000, currency: "EUR", locked: true },
          brokerCost: { status: "known", amount: 800, currency: "EUR" },
          averagePrice: 100,
        },
      ],
      trades: [EUR_SNAPSHOT_SELL],
    });
    expect(result.disposals[0]!.costBasisCents).toBe(25_000);
    expect(result.disposals[0]!.basisSource).toBe("provider");
  });

  test("broker cost beats average price", () => {
    const result = report({
      positions: [
        {
          ...EUR_SNAPSHOT_POSITION,
          brokerCost: { status: "known", amount: 800, currency: "EUR" },
          averagePrice: 100,
        },
      ],
      trades: [EUR_SNAPSHOT_SELL],
    });
    expect(result.disposals[0]!.costBasisCents).toBe(40_000);
  });

  test("average price answers when manual and broker cost are absent", () => {
    const result = report({
      positions: [{ ...EUR_SNAPSHOT_POSITION, averagePrice: 100 }],
      trades: [EUR_SNAPSHOT_SELL],
    });
    expect(result.disposals[0]!.costBasisCents).toBe(50_000);
    expect(result.disposals[0]!.basisSource).toBe("provider");
  });

  test("a manual basis with no FX rate falls through to broker cost", () => {
    const result = report({
      positions: [
        {
          ...EUR_SNAPSHOT_POSITION,
          manualCostBasis: { amountCents: 50_000, currency: "CHF", locked: true },
          brokerCost: { status: "known", amount: 800, currency: "EUR" },
        },
      ],
      trades: [EUR_SNAPSHOT_SELL],
    });
    expect(result.disposals[0]!.costBasisCents).toBe(40_000);
  });

  test("a broker cost with no FX rate falls through to average price", () => {
    const result = report({
      positions: [
        {
          ...EUR_SNAPSHOT_POSITION,
          brokerCost: { status: "known", amount: 800, currency: "CHF" },
          averagePrice: 100,
        },
      ],
      trades: [EUR_SNAPSHOT_SELL],
    });
    expect(result.disposals[0]!.costBasisCents).toBe(50_000);
  });

  test("a null average price in a foreign currency is not a zero basis", () => {
    const result = report({
      positions: [{ ...EUR_SNAPSHOT_POSITION, currency: "USD", averagePrice: null }],
      trades: [EUR_SNAPSHOT_SELL],
    });
    expect(result.disposals[0]!.costBasisCents).toBeNull();
    expect(result.disposals[0]!.basisSource).toBeNull();
    expect(result.disposals[0]!.reason).toBe("no-history");
  });

  test("another owner, another symbol, the future, and an empty quantity are ignored", () => {
    const noisy = { amountCents: 9_000_000, currency: "EUR", locked: true };
    const result = report({
      positions: [
        { ...EUR_SNAPSHOT_POSITION, broker: "ibkr", manualCostBasis: noisy },
        { ...EUR_SNAPSHOT_POSITION, symbol: "MSFT", manualCostBasis: noisy },
        { ...EUR_SNAPSHOT_POSITION, asOf: "2026-05-01", manualCostBasis: noisy },
        { ...EUR_SNAPSHOT_POSITION, quantity: 0, manualCostBasis: noisy },
        { ...EUR_SNAPSHOT_POSITION, brokerCost: { status: "known", amount: 800, currency: "EUR" } },
        {
          ...EUR_SNAPSHOT_POSITION,
          asOf: "2026-03-01",
          brokerCost: { status: "known", amount: 200, currency: "EUR" },
        },
      ],
      trades: [EUR_SNAPSHOT_SELL],
    });
    expect(result.disposals[0]!.costBasisCents).toBe(40_000);
    expect(result.disposals[0]!.basisSource).toBe("provider");
    // The newest anchor (the future-dated one is ignored only for the sale)
    // still values the holding from the price bar.
    expect(result.holdings[0]!.marketValueCents).toBe(118_182);
  });

  test("the newest snapshot at or before the sale wins", () => {
    const result = report({
      positions: [
        {
          ...EUR_SNAPSHOT_POSITION,
          asOf: "2026-03-01",
          brokerCost: { status: "known", amount: 300, currency: "EUR" },
        },
        {
          ...EUR_SNAPSHOT_POSITION,
          asOf: "2026-03-15",
          brokerCost: { status: "known", amount: 900, currency: "EUR" },
        },
      ],
      trades: [EUR_SNAPSHOT_SELL],
    });
    expect(result.disposals[0]!.costBasisCents).toBe(45_000);
  });

  test("symbol matching ignores case", () => {
    const result = report({
      positions: [{ ...EUR_SNAPSHOT_POSITION, averagePrice: 100 }],
      trades: [{ ...EUR_SNAPSHOT_SELL, symbol: "aapl" }],
    });
    expect(result.disposals[0]!.costBasisCents).toBe(50_000);
    expect(result.disposals[0]!.basisSource).toBe("provider");
  });
});

describe("realised holdings", () => {
  test("a full buy and sell history yields a calculated basis", () => {
    const result = report({ positions: [blankPosition()], trades: [BUY, SELL] });
    expect(result.holdings[0]).toMatchObject({
      quantity: 5,
      basisSource: "calculated",
      costBasisCents: 45_500,
      marketValueCents: 59_091,
      unrealizedGainCents: 13_591,
      reason: null,
    });
  });

  test("a fully sold position is not a holding", () => {
    const result = report({ positions: [{ ...blankPosition(), quantity: 0 }], trades: [] });
    expect(result.holdings).toEqual([]);
  });

  test("a manual basis answers when the trade history is empty", () => {
    const result = report({
      positions: [
        {
          ...blankPosition(),
          manualCostBasis: { amountCents: 50_000, currency: "EUR", locked: true },
        },
      ],
      trades: [],
    });
    expect(result.holdings[0]!.basisSource).toBe("provider");
    expect(result.holdings[0]!.costBasisCents).toBe(50_000);
    expect(result.holdings[0]!.reason).toBeNull();
  });

  test("average price answers when manual and broker cost are absent", () => {
    const result = report({
      positions: [{ ...blankPosition(), averagePrice: 100.1 }],
      trades: [],
    });
    expect(result.holdings[0]!.basisSource).toBe("provider");
    expect(result.holdings[0]!.costBasisCents).toBe(50_050);
  });

  test("a broker-reported cost answers when the trade history is empty", () => {
    const result = report({
      positions: [
        {
          ...blankPosition({ quantity: 10 }),
          brokerCost: { status: "known", amount: 800, currency: "EUR" },
        },
      ],
      trades: [],
    });
    expect(result.holdings[0]!.basisSource).toBe("provider");
    expect(result.holdings[0]!.costBasisCents).toBe(80_000);
    expect(result.holdings[0]!.reason).toBeNull();
  });

  test("mixed snapshot anchors do not read a partial average price", () => {
    const result = report({
      positions: [
        {
          ...blankPosition({ quantity: 10 }),
          manualCostBasis: { amountCents: 50_000, currency: "EUR", locked: true },
        },
        {
          ...blankPosition({ quantity: 10 }),
          brokerCost: { status: "unknown", reason: "not-reported" },
          averagePrice: 100,
        },
      ],
      trades: [],
    });
    expect(result.holdings[0]!.basisSource).toBeNull();
    expect(result.holdings[0]!.costBasisCents).toBeNull();
  });

  test("a manual basis whose anchors do not all convert is unknown, not a partial sum", () => {
    /* One owner, two anchors (a pie plus a direct holding). The EUR leg needs
     * no rate; the USD leg's only observation is 15 days stale, so it cannot
     * be converted. Reporting the EUR leg alone would understate a basis the
     * report cannot actually know. */
    const positions = [
      {
        ...blankPosition({ asOf: "2026-05-05", quantity: 5 }),
        manualCostBasis: { amountCents: 10_000, currency: "EUR", locked: true },
      },
      {
        ...blankPosition({ asOf: "2026-05-05", quantity: 2, currency: "USD" }),
        manualCostBasis: { amountCents: 5_500, currency: "USD", locked: true },
      },
    ];
    const missing = report({ positions, trades: [] }).holdings[0]!;
    expect(missing.costBasisCents).toBeNull();
    expect(missing.basisSource).toBeNull();
    expect(missing.unrealizedGainCents).toBeNull();

    // Both legs convertible: the answer is the whole sum, not one anchor.
    const both = report({
      positions: [
        positions[0]!,
        {
          ...positions[1]!,
          manualCostBasis: { amountCents: 5_500, currency: "EUR", locked: true },
        },
      ],
      trades: [],
    });
    expect(both.holdings[0]!.costBasisCents).toBe(15_500);
  });

  test("a partial provider cost does not stand in for the whole holding", () => {
    const result = report({
      positions: [
        {
          ...blankPosition({ quantity: 10 }),
          brokerCost: { status: "known", amount: 800, currency: "EUR" },
        },
        {
          ...blankPosition({ quantity: 10 }),
          brokerCost: { status: "unknown", reason: "not-reported" },
          averagePrice: 100,
        },
      ],
      trades: [],
    });
    expect(result.holdings[0]!.basisSource).toBeNull();
    expect(result.holdings[0]!.costBasisCents).toBeNull();
  });

  test("a buy with no price is unknown rather than a zero basis", () => {
    const unpricedBuy: Trade = {
      ...BUY,
      id: "buy-unpriced",
      amount: null,
      price: null,
      quantity: 5,
      commission: 0,
    };
    const result = report({ positions: [blankPosition()], trades: [unpricedBuy] });
    expect(result.holdings[0]!.reason).toBe("transfer-in");
    expect(result.holdings[0]!.costBasisCents).toBeNull();
  });

  test("a buy with missing FX is unknown rather than a zero basis", () => {
    const chfBuy: Trade = {
      ...BUY,
      id: "buy-chf",
      currency: "CHF",
      amount: 180,
      price: 90,
      quantity: 2,
      commission: 0,
    };
    const result = report({ positions: [blankPosition({ quantity: 2 })], trades: [chfBuy] });
    expect(result.holdings[0]!.reason).toBe("transfer-in");
    expect(result.holdings[0]!.costBasisCents).toBeNull();
  });

  test("an unpriced holding keeps a known basis but no market value", () => {
    const result = report({ positions: [blankPosition()], trades: [BUY, SELL], priceBars: [] });
    expect(result.holdings[0]!.marketValueCents).toBeNull();
    expect(result.holdings[0]!.unrealizedGainCents).toBeNull();
    expect(result.holdings[0]!.costBasisCents).toBe(45_500);
  });

  test("a holding with no trades and no basis has no history", () => {
    const result = report({ positions: [blankPosition()], trades: [] });
    expect(result.holdings[0]!.reason).toBe("no-history");
    expect(result.holdings[0]!.basisSource).toBeNull();
    expect(result.holdings[0]!.costBasisCents).toBeNull();
  });

  test("an inbound other movement marks the holding as a transfer-in", () => {
    const result = report({ positions: [blankPosition()], trades: [otherMovement(5)] });
    expect(result.holdings[0]!.reason).toBe("transfer-in");
    expect(result.holdings[0]!.basisSource).toBeNull();
    expect(result.holdings[0]!.costBasisCents).toBeNull();
  });

  test("a buy with no commission marks the holding as a transfer-in", () => {
    const result = report({ positions: [blankPosition()], trades: [{ ...BUY, commission: null }] });
    expect(result.holdings[0]!.reason).toBe("transfer-in");
    expect(result.holdings[0]!.basisSource).toBeNull();
  });

  test("a trade quantity that disagrees with the position is a mismatch", () => {
    const result = report({ positions: [blankPosition()], trades: [BUY] });
    expect(result.holdings[0]!.reason).toBe("quantity-mismatch");
    expect(result.holdings[0]!.basisSource).toBeNull();
    expect(result.holdings[0]!.costBasisCents).toBeNull();
  });

  test("an outbound other movement can still reconcile the held quantity", () => {
    const result = report({ positions: [blankPosition()], trades: [BUY, otherMovement(-5)] });
    expect(result.holdings[0]!.basisSource).toBe("calculated");
    expect(result.holdings[0]!.costBasisCents).toBe(45_500);
    expect(result.holdings[0]!.reason).toBeNull();
  });
});

describe("income edge cases", () => {
  test("a deposit is not income", () => {
    const deposit: CashFlow = { ...INTEREST, id: "deposit-1", kind: "deposit" };
    const result = report({ dividends: [], cashFlows: [INTEREST, deposit] });
    expect(result.income.rows).toHaveLength(1);
    expect(result.income.rows[0]!.id).toBe("interest-1");
    expect(result.income.rows[0]!.reason).toBeNull();
  });

  test("a lone missing-FX dividend keeps the totals unknown", () => {
    const result = report({
      dividends: [{ ...DIVIDEND, currency: "CHF" }],
      cashFlows: [],
    });
    expect(result.income.groups).toEqual([
      {
        kind: "dividend",
        symbol: "AAPL",
        period: "2026-04",
        amountCents: null,
        rows: 1,
        unknownRows: 1,
      },
    ]);
    expect(result.income.byTreatment).toEqual([
      { treatment: "tax-exempt", amountCents: null, rows: 1, unknownRows: 1 },
    ]);
    expect(result.income.tieOut).toEqual({
      dividendTotalCents: null,
      interestTotalCents: null,
      totalCents: null,
      sourceTotalCents: 0,
      differenceCents: null,
      status: "missing-fx",
    });
  });

  test("missing-FX interest keeps the source total unknown", () => {
    const { account: _interestAccount, ...interestWithoutAccount } = INTEREST;
    const result = report({
      dividends: [],
      cashFlows: [
        { ...interestWithoutAccount, id: "interest-chf-null", currency: "CHF", amount: null },
        { ...interestWithoutAccount, id: "interest-chf", currency: "CHF", amount: 10 },
        // A USD rate exists, so a null amount is the only reason this row is
        // unknown. It must not be converted as zero.
        { ...interestWithoutAccount, id: "interest-usd-null", currency: "USD", amount: null },
      ],
      // Keyed by the empty account, so the fallback must really resolve to it.
      accountWrappers: [{ broker: "trading212", account: "", wrapper: "isa" as const }],
    });
    expect(result.income.rows.every((row) => row.account === "")).toBe(true);
    expect(result.income.rows.every((row) => row.wrapper === "isa")).toBe(true);
    expect(result.income.tieOut.sourceTotalCents).toBeNull();
    expect(result.income.tieOut.differenceCents).toBeNull();
    expect(result.income.tieOut.status).toBe("missing-fx");
  });

  test("the difference stays unknown when an interest row has no FX", () => {
    const unknownInterest: CashFlow = {
      ...INTEREST,
      id: "interest-chf",
      currency: "CHF",
      amount: 10,
    };
    const result = report({ dividends: [DIVIDEND], cashFlows: [unknownInterest] });
    expect(result.income.tieOut.totalCents).toBe(568);
    expect(result.income.tieOut.sourceTotalCents).toBeNull();
    expect(result.income.tieOut.differenceCents).toBeNull();
  });

  test("interest without an amount is missing FX with no symbol", () => {
    const result = report({
      dividends: [],
      cashFlows: [{ ...INTEREST, id: "interest-null", amount: null }],
    });
    expect(result.income.rows).toEqual([
      {
        id: "interest-null",
        kind: "interest",
        symbol: null,
        date: "2026-04-20",
        period: "2026-04",
        currency: "EUR",
        amountCents: null,
        reason: "missing-fx",
        broker: "trading212",
        account: "ISA",
        wrapper: "isa",
        treatment: "tax-exempt",
        source: "cash-flow",
      },
    ]);
    expect(result.income.tieOut.status).toBe("missing-fx");
  });

  test("dividends in one month increment a single group", () => {
    const second: Dividend = { ...DIVIDEND, id: "div-2", date: "2026-04-20", amount: 3.3 };
    const unknown: Dividend = { ...DIVIDEND, id: "div-chf", currency: "CHF", amount: 10 };
    const result = report({ dividends: [DIVIDEND, second, unknown], cashFlows: [] });
    expect(result.income.groups).toEqual([
      {
        kind: "dividend",
        symbol: "AAPL",
        period: "2026-04",
        amountCents: 868,
        rows: 3,
        unknownRows: 1,
      },
    ]);
  });

  test("income groups sort by period, kind, then symbol", () => {
    const msftApril: Dividend = { ...DIVIDEND, id: "div-msft-apr", symbol: "MSFT", amount: 11 };
    const msftMay: Dividend = {
      ...DIVIDEND,
      id: "div-msft-may",
      symbol: "MSFT",
      amount: 11,
      date: "2026-05-15",
    };
    const result = report({ dividends: [msftMay, msftApril, DIVIDEND] });
    expect(result.income.groups.map((group) => [group.period, group.kind, group.symbol])).toEqual([
      ["2026-04", "dividend", "AAPL"],
      ["2026-04", "dividend", "MSFT"],
      ["2026-04", "interest", null],
      ["2026-05", "dividend", "MSFT"],
    ]);
  });

  test("income groups by treatment and omits empty treatments", () => {
    const ibkrDividend: Dividend = {
      ...DIVIDEND,
      id: "div-ibkr",
      broker: "ibkr",
      account: "Main",
      amount: 11,
    };
    const unknownDividend: Dividend = {
      id: "div-nowrap",
      entity: "personal",
      broker: "mystery",
      date: "2026-04-15",
      symbol: "TSLA",
      amount: 5.5,
      currency: "USD",
    };
    const result = report({
      dividends: [DIVIDEND, ibkrDividend, unknownDividend],
      cashFlows: [],
      accountWrappers: [
        ...WRAPPERS,
        { broker: "ibkr", account: "Main", wrapper: "brokerage" as const },
      ],
    });
    expect(result.income.byTreatment).toEqual([
      { treatment: "taxable", amountCents: 1_000, rows: 1, unknownRows: 0 },
      { treatment: "tax-exempt", amountCents: 568, rows: 1, unknownRows: 0 },
      { treatment: "unknown", amountCents: 500, rows: 1, unknownRows: 0 },
    ]);
  });

  test("the optional snapshot sections can be omitted", () => {
    const result = buildRealizedReport({
      positions: [AAPL_POSITION],
      trades: [BUY, SELL],
      dividends: [DIVIDEND],
      presentationCurrency: EUR,
      fxRates: FX_RATES,
      today: "2026-06-01",
    });
    expect(result.income.tieOut.sourceTotalCents).toBe(0);
    expect(result.income.tieOut.status).toBe("tied");
    expect(result.problems).toEqual([]);
    expect(result.holdings[0]!.marketValueCents).toBeNull();
    // Only the account the rows actually name: an omitted input must not
    // invent an extra account.
    expect(result.accounts).toHaveLength(1);
  });

  test("an absent account is normalized to the empty string", () => {
    const { account: _positionAccount, ...positionWithoutAccount } = AAPL_POSITION;
    const { account: _buyAccount, ...buyWithoutAccount } = BUY;
    const { account: _sellAccount, ...sellWithoutAccount } = SELL;
    const { account: _dividendAccount, ...dividendWithoutAccount } = DIVIDEND;
    const { account: _interestAccount, ...interestWithoutAccount } = INTEREST;
    const result = report({
      positions: [positionWithoutAccount],
      trades: [buyWithoutAccount, sellWithoutAccount],
      dividends: [dividendWithoutAccount],
      cashFlows: [interestWithoutAccount],
      accountWrappers: [],
    });
    expect(result.disposals[0]!.account).toBe("");
    expect(result.holdings[0]!.account).toBe("");
    expect(result.income.rows.every((row) => row.account === "")).toBe(true);
    expect(result.accounts).toEqual([
      {
        broker: "trading212",
        account: "",
        wrapper: "unknown",
        treatment: "unknown",
        realizedGainCents: 8_955,
        unrealizedGainCents: 13_591,
        incomeCents: 818,
        disposals: 1,
        unknownDisposals: 0,
        holdings: 1,
        unknownHoldings: 0,
      },
    ]);
  });

  test("an absent broker on a position or trade is normalized to the empty string", () => {
    const { broker: _positionBroker, ...positionWithoutBroker } = AAPL_POSITION;
    const { broker: _buyBroker, ...buyWithoutBroker } = BUY;
    const { broker: _sellBroker, ...sellWithoutBroker } = SELL;
    const result = report({
      positions: [positionWithoutBroker],
      trades: [buyWithoutBroker, sellWithoutBroker],
      dividends: [DIVIDEND],
      cashFlows: [INTEREST],
      accountWrappers: [],
    });
    expect(result.disposals[0]!.broker).toBe("");
    expect(result.holdings[0]!.broker).toBe("");
    expect(result.accounts).toEqual([
      {
        broker: "",
        account: "ISA",
        wrapper: "unknown",
        treatment: "unknown",
        realizedGainCents: 8_955,
        unrealizedGainCents: 13_591,
        incomeCents: null,
        disposals: 1,
        unknownDisposals: 0,
        holdings: 1,
        unknownHoldings: 0,
      },
      {
        broker: "trading212",
        account: "ISA",
        wrapper: "unknown",
        treatment: "unknown",
        realizedGainCents: null,
        unrealizedGainCents: null,
        incomeCents: 818,
        disposals: 0,
        unknownDisposals: 0,
        holdings: 0,
        unknownHoldings: 0,
      },
    ]);
  });
});

describe("accounts, treatment totals, and problems", () => {
  const GIA_DIVIDEND: Dividend = {
    ...DIVIDEND,
    id: "div-gia",
    account: "GIA",
    amount: 11,
  };
  const CASH_INTEREST: CashFlow = {
    ...INTEREST,
    id: "interest-ibkr",
    broker: "ibkr",
    account: "Cash",
  };
  const MSFT_SELL: Trade = {
    ...SELL,
    id: "sell-msft",
    broker: "ibkr",
    account: "Main",
    symbol: "MSFT",
  };
  const NVDA_POSITION = blankPosition({
    broker: "ibkr",
    account: "Main",
    symbol: "NVDA",
    quantity: 2,
    currency: "USD",
  });
  const NVDA_BAR: PriceBar = { symbol: "NVDA", date: "2026-06-01", close: 50, currency: "USD" };
  const MULTI_WRAPPERS = [
    ...WRAPPERS,
    { broker: "ibkr", account: "Main", wrapper: "brokerage" as const },
    { broker: "trading212", account: "GIA", wrapper: "brokerage" as const },
  ];

  function multiAccountReport() {
    return report({
      positions: [AAPL_POSITION, NVDA_POSITION],
      trades: [BUY, SELL, MSFT_SELL],
      dividends: [GIA_DIVIDEND],
      cashFlows: [CASH_INTEREST],
      priceBars: [...PRICE_BARS, NVDA_BAR],
      accountWrappers: MULTI_WRAPPERS,
    });
  }

  test("accounts sort by broker then account with their own totals", () => {
    const result = multiAccountReport();
    expect(result.accounts).toEqual([
      {
        broker: "ibkr",
        account: "Cash",
        wrapper: "unknown",
        treatment: "unknown",
        realizedGainCents: null,
        unrealizedGainCents: null,
        incomeCents: 250,
        disposals: 0,
        unknownDisposals: 0,
        holdings: 0,
        unknownHoldings: 0,
      },
      {
        broker: "ibkr",
        account: "Main",
        wrapper: "brokerage",
        treatment: "taxable",
        realizedGainCents: null,
        unrealizedGainCents: null,
        incomeCents: null,
        disposals: 1,
        unknownDisposals: 1,
        holdings: 1,
        unknownHoldings: 1,
      },
      {
        broker: "trading212",
        account: "GIA",
        wrapper: "brokerage",
        treatment: "taxable",
        realizedGainCents: null,
        unrealizedGainCents: null,
        incomeCents: 1_000,
        disposals: 0,
        unknownDisposals: 0,
        holdings: 0,
        unknownHoldings: 0,
      },
      {
        broker: "trading212",
        account: "ISA",
        wrapper: "isa",
        treatment: "tax-exempt",
        realizedGainCents: 8_955,
        unrealizedGainCents: 13_591,
        incomeCents: null,
        disposals: 1,
        unknownDisposals: 0,
        holdings: 1,
        unknownHoldings: 0,
      },
    ]);
    expect(result.problems).toEqual([]);
  });

  test("treatment totals keep a treatment that only has income", () => {
    const result = multiAccountReport();
    expect(result.byTreatment).toEqual([
      {
        treatment: "taxable",
        realizedGainCents: null,
        unrealizedGainCents: null,
        incomeCents: 1_000,
        disposals: 1,
        unknownDisposals: 1,
        holdings: 1,
        unknownHoldings: 1,
      },
      {
        treatment: "tax-exempt",
        realizedGainCents: 8_955,
        unrealizedGainCents: 13_591,
        incomeCents: null,
        disposals: 1,
        unknownDisposals: 0,
        holdings: 1,
        unknownHoldings: 0,
      },
      {
        treatment: "unknown",
        realizedGainCents: null,
        unrealizedGainCents: null,
        incomeCents: 250,
        disposals: 0,
        unknownDisposals: 0,
        holdings: 0,
        unknownHoldings: 0,
      },
    ]);
    expect(result.byTreatment.map((group) => group.treatment)).not.toContain("tax-deferred");
  });

  test("a treatment that only has a holding is kept", () => {
    const result = report({
      positions: [blankPosition()],
      trades: [],
      dividends: [],
      cashFlows: [],
    });
    expect(result.byTreatment).toEqual([
      {
        treatment: "tax-exempt",
        realizedGainCents: null,
        unrealizedGainCents: null,
        incomeCents: null,
        disposals: 0,
        unknownDisposals: 0,
        holdings: 1,
        unknownHoldings: 1,
      },
    ]);
  });

  test("an account seen only in positions or only in trades is listed", () => {
    const posOnly = blankPosition({
      broker: "pos-broker",
      account: "PosOnly",
      symbol: "ZZZ",
      quantity: 1,
    });
    const tradeOnly: Trade = {
      ...SELL,
      id: "sell-tradeonly",
      broker: "trade-broker",
      account: "TradeOnly",
      symbol: "YYY",
    };
    const result = report({
      positions: [posOnly],
      trades: [tradeOnly],
      dividends: [],
      cashFlows: [],
      accountWrappers: [],
      priceBars: [],
    });
    expect(result.accounts.map((row) => [row.broker, row.account])).toEqual([
      ["pos-broker", "PosOnly"],
      ["trade-broker", "TradeOnly"],
    ]);
  });

  test("the same account label at two brokers stays separate", () => {
    const mainPosition: Position = { ...AAPL_POSITION, account: "Main" };
    const mainBuy: Trade = { ...BUY, account: "Main" };
    const mainSell: Trade = { ...SELL, account: "Main" };
    const mainDividend: Dividend = { ...DIVIDEND, account: "Main" };
    const ibkrDividend: Dividend = {
      ...DIVIDEND,
      id: "div-ibkr",
      broker: "ibkr",
      account: "Main",
      amount: 11,
    };
    const result = report({
      positions: [mainPosition],
      trades: [mainBuy, mainSell],
      dividends: [mainDividend, ibkrDividend],
      cashFlows: [],
      accountWrappers: [
        { broker: "trading212", account: "Main", wrapper: "isa" as const },
        { broker: "ibkr", account: "Main", wrapper: "brokerage" as const },
      ],
    });
    expect(result.accounts).toEqual([
      {
        broker: "ibkr",
        account: "Main",
        wrapper: "brokerage",
        treatment: "taxable",
        realizedGainCents: null,
        unrealizedGainCents: null,
        incomeCents: 1_000,
        disposals: 0,
        unknownDisposals: 0,
        holdings: 0,
        unknownHoldings: 0,
      },
      {
        broker: "trading212",
        account: "Main",
        wrapper: "isa",
        treatment: "tax-exempt",
        realizedGainCents: 8_955,
        unrealizedGainCents: 13_591,
        incomeCents: 568,
        disposals: 1,
        unknownDisposals: 0,
        holdings: 1,
        unknownHoldings: 0,
      },
    ]);
  });

  test("a clean report has no problems", () => {
    expect(report().problems).toEqual([]);
  });

  test("one unreconciled disposal reads as singular", () => {
    const result = report({
      trades: [BUY, { ...SELL, settlement: { currency: "USD", amount: 580 } }],
    });
    expect(result.problems).toEqual([
      "1 disposal does not reconcile to broker-reported cash minus fees.",
    ]);
  });

  test("two unreconciled disposals read as plural", () => {
    const msftBuy: Trade = { ...BUY, id: "buy-msft", symbol: "MSFT" };
    const msftSell: Trade = {
      ...SELL,
      id: "sell-msft",
      symbol: "MSFT",
      settlement: { currency: "USD", amount: 580 },
    };
    const result = report({
      trades: [BUY, { ...SELL, settlement: { currency: "USD", amount: 580 } }, msftBuy, msftSell],
    });
    expect(result.problems).toEqual([
      "2 disposals do not reconcile to broker-reported cash minus fees.",
    ]);
  });

  test("missing FX disposals read as singular or plural", () => {
    const one = report({ positions: [], trades: [chfSell("chf-1", "NESN")] });
    expect(one.problems).toEqual([
      "1 disposal has no exact-date FX rate, so the gain stays unknown.",
    ]);
    const two = report({
      positions: [],
      trades: [chfSell("chf-1", "NESN"), chfSell("chf-2", "ROG")],
    });
    expect(two.problems).toEqual([
      "2 disposals have no exact-date FX rate, so the gain stays unknown.",
    ]);
  });

  test("missing FX income adds the income problem", () => {
    const chfDividend: Dividend = { ...DIVIDEND, id: "div-chf", currency: "CHF" };
    const result = report({ dividends: [DIVIDEND, chfDividend] });
    expect(result.problems).toEqual([
      "Some income rows have no exact-date FX rate, so the income total stays unknown.",
    ]);
  });
});
