/** Deterministic portfolio alerts (issue #394).
 *
 *  Every rule is pure arithmetic over data the caller already holds. A rule
 *  whose underlying data is absent is skipped, never filled with a default:
 *  an alert that cannot be supported by a real number is not emitted.
 *
 *  Nothing here suggests an order. A position action opens the holding; an
 *  agent action hands the question to a portfolio persona.
 */
import { Schema } from "effect";
import type { CurrentPosition } from "./positions.js";
import type { DeepMutable } from "./schema.js";
import type { SectorExposure } from "./summary.js";

export const PORTFOLIO_ALERT_KINDS = [
  "concentration_holding",
  "concentration_sector",
  "upcoming_earnings",
  "thesis_missing",
  "thesis_drift",
  "dividend_sustainability",
] as const;

export const PortfolioAlertKindSchema = Schema.Union([
  Schema.Literal("concentration_holding"),
  Schema.Literal("concentration_sector"),
  Schema.Literal("upcoming_earnings"),
  Schema.Literal("thesis_missing"),
  Schema.Literal("thesis_drift"),
  Schema.Literal("dividend_sustainability"),
]);
export type PortfolioAlertKind = DeepMutable<Schema.Schema.Type<typeof PortfolioAlertKindSchema>>;

export const PortfolioAlertSeveritySchema = Schema.Union([
  Schema.Literal("warning"),
  Schema.Literal("info"),
]);
export type PortfolioAlertSeverity = DeepMutable<
  Schema.Schema.Type<typeof PortfolioAlertSeveritySchema>
>;

export const PortfolioAlertPositionActionSchema = Schema.Struct({
  kind: Schema.Literal("position"),
  symbol: Schema.String,
  label: Schema.String,
});

export const PortfolioAlertAgentActionSchema = Schema.Struct({
  kind: Schema.Literal("agent"),
  agentId: Schema.String,
  symbol: Schema.NullOr(Schema.String),
  prompt: Schema.String,
  label: Schema.String,
});

export const PortfolioAlertActionSchema = Schema.Union([
  PortfolioAlertPositionActionSchema,
  PortfolioAlertAgentActionSchema,
]);
export type PortfolioAlertAction = DeepMutable<
  Schema.Schema.Type<typeof PortfolioAlertActionSchema>
>;
export type PortfolioAlertAgentAction = Extract<PortfolioAlertAction, { kind: "agent" }>;

export const PortfolioAlertSchema = Schema.Struct({
  id: Schema.String,
  kind: PortfolioAlertKindSchema,
  severity: PortfolioAlertSeveritySchema,
  symbol: Schema.NullOr(Schema.String),
  sector: Schema.NullOr(Schema.String),
  title: Schema.String,
  detail: Schema.String,
  metric: Schema.NullOr(Schema.Number),
  threshold: Schema.NullOr(Schema.Number),
  asOf: Schema.String,
  action: PortfolioAlertActionSchema,
});
export type PortfolioAlert = DeepMutable<Schema.Schema.Type<typeof PortfolioAlertSchema>>;

export type PortfolioAlertThresholds = {
  maxHoldingWeight: number;
  maxSectorWeight: number;
  earningsWindowDays: number;
  thesisDriftThreshold: number;
  maxPayoutRatio: number;
};

export const DEFAULT_PORTFOLIO_ALERT_THRESHOLDS: PortfolioAlertThresholds = {
  maxHoldingWeight: 0.2,
  maxSectorWeight: 0.35,
  earningsWindowDays: 14,
  thesisDriftThreshold: 0.2,
  maxPayoutRatio: 1,
};

/** The slice of a current position the rules read. `CurrentPosition` satisfies
 *  it, and a test or caller can hand in just these fields. */
export type PortfolioAlertPosition = Pick<
  CurrentPosition,
  "symbol" | "quantity" | "portfolioWeight" | "marketValue" | "instrumentKey" | "description"
>;

export type PortfolioAlertEarningsDate = { symbol: string; earningsDate: string };

export type PortfolioAlertThesis = {
  symbol: string;
  instrumentKey?: string | null;
  status: "active" | "dormant";
  updatedAt: string;
  referencePrice?: number | null;
};

export type PortfolioAlertPrice = {
  currentPrice: number;
  bars?: readonly { date: string; close: number }[];
};

export type PortfolioAlertFundamentals = {
  payoutRatio: number | null;
  dividendYield: number | null;
};

export type PortfolioAlertInput = {
  positions: readonly PortfolioAlertPosition[];
  /** YYYY-MM-DD. */
  today: string;
  sectors?: readonly SectorExposure[] | null;
  earnings?: readonly PortfolioAlertEarningsDate[] | null;
  theses?: readonly PortfolioAlertThesis[] | null;
  pricesBySymbol?: Record<string, PortfolioAlertPrice> | null;
  fundamentalsBySymbol?: Record<string, PortfolioAlertFundamentals | null> | null;
  thresholds?: Partial<PortfolioAlertThresholds>;
};

const KIND_PRIORITY: readonly PortfolioAlertKind[] = [
  "concentration_holding",
  "concentration_sector",
  "dividend_sustainability",
  "thesis_drift",
  "upcoming_earnings",
  "thesis_missing",
];

const SEVERITY_PRIORITY: Record<PortfolioAlertSeverity, number> = {
  warning: 0,
  info: 1,
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MILLISECONDS_PER_DAY = 86_400_000;

export function evaluatePortfolioAlerts(input: PortfolioAlertInput): PortfolioAlert[] {
  const thresholds: PortfolioAlertThresholds = {
    ...DEFAULT_PORTFOLIO_ALERT_THRESHOLDS,
    ...input.thresholds,
  };
  const held = input.positions.filter(
    (position) =>
      position.quantity > 0 &&
      typeof position.symbol === "string" &&
      position.symbol.trim().length > 0,
  );
  const alerts: PortfolioAlert[] = [];
  const ids = new Set<string>();
  const push = (alert: PortfolioAlert) => {
    if (ids.has(alert.id)) return;
    ids.add(alert.id);
    alerts.push(alert);
  };
  const symbolsByKey = new Map<string, string>();
  for (const position of held) symbolsByKey.set(normalizeSymbol(position.symbol), position.symbol);
  const prices = normalizePrices(input.pricesBySymbol);
  const fundamentals = normalizeFundamentals(input.fundamentalsBySymbol);
  const activeTheses = (input.theses ?? [])
    .filter((thesis) => thesis.status === "active")
    .sort(compareTheses);

  for (const position of held) {
    const weight = position.portfolioWeight;
    if (isFiniteNumber(weight) && weight > thresholds.maxHoldingWeight)
      push({
        id: `concentration_holding:${position.symbol}`,
        kind: "concentration_holding",
        severity: "warning",
        symbol: position.symbol,
        sector: null,
        title: `${position.symbol} is ${formatPercent(weight)} of the portfolio`,
        detail: `Above the ${formatPercent(thresholds.maxHoldingWeight)} single-holding limit. Review the position size.`,
        metric: weight,
        threshold: thresholds.maxHoldingWeight,
        asOf: input.today,
        action: { kind: "position", symbol: position.symbol, label: "View position" },
      });
  }

  const sectors = input.sectors ?? [];
  for (const sector of sectors) {
    if (sector.sector === "Unknown") continue;
    if (!isFiniteNumber(sector.weight) || sector.weight <= thresholds.maxSectorWeight) continue;
    push({
      id: `concentration_sector:${sector.sector}`,
      kind: "concentration_sector",
      severity: "warning",
      symbol: null,
      sector: sector.sector,
      title: `${sector.sector} is ${formatPercent(sector.weight)} of the portfolio`,
      detail: `Above the ${formatPercent(thresholds.maxSectorWeight)} sector limit. Discuss whether this concentration is intended.`,
      metric: sector.weight,
      threshold: thresholds.maxSectorWeight,
      asOf: input.today,
      action: {
        kind: "agent",
        agentId: "charlie_munger",
        symbol: null,
        prompt: `My ${sector.sector} exposure is ${formatPercent(sector.weight)} of the portfolio, above my ${formatPercent(thresholds.maxSectorWeight)} sector limit. Help me review whether this concentration is justified.`,
        label: "Discuss with Charlie",
      },
    });
  }

  const todayMs = parseIsoDate(input.today);
  if (todayMs !== null && Array.isArray(input.earnings))
    for (const earnings of input.earnings) {
      const symbol = symbolsByKey.get(normalizeSymbol(earnings.symbol));
      if (!symbol) continue;
      const earningsMs = parseIsoDate(earnings.earningsDate);
      if (earningsMs === null) continue;
      const daysUntil = Math.round((earningsMs - todayMs) / MILLISECONDS_PER_DAY);
      if (daysUntil < 0 || daysUntil > thresholds.earningsWindowDays) continue;
      push({
        id: `upcoming_earnings:${symbol}:${earnings.earningsDate}`,
        kind: "upcoming_earnings",
        severity: "info",
        symbol,
        sector: null,
        title: `${symbol} reports earnings on ${earnings.earningsDate}`,
        detail: `In ${daysUntil} ${daysUntil === 1 ? "day" : "days"}, inside the ${thresholds.earningsWindowDays}-day window. Review the position before the report.`,
        metric: daysUntil,
        threshold: thresholds.earningsWindowDays,
        asOf: input.today,
        action: { kind: "position", symbol, label: "View position" },
      });
    }

  if (Array.isArray(input.theses))
    for (const [key, symbol] of symbolsByKey) {
      const position = held.find((candidate) => normalizeSymbol(candidate.symbol) === key);
      const thesis = activeTheses.find((candidate) => thesisMatches(candidate, key, position));
      if (!thesis) {
        push({
          id: `thesis_missing:${symbol}`,
          kind: "thesis_missing",
          severity: "info",
          symbol,
          sector: null,
          title: `No active thesis for ${symbol}`,
          detail: `You hold ${symbol} without an active written thesis. Record why you own it.`,
          metric: null,
          threshold: null,
          asOf: input.today,
          action: {
            kind: "agent",
            agentId: "charlie_munger",
            symbol,
            prompt: `Help me record an investment thesis for ${symbol}.`,
            label: "Record thesis",
          },
        });
        continue;
      }
      const referencePrice = resolveReferencePrice(thesis, prices.get(key));
      const currentPrice = prices.get(key)?.currentPrice;
      if (
        !isFiniteNumber(referencePrice) ||
        referencePrice <= 0 ||
        !isFiniteNumber(currentPrice) ||
        currentPrice <= 0
      )
        continue;
      const move = (currentPrice - referencePrice) / referencePrice;
      if (Math.abs(move) <= thresholds.thesisDriftThreshold) continue;
      push({
        id: `thesis_drift:${symbol}`,
        kind: "thesis_drift",
        severity: "warning",
        symbol,
        sector: null,
        title: `${symbol} moved ${formatPercent(move)} since the thesis was updated`,
        detail: `The price moved beyond the ${formatPercent(thresholds.thesisDriftThreshold)} drift threshold. Revisit the thesis.`,
        metric: move,
        threshold: thresholds.thesisDriftThreshold,
        asOf: input.today,
        action: { kind: "position", symbol, label: "Review position" },
      });
    }

  for (const [key, symbol] of symbolsByKey) {
    const entry = fundamentals.get(key);
    if (!entry) continue;
    const payoutRatio = entry.payoutRatio;
    if (!isFiniteNumber(payoutRatio) || payoutRatio <= thresholds.maxPayoutRatio) continue;
    if (!(entry.dividendYield == null || entry.dividendYield > 0)) continue;
    push({
      id: `dividend_sustainability:${symbol}`,
      kind: "dividend_sustainability",
      severity: "warning",
      symbol,
      sector: null,
      title: `${symbol} payout ratio is ${formatPercent(payoutRatio)}`,
      detail: `Above the ${formatPercent(thresholds.maxPayoutRatio)} limit while the dividend is still paid. Review whether the dividend is sustainable.`,
      metric: payoutRatio,
      threshold: thresholds.maxPayoutRatio,
      asOf: input.today,
      action: { kind: "position", symbol, label: "View position" },
    });
  }

  return alerts.sort(compareAlerts);
}

/** One line per alert for a prompt. An empty list renders nothing, so a caller
 *  can append the result without adding an empty heading. */
export function renderPortfolioAlertsBrief(alerts: readonly PortfolioAlert[]): string {
  if (alerts.length === 0) return "";
  return alerts.map((alert) => `- [${alert.severity}] ${alert.title}. ${alert.detail}`).join("\n");
}

function compareAlerts(left: PortfolioAlert, right: PortfolioAlert): number {
  const severity = SEVERITY_PRIORITY[left.severity] - SEVERITY_PRIORITY[right.severity];
  if (severity !== 0) return severity;
  const kind = KIND_PRIORITY.indexOf(left.kind) - KIND_PRIORITY.indexOf(right.kind);
  if (kind !== 0) return kind;
  const metric = Math.abs(right.metric ?? 0) - Math.abs(left.metric ?? 0);
  if (metric !== 0) return metric;
  return left.id.localeCompare(right.id);
}

function compareTheses(left: PortfolioAlertThesis, right: PortfolioAlertThesis): number {
  const symbol = normalizeSymbol(left.symbol).localeCompare(normalizeSymbol(right.symbol));
  if (symbol !== 0) return symbol;
  const updated = right.updatedAt.localeCompare(left.updatedAt);
  if (updated !== 0) return updated;
  return normalizeKey(left.instrumentKey).localeCompare(normalizeKey(right.instrumentKey));
}

function thesisMatches(
  thesis: PortfolioAlertThesis,
  symbolKey: string,
  position: PortfolioAlertPosition | undefined,
): boolean {
  const thesisKey = normalizeKey(thesis.instrumentKey);
  const positionKey = normalizeKey(position?.instrumentKey);
  if (thesisKey && positionKey && thesisKey === positionKey) return true;
  return normalizeSymbol(thesis.symbol) === symbolKey;
}

function resolveReferencePrice(
  thesis: PortfolioAlertThesis,
  price: PortfolioAlertPrice | undefined,
): number | null {
  const declared = thesis.referencePrice;
  if (isFiniteNumber(declared) && declared > 0) return declared;
  const since = thesis.updatedAt.slice(0, 10);
  const bar = [...(price?.bars ?? [])]
    .filter((candidate) => candidate.date >= since && isFiniteNumber(candidate.close))
    .sort((left, right) => left.date.localeCompare(right.date))[0];
  return bar && bar.close > 0 ? bar.close : null;
}

function normalizePrices(
  input: Record<string, PortfolioAlertPrice> | null | undefined,
): Map<string, PortfolioAlertPrice> {
  const result = new Map<string, PortfolioAlertPrice>();
  for (const [symbol, price] of Object.entries(input ?? {}))
    result.set(normalizeSymbol(symbol), price);
  return result;
}

function normalizeFundamentals(
  input: Record<string, PortfolioAlertFundamentals | null> | null | undefined,
): Map<string, PortfolioAlertFundamentals> {
  const result = new Map<string, PortfolioAlertFundamentals>();
  for (const [symbol, entry] of Object.entries(input ?? {}))
    if (entry) result.set(normalizeSymbol(symbol), entry);
  return result;
}

function normalizeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase();
}

function normalizeKey(key: string | null | undefined): string {
  return key?.trim().toUpperCase() ?? "";
}

function parseIsoDate(value: string): number | null {
  if (!ISO_DATE.test(value)) return null;
  const milliseconds = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(milliseconds)) return null;
  if (new Date(milliseconds).toISOString().slice(0, 10) !== value) return null;
  return milliseconds;
}

function isFiniteNumber(value: number | null | undefined): value is number {
  return value !== undefined && value !== null && Number.isFinite(value);
}

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}
