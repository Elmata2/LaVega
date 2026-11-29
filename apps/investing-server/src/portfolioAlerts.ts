import {
  evaluatePortfolioAlerts,
  type CompanyFundamentals,
  type InvestingDashboardData,
  type PortfolioAlert,
  type PortfolioAlertFundamentals,
  type PortfolioAlertPrice,
  type PortfolioAlertThresholds,
  type SectorExposure,
} from "@lavega/core";

/** The thesis fields the alert rules read. The database `Thesis` row satisfies
 *  this shape, so the caller passes `listTheses()` straight through. */
export type TenantPortfolioAlertThesis = {
  symbol: string;
  instrumentKey?: string | null;
  status: "active" | "dormant";
  updatedAt: string;
  referencePrice?: number | null;
};

export type TenantPortfolioAlertInput = {
  dashboard: Pick<InvestingDashboardData, "positions">;
  sectors: readonly SectorExposure[] | null;
  theses: readonly TenantPortfolioAlertThesis[] | null;
  /** Read-only cache peek: absent when market-data consent is not given. */
  fundamentalsPeek: (symbol: string) => CompanyFundamentals | null | undefined;
  /** YYYY-MM-DD. */
  today: string;
  earnings: readonly { symbol: string; earningsDate: string }[] | null;
  thresholds?: Partial<PortfolioAlertThresholds>;
};

/** Server-side assembly: turn the dashboard read, the sector read and the
 *  owner's memory into the one input the deterministic core rules expect.
 *  Every source here is read-only; nothing subscribes, orders or writes. */
export function evaluateTenantPortfolioAlerts(input: TenantPortfolioAlertInput): PortfolioAlert[] {
  const held = input.dashboard.positions.filter((position) => position.quantity > 0);
  const pricesBySymbol: Record<string, PortfolioAlertPrice> = {};
  for (const position of held) {
    const value = position.marketValue;
    if (value === null || !Number.isFinite(value) || value <= 0) continue;
    const currentPrice = value / position.quantity;
    if (!Number.isFinite(currentPrice) || currentPrice <= 0) continue;
    pricesBySymbol[position.symbol.toUpperCase()] = { currentPrice };
  }

  const fundamentalsBySymbol: Record<string, PortfolioAlertFundamentals> = {};
  for (const position of held) {
    const fundamentals = input.fundamentalsPeek(position.symbol);
    if (!fundamentals) continue;
    fundamentalsBySymbol[position.symbol.toUpperCase()] = {
      payoutRatio: fundamentals.snapshot.payoutRatio,
      dividendYield: fundamentals.snapshot.dividendYield,
    };
  }

  return evaluatePortfolioAlerts({
    positions: held,
    today: input.today,
    sectors: input.sectors,
    earnings: input.earnings,
    theses: input.theses,
    pricesBySymbol,
    fundamentalsBySymbol,
    ...(input.thresholds ? { thresholds: input.thresholds } : {}),
  });
}
