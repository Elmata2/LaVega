import { describe, expect, test } from "vitest";
import { Schema } from "effect";
import {
  DEFAULT_PORTFOLIO_ALERT_THRESHOLDS,
  evaluatePortfolioAlerts,
  PortfolioAlertSchema,
  renderPortfolioAlertsBrief,
  type PortfolioAlertPosition,
} from "./portfolioAlerts.js";

const TODAY = "2026-01-10";

function position(
  symbol: string,
  overrides: Partial<Omit<PortfolioAlertPosition, "symbol">> = {},
): PortfolioAlertPosition {
  return {
    symbol,
    quantity: 1,
    portfolioWeight: null,
    marketValue: null,
    ...overrides,
  };
}

describe("evaluatePortfolioAlerts", () => {
  test("defaults are the documented limits", () => {
    expect(DEFAULT_PORTFOLIO_ALERT_THRESHOLDS).toEqual({
      maxHoldingWeight: 0.2,
      maxSectorWeight: 0.35,
      earningsWindowDays: 14,
      thesisDriftThreshold: 0.2,
      maxPayoutRatio: 1,
    });
  });

  test("warns when one holding is above the weight limit", () => {
    const alerts = evaluatePortfolioAlerts({
      positions: [position("ASML", { portfolioWeight: 0.25 })],
      today: TODAY,
    });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      id: "concentration_holding:ASML",
      kind: "concentration_holding",
      severity: "warning",
      symbol: "ASML",
      metric: 0.25,
      threshold: 0.2,
      action: { kind: "position", symbol: "ASML", label: "View position" },
    });
  });

  test("respects a custom holding threshold and ignores unusable weights", () => {
    const alerts = evaluatePortfolioAlerts({
      positions: [
        position("A", { portfolioWeight: 0.3 }),
        position("B", { portfolioWeight: Number.NaN }),
        position("C", { portfolioWeight: null }),
      ],
      today: TODAY,
      thresholds: { maxHoldingWeight: 0.35 },
    });
    expect(alerts).toEqual([]);
  });

  test("warns on a concentrated sector but never on Unknown", () => {
    const alerts = evaluatePortfolioAlerts({
      positions: [],
      today: TODAY,
      sectors: [
        { sector: "Information Technology", weight: 0.4 },
        { sector: "Unknown", weight: 0.5 },
        { sector: "Health Care", weight: 0.35 },
      ],
    });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      id: "concentration_sector:Information Technology",
      kind: "concentration_sector",
      severity: "warning",
      symbol: null,
      sector: "Information Technology",
      action: { kind: "agent", agentId: "charlie_munger" },
    });
  });

  test("only reports held symbols with a valid earnings date inside the window", () => {
    const alerts = evaluatePortfolioAlerts({
      positions: [position("ASML"), position("KO"), position("MSFT")],
      today: TODAY,
      earnings: [
        { symbol: "asml", earningsDate: "2026-01-17" },
        { symbol: "ASML", earningsDate: "2026-01-10" },
        { symbol: "ASML", earningsDate: "2026-01-09" },
        { symbol: "ASML", earningsDate: "2026-02-31" },
        { symbol: "KO", earningsDate: "2026-02-20" },
        { symbol: "UNHELD", earningsDate: "2026-01-12" },
      ],
    });
    expect(alerts.map((alert) => alert.id)).toEqual([
      "upcoming_earnings:ASML:2026-01-17",
      "upcoming_earnings:ASML:2026-01-10",
    ]);
    expect(alerts.every((alert) => alert.severity === "info")).toBe(true);
  });

  test("no thesis data at all skips both thesis rules", () => {
    const alerts = evaluatePortfolioAlerts({
      positions: [position("ASML")],
      today: TODAY,
      theses: null,
    });
    expect(alerts).toEqual([]);
  });

  test("a held symbol without an active thesis gets a record-thesis action", () => {
    const alerts = evaluatePortfolioAlerts({
      positions: [position("ASML")],
      today: TODAY,
      theses: [
        {
          symbol: "ASML",
          status: "dormant",
          updatedAt: "2025-12-01T00:00:00Z",
        },
      ],
    });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      id: "thesis_missing:ASML",
      kind: "thesis_missing",
      severity: "info",
      action: { kind: "agent", agentId: "charlie_munger", symbol: "ASML", label: "Record thesis" },
    });
  });

  test("drift uses the declared reference price when it is usable", () => {
    const alerts = evaluatePortfolioAlerts({
      positions: [position("ASML")],
      today: TODAY,
      theses: [
        {
          symbol: "ASML",
          status: "active",
          updatedAt: "2025-12-01T00:00:00Z",
          referencePrice: 100,
        },
      ],
      pricesBySymbol: { ASML: { currentPrice: 130 } },
    });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      id: "thesis_drift:ASML",
      kind: "thesis_drift",
      severity: "warning",
      metric: 0.3,
      threshold: 0.2,
      action: { kind: "position", symbol: "ASML", label: "Review position" },
    });
  });

  test("drift falls back to the earliest bar on or after the thesis update", () => {
    const alerts = evaluatePortfolioAlerts({
      positions: [position("ASML")],
      today: TODAY,
      theses: [
        {
          symbol: "ASML",
          status: "active",
          updatedAt: "2025-12-01T00:00:00Z",
          referencePrice: null,
        },
      ],
      pricesBySymbol: {
        ASML: {
          currentPrice: 75,
          bars: [
            { date: "2025-11-30", close: 500 },
            { date: "2025-12-01", close: 100 },
            { date: "2025-12-05", close: 110 },
          ],
        },
      },
    });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.metric).toBeCloseTo(-0.25);
  });

  test("drift is silent without both prices", () => {
    const alerts = evaluatePortfolioAlerts({
      positions: [position("ASML")],
      today: TODAY,
      theses: [{ symbol: "ASML", status: "active", updatedAt: "2025-12-01T00:00:00Z" }],
      pricesBySymbol: { ASML: { currentPrice: 130 } },
    });
    expect(alerts).toEqual([]);
  });

  test("an instrument-key match counts as the active thesis", () => {
    const alerts = evaluatePortfolioAlerts({
      positions: [position("ASML.AS", { instrumentKey: "NL0010273215" })],
      today: TODAY,
      theses: [
        {
          symbol: "ASML",
          instrumentKey: "nl0010273215",
          status: "active",
          updatedAt: "2025-12-01T00:00:00Z",
        },
      ],
    });
    expect(alerts).toEqual([]);
  });

  test("payout above the limit warns only while a dividend is still paid", () => {
    const alerts = evaluatePortfolioAlerts({
      positions: [position("KO"), position("PEP"), position("MO"), position("XOM")],
      today: TODAY,
      fundamentalsBySymbol: {
        KO: { payoutRatio: 1.2, dividendYield: 0.03 },
        PEP: { payoutRatio: 1.2, dividendYield: null },
        MO: { payoutRatio: 1.2, dividendYield: 0 },
        XOM: { payoutRatio: null, dividendYield: 0.04 },
      },
    });
    expect(alerts.map((alert) => alert.id)).toEqual([
      "dividend_sustainability:KO",
      "dividend_sustainability:PEP",
    ]);
    expect(alerts[0]).toMatchObject({
      kind: "dividend_sustainability",
      severity: "warning",
      metric: 1.2,
      threshold: 1,
    });
  });

  test("closed positions are never evaluated", () => {
    const alerts = evaluatePortfolioAlerts({
      positions: [
        position("ASML", { quantity: 0, portfolioWeight: 0.9, marketValue: 1000 }),
        position("KO", { quantity: -1, portfolioWeight: 0.9, marketValue: 1000 }),
      ],
      today: TODAY,
      sectors: [{ sector: "Information Technology", weight: 0.9 }],
    });
    // Sector exposure is portfolio-level, not per position, so it still stands.
    expect(alerts.map((alert) => alert.kind)).toEqual(["concentration_sector"]);
  });

  test("sorts by severity, kind, metric and id deterministically", () => {
    const alerts = evaluatePortfolioAlerts({
      positions: [
        position("A", { portfolioWeight: 0.5 }),
        position("B", { portfolioWeight: 0.1 }),
        position("C", { portfolioWeight: 0.1 }),
        position("D", { portfolioWeight: 0.1 }),
        position("E", { portfolioWeight: 0.1 }),
        position("F", { portfolioWeight: 0.4 }),
        position("G", { portfolioWeight: 0.4 }),
      ],
      today: TODAY,
      earnings: [{ symbol: "D", earningsDate: "2026-01-13" }],
      theses: [
        { symbol: "A", status: "active", updatedAt: "2025-12-01T00:00:00Z" },
        { symbol: "B", status: "active", updatedAt: "2025-12-01T00:00:00Z" },
        { symbol: "C", status: "active", updatedAt: "2025-12-01T00:00:00Z" },
        {
          symbol: "D",
          status: "active",
          updatedAt: "2025-12-01T00:00:00Z",
          referencePrice: 100,
        },
        { symbol: "F", status: "active", updatedAt: "2025-12-01T00:00:00Z" },
        { symbol: "G", status: "active", updatedAt: "2025-12-01T00:00:00Z" },
      ],
      pricesBySymbol: { D: { currentPrice: 150 } },
      fundamentalsBySymbol: { B: { payoutRatio: 2, dividendYield: 0.02 } },
    });
    expect(alerts.map((alert) => alert.id)).toEqual([
      "concentration_holding:A",
      "concentration_holding:F",
      "concentration_holding:G",
      "dividend_sustainability:B",
      "thesis_drift:D",
      "upcoming_earnings:D:2026-01-13",
      "thesis_missing:E",
    ]);
  });

  test("the alert schema round-trips", () => {
    const [alert] = evaluatePortfolioAlerts({
      positions: [position("ASML", { portfolioWeight: 0.3 })],
      today: TODAY,
    });
    const encoded = Schema.encodeSync(PortfolioAlertSchema)(alert!);
    expect(Schema.decodeUnknownSync(PortfolioAlertSchema)(encoded)).toEqual(alert);
  });

  test("the prompt brief is empty for no alerts and one line per alert", () => {
    expect(renderPortfolioAlertsBrief([])).toBe("");
    const alerts = evaluatePortfolioAlerts({
      positions: [position("ASML", { portfolioWeight: 0.3 })],
      today: TODAY,
    });
    const brief = renderPortfolioAlertsBrief(alerts);
    expect(brief.split("\n")).toHaveLength(1);
    expect(brief).toContain("[warning]");
    expect(brief).toContain("ASML");
  });
});
