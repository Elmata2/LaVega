import { expect, test } from "vitest";
import type { Dividend } from "./dividend.js";
import type { Position, PriceBar, Trade } from "./model.js";
import {
  brokerCostCoverage,
  buildCurrentPositions,
  calculatePositionReturn,
  isClosedPosition,
  isOpenPosition,
} from "./positions.js";

const rates = [
  { base: "EUR", date: "2026-01-02", rates: { USD: 2 } },
  { base: "EUR", date: "2026-01-03", rates: { USD: 1 } },
  { base: "EUR", date: "2026-01-04", rates: { USD: 2 } },
];

const trade = (overrides: Partial<Trade>): Trade => ({
  id: crypto.randomUUID(),
  entity: "Holding BV",
  date: "2026-01-02",
  symbol: "ACME",
  side: "buy",
  quantity: 10,
  price: 10,
  amount: 100,
  currency: "USD",
  commission: 2,
  ...overrides,
});

test("position return uses trade-date FX, average cost, sell fees, and dividends", () => {
  const trades = [
    trade({ id: "buy-1" }),
    trade({ id: "buy-2", date: "2026-01-03", quantity: 2, price: 12, amount: 24, commission: 1 }),
    trade({
      id: "sell",
      date: "2026-01-04",
      side: "sell",
      quantity: 6,
      price: 15,
      amount: 90,
      commission: 3,
    }),
  ];
  const dividends: Dividend[] = [
    {
      id: "dividend",
      entity: "Holding BV",
      broker: "ibkr",
      date: "2026-01-04",
      symbol: "ACME",
      amount: 10,
      currency: "USD",
    },
  ];

  expect(
    calculatePositionReturn(6, 120, trades, dividends, "EUR", rates, {
      valuationDate: "2027-01-02",
    }),
  ).toEqual({
    status: "available",
    remainingCostBasis: 38,
    realizedCostBasisRemoved: 38,
    unrealizedGain: 82,
    realizedGain: 5.5,
    dividendsReceived: 5,
    totalReturn: 92.5,
    totalReturnPercentage: 92.5 / 76,
    sinceFirstBuyPercentage: expect.any(Number),
    firstBuyDate: "2026-01-02",
  });
});

test("a fee in another currency converts from its own, not the trade's", () => {
  // The USD fill pays a 2 EUR fee: 100 USD at 2 USD/EUR = 50 EUR, plus 2 EUR,
  // not plus 1 EUR as a USD reading of the same fee would give.
  const result = calculatePositionReturn(
    10,
    60,
    [trade({ amount: 100, price: 10, commission: 2, commissionCurrency: "EUR" })],
    [],
    "EUR",
    rates,
  );
  expect(result).toMatchObject({
    status: "available",
    remainingCostBasis: 52,
    unrealizedGain: 8,
  });
});

test("position return stays unavailable for incomplete history and a zero denominator", () => {
  expect(calculatePositionReturn(2, 20, [trade({ quantity: 1 })], [], "EUR", rates).status).toBe(
    "missing-cost",
  );
  expect(
    calculatePositionReturn(10, 20, [trade({ commission: null })], [], "EUR", rates).status,
  ).toBe("missing-cost");
  const zero = calculatePositionReturn(
    0,
    0,
    [
      trade({ amount: 0, price: 0, commission: 0 }),
      trade({ side: "sell", amount: 0, price: 0, commission: 0 }),
    ],
    [],
    "EUR",
    rates,
  );
  expect(zero.totalReturnPercentage).toBeNull();
  expect(zero.sinceFirstBuyPercentage).toBeNull();
});

test("a genuinely missing FX rate keeps the missing-fx status and carries no problem", () => {
  const result = calculatePositionReturn(10, 20, [trade({ date: "2099-01-01" })], [], "EUR", rates);
  expect(result).toMatchObject({ status: "missing-fx" });
  expect(result.problem).toBeUndefined();
});

test("an unknown currency degrades to the existing fallback and carries the reason, not missing-fx", () => {
  const result = calculatePositionReturn(10, 20, [trade({ currency: "GBP" })], [], "EUR", rates);
  expect(result.status).not.toBe("missing-fx");
  expect(result.problem).toContain("GBP");
});

test("future-only FX leaves historical basis unknown while current value stays usable", () => {
  const result = buildCurrentPositions({
    positions: [
      {
        entity: "Holding BV",
        symbol: "ACME",
        quantity: 1,
        averagePrice: 100,
        marketPrice: 200,
        marketValue: 200,
        currency: "USD",
        asOf: "2026-09-17",
      },
    ],
    trades: [trade({ date: "2026-01-02", quantity: 1, amount: 100, commission: 0 })],
    dividends: [],
    priceBars: [{ symbol: "ACME", date: "2026-09-17", close: 200, currency: "USD" }],
    presentationCurrency: "EUR",
    fxRates: [{ base: "EUR", date: "2026-09-17", rates: { USD: 2 } }],
    today: "2026-09-17",
  });

  expect(result[0]).toMatchObject({
    marketValue: 100,
    priceStatus: "priced",
    returns: { status: "missing-fx", remainingCostBasis: null },
  });
});

test("unpriced open position retains known realized and dividend components", () => {
  const trades = [
    trade({ id: "buy", quantity: 2, amount: 20, currency: "EUR", commission: 0 }),
    trade({ id: "sell", side: "sell", quantity: 1, amount: 15, currency: "EUR", commission: 1 }),
  ];
  const dividends: Dividend[] = [
    {
      id: "dividend",
      entity: "Holding BV",
      broker: "ibkr",
      date: "2026-01-03",
      symbol: "ACME",
      amount: 2,
      currency: "EUR",
    },
  ];
  expect(calculatePositionReturn(1, null, trades, dividends, "EUR", rates)).toMatchObject({
    status: "unpriced",
    remainingCostBasis: 10,
    realizedGain: 4,
    dividendsReceived: 2,
    unrealizedGain: null,
    totalReturn: null,
  });
});

test("current positions omit closed holdings and expose price quality, EUR weight, and missing FX", () => {
  const positions: Position[] = [
    {
      entity: "Holding BV",
      symbol: "ACME",
      quantity: 6,
      averagePrice: 10,
      marketPrice: 40,
      marketValue: 240,
      currency: "USD",
      asOf: "2026-01-09",
    },
    {
      entity: "Holding BV",
      symbol: "EURCO",
      quantity: 2,
      averagePrice: 10,
      marketPrice: 25,
      marketValue: 50,
      currency: "EUR",
      asOf: "2026-01-09",
    },
    {
      entity: "Holding BV",
      symbol: "CLOSED",
      quantity: 0,
      averagePrice: 10,
      marketPrice: 10,
      marketValue: 0,
      currency: "EUR",
      asOf: "2026-01-09",
    },
  ];
  const trades = [
    trade({ id: "acme", quantity: 6, amount: 60, commission: 0 }),
    trade({
      id: "eurco",
      symbol: "EURCO",
      quantity: 2,
      amount: 20,
      price: 10,
      currency: "EUR",
      commission: 0,
    }),
  ];
  const bars: PriceBar[] = [
    { symbol: "ACME", date: "2026-01-05", close: 40, currency: "USD" },
    { symbol: "EURCO", date: "2026-01-09", close: 25, currency: "EUR" },
  ];
  const dividends: Dividend[] = [
    {
      id: "acme-dividend",
      entity: "Holding BV",
      broker: "ibkr",
      date: "2026-01-04",
      symbol: "ACME",
      amount: 10,
      currency: "EUR",
    },
  ];
  const result = buildCurrentPositions({
    positions,
    trades,
    dividends,
    priceBars: bars,
    presentationCurrency: "EUR",
    fxRates: rates,
    today: "2026-01-09",
  });

  expect(result.map(({ symbol }) => symbol)).toEqual(["ACME", "EURCO"]);
  expect(result[0]).toMatchObject({
    marketValue: 120,
    portfolioWeight: 120 / 170,
    priceStatus: "forward-filled",
  });
  expect(result[1]).toMatchObject({
    marketValue: 50,
    portfolioWeight: 50 / 170,
    priceStatus: "priced",
  });
  const expectedSinceFirstBuy = calculatePositionReturn(
    6,
    120,
    [trades[0]!],
    dividends,
    "EUR",
    rates,
    { valuationDate: "2026-01-05" },
  ).sinceFirstBuyPercentage;
  expect(result[0]!.returns.sinceFirstBuyPercentage).toBeCloseTo(expectedSinceFirstBuy!);

  // A rate object present for the date but not covering USD is a different
  // failure than no rate at all: it must not claim missing-fx (valuation's
  // own price quality is a separate, unrelated bare catch, out of scope here,
  // and still reports missing-fx for the same underlying conversion failure).
  const unknownCurrency = buildCurrentPositions({
    positions: [positions[0]!],
    trades: [trades[0]!],
    dividends: [],
    priceBars: bars,
    presentationCurrency: "EUR",
    fxRates: { base: "EUR", date: "2026-01-01", rates: {} },
    today: "2026-01-09",
  });
  expect(unknownCurrency[0]).toMatchObject({
    marketValue: null,
    portfolioWeight: null,
    priceStatus: "missing-fx",
    returns: { status: "missing-cost" },
  });
  expect(unknownCurrency[0]!.returns.problem).toMatch(/USD/);

  // fxRates undefined is what a failed FX provider actually passes (not an
  // empty rate set), and must fail closed the same way rather than crash.
  const noFxProvider = buildCurrentPositions({
    positions: [positions[0]!],
    trades: [trades[0]!],
    dividends: [],
    priceBars: bars,
    presentationCurrency: "EUR",
    fxRates: undefined,
    today: "2026-01-09",
  });
  expect(noFxProvider[0]).toMatchObject({
    marketValue: null,
    portfolioWeight: null,
    priceStatus: "missing-fx",
    returns: { status: "missing-fx" },
  });

  // A EUR holding needs no conversion, so it prices fine even with no FX rate.
  const eurWithoutFx = buildCurrentPositions({
    positions: [positions[1]!],
    trades: [trades[1]!],
    dividends: [],
    priceBars: bars,
    presentationCurrency: "EUR",
    fxRates: undefined,
    today: "2026-01-09",
  });
  expect(eurWithoutFx[0]).toMatchObject({ marketValue: 50, priceStatus: "priced" });
});

test("price becomes unknown after five business days", () => {
  const position: Position = {
    entity: "Holding BV",
    symbol: "ACME",
    quantity: 1,
    averagePrice: 10,
    marketPrice: 10,
    marketValue: 10,
    currency: "EUR",
    asOf: "2026-01-13",
  };
  const result = buildCurrentPositions({
    positions: [position],
    trades: [trade({ quantity: 1, amount: 10, currency: "EUR", commission: 0 })],
    dividends: [],
    priceBars: [{ symbol: "ACME", date: "2026-01-02", close: 10, currency: "EUR" }],
    presentationCurrency: "EUR",
    fxRates: rates,
    today: "2026-01-13",
  });
  expect(result[0]).toMatchObject({
    marketValue: null,
    portfolioWeight: null,
    priceStatus: "unpriced",
    returns: { status: "unpriced" },
  });
});

test("a holding whose order history misses fills falls back to the broker average", () => {
  const partial = [trade({ id: "buy-1", quantity: 4, amount: 40 })];
  const dividends: Dividend[] = [
    {
      id: "dividend",
      entity: "Holding BV",
      broker: "trading212",
      date: "2026-01-03",
      symbol: "ACME",
      amount: 3,
      currency: "EUR",
    },
  ];
  const brokerCost = {
    status: "complete" as const,
    heldQuantity: 10,
    legs: [{ amount: 120, currency: "USD", date: "2026-01-03" }],
  };

  expect(
    calculatePositionReturn(10, 200, partial, dividends, "EUR", rates, { brokerCost }),
  ).toEqual({
    status: "broker-unrealized",
    remainingCostBasis: 120,
    realizedCostBasisRemoved: null,
    unrealizedGain: 80,
    realizedGain: null,
    dividendsReceived: 3,
    totalReturn: null,
    totalReturnPercentage: null,
    sinceFirstBuyPercentage: null,
    firstBuyDate: "2026-01-02",
  });
});

test("without a broker average an unreconciled holding still reports missing-cost", () => {
  const partial = [trade({ id: "buy-1", quantity: 4, amount: 40 })];

  expect(calculatePositionReturn(10, 200, partial, [], "EUR", rates)).toMatchObject({
    status: "missing-cost",
    remainingCostBasis: null,
    totalReturn: null,
  });
});

test("a pie leg and a direct holding in one instrument sum into one cost basis", () => {
  const position = (overrides: Partial<Position>): Position => ({
    entity: "Holding BV",
    symbol: "ACME",
    quantity: 4,
    averagePrice: 20,
    brokerCost: { status: "known", amount: 80, currency: "EUR" },
    marketPrice: null,
    marketValue: null,
    currency: "EUR",
    asOf: "2026-01-03",
    ...overrides,
  });
  const bars: PriceBar[] = [{ symbol: "ACME", date: "2026-01-03", close: 30, currency: "EUR" }];

  const [merged] = buildCurrentPositions({
    positions: [
      position({}),
      position({
        quantity: 6,
        averagePrice: 25,
        brokerCost: { status: "known", amount: 150, currency: "EUR" },
      }),
    ],
    trades: [],
    dividends: [],
    priceBars: bars,
    presentationCurrency: "EUR",
    fxRates: rates,
    today: "2026-01-03",
  });

  expect(merged).toMatchObject({
    quantity: 10,
    marketValue: 300,
    returns: { status: "broker-unrealized", remainingCostBasis: 230, unrealizedGain: 70 },
  });
});

test("unknown nonzero broker cost makes aggregate basis unavailable", () => {
  const positions: Position[] = [
    {
      entity: "Holding BV",
      symbol: "ACME",
      quantity: 1,
      brokerCost: { status: "known", amount: 10, currency: "EUR" },
      averagePrice: 10,
      marketPrice: null,
      marketValue: null,
      currency: "EUR",
      asOf: "2026-01-03",
    },
    {
      entity: "Holding BV",
      symbol: "ACME",
      quantity: 1,
      brokerCost: { status: "unknown", reason: "not-reported" },
      averagePrice: null,
      marketPrice: null,
      marketValue: null,
      currency: "EUR",
      asOf: "2026-01-03",
    },
  ];
  const [result] = buildCurrentPositions({
    positions,
    trades: [],
    dividends: [],
    priceBars: [{ symbol: "ACME", date: "2026-01-03", close: 20, currency: "EUR" }],
    presentationCurrency: "EUR",
    fxRates: rates,
    today: "2026-01-03",
  });

  expect(result).toMatchObject({
    marketValue: 40,
    returns: { status: "missing-cost", remainingCostBasis: null, totalReturn: null },
  });
});

test("zero-quantity unknown broker cost does not invalidate held basis", () => {
  expect(
    brokerCostCoverage([
      {
        entity: "Holding BV",
        symbol: "ACME",
        quantity: 1,
        brokerCost: { status: "known", amount: 10, currency: "EUR" },
        averagePrice: 10,
        marketPrice: null,
        marketValue: null,
        currency: "EUR",
        asOf: "2026-01-03",
      },
      {
        entity: "Holding BV",
        symbol: "ACME",
        quantity: 0,
        brokerCost: { status: "unknown", reason: "not-reported" },
        averagePrice: null,
        marketPrice: null,
        marketValue: null,
        currency: "EUR",
        asOf: "2026-01-03",
      },
    ]),
  ).toEqual({
    status: "complete",
    heldQuantity: 1,
    legs: [{ amount: 10, currency: "EUR", date: "2026-01-03" }],
  });
});

test("broker cost converts wallet currency once", () => {
  expect(
    calculatePositionReturn(
      1,
      200,
      [],
      [],
      "USD",
      [{ base: "EUR", date: "2026-01-03", rates: { USD: 2 } }],
      {
        brokerCost: {
          status: "complete",
          heldQuantity: 1,
          legs: [{ amount: 90, currency: "EUR", date: "2026-01-03" }],
        },
      },
    ),
  ).toMatchObject({
    status: "broker-unrealized",
    remainingCostBasis: 180,
    unrealizedGain: 20,
    totalReturn: null,
  });
});

test("isOpenPosition / isClosedPosition treat zero and float-dust quantities as closed", () => {
  expect(isOpenPosition({ quantity: 5 })).toBe(true);
  expect(isOpenPosition({ quantity: -2 })).toBe(true);
  expect(isOpenPosition({ quantity: 0 })).toBe(false);
  expect(isOpenPosition({ quantity: 1e-12 })).toBe(false);
  expect(isOpenPosition({ quantity: Number.NaN })).toBe(false);
  expect(isClosedPosition({ quantity: 0 })).toBe(true);
  expect(isClosedPosition({ quantity: 1e-12 })).toBe(true);
  expect(isClosedPosition({ quantity: 0.0001 })).toBe(false);
});
