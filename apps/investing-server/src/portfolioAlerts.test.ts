import { describe, expect, test } from "vitest";
import type { CompanyFundamentals, InvestingDashboardData } from "@lavega/core";
import { evaluateTenantPortfolioAlerts } from "./portfolioAlerts.js";

const position = (
  symbol: string,
  overrides: Partial<InvestingDashboardData["positions"][number]> = {},
) =>
  ({
    symbol,
    quantity: 1,
    portfolioWeight: null,
    marketValue: null,
    ...overrides,
  }) as InvestingDashboardData["positions"][number];

const dashboard = (...positions: InvestingDashboardData["positions"]) => ({ positions });

const fundamentals = (payoutRatio: number | null, dividendYield: number | null) =>
  ({ snapshot: { payoutRatio, dividendYield } }) as CompanyFundamentals;

describe("evaluateTenantPortfolioAlerts", () => {
  test("assembles every rule from the dashboard, sectors, theses and the cache peek", () => {
    const alerts = evaluateTenantPortfolioAlerts({
      dashboard: dashboard(
        position("ASML", { portfolioWeight: 0.3, marketValue: 150 }),
        position("KO", { portfolioWeight: 0.1, marketValue: 100 }),
        position("MSFT", { portfolioWeight: 0.1, marketValue: 100 }),
      ),
      sectors: [{ sector: "Information Technology", weight: 0.5 }],
      theses: [
        {
          symbol: "ASML",
          status: "active",
          updatedAt: "2025-12-01T00:00:00Z",
          referencePrice: 100,
        },
        { symbol: "KO", status: "active", updatedAt: "2025-12-01T00:00:00Z" },
      ],
      fundamentalsPeek: (symbol) =>
        symbol.toUpperCase() === "KO" ? fundamentals(1.4, 0.03) : undefined,
      today: "2026-01-10",
      earnings: [{ symbol: "MSFT", earningsDate: "2026-01-15" }],
    });
    expect(alerts.map((alert) => alert.kind)).toEqual([
      "concentration_holding",
      "concentration_sector",
      "dividend_sustainability",
      "thesis_drift",
      "upcoming_earnings",
      "thesis_missing",
    ]);
    expect(alerts.find((alert) => alert.kind === "thesis_drift")?.metric).toBeCloseTo(0.5);
    expect(alerts.find((alert) => alert.kind === "thesis_missing")?.symbol).toBe("MSFT");
  });

  test("no peek answer and no theses means no fundamentals or thesis alerts", () => {
    const alerts = evaluateTenantPortfolioAlerts({
      dashboard: dashboard(position("ASML", { marketValue: 150 })),
      sectors: null,
      theses: null,
      fundamentalsPeek: () => undefined,
      today: "2026-01-10",
      earnings: null,
    });
    expect(alerts).toEqual([]);
  });

  test("a position without a usable market value has no derived price", () => {
    const alerts = evaluateTenantPortfolioAlerts({
      dashboard: dashboard(position("ASML", { marketValue: null })),
      sectors: null,
      theses: [
        {
          symbol: "ASML",
          status: "active",
          updatedAt: "2025-12-01T00:00:00Z",
          referencePrice: 100,
        },
      ],
      fundamentalsPeek: () => null,
      today: "2026-01-10",
      earnings: null,
    });
    expect(alerts).toEqual([]);
  });
});
