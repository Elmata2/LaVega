import { expect, test } from "vitest";
import type { Position, PriceBar, Trade } from "./model.js";
import { inCurrentShareUnits } from "./splits.js";

const trade = (id: string, date: string, quantity: number, price: number | null): Trade => ({
  id,
  entity: "personal",
  broker: "trading212",
  date,
  symbol: "IBKR_US_EQ",
  side: "buy",
  quantity,
  price,
  amount: price === null ? null : quantity * price,
  currency: "USD",
  commission: 0,
});

const bar = (symbol: string, date: string, split?: number): PriceBar => ({
  symbol,
  date,
  close: 10,
  currency: "USD",
  ...(split === undefined ? {} : { split }),
});

const position = (overrides: Partial<Position> & Pick<Position, "symbol" | "asOf">): Position => ({
  entity: "personal",
  quantity: 1,
  averagePrice: 100,
  marketPrice: 100,
  marketValue: 100,
  currency: "USD",
  ...overrides,
});

const bars: PriceBar[] = [
  { symbol: "IBKR_US_EQ", date: "2025-06-17", close: 50, currency: "USD", split: 1 },
  { symbol: "IBKR_US_EQ", date: "2025-06-18", close: 51, currency: "USD", split: 4 },
  { symbol: "OTHER", date: "2025-06-18", close: 10, currency: "USD", split: 2 },
];

test("scales trades before a split into today's share units", () => {
  const { trades } = inCurrentShareUnits(
    [],
    [trade("before", "2025-06-17", 0.1, 200), trade("on", "2025-06-18", 0.15, 52)],
    bars,
  );

  expect(trades).toMatchObject([
    { id: "before", quantity: 0.4, price: 50, amount: 20 },
    { id: "on", quantity: 0.15, price: 52 },
  ]);
});

test("scales a broker snapshot taken before a split", () => {
  const snapshot: Position = {
    entity: "personal",
    symbol: "IBKR_US_EQ",
    quantity: 1,
    averagePrice: 200,
    marketPrice: 200,
    marketValue: 200,
    currency: "USD",
    asOf: "2025-06-17",
  };
  const { positions } = inCurrentShareUnits(
    [snapshot, { ...snapshot, asOf: "2025-06-18" }],
    [],
    bars,
  );

  expect(positions.map(({ quantity, averagePrice }) => ({ quantity, averagePrice }))).toEqual([
    { quantity: 4, averagePrice: 50 },
    { quantity: 1, averagePrice: 200 },
  ]);
});

test("returns the same records when no split applies", () => {
  const trades = [trade("after", "2025-07-01", 1, 60)];

  expect(inCurrentShareUnits([], trades, bars).trades[0]).toBe(trades[0]);
});

test("returns the original position object when no split applies", () => {
  const snapshot = position({ symbol: "IBKR_US_EQ", asOf: "2025-07-01" });

  expect(inCurrentShareUnits([snapshot], [], bars).positions[0]).toBe(snapshot);
});

test("ignores bars whose split marks nothing (absent, 1, 0, or negative)", () => {
  const snapshot = position({ symbol: "IBKR_US_EQ", asOf: "2025-06-17" });
  const { positions } = inCurrentShareUnits(
    [snapshot],
    [],
    [
      bar("IBKR_US_EQ", "2025-06-18"),
      bar("IBKR_US_EQ", "2025-06-19", 1),
      bar("IBKR_US_EQ", "2025-06-20", 0),
      bar("IBKR_US_EQ", "2025-06-21", -2),
    ],
  );

  expect(positions[0]).toBe(snapshot);
});

test("does not apply a split dated on the record's own day", () => {
  const snapshot = position({ symbol: "IBKR_US_EQ", asOf: "2025-06-18" });
  const { positions } = inCurrentShareUnits([snapshot], [], [bar("IBKR_US_EQ", "2025-06-18", 4)]);

  expect(positions[0]).toBe(snapshot);
});

test("multiplies every split that takes effect after the record date", () => {
  const snapshot = position({
    symbol: "IBKR_US_EQ",
    asOf: "2025-01-01",
    quantity: 1,
    averagePrice: 600,
    marketPrice: 90,
  });
  const { positions } = inCurrentShareUnits(
    [snapshot],
    [],
    [bar("IBKR_US_EQ", "2025-06-17", 2), bar("IBKR_US_EQ", "2025-09-01", 3)],
  );

  expect(positions[0]).toMatchObject({ quantity: 6, averagePrice: 100, marketPrice: 15 });
});

test("scales marketPrice by the split ratio and keeps an unknown price null", () => {
  const before = "2025-06-17";
  const { positions } = inCurrentShareUnits(
    [
      position({ symbol: "IBKR_US_EQ", asOf: before, marketPrice: 200, averagePrice: 240 }),
      position({ symbol: "IBKR_US_EQ", asOf: before, marketPrice: null, averagePrice: null }),
    ],
    [],
    [bar("IBKR_US_EQ", "2025-06-18", 4)],
  );

  expect(positions[0]).toMatchObject({ quantity: 4, marketPrice: 50, averagePrice: 60 });
  expect(positions[1].quantity).toBe(4);
  expect(positions[1].marketPrice).toBeNull();
  expect(positions[1].averagePrice).toBeNull();
});

test("scales a trade price by the split ratio and keeps an unknown price null", () => {
  const { trades } = inCurrentShareUnits(
    [],
    [trade("priced", "2025-06-17", 0.1, 200), trade("unpriced", "2025-06-17", 0.1, null)],
    [bar("IBKR_US_EQ", "2025-06-18", 4)],
  );

  expect(trades[0]).toMatchObject({ quantity: 0.4, price: 50 });
  expect(trades[1]).toMatchObject({ quantity: 0.4, price: null });
});

test("each symbol keeps its own split history", () => {
  const ibkrBefore = position({ symbol: "IBKR_US_EQ", asOf: "2025-06-17" });
  const otherBefore = position({ symbol: "OTHER", asOf: "2025-06-17" });
  const { positions } = inCurrentShareUnits(
    [ibkrBefore, otherBefore],
    [],
    [bar("IBKR_US_EQ", "2025-06-18", 4), bar("OTHER", "2025-06-18", 2)],
  );

  expect(positions.map((entry) => entry.quantity)).toEqual([4, 2]);
});

test("returns empty output for empty input", () => {
  expect(inCurrentShareUnits([], [], [])).toEqual({ positions: [], trades: [] });
});
