import { replayCostBasis, selectCostBasis, type CostBasisSummary } from "./costBasis.js";
import type { Dividend } from "./dividend.js";
import type { Position, PriceBar, Trade } from "./model.js";
import {
  convertCurrency,
  isFxConversionError,
  MissingFxRateError,
  type FxRates,
} from "./portfolio.js";
import { latestOwnershipAnchors } from "./ownership.js";
import { solveXirr } from "./benchmarks.js";
import { orderTrades } from "./quantity.js";
import { instrumentKey } from "./securities.js";
import {
  indexRecentBars,
  recentBars,
  valuePosition,
  type QuoteQuality,
  type RecentSample,
} from "./valuation.js";

export type PositionPriceStatus = QuoteQuality;
export type PositionReturnStatus =
  | "available"
  | "broker-unrealized"
  | "missing-cost"
  | "missing-fx"
  | "unpriced";

export type PositionReturn = {
  status: PositionReturnStatus;
  remainingCostBasis: number | null;
  realizedCostBasisRemoved: number | null;
  unrealizedGain: number | null;
  realizedGain: number | null;
  dividendsReceived: number | null;
  totalReturn: number | null;
  totalReturnPercentage: number | null;
  sinceFirstBuyPercentage: number | null;
  firstBuyDate: string | null;
  /** Set only when the calculation degraded for a reason other than a missing
   *  FX rate, so the cause is not silently discarded. Developer-facing text;
   *  a caller renders or drops it, it is never shown verbatim as copy. */
  problem?: string;
};

export type CurrentPosition = {
  symbol: string;
  entity: string;
  /** Every broker that reports this holding. One row can span broker
   *  snapshots, so this is a list, not a single owner. */
  brokers?: string[];
  /** The single broker when the row has one; absent when several do. */
  broker?: string;
  isin?: string;
  /** ISIN-first canonical identity (WS4.5, #297), when the snapshot names one. */
  instrumentKey?: string;
  description?: string;
  quantity: number;
  currency: string;
  asOf: string;
  marketValue: number | null;
  portfolioWeight: number | null;
  priceStatus: PositionPriceStatus;
  returns: PositionReturn;
  /** Why the cost basis behind those returns is known or unknown (WS4.2).
   *  Set by `buildCurrentPositions`; optional so a row shaped before the
   *  provenance slice still type-checks. */
  basis?: CostBasisSummary;
};

export const POSITION_QUANTITY_EPSILON = 1e-9;
const EPSILON = POSITION_QUANTITY_EPSILON;

/** True when a holding has a non-zero open quantity (above float dust).
 *  Zero-quantity rows are closed positions and must never be treated as open. */
export const isOpenPosition = (position: { quantity: number }): boolean =>
  Number.isFinite(position.quantity) && Math.abs(position.quantity) > POSITION_QUANTITY_EPSILON;

export const isClosedPosition = (position: { quantity: number }): boolean =>
  !isOpenPosition(position);

function emptyReturn(
  status: PositionReturnStatus,
  firstBuyDate: string | null = null,
): PositionReturn {
  return {
    status,
    remainingCostBasis: null,
    realizedCostBasisRemoved: null,
    unrealizedGain: null,
    realizedGain: null,
    dividendsReceived: null,
    totalReturn: null,
    totalReturnPercentage: null,
    sinceFirstBuyPercentage: null,
    firstBuyDate,
  };
}

function tradeValue(trade: Trade): number | null {
  if (trade.amount !== null) return Math.abs(trade.amount);
  if (trade.price !== null) return Math.abs(trade.price * trade.quantity);
  return null;
}

type BrokerCostLeg = { amount: number; currency: string; date: string };
export type BrokerCostCoverage =
  | { status: "complete"; heldQuantity: number; legs: readonly BrokerCostLeg[] }
  | { status: "incomplete"; heldQuantity: number; coveredQuantity: number };

export function calculatePositionReturn(
  quantity: number,
  marketValue: number | null,
  trades: readonly Trade[],
  dividends: readonly Dividend[],
  presentationCurrency: string,
  fxRates: FxRates,
  options: { valuationDate?: string; brokerCost?: BrokerCostCoverage } = {},
): PositionReturn {
  const orderedTrades = orderTrades(trades);
  const firstBuyDate = orderedTrades.find((trade) => trade.side === "buy")?.date ?? null;
  const fallback = () =>
    brokerCostReturn(
      marketValue,
      dividends,
      presentationCurrency,
      fxRates,
      firstBuyDate,
      options.brokerCost,
    );
  if (
    orderedTrades.length === 0 ||
    orderedTrades.some((trade) => trade.side === "other" || trade.commission === null)
  ) {
    return fallback();
  }

  let heldQuantity = 0;
  let remainingCostBasis = 0;
  let realizedCostBasisRemoved = 0;
  let realizedGain = 0;
  const datedFlows: Array<{ date: string; amount: number }> = [];
  try {
    for (const trade of orderedTrades) {
      const gross = tradeValue(trade);
      if (gross === null || trade.quantity <= 0) return fallback();
      const grossEur = convertCurrency(
        gross,
        trade.currency,
        presentationCurrency,
        trade.date,
        fxRates,
      );
      const feeEur = convertCurrency(
        Math.abs(trade.commission!),
        trade.commissionCurrency ?? trade.currency,
        presentationCurrency,
        trade.date,
        fxRates,
      );
      if (trade.side === "buy") {
        heldQuantity += trade.quantity;
        remainingCostBasis += grossEur + feeEur;
        datedFlows.push({ date: trade.date, amount: -(grossEur + feeEur) });
        continue;
      }
      if (trade.quantity > heldQuantity + EPSILON || heldQuantity <= EPSILON) return fallback();
      const removed = (remainingCostBasis / heldQuantity) * trade.quantity;
      heldQuantity -= trade.quantity;
      remainingCostBasis -= removed;
      realizedCostBasisRemoved += removed;
      realizedGain += grossEur - removed - feeEur;
      datedFlows.push({ date: trade.date, amount: grossEur - feeEur });
    }

    if (Math.abs(heldQuantity - quantity) > EPSILON) return fallback();
    let dividendsReceived = 0;
    for (const dividend of dividends) {
      const converted = convertCurrency(
        dividend.amount,
        dividend.currency,
        presentationCurrency,
        dividend.date,
        fxRates,
      );
      dividendsReceived += converted;
      datedFlows.push({ date: dividend.date, amount: converted });
    }
    if (marketValue === null)
      return {
        status: "unpriced",
        remainingCostBasis,
        realizedCostBasisRemoved,
        unrealizedGain: null,
        realizedGain,
        dividendsReceived,
        totalReturn: null,
        totalReturnPercentage: null,
        sinceFirstBuyPercentage: null,
        firstBuyDate,
      };
    const unrealizedGain = marketValue - remainingCostBasis;
    const totalReturn = unrealizedGain + realizedGain + dividendsReceived;
    const denominator = remainingCostBasis + realizedCostBasisRemoved;
    const valuationDate =
      options.valuationDate ??
      [...orderedTrades.map((trade) => trade.date), ...dividends.map((dividend) => dividend.date)]
        .sort()
        .at(-1) ??
      firstBuyDate;
    if (marketValue > EPSILON && valuationDate)
      datedFlows.push({ date: valuationDate, amount: marketValue });
    const annualized = solveXirr(datedFlows);
    const elapsedYears =
      firstBuyDate && valuationDate
        ? (Date.parse(`${valuationDate}T00:00:00Z`) - Date.parse(`${firstBuyDate}T00:00:00Z`)) /
          31_536_000_000
        : 0;
    const sinceFirstBuyPercentage =
      annualized !== null && elapsedYears > 0 ? Math.pow(1 + annualized, elapsedYears) - 1 : null;
    return {
      status: "available",
      remainingCostBasis,
      realizedCostBasisRemoved,
      unrealizedGain,
      realizedGain,
      dividendsReceived,
      totalReturn,
      totalReturnPercentage: Math.abs(denominator) <= EPSILON ? null : totalReturn / denominator,
      sinceFirstBuyPercentage,
      firstBuyDate,
    };
  } catch (error) {
    if (error instanceof MissingFxRateError) return emptyReturn("missing-fx", firstBuyDate);
    return { ...fallback(), problem: error instanceof Error ? error.message : String(error) };
  }
}

export function brokerCostCoverage(positions: readonly Position[]): BrokerCostCoverage {
  const held = positions.filter(isOpenPosition);
  const heldQuantity = held.reduce((sum, position) => sum + Math.abs(position.quantity), 0);
  const known = held.filter(
    (
      position,
    ): position is Position & {
      brokerCost: Extract<Position["brokerCost"], { status: "known" }>;
    } => position.brokerCost?.status === "known",
  );
  const coveredQuantity = known.reduce((sum, position) => sum + Math.abs(position.quantity), 0);
  if (coveredQuantity !== heldQuantity)
    return { status: "incomplete", heldQuantity, coveredQuantity };
  return {
    status: "complete",
    heldQuantity,
    legs: known.map((position) => ({
      amount: position.brokerCost.amount,
      currency: position.brokerCost.currency,
      date: position.asOf,
    })),
  };
}

function brokerCostReturn(
  marketValue: number | null,
  dividends: readonly Dividend[],
  presentationCurrency: string,
  fxRates: FxRates,
  firstBuyDate: string | null,
  brokerCost: BrokerCostCoverage | undefined,
): PositionReturn {
  if (
    !brokerCost ||
    brokerCost.status !== "complete" ||
    Math.abs(brokerCost.heldQuantity) <= EPSILON
  )
    return emptyReturn("missing-cost", firstBuyDate);
  try {
    let remainingCostBasis = 0;
    for (const leg of brokerCost.legs)
      remainingCostBasis += convertCurrency(
        leg.amount,
        leg.currency,
        presentationCurrency,
        leg.date,
        fxRates,
      );
    let dividendsReceived = 0;
    for (const dividend of dividends)
      dividendsReceived += convertCurrency(
        dividend.amount,
        dividend.currency,
        presentationCurrency,
        dividend.date,
        fxRates,
      );
    const unrealizedGain = marketValue === null ? null : marketValue - remainingCostBasis;
    return {
      status: "broker-unrealized",
      remainingCostBasis,
      realizedCostBasisRemoved: null,
      unrealizedGain,
      realizedGain: null,
      dividendsReceived,
      totalReturn: null,
      totalReturnPercentage: null,
      sinceFirstBuyPercentage: null,
      firstBuyDate,
    };
  } catch (error) {
    if (isFxConversionError(error)) return emptyReturn("missing-fx", firstBuyDate);
    throw error;
  }
}

function key(value: Pick<Position | Trade | Dividend, "entity" | "symbol">): string {
  return `${value.entity}\u0000${value.symbol.toUpperCase()}`;
}

export function buildCurrentPositions(input: {
  positions: readonly Position[];
  trades: readonly Trade[];
  dividends: readonly Dividend[];
  priceBars: readonly PriceBar[];
  presentationCurrency: string;
  fxRates: FxRates;
  today: string;
  /** The newest closes per symbol, when a caller already indexed them for the
   *  same bars and date. Saves a second walk over the whole history. */
  recentBars?: ReadonlyMap<string, RecentSample>;
}): CurrentPosition[] {
  // Grouped by entity + symbol because that is the row a reader wants, but the
  // quantity inside a group is rebuilt per ownership key first: a group can
  // hold several brokers' snapshots, and only snapshots of the same account
  // supersede one another by date.
  const groups = new Map<string, Position[]>();
  for (const position of input.positions) {
    const groupKey = key(position);
    const group = groups.get(groupKey);
    if (group) group.push(position);
    else groups.set(groupKey, [position]);
  }

  // Indexed once: a group's trades and dividends are otherwise re-scanned out
  // of the whole history, which is O(groups × rows) on every dashboard build.
  const tradesByKey = new Map<string, Trade[]>();
  for (const trade of input.trades) {
    const groupKey = key(trade);
    const group = tradesByKey.get(groupKey);
    if (group) group.push(trade);
    else tradesByKey.set(groupKey, [trade]);
  }
  const dividendsByKey = new Map<string, Dividend[]>();
  for (const dividend of input.dividends) {
    const groupKey = key(dividend);
    const group = dividendsByKey.get(groupKey);
    if (group) group.push(dividend);
    else dividendsByKey.set(groupKey, [dividend]);
  }

  // Indexed once, and down to what a valuation reads: `valuePosition` asks for
  // the two newest closes at or before `today`, so indexing every bar of every
  // symbol only to hand the whole history over is wasted work.
  const recentBySymbol = input.recentBars ?? indexRecentBars(input.priceBars, input.today);

  const current = [...groups.entries()].flatMap(([groupKey, positions]) => {
    const anchors = latestOwnershipAnchors(positions);
    const sample = anchors[0]!;
    const quantity = anchors.reduce((sum, position) => sum + position.quantity, 0);
    // A holding every owner has closed out is not a row, and neither is one
    // whose brokers' remaining quantities happen to cancel.
    if (isClosedPosition({ quantity })) return [];
    const valuation = valuePosition({
      bars: recentBars(recentBySymbol.get(sample.symbol.toUpperCase())),
      quantity,
      valuationDate: input.today,
      presentationCurrency: input.presentationCurrency,
      fxRates: input.fxRates,
    });
    const marketValue = valuation.value;
    const priceStatus = valuation.quality;
    const groupTrades = tradesByKey.get(groupKey) ?? [];
    const groupDividends = dividendsByKey.get(groupKey) ?? [];
    const providerCoverage = brokerCostCoverage(anchors);
    const basis = selectCostBasis({
      presentationCurrency: input.presentationCurrency,
      fxRates: input.fxRates,
      // A manual value speaks for the whole group only when every broker row
      // carries one; a partial override would average different claims.
      manual:
        anchors.length > 0 && anchors.every((anchor) => anchor.manualCostBasis)
          ? {
              legs: anchors.map((anchor) => ({
                amountCents: anchor.manualCostBasis!.amountCents,
                currency: anchor.manualCostBasis!.currency,
                date: anchor.asOf,
                locked: anchor.manualCostBasis!.locked,
              })),
            }
          : null,
      calculated: replayCostBasis({
        trades: groupTrades,
        presentationCurrency: input.presentationCurrency,
        fxRates: input.fxRates,
        expectedQuantity: quantity,
      }),
      provider:
        providerCoverage.status === "complete"
          ? { status: "complete", legs: providerCoverage.legs }
          : providerCoverage.coveredQuantity > 0
            ? { status: "incomplete" }
            : null,
    });
    const calculatedReturns = calculatePositionReturn(
      quantity,
      marketValue,
      groupTrades,
      groupDividends,
      input.presentationCurrency,
      input.fxRates,
      {
        ...(valuation.quoteDate ? { valuationDate: valuation.quoteDate } : {}),
        brokerCost: providerCoverage,
      },
    );
    const returns =
      priceStatus === "missing-fx" && calculatedReturns.status === "unpriced"
        ? { ...calculatedReturns, status: "missing-fx" as const }
        : calculatedReturns;
    const canonicalKey = instrumentKey({ isin: sample.isin, ticker: sample.symbol });
    const brokers = [
      ...new Set(anchors.flatMap((anchor) => (anchor.broker ? [anchor.broker] : []))),
    ];
    const row = {
      symbol: sample.symbol,
      entity: sample.entity,
      ...(brokers.length > 0 ? { brokers } : {}),
      ...(brokers.length === 1 ? { broker: brokers[0]! } : {}),
      ...(sample.isin ? { isin: sample.isin } : {}),
      ...(canonicalKey ? { instrumentKey: canonicalKey } : {}),
      ...(sample.description ? { description: sample.description } : {}),
      quantity,
      currency: sample.currency,
      asOf: positions
        .map((position) => position.asOf)
        .sort()
        .at(-1)!,
      marketValue,
      portfolioWeight: null,
      priceStatus,
      returns,
      basis,
    } satisfies CurrentPosition;
    return [row];
  });

  const pricedTotal = current.reduce((sum, position) => sum + (position.marketValue ?? 0), 0);
  return current.map((position) => ({
    ...position,
    portfolioWeight:
      position.marketValue === null || pricedTotal <= EPSILON
        ? null
        : position.marketValue / pricedTotal,
  }));
}
