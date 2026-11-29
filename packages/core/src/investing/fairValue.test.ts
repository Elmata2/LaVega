import { Schema } from "effect";
import { expect, test } from "vitest";
import {
  computeFairValueSummary,
  FairValueSummarySchema,
  renderFairValueBrief,
  type AnalystConsensusValuation,
  type DcfValuation,
  type PeerMultiplesValuation,
} from "./fairValue.js";
import {
  renderFundamentalsBrief,
  type CompanyFundamentals,
  type FundamentalsPeriod,
  type FundamentalsSnapshot,
} from "./fundamentals.js";

const emptySnapshot: FundamentalsSnapshot = {
  price: null,
  marketCap: null,
  enterpriseValue: null,
  trailingPe: null,
  forwardPe: null,
  priceToBook: null,
  pegRatio: null,
  enterpriseToEbitda: null,
  dividendYield: null,
  payoutRatio: null,
  beta: null,
  grossMargin: null,
  operatingMargin: null,
  profitMargin: null,
  returnOnEquity: null,
  returnOnAssets: null,
  revenueGrowth: null,
  earningsGrowth: null,
  debtToEquityPercent: null,
  currentRatio: null,
  totalCash: null,
  totalDebt: null,
  freeCashFlow: null,
  operatingCashFlow: null,
  targetMeanPrice: null,
  analystCount: null,
};

function makePeriod(overrides: Partial<FundamentalsPeriod> = {}): FundamentalsPeriod {
  return {
    endDate: "2025-12-31",
    revenue: null,
    grossProfit: null,
    operatingIncome: null,
    netIncome: null,
    dilutedEps: null,
    operatingCashFlow: null,
    capitalExpenditure: null,
    freeCashFlow: null,
    stockholdersEquity: null,
    totalDebt: null,
    currentAssets: null,
    currentLiabilities: null,
    dilutedShares: null,
    ...overrides,
  };
}

function makeCompany(
  overrides: {
    symbol?: string;
    currency?: string | null;
    priceCurrency?: string | null;
    snapshot?: Partial<FundamentalsSnapshot>;
    annual?: FundamentalsPeriod[];
  } = {},
): CompanyFundamentals {
  return {
    symbol: overrides.symbol ?? "TEST",
    providerSymbol: "TEST",
    name: "Test Co",
    currency: overrides.currency === undefined ? "USD" : overrides.currency,
    priceCurrency: overrides.priceCurrency === undefined ? "USD" : overrides.priceCurrency,
    sector: "Technology",
    industry: "Software",
    fetchedAt: "2026-11-29T00:00:00.000Z",
    snapshot: { ...emptySnapshot, ...overrides.snapshot },
    annual: overrides.annual ?? [],
    quarterly: [],
    estimates: [],
  };
}

/** A company with every DCF input present, priced at 150. */
function dcfCompany(): CompanyFundamentals {
  return makeCompany({
    snapshot: {
      price: 150,
      marketCap: 1500,
      totalCash: 500,
      totalDebt: 200,
      freeCashFlow: 100,
    },
    annual: [makePeriod({ revenue: 1000, freeCashFlow: 100, dilutedShares: 10 })],
  });
}

const dcfOptions = {
  dcf: { years: 2, growthRate: 0.1, wacc: 0.1, terminalGrowthRate: 0.02 },
};

function available<T extends { status: "available" | "unavailable" }>(
  value: T,
): Extract<T, { status: "available" }> {
  if (value.status !== "available")
    throw new Error(`Expected method to be available, got: ${JSON.stringify(value)}`);
  return value as Extract<T, { status: "available" }>;
}

function unavailable<T extends { status: "available" | "unavailable" }>(
  value: T,
): Extract<T, { status: "unavailable" }> {
  if (value.status !== "unavailable")
    throw new Error(`Expected method to be unavailable, got: ${JSON.stringify(value)}`);
  return value as Extract<T, { status: "unavailable" }>;
}

// Hand calculation, base FCF 100, growth 10%, WACC 10%, terminal growth 2%, 2 years:
//   PV year 1 = 110 / 1.1        = 100
//   PV year 2 = 121 / 1.21       = 100
//   PV cash flows                = 200
//   terminal FCF = 100 * 1.21 * 1.02 = 123.42
//   terminal value = 123.42 / 0.08   = 1542.75
//   PV terminal    = 1542.75 / 1.21  = 1275
//   enterprise value = 1475, net cash 500 - 200 = 300, equity = 1775
//   intrinsic = 1775 / 10 shares = 177.5, margin of safety = (177.5 - 150) / 177.5
test("DCF matches the hand-calculated oracle", () => {
  const summary = computeFairValueSummary(dcfCompany(), dcfOptions);
  const dcf = available(summary.dcf) as Extract<DcfValuation, { status: "available" }>;
  expect(dcf.enterpriseValue).toBeCloseTo(1475, 2);
  expect(dcf.equityValue).toBeCloseTo(1775, 2);
  expect(dcf.intrinsicValuePerShare).toBeCloseTo(177.5, 2);
  expect(dcf.marginOfSafety).toBeCloseTo(0.1549, 2);
  expect(dcf.currency).toBe("USD");
  expect(dcf.assumptions).toEqual({
    years: 2,
    baseFcf: 100,
    growthRate: 0.1,
    wacc: 0.1,
    terminalGrowthRate: 0.02,
    netCash: 300,
    dilutedShares: 10,
    fcfGrowthSource: "default_conservative",
  });
});

test("DCF is unavailable when free cash flow is null, zero or negative", () => {
  for (const freeCashFlow of [null, 0, -25]) {
    const dcf = unavailable(
      computeFairValueSummary(
        makeCompany({
          snapshot: { price: 150, freeCashFlow },
          annual: [makePeriod({ freeCashFlow, dilutedShares: 10 })],
        }),
        dcfOptions,
      ).dcf,
    );
    expect(dcf.reason).toBe("Free cash flow is unavailable or non-positive");
  }
});

test("DCF is unavailable when diluted shares and market cap are both missing", () => {
  const dcf = unavailable(
    computeFairValueSummary(
      makeCompany({ snapshot: { price: 100, freeCashFlow: 100 } }),
      dcfOptions,
    ).dcf,
  );
  expect(dcf.reason).toBe("Diluted share count is unavailable");
});

test("DCF derives diluted shares from market cap and price", () => {
  const dcf = available(
    computeFairValueSummary(
      makeCompany({
        snapshot: { price: 100, marketCap: 2000, freeCashFlow: 100 },
      }),
      dcfOptions,
    ).dcf,
  );
  expect(dcf.assumptions.dilutedShares).toBe(20);
});

test("DCF is unavailable when statement and price currencies disagree", () => {
  const company = makeCompany({
    currency: "EUR",
    priceCurrency: "USD",
    snapshot: { price: 150, freeCashFlow: 100 },
    annual: [makePeriod({ freeCashFlow: 100, dilutedShares: 10 })],
  });
  const dcf = unavailable(computeFairValueSummary(company, dcfOptions).dcf);
  expect(dcf.reason).toBe("Statement currency (EUR) differs from price currency (USD)");
});

test("DCF is unavailable when the statement or price currency is missing", () => {
  const company = makeCompany({
    currency: null,
    snapshot: { price: 150, freeCashFlow: 100 },
    annual: [makePeriod({ freeCashFlow: 100, dilutedShares: 10 })],
  });
  expect(unavailable(computeFairValueSummary(company, dcfOptions).dcf).reason).toBe(
    "Statement or price currency is unavailable",
  );
});

test("DCF is unavailable when WACC does not exceed terminal growth", () => {
  const dcf = unavailable(
    computeFairValueSummary(dcfCompany(), {
      dcf: { wacc: 0.02, terminalGrowthRate: 0.025 },
    }).dcf,
  );
  expect(dcf.reason).toBe("Discount rate must exceed terminal growth rate");
});

test("DCF derives and clamps growth from revenue CAGR and WACC from beta", () => {
  const company = makeCompany({
    snapshot: { price: 100, freeCashFlow: 100, beta: 3 },
    annual: [
      makePeriod({ endDate: "2025-12-31", revenue: 12100, freeCashFlow: 100, dilutedShares: 10 }),
      makePeriod({ endDate: "2024-12-31", revenue: 10000 }),
    ],
  });
  const dcf = available(computeFairValueSummary(company).dcf);
  expect(dcf.assumptions.growthRate).toBeCloseTo(0.2, 10);
  expect(dcf.assumptions.fcfGrowthSource).toBe("revenue_cagr");
  expect(dcf.assumptions.wacc).toBeCloseTo(0.165, 10);
  expect(dcf.assumptions.terminalGrowthRate).toBe(0.025);
  expect(dcf.assumptions.years).toBe(5);
});

test("DCF falls back to reported revenue growth before the conservative default", () => {
  const company = makeCompany({
    snapshot: { price: 100, freeCashFlow: 100, revenueGrowth: 0.08 },
    annual: [makePeriod({ freeCashFlow: 100, dilutedShares: 10 })],
  });
  const dcf = available(computeFairValueSummary(company).dcf);
  expect(dcf.assumptions.growthRate).toBe(0.08);
  expect(dcf.assumptions.fcfGrowthSource).toBe("revenue_growth");
});

test("peer multiples without peers stay unavailable but keep the company multiples", () => {
  const company = makeCompany({
    snapshot: {
      price: 100,
      marketCap: 2000,
      forwardPe: 20,
      enterpriseToEbitda: 10,
      freeCashFlow: 100,
    },
    annual: [makePeriod({ freeCashFlow: 100, dilutedShares: 10 })],
  });
  const peerMultiples = unavailable(computeFairValueSummary(company).peerMultiples);
  expect(peerMultiples.reason).toBe("No peer median multiples supplied");
  expect(peerMultiples.comparisons).toHaveLength(3);
  expect(peerMultiples.comparisons[0]).toEqual({
    label: "Forward P/E",
    companyValue: 20,
    peerMedian: null,
    impliedPrice: null,
    unit: "multiple",
  });
  expect(peerMultiples.comparisons[1]).toEqual({
    label: "EV/EBITDA",
    companyValue: 10,
    peerMedian: null,
    impliedPrice: null,
    unit: "multiple",
  });
  expect(peerMultiples.comparisons[2]).toEqual({
    label: "FCF Yield",
    companyValue: 0.05,
    peerMedian: null,
    impliedPrice: null,
    unit: "percent",
  });
});

test("peer multiples average the implied prices of the matching rows", () => {
  const company = makeCompany({
    snapshot: {
      price: 100,
      marketCap: 2000,
      forwardPe: 20,
      enterpriseToEbitda: 10,
      freeCashFlow: 100,
    },
    annual: [makePeriod({ freeCashFlow: 100, dilutedShares: 10 })],
  });
  const peerMultiples = available(
    computeFairValueSummary(company, {
      peers: {
        source: "sector median",
        medianForwardPe: 30,
        medianEvToEbitda: 12,
        medianFcfYield: 0.04,
      },
    }).peerMultiples,
  ) as Extract<PeerMultiplesValuation, { status: "available" }>;
  expect(peerMultiples.comparisons.map((comparison) => comparison.impliedPrice)).toEqual([
    150, 120, 125,
  ]);
  // (150 + 120 + 125) / 3 = 395 / 3
  expect(peerMultiples.impliedPrice).toBeCloseTo(395 / 3, 6);
  expect(peerMultiples.upside).toBeCloseTo(0.3167, 4);
  expect(peerMultiples.currency).toBe("USD");
  expect(peerMultiples.peerSource).toBe("sector median");
});

test("peer multiples are unavailable when no peer median matches a company multiple", () => {
  const company = makeCompany({
    snapshot: { price: 100, marketCap: 2000, freeCashFlow: 100 },
  });
  const peerMultiples = unavailable(
    computeFairValueSummary(company, { peers: { source: "sector median" } }).peerMultiples,
  );
  expect(peerMultiples.reason).toBe("Insufficient matching company and peer multiples");
  expect(peerMultiples.comparisons).toHaveLength(3);
});

test("analyst consensus carries the low, mean and high targets", () => {
  const company = makeCompany({
    snapshot: {
      price: 100,
      targetMeanPrice: 150,
      targetLowPrice: 120,
      targetHighPrice: 180,
      analystCount: 12,
    },
  });
  const analystConsensus = available(computeFairValueSummary(company).analystConsensus) as Extract<
    AnalystConsensusValuation,
    { status: "available" }
  >;
  expect(analystConsensus).toEqual({
    status: "available",
    targetMean: 150,
    targetLow: 120,
    targetHigh: 180,
    analystCount: 12,
    upside: 0.5,
    currency: "USD",
  });
});

test("analyst consensus is unavailable without a positive mean target", () => {
  for (const targetMeanPrice of [null, 0, -5]) {
    const company = makeCompany({ snapshot: { price: 100, targetMeanPrice } });
    expect(unavailable(computeFairValueSummary(company).analystConsensus).reason).toBe(
      "Analyst price target is unavailable",
    );
  }
});

test("the summary round-trips through the Effect schema", () => {
  const company = makeCompany({
    snapshot: {
      price: 150,
      marketCap: 1500,
      totalCash: 500,
      totalDebt: 200,
      freeCashFlow: 100,
      forwardPe: 20,
      enterpriseToEbitda: 10,
      targetMeanPrice: 160,
      targetLowPrice: 130,
      targetHighPrice: 190,
      analystCount: 8,
    },
    annual: [makePeriod({ revenue: 1000, freeCashFlow: 100, dilutedShares: 10 })],
  });
  const summary = computeFairValueSummary(company, {
    ...dcfOptions,
    peers: {
      source: "sector median",
      medianForwardPe: 22,
      medianEvToEbitda: 11,
      medianFcfYield: 0.05,
    },
  });
  const decoded = Schema.decodeUnknownSync(FairValueSummarySchema)(summary);
  expect(decoded).toEqual(summary);
});

test("the fair-value brief states every method and its numbers", () => {
  const company = makeCompany({
    snapshot: {
      price: 150,
      marketCap: 1500,
      totalCash: 500,
      totalDebt: 200,
      freeCashFlow: 100,
      forwardPe: 20,
      enterpriseToEbitda: 10,
      targetMeanPrice: 160,
      targetLowPrice: 130,
      targetHighPrice: 190,
      analystCount: 8,
    },
    annual: [makePeriod({ revenue: 1000, freeCashFlow: 100, dilutedShares: 10 })],
  });
  const brief = renderFairValueBrief(computeFairValueSummary(company, dcfOptions));
  expect(brief.split("\n")).toHaveLength(4);
  expect(brief).toContain("Fair value TEST: price 150.00 USD");
  expect(brief).toContain("DCF: intrinsic 177.50 USD/share");
  expect(brief).toContain("Peer multiples: unavailable - No peer median multiples supplied");
  expect(brief).toContain("Analyst consensus (8 analysts): mean 160.00 USD");
});

test("the fair-value brief names the reasons a method is unavailable", () => {
  const brief = renderFairValueBrief(
    computeFairValueSummary(makeCompany({ currency: "EUR", priceCurrency: "USD" })),
  );
  expect(brief).toContain(
    "DCF: unavailable - Statement currency (EUR) differs from price currency (USD)",
  );
  expect(brief).toContain("Peer multiples: unavailable - No peer median multiples supplied");
  expect(brief).toContain("Analyst consensus: unavailable - Analyst price target is unavailable");
});

test("renderFundamentalsBrief appends the deterministic fair-value section", () => {
  const company = makeCompany({
    snapshot: {
      price: 150,
      marketCap: 1500,
      totalCash: 500,
      totalDebt: 200,
      freeCashFlow: 100,
      forwardPe: 20,
      targetMeanPrice: 150,
      analystCount: 12,
    },
    annual: [makePeriod({ revenue: 1000, freeCashFlow: 100, dilutedShares: 10 })],
  });
  const brief = renderFundamentalsBrief(company);
  expect(brief).toContain("Fair value TEST: price 150.00 USD");
  expect(brief.indexOf("Fair value TEST")).toBeGreaterThan(brief.indexOf("Annual, newest first"));
  expect(brief.trimEnd().split("\n").at(-1)).toContain("Analyst consensus (12 analysts)");
});
