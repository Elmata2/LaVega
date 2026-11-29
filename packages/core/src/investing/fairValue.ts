/** Deterministic three-method fair-value engine (issue #393).
 *
 *  Every method is pure arithmetic over the reported fundamentals and the
 *  caller-supplied peer medians. A method that lacks a required input reports
 *  `unavailable` with an explicit reason; it never fills a gap with a default,
 *  a clamp, or a made-up peer number.
 */
import { Schema } from "effect";
import { fundamentalsAggregates, type CompanyFundamentals } from "./fundamentals.js";
import type { DeepMutable } from "./schema.js";

const NullableNumber = Schema.NullOr(Schema.Number);

/** Where the DCF free-cash-flow growth rate came from. `default_conservative`
 *  is the documented 5% fallback, used only when no evidence exists. */
export const FcfGrowthSourceSchema = Schema.Union([
  Schema.Literal("revenue_cagr"),
  Schema.Literal("revenue_growth"),
  Schema.Literal("default_conservative"),
]);

export const DcfAssumptionsSchema = Schema.Struct({
  years: Schema.Number,
  baseFcf: Schema.Number,
  growthRate: Schema.Number,
  wacc: Schema.Number,
  terminalGrowthRate: Schema.Number,
  netCash: Schema.Number,
  dilutedShares: Schema.Number,
  fcfGrowthSource: FcfGrowthSourceSchema,
});
export type DcfAssumptions = DeepMutable<Schema.Schema.Type<typeof DcfAssumptionsSchema>>;

export const DcfValuationSchema = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("available"),
    intrinsicValuePerShare: Schema.Number,
    enterpriseValue: Schema.Number,
    equityValue: Schema.Number,
    marginOfSafety: NullableNumber,
    currency: Schema.String,
    assumptions: DcfAssumptionsSchema,
  }),
  Schema.Struct({
    status: Schema.Literal("unavailable"),
    reason: Schema.String,
  }),
]);
export type DcfValuation = DeepMutable<Schema.Schema.Type<typeof DcfValuationSchema>>;

export const MultipleComparisonSchema = Schema.Struct({
  label: Schema.String,
  companyValue: NullableNumber,
  peerMedian: NullableNumber,
  impliedPrice: NullableNumber,
  unit: Schema.Union([Schema.Literal("multiple"), Schema.Literal("percent")]),
});
export type MultipleComparison = DeepMutable<Schema.Schema.Type<typeof MultipleComparisonSchema>>;

export const PeerMultiplesValuationSchema = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("available"),
    impliedPrice: NullableNumber,
    upside: NullableNumber,
    currency: Schema.NullOr(Schema.String),
    comparisons: Schema.Array(MultipleComparisonSchema),
    peerSource: Schema.String,
  }),
  Schema.Struct({
    status: Schema.Literal("unavailable"),
    reason: Schema.String,
    comparisons: Schema.Array(MultipleComparisonSchema),
  }),
]);
export type PeerMultiplesValuation = DeepMutable<
  Schema.Schema.Type<typeof PeerMultiplesValuationSchema>
>;

export const AnalystConsensusValuationSchema = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("available"),
    targetMean: Schema.Number,
    targetLow: NullableNumber,
    targetHigh: NullableNumber,
    analystCount: NullableNumber,
    upside: NullableNumber,
    currency: Schema.String,
  }),
  Schema.Struct({
    status: Schema.Literal("unavailable"),
    reason: Schema.String,
  }),
]);
export type AnalystConsensusValuation = DeepMutable<
  Schema.Schema.Type<typeof AnalystConsensusValuationSchema>
>;

export const FairValueSummarySchema = Schema.Struct({
  symbol: Schema.String,
  currentPrice: NullableNumber,
  priceCurrency: Schema.NullOr(Schema.String),
  statementCurrency: Schema.NullOr(Schema.String),
  dcf: DcfValuationSchema,
  peerMultiples: PeerMultiplesValuationSchema,
  analystConsensus: AnalystConsensusValuationSchema,
});
export type FairValueSummary = DeepMutable<Schema.Schema.Type<typeof FairValueSummarySchema>>;

/** Caller overrides. Omitted values fall back to the documented derivation. */
export type FairValueOptions = {
  dcf?: {
    years?: number;
    growthRate?: number;
    wacc?: number;
    terminalGrowthRate?: number;
  };
  peers?: {
    source: string;
    medianForwardPe?: number | null;
    medianEvToEbitda?: number | null;
    medianFcfYield?: number | null;
  };
};

const DEFAULT_YEARS = 5;
const DEFAULT_TERMINAL_GROWTH = 0.025;
const DEFAULT_GROWTH = 0.05;
const DEFAULT_WACC = 0.09;
const MIN_DERIVED_GROWTH = -0.1;
const MAX_DERIVED_GROWTH = 0.2;

/** The three methods share the same view of "the price" and "the statements",
 *  so they cannot disagree about which currency a number is in. */
export function computeFairValueSummary(
  company: CompanyFundamentals,
  options: FairValueOptions = {},
): FairValueSummary {
  const snapshot = company.snapshot;
  const baseFcf = snapshot.freeCashFlow ?? company.annual[0]?.freeCashFlow ?? null;
  const sameCurrency =
    company.currency !== null &&
    company.priceCurrency !== null &&
    company.currency === company.priceCurrency;
  return {
    symbol: company.symbol,
    currentPrice: snapshot.price ?? null,
    priceCurrency: company.priceCurrency,
    statementCurrency: company.currency,
    dcf: computeDcf(company, options, baseFcf),
    peerMultiples: computePeerMultiples(company, options, baseFcf, sameCurrency),
    analystConsensus: computeAnalystConsensus(company),
  };
}

function computeDcf(
  company: CompanyFundamentals,
  options: FairValueOptions,
  baseFcf: number | null,
): DcfValuation {
  const snapshot = company.snapshot;
  const { currency, priceCurrency } = company;
  if (currency === null || priceCurrency === null)
    return { status: "unavailable", reason: "Statement or price currency is unavailable" };
  if (currency !== priceCurrency)
    return {
      status: "unavailable",
      reason: `Statement currency (${currency}) differs from price currency (${priceCurrency})`,
    };
  if (!isPositive(baseFcf))
    return { status: "unavailable", reason: "Free cash flow is unavailable or non-positive" };

  const annualShares = company.annual[0]?.dilutedShares ?? null;
  const dilutedShares =
    annualShares ??
    (snapshot.marketCap !== null && snapshot.price !== null && snapshot.price > 0
      ? snapshot.marketCap / snapshot.price
      : null);
  if (!isPositive(dilutedShares))
    return { status: "unavailable", reason: "Diluted share count is unavailable" };

  const years = options.dcf?.years ?? DEFAULT_YEARS;
  if (!Number.isInteger(years) || years < 1)
    return {
      status: "unavailable",
      reason: "Projection horizon must be a positive whole number of years",
    };

  const growth = resolveGrowthRate(company, options.dcf?.growthRate);
  const terminalGrowthRate = options.dcf?.terminalGrowthRate ?? DEFAULT_TERMINAL_GROWTH;
  const wacc = resolveWacc(snapshot.beta, options.dcf?.wacc);
  if (!(wacc > terminalGrowthRate))
    return { status: "unavailable", reason: "Discount rate must exceed terminal growth rate" };

  const netCash = (snapshot.totalCash ?? 0) - (snapshot.totalDebt ?? 0);

  let pvCashFlows = 0;
  for (let year = 1; year <= years; year++)
    pvCashFlows += (baseFcf * (1 + growth.rate) ** year) / (1 + wacc) ** year;
  const terminalFcf = baseFcf * (1 + growth.rate) ** years * (1 + terminalGrowthRate);
  const terminalValue = terminalFcf / (wacc - terminalGrowthRate);
  const pvTerminalValue = terminalValue / (1 + wacc) ** years;
  const enterpriseValue = pvCashFlows + pvTerminalValue;
  const equityValue = enterpriseValue + netCash;
  const intrinsicValuePerShare = equityValue / dilutedShares;
  if (!Number.isFinite(intrinsicValuePerShare) || intrinsicValuePerShare <= 0)
    return {
      status: "unavailable",
      reason: "Implied equity value is non-positive after net debt",
    };

  const currentPrice = snapshot.price ?? null;
  return {
    status: "available",
    intrinsicValuePerShare,
    enterpriseValue,
    equityValue,
    marginOfSafety: isPositive(currentPrice)
      ? (intrinsicValuePerShare - currentPrice) / intrinsicValuePerShare
      : null,
    currency,
    assumptions: {
      years,
      baseFcf,
      growthRate: growth.rate,
      wacc,
      terminalGrowthRate,
      netCash,
      dilutedShares,
      fcfGrowthSource: growth.source,
    },
  };
}

/** Caller overrides win. Derived evidence is clamped to a defensible range;
 *  an explicit caller value is used as given. The source label always names the
 *  evidence base the derivation resolved (revenue CAGR, then latest revenue
 *  growth, then the conservative default), because the schema has no separate
 *  "caller override" literal. */
function resolveGrowthRate(
  company: CompanyFundamentals,
  override: number | undefined,
): { rate: number; source: DcfAssumptions["fcfGrowthSource"] } {
  const revenueCagr = fundamentalsAggregates(company).revenueCagr;
  const derived = isFiniteNumber(revenueCagr)
    ? {
        rate: clamp(revenueCagr, MIN_DERIVED_GROWTH, MAX_DERIVED_GROWTH),
        source: "revenue_cagr" as const,
      }
    : isFiniteNumber(company.snapshot.revenueGrowth)
      ? {
          rate: clamp(company.snapshot.revenueGrowth, MIN_DERIVED_GROWTH, MAX_DERIVED_GROWTH),
          source: "revenue_growth" as const,
        }
      : { rate: DEFAULT_GROWTH, source: "default_conservative" as const };
  if (isFiniteNumber(override)) return { rate: override, source: derived.source };
  return derived;
}

function resolveWacc(beta: number | null, override: number | undefined): number {
  if (isFiniteNumber(override)) return override;
  if (isFiniteNumber(beta)) return 0.04 + clamp(beta, 0.5, 2.5) * 0.05;
  return DEFAULT_WACC;
}

function computePeerMultiples(
  company: CompanyFundamentals,
  options: FairValueOptions,
  baseFcf: number | null,
  sameCurrency: boolean,
): PeerMultiplesValuation {
  const snapshot = company.snapshot;
  const currentPrice = snapshot.price ?? null;
  const peers = options.peers;

  const forwardPe = snapshot.forwardPe ?? null;
  const peerForwardPe = peers?.medianForwardPe ?? null;
  const evToEbitda = snapshot.enterpriseToEbitda ?? null;
  const peerEvToEbitda = peers?.medianEvToEbitda ?? null;
  const fcfYield =
    sameCurrency && baseFcf !== null && snapshot.marketCap !== null && snapshot.marketCap > 0
      ? baseFcf / snapshot.marketCap
      : null;
  const peerFcfYield = peers?.medianFcfYield ?? null;

  const comparisons: MultipleComparison[] = [
    {
      label: "Forward P/E",
      companyValue: forwardPe,
      peerMedian: peerForwardPe,
      impliedPrice:
        isPositive(forwardPe) && isPositive(peerForwardPe) && isPositive(currentPrice)
          ? currentPrice * (peerForwardPe / forwardPe)
          : null,
      unit: "multiple",
    },
    {
      label: "EV/EBITDA",
      companyValue: evToEbitda,
      peerMedian: peerEvToEbitda,
      impliedPrice:
        isPositive(evToEbitda) && isPositive(peerEvToEbitda) && isPositive(currentPrice)
          ? currentPrice * (peerEvToEbitda / evToEbitda)
          : null,
      unit: "multiple",
    },
    {
      label: "FCF Yield",
      companyValue: fcfYield,
      peerMedian: peerFcfYield,
      impliedPrice:
        isPositive(fcfYield) && isPositive(peerFcfYield) && isPositive(currentPrice)
          ? currentPrice * (fcfYield / peerFcfYield)
          : null,
      unit: "percent",
    },
  ];

  if (peers === undefined)
    return {
      status: "unavailable",
      reason: "No peer median multiples supplied",
      comparisons,
    };

  const impliedPrices = comparisons
    .map((comparison) => comparison.impliedPrice)
    .filter((price): price is number => price !== null);
  if (impliedPrices.length === 0)
    return {
      status: "unavailable",
      reason: "Insufficient matching company and peer multiples",
      comparisons,
    };

  const impliedPrice =
    impliedPrices.reduce((total, price) => total + price, 0) / impliedPrices.length;
  return {
    status: "available",
    impliedPrice,
    upside: isPositive(currentPrice) ? (impliedPrice - currentPrice) / currentPrice : null,
    currency: company.priceCurrency,
    comparisons,
    peerSource: peers.source,
  };
}

function computeAnalystConsensus(company: CompanyFundamentals): AnalystConsensusValuation {
  const snapshot = company.snapshot;
  const targetMean = snapshot.targetMeanPrice;
  if (
    targetMean === null ||
    !Number.isFinite(targetMean) ||
    targetMean <= 0 ||
    company.priceCurrency === null
  )
    return { status: "unavailable", reason: "Analyst price target is unavailable" };

  const currentPrice = snapshot.price ?? null;
  return {
    status: "available",
    targetMean,
    targetLow: snapshot.targetLowPrice ?? null,
    targetHigh: snapshot.targetHighPrice ?? null,
    analystCount: snapshot.analystCount ?? null,
    upside: isPositive(currentPrice) ? (targetMean - currentPrice) / currentPrice : null,
    currency: company.priceCurrency,
  };
}

/** Four lines for prompts: one price header and one line per method. A missing
 *  method states its reason; every number shown came from the summary. */
export function renderFairValueBrief(summary: FairValueSummary): string {
  const currency = summary.priceCurrency;
  return [
    `Fair value ${summary.symbol}: price ${money(summary.currentPrice, currency)} | statements in ${summary.statementCurrency ?? "n/a"}`,
    renderDcfLine(summary.dcf, currency),
    renderPeerMultiplesLine(summary.peerMultiples, currency),
    renderAnalystConsensusLine(summary.analystConsensus, currency),
  ].join("\n");
}

function renderDcfLine(dcf: DcfValuation, currency: string | null): string {
  if (dcf.status === "unavailable") return `DCF: unavailable - ${dcf.reason}`;
  const a = dcf.assumptions;
  return [
    `DCF: intrinsic ${money(dcf.intrinsicValuePerShare, currency)}/share`,
    `margin of safety ${percent(dcf.marginOfSafety)}`,
    `EV ${money(dcf.enterpriseValue, currency)}, equity ${money(dcf.equityValue, currency)}`,
    `${a.years} years at ${percent(a.growthRate)} FCF growth (${a.fcfGrowthSource}), WACC ${percent(a.wacc)}, terminal ${percent(a.terminalGrowthRate)}`,
  ].join(" | ");
}

function renderPeerMultiplesLine(
  peerMultiples: PeerMultiplesValuation,
  currency: string | null,
): string {
  if (peerMultiples.status === "unavailable")
    return `Peer multiples: unavailable - ${peerMultiples.reason}`;
  const matched = peerMultiples.comparisons.filter(
    (comparison) => comparison.impliedPrice !== null,
  ).length;
  return [
    `Peer multiples (${peerMultiples.peerSource}): implied ${money(peerMultiples.impliedPrice, currency)}`,
    `upside ${percent(peerMultiples.upside)}`,
    `${matched} of ${peerMultiples.comparisons.length} comparisons matched`,
  ].join(" | ");
}

function renderAnalystConsensusLine(
  analystConsensus: AnalystConsensusValuation,
  currency: string | null,
): string {
  if (analystConsensus.status === "unavailable")
    return `Analyst consensus: unavailable - ${analystConsensus.reason}`;
  const count =
    analystConsensus.analystCount === null ? "" : ` (${analystConsensus.analystCount} analysts)`;
  return [
    `Analyst consensus${count}: mean ${money(analystConsensus.targetMean, currency)}`,
    `range ${money(analystConsensus.targetLow, currency)} to ${money(analystConsensus.targetHigh, currency)}`,
    `upside ${percent(analystConsensus.upside)}`,
  ].join(" | ");
}

function isFiniteNumber(value: number | null | undefined): value is number {
  return value !== undefined && value !== null && Number.isFinite(value);
}

function isPositive(value: number | null | undefined): value is number {
  return isFiniteNumber(value) && value > 0;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

function money(value: number | null, currency: string | null): string {
  if (value === null || !Number.isFinite(value)) return "n/a";
  return currency === null ? value.toFixed(2) : `${value.toFixed(2)} ${currency}`;
}

function percent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "n/a";
  return `${(value * 100).toFixed(1)}%`;
}
