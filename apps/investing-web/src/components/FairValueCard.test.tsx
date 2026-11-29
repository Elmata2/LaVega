// @vitest-environment jsdom
import type { CompanyFundamentals, FundamentalsPeriod } from "@lavega/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { FairValueCard } from "./FairValueCard.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

afterEach(() => document.body.replaceChildren());

function period(overrides: Partial<FundamentalsPeriod> = {}): FundamentalsPeriod {
  return {
    endDate: "2025-09-30",
    revenue: 400_000_000,
    grossProfit: 200_000_000,
    operatingIncome: 120_000_000,
    netIncome: 100_000_000,
    dilutedEps: 4,
    operatingCashFlow: 120_000_000,
    capitalExpenditure: 20_000_000,
    freeCashFlow: 100_000_000,
    stockholdersEquity: 500_000_000,
    totalDebt: 200_000_000,
    currentAssets: 300_000_000,
    currentLiabilities: 150_000_000,
    dilutedShares: 25_000_000,
    ...overrides,
  };
}

function company(overrides: Partial<CompanyFundamentals> = {}): CompanyFundamentals {
  return {
    symbol: "ACME",
    providerSymbol: "ACME",
    name: "Acme Corp.",
    currency: "USD",
    priceCurrency: "USD",
    sector: "Technology",
    industry: "Software",
    fetchedAt: "2026-11-29T10:00:00.000Z",
    snapshot: {
      price: 100,
      marketCap: 2_000_000_000,
      enterpriseValue: 2_100_000_000,
      trailingPe: 25,
      forwardPe: 22,
      priceToBook: 4,
      pegRatio: 2,
      enterpriseToEbitda: 15,
      dividendYield: 0.01,
      payoutRatio: 0.2,
      beta: 1.2,
      grossMargin: 0.5,
      operatingMargin: 0.3,
      profitMargin: 0.25,
      returnOnEquity: 0.2,
      returnOnAssets: 0.1,
      revenueGrowth: 0.11,
      earningsGrowth: 0.12,
      debtToEquityPercent: 40,
      currentRatio: 2,
      totalCash: 80_000_000,
      totalDebt: 200_000_000,
      freeCashFlow: 100_000_000,
      operatingCashFlow: 120_000_000,
      targetMeanPrice: 120,
      targetLowPrice: 90,
      targetHighPrice: 150,
      analystCount: 12,
    },
    annual: [period(), period({ endDate: "2024-09-30", revenue: 360_000_000 })],
    quarterly: [period()],
    estimates: [],
    ...overrides,
  };
}

function render(fundamentals: CompanyFundamentals): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(<FairValueCard company={fundamentals} />));
  return container;
}

function details(container: HTMLElement): HTMLDetailsElement {
  const found = container.querySelector("details");
  if (!found) throw new Error("No assumptions disclosure");
  return found;
}

test("renders DCF and analyst consensus, and names why peers are unavailable", () => {
  const container = render(company());
  const text = container.textContent ?? "";

  expect(text).toContain("Fair value");
  expect(text).toContain("not a price prediction");
  expect(text).toContain("DCF (5-year FCF)");
  expect(text).toContain("Margin of safety");
  expect(text).toContain("Analyst consensus");
  expect(text).toContain("USD 120");
  expect(text).toContain("Range USD 90 – USD 150");
  expect(text).toContain("12 analysts");

  // Peers are unavailable, but the company's own multiples stay visible.
  expect(text).toContain("Peer multiples");
  expect(text).toContain("No peer median multiples supplied");
  expect(text).toContain("Forward P/E");
  expect(text).toContain("22.0×");
  expect(text).toContain("EV/EBITDA");
  expect(text).toContain("15.0×");
  expect(text).toContain("FCF Yield");
  expect(text).toContain("5.0%");
});

test("DCF unavailable because free cash flow is non-positive", () => {
  const container = render(
    company({
      snapshot: { ...company().snapshot, freeCashFlow: -5_000_000 },
      annual: [period({ freeCashFlow: -5_000_000 })],
    }),
  );
  const text = container.textContent ?? "";

  expect(text).toContain("Unavailable");
  expect(text).toContain("Free cash flow is unavailable or non-positive");
  // The other methods keep their own numbers.
  expect(text).toContain("USD 120");
});

test("DCF unavailable on currency mismatch and the note names both currencies", () => {
  const container = render(company({ currency: "EUR", priceCurrency: "USD" }));
  const text = container.textContent ?? "";

  expect(text).toContain("Statement currency (EUR) differs from price currency (USD)");
  expect(text).toContain("Statements are reported in EUR; the price is quoted in USD");
  expect(text).toContain("Currency basis: price is quoted in USD; statements are reported in EUR");
});

test("assumptions disclosure carries the exact DCF inputs", () => {
  const container = render(company());
  const disclosure = details(container);

  expect(disclosure.open).toBe(false);
  expect(disclosure.querySelector("summary")?.textContent).toContain("Assumptions & method");

  act(() => {
    disclosure.open = true;
  });

  const text = disclosure.textContent ?? "";
  expect(text).toContain("Projection years");
  expect(text).toContain("Base FCF");
  expect(text).toContain("WACC");
  expect(text).toContain("Terminal growth");
  expect(text).toContain("Diluted shares");
  expect(text).toContain("Enterprise value");
  expect(text).toContain("Equity value");
  expect(text).toContain("Net cash");
  expect(text).toContain("revenue CAGR");
});
