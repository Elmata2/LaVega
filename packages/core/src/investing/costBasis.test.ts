import { expect, test } from "vitest";
import type { Position, Trade } from "./model.js";
import { calculatePositionReturn } from "./positions.js";
import {
  addPricedUnits,
  addUnknownUnits,
  applyBuy,
  applySell,
  applySplit,
  averageCost,
  carryForwardCostBasis,
  createLotBook,
  openLotQuantity,
  poolCost,
  reconcileCostBasis,
  replayCostBasis,
  selectCostBasis,
  type CostBasisReplay,
  type CostBasisUnknownReason,
} from "./costBasis.js";

/* Hand-calculated fixtures from Sure's lot book (commit 562fe09,
 * `app/models/holding/lot_book.rb`) and its edge tests
 * (`test/models/holding/lot_book_test.rb`). Every number below is arithmetic
 * that a reader can check on paper; that is the point of the port. */

const trade = (overrides: Partial<Trade>): Trade => ({
  id: crypto.randomUUID(),
  entity: "Holding BV",
  date: "2026-01-02",
  symbol: "ACME",
  side: "buy",
  quantity: 10,
  price: 10,
  amount: 100,
  currency: "EUR",
  commission: 0,
  ...overrides,
});

test("moving average: buys average, a sell leaves the per-share average unchanged", () => {
  const book = createLotBook();
  applyBuy(book, { quantity: 10, unitCost: 100, acquiredOn: "2026-01-02", sourceId: "b1" });
  applyBuy(book, { quantity: 10, unitCost: 120, acquiredOn: "2026-01-03", sourceId: "b2" });

  // (10 × 100 + 10 × 120) / 20 = 110 per share.
  expect(poolCost(book)).toBe(2200);
  expect(openLotQuantity(book)).toBe(20);
  expect(averageCost(book)).toBe(110);

  applySell(book, 5);

  // 5 × 110 = 550 relieved; 1650 / 15 = 110, so the average did not move.
  expect(poolCost(book)).toBe(1650);
  expect(openLotQuantity(book)).toBe(15);
  expect(averageCost(book)).toBe(110);
});

test("acquisition fee is part of the basis, not a separate return cost", () => {
  const book = createLotBook();
  // Sure folds a buy fee into the effective price: price + fee / qty.
  applyBuy(book, { quantity: 10, unitCost: 100 + 10 / 10 });
  expect(poolCost(book)).toBe(1010);
  expect(averageCost(book)).toBe(101);
});

test("a full liquidation resets the pool, so a repurchase starts from a clean basis", () => {
  const book = createLotBook();
  applyBuy(book, { quantity: 10, unitCost: 100 });
  applySell(book, 10);

  expect(poolCost(book)).toBe(0);
  expect(openLotQuantity(book)).toBe(0);
  expect(averageCost(book)).toBeNull();

  applyBuy(book, { quantity: 5, unitCost: 30 });
  // Not 5 × 30 plus a float remainder of the closed pool.
  expect(poolCost(book)).toBe(150);
  expect(averageCost(book)).toBe(30);
});

test("an oversell is capped at the held quantity and never leaves a negative pool", () => {
  const book = createLotBook();
  applyBuy(book, { quantity: 10, unitCost: 100 });
  applySell(book, 15);

  expect(openLotQuantity(book)).toBe(0);
  expect(poolCost(book)).toBe(0);
  expect(averageCost(book)).toBeNull();
});

test("a transfer-in makes the whole position's basis unknown, even with priced units held", () => {
  const book = createLotBook();
  applyBuy(book, { quantity: 5, unitCost: 20 });
  addUnknownUnits(book, 5);
  expect(averageCost(book)).toBeNull();

  const replay = replayCostBasis({
    trades: [
      trade({ id: "buy", quantity: 5, price: 20, amount: 100 }),
      trade({ id: "transfer", side: "other", quantity: 5, price: null, amount: null }),
    ],
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: 10,
  });
  expect(replay).toMatchObject({ status: "unknown", reason: "transfer-in" });
});

test("an outbound transfer relieves at the running average like a sell", () => {
  const replay = replayCostBasis({
    trades: [
      trade({ id: "buy", quantity: 10, price: 10, amount: 100 }),
      // LaVega has no signed amount for `other`; the sign of quantity carries
      // the direction, as `normalizeTradeQuantity` preserves it.
      trade({ id: "transfer-out", side: "other", quantity: -4, price: null, amount: null }),
    ],
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: 6,
  });
  expect(replay).toMatchObject({ status: "known", quantity: 6, totalCost: 60, averageCost: 10 });
});

test("the unknown mark releases only on a genuine downward crossing through zero", () => {
  // Transfer-in while holding, then sell everything: the mark clears, so the
  // next buy has a knowable basis.
  const replay = replayCostBasis({
    trades: [
      trade({ id: "buy", quantity: 5, price: 20, amount: 100 }),
      trade({ id: "transfer-in", side: "other", quantity: 5, price: null, amount: null }),
      trade({ id: "sell-all", side: "sell", quantity: 10, price: 30, amount: 300 }),
      trade({ id: "rebuy", date: "2026-02-01", quantity: 1, price: 30, amount: 30 }),
    ],
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: 1,
  });
  expect(replay).toMatchObject({ status: "known", quantity: 1, totalCost: 30, averageCost: 30 });
});

test("a split restates quantities and per-share cost exactly, keeping total cost", () => {
  const book = createLotBook();
  applyBuy(book, { quantity: 10, unitCost: 20 });
  applySplit(book, 2);

  expect(openLotQuantity(book)).toBe(20);
  expect(poolCost(book)).toBe(200);
  expect(averageCost(book)).toBe(10);
  expect(book.lots[0]?.unitCost).toBe(10);

  applySell(book, 10);
  // Half the restated units relieve half the unchanged total cost.
  expect(poolCost(book)).toBe(100);
  expect(openLotQuantity(book)).toBe(10);
  expect(averageCost(book)).toBe(10);
});

test("replaying raw trades restates a split at its ex-date before that day's trades", () => {
  const replay = replayCostBasis({
    trades: [
      trade({ id: "buy", date: "2026-01-02", quantity: 10, price: 20, amount: 200 }),
      trade({ id: "sell", date: "2026-01-20", side: "sell", quantity: 10, price: 30, amount: 300 }),
    ],
    splits: [{ date: "2026-01-10", ratio: 2 }],
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: 10,
  });
  // 20 shares after the split; selling 10 relieves 100 of the 200 cost.
  expect(replay).toMatchObject({ status: "known", quantity: 10, totalCost: 100, averageCost: 10 });
});

test("a trade-date without an FX rate makes the basis unknown, never converted 1:1", () => {
  const rates = [{ base: "EUR", date: "2026-01-02", rates: { USD: 2 } }];
  const replay = replayCostBasis({
    trades: [trade({ date: "2025-01-02", currency: "USD" })],
    presentationCurrency: "EUR",
    fxRates: rates,
    expectedQuantity: 10,
  });
  expect(replay).toMatchObject({ status: "unknown", reason: "missing-fx" });
});

test("a fee booked in another currency converts from its own currency", () => {
  /* DeGiro fees a USD fill in the account's EUR. Reading the fee as USD would
   * divide it again, understating the basis that the fee really adds. */
  const rates = [{ base: "EUR", date: "2026-01-02", rates: { USD: 2 } }];
  const replay = replayCostBasis({
    trades: [
      trade({ amount: 100, price: 10, currency: "USD", commission: 2, commissionCurrency: "EUR" }),
    ],
    presentationCurrency: "EUR",
    fxRates: rates,
    expectedQuantity: 10,
  });
  // 100 USD at 2 USD/EUR = 50 EUR, plus the 2 EUR fee as booked (not 1 EUR).
  expect(replay).toMatchObject({ status: "known", totalCost: 52, averageCost: 5.2 });
});

test("missing history, price or fee each carry their own typed reason", () => {
  const replay = (trades: Trade[]) =>
    replayCostBasis({ trades, presentationCurrency: "EUR", fxRates: undefined });
  expect(replay([])).toMatchObject({ status: "unknown", reason: "no-history" });
  expect(replay([trade({ amount: null, price: null })])).toMatchObject({
    status: "unknown",
    reason: "missing-price",
  });
  expect(replay([trade({ commission: null })])).toMatchObject({
    status: "unknown",
    reason: "missing-fee",
  });
  expect(
    replayCostBasis({
      trades: [trade({ quantity: 1 })],
      presentationCurrency: "EUR",
      fxRates: undefined,
      expectedQuantity: 10,
    }),
  ).toMatchObject({ status: "unknown", reason: "quantity-mismatch" });
});

test("the lot book reconciles with calculatePositionReturn for trade-only books", () => {
  const trades = [
    trade({ id: "b1", quantity: 10, price: 100, amount: 1000, commission: 2 }),
    trade({ id: "b2", date: "2026-01-03", quantity: 2, price: 120, amount: 240, commission: 1 }),
    trade({
      id: "s1",
      date: "2026-01-04",
      side: "sell",
      quantity: 6,
      price: 150,
      amount: 900,
      commission: 3,
    }),
  ];
  const returns = calculatePositionReturn(6, 480, trades, [], "EUR", undefined);
  const replay = replayCostBasis({
    trades,
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: 6,
  });
  expect(replay.status).toBe("known");
  if (replay.status !== "known") return;
  // Byte-for-byte the same arithmetic: same buys, same average-cost relief.
  expect(replay.totalCost).toBe(returns.remainingCostBasis);
  expect(replay.averageCost).toBe(returns.remainingCostBasis! / 6);
});

/* Provenance (WS4.2): priority manual > calculated > provider, with a lock. */

const calculated = (totalCost: number): CostBasisReplay => ({
  status: "known",
  totalCost,
  quantity: 1,
  averageCost: totalCost,
  firstBuyDate: "2026-01-02",
});
const unknown = (reason: CostBasisUnknownReason): CostBasisReplay => ({
  status: "unknown",
  reason,
  firstBuyDate: null,
});

test("basis source priority is manual > calculated > provider, and a lock keeps manual", () => {
  const provider = {
    status: "complete" as const,
    legs: [{ amount: 70, currency: "EUR", date: "2026-01-01" }],
  };
  const manual = (locked: boolean) => ({
    legs: [{ amountCents: 9900, currency: "EUR", date: "2026-01-01", locked }],
  });

  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: undefined,
      manual: manual(true),
      calculated: calculated(100),
      provider,
    }),
  ).toMatchObject({ status: "known", source: "manual", amountCents: 9900, locked: true });

  // An unlocked manual value is the user opting into recalculation, so the
  // calculated basis replaces it.
  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: undefined,
      manual: manual(false),
      calculated: calculated(100),
      provider,
    }),
  ).toMatchObject({ status: "known", source: "calculated", amountCents: 10000, locked: false });

  // Calculated outranks provider, but a provider basis is better than unknown.
  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: undefined,
      calculated: calculated(100),
      provider,
    }),
  ).toMatchObject({ status: "known", source: "calculated" });
  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: undefined,
      calculated: unknown("no-history"),
      provider,
    }),
  ).toMatchObject({ status: "known", source: "provider", amountCents: 7000 });
});

test("an unknown basis is null with a typed reason, never a guessed number", () => {
  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: undefined,
      calculated: unknown("transfer-in"),
      provider: { status: "incomplete" },
    }),
  ).toMatchObject({ status: "unknown", source: null, amountCents: null, reason: "transfer-in" });

  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: undefined,
      calculated: unknown("no-history"),
      provider: { status: "incomplete" },
    }),
  ).toMatchObject({ status: "unknown", reason: "provider-incomplete" });

  // No rate for the provider legs: null, never the raw number.
  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: [{ base: "EUR", date: "2025-01-01", rates: { USD: 2 } }],
      calculated: unknown("transfer-in"),
      provider: { status: "complete", legs: [{ amount: 50, currency: "USD", date: "2026-09-01" }] },
    }),
  ).toMatchObject({ status: "unknown", reason: "transfer-in" });

  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: [{ base: "EUR", date: "2025-01-01", rates: { USD: 2 } }],
      calculated: unknown("no-history"),
      provider: { status: "complete", legs: [{ amount: 50, currency: "USD", date: "2026-09-01" }] },
    }),
  ).toMatchObject({ status: "unknown", reason: "missing-fx", amountCents: null });
});

test("the reconciler never overwrites a lock, clears stale calculated basis, and treats provider zero as unknown", () => {
  const existing = {
    amountCents: 9900,
    currency: "EUR",
    source: "manual" as const,
    locked: true,
  };
  expect(
    reconcileCostBasis(existing, { source: "calculated", amountCents: 12000, currency: "EUR" }),
  ).toEqual({ value: existing, updated: false });

  // Provider 0 is "unknown", not a free position.
  expect(reconcileCostBasis(null, { source: "provider", amountCents: 0, currency: "EUR" })).toEqual(
    { value: null, updated: false },
  );

  // A transfer-in clears a stale calculated figure; manual and provider stay.
  expect(
    reconcileCostBasis(
      { amountCents: 10000, currency: "EUR", source: "calculated", locked: false },
      { source: "calculated", amountCents: null, currency: "EUR" },
    ),
  ).toEqual({ value: null, updated: true });

  // Unlocked manual is replaceable only by calculated, per Sure.
  expect(
    reconcileCostBasis(
      { amountCents: 10000, currency: "EUR", source: "manual", locked: false },
      { source: "provider", amountCents: 20000, currency: "EUR" },
    ).updated,
  ).toBe(false);
  expect(
    reconcileCostBasis(
      { amountCents: 10000, currency: "EUR", source: "manual", locked: false },
      { source: "calculated", amountCents: 20000, currency: "EUR" },
    ),
  ).toEqual({
    value: { amountCents: 20000, currency: "EUR", source: "calculated", locked: false },
    updated: true,
  });

  // A same-value same-source write is a no-op.
  expect(
    reconcileCostBasis(
      { amountCents: 10000, currency: "EUR", source: "calculated", locked: false },
      { source: "calculated", amountCents: 10000, currency: "EUR" },
    ).updated,
  ).toBe(false);
});

test("a sync carries a manual basis and lock forward, and only carries provider basis when nothing moved", () => {
  const stored: Position[] = [
    {
      entity: "personal",
      broker: "ibkr",
      account: "U1",
      symbol: "ACME",
      quantity: 10,
      averagePrice: 100,
      marketPrice: 110,
      marketValue: 1100,
      currency: "EUR",
      asOf: "2026-01-01",
      brokerCost: { status: "known", amount: 1000, currency: "EUR" },
      manualCostBasis: { amountCents: 123400, currency: "EUR", locked: true },
    },
    {
      entity: "personal",
      broker: "ibkr",
      account: "U1",
      symbol: "BETA",
      quantity: 3,
      averagePrice: 10,
      marketPrice: 10,
      marketValue: 30,
      currency: "EUR",
      asOf: "2026-01-01",
      brokerCost: { status: "known", amount: 30, currency: "EUR" },
    },
  ];
  const incoming: Position[] = [
    {
      ...stored[0]!,
      quantity: 12,
      asOf: "2026-01-02",
      brokerCost: { status: "unknown", reason: "not-reported" },
      manualCostBasis: undefined,
    },
    {
      ...stored[1]!,
      quantity: 3,
      asOf: "2026-01-02",
      brokerCost: { status: "unknown", reason: "not-reported" },
    },
  ];

  const carried = carryForwardCostBasis(stored, incoming);
  // A manual value and its lock survive a provider sync.
  expect(carried[0]?.manualCostBasis).toEqual({
    amountCents: 123400,
    currency: "EUR",
    locked: true,
  });
  // The quantity changed, so an old total basis would be a stale number.
  expect(carried[0]?.brokerCost).toEqual({ status: "unknown", reason: "not-reported" });
  // Nothing moved, so the provider basis carries forward.
  expect(carried[1]?.brokerCost).toEqual({ status: "known", amount: 30, currency: "EUR" });
});

test("partial sell of mixed priced + transferred-in units preserves unknownCost until full liquidation", () => {
  const book = createLotBook();
  applyBuy(book, { quantity: 10, unitCost: 20 });
  addUnknownUnits(book, 5);
  applySell(book, 10);

  expect(openLotQuantity(book)).toBeCloseTo(5, 8);
  expect(book.unknownCost).toBe(true);
  expect(averageCost(book)).toBeNull();

  const replay = replayCostBasis({
    trades: [
      trade({ id: "b1", date: "2026-01-02", quantity: 10, price: 20, amount: 200 }),
      trade({
        id: "t1",
        date: "2026-01-03",
        side: "other",
        quantity: 5,
        price: null,
        amount: null,
      }),
      trade({ id: "s1", date: "2026-01-04", side: "sell", quantity: 10, price: 25, amount: 250 }),
    ],
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: 5,
  });
  expect(replay).toMatchObject({ status: "unknown", reason: "transfer-in" });
});

test("reconcileCostBasis allows manual override and unlock of a locked manual basis", () => {
  const locked = {
    amountCents: 9900,
    currency: "EUR",
    source: "manual" as const,
    locked: true,
  };
  expect(
    reconcileCostBasis(locked, { source: "manual", amountCents: 12500, currency: "EUR" }),
  ).toEqual({
    value: { amountCents: 12500, currency: "EUR", source: "manual", locked: true },
    updated: true,
  });
  expect(
    reconcileCostBasis(locked, {
      source: "manual",
      amountCents: 9900,
      currency: "EUR",
      locked: false,
    }),
  ).toEqual({
    value: { amountCents: 9900, currency: "EUR", source: "manual", locked: false },
    updated: true,
  });
});

/* ---------------------------------------------------------------------------
 * Mutation hardening: epsilon boundaries, lot provenance, and sync edges.
 * EPSILON in the source is 1e-9, so a quantity of exactly 1e-9 is the one
 * value that tells `>` apart from `>=` without guessing at float rounding.
 * ------------------------------------------------------------------------- */

test("priced and unknown units ignore zero, negative and sub-epsilon quantities", () => {
  const book = createLotBook();
  addPricedUnits(book, { quantity: 0, cost: 10 });
  addPricedUnits(book, { quantity: -5, cost: 10 });
  addPricedUnits(book, { quantity: 1e-9, cost: 1 });
  expect(book.lots).toHaveLength(0);
  expect(book.totalQuantity).toBe(0);
  expect(book.totalCost).toBe(0);

  applyBuy(book, { quantity: 0, unitCost: 10 });
  applyBuy(book, { quantity: -1, unitCost: 10 });
  applyBuy(book, { quantity: 1e-9, unitCost: 10 });
  expect(book.lots).toHaveLength(0);

  addUnknownUnits(book, 0);
  addUnknownUnits(book, -2);
  addUnknownUnits(book, 1e-9);
  expect(book.lots).toHaveLength(0);
  expect(book.unknownCost).toBe(false);
});

test("a priced lot keeps sourceId and acquiredOn, and nulls them when absent", () => {
  const book = createLotBook();
  addPricedUnits(book, { quantity: 10, cost: 100, sourceId: "b1", acquiredOn: "2026-01-02" });
  addPricedUnits(book, { quantity: 1, cost: 2 });
  expect(book.lots[0]).toEqual({
    sourceId: "b1",
    acquiredOn: "2026-01-02",
    quantity: 10,
    unitCost: 10,
  });
  expect(book.lots[1]).toEqual({ sourceId: null, acquiredOn: null, quantity: 1, unitCost: 2 });

  const bought = createLotBook();
  applyBuy(bought, { quantity: 2, unitCost: 5, sourceId: "b2", acquiredOn: "2026-01-03" });
  expect(bought.lots[0]).toMatchObject({ sourceId: "b2", acquiredOn: "2026-01-03" });
  applyBuy(bought, { quantity: 2, unitCost: 5 });
  expect(bought.lots[1]).toMatchObject({ sourceId: null, acquiredOn: null });
});

test("unknown units keep their provenance, and zero or negative sells are no-ops", () => {
  const book = createLotBook();
  addUnknownUnits(book, 4, { sourceId: "t1", acquiredOn: "2026-01-04" });
  expect(book.lots[0]).toEqual({
    sourceId: "t1",
    acquiredOn: "2026-01-04",
    quantity: 4,
    unitCost: null,
  });

  const priced = createLotBook();
  applyBuy(priced, { quantity: 10, unitCost: 100 });
  applySell(priced, 0);
  applySell(priced, -5);
  applySell(priced, 1e-9);
  expect(poolCost(priced)).toBe(1000);
  expect(openLotQuantity(priced)).toBe(10);
});

test("average cost is null for an unknown or sub-epsilon pool", () => {
  const book = createLotBook();
  book.totalQuantity = 1e-9;
  book.totalCost = 1;
  expect(averageCost(book)).toBeNull();

  book.totalQuantity = 10;
  book.unknownCost = true;
  expect(averageCost(book)).toBeNull();
});

test("pro-rata relief settles rounding drift on the last lot", () => {
  const book = createLotBook();
  applyBuy(book, { quantity: 0.001, unitCost: 1 });
  applyBuy(book, { quantity: 0.001, unitCost: 1 });
  applyBuy(book, { quantity: 1e7, unitCost: 1 });
  applySell(book, 1000);

  // Two dust lots and one large lot: scaling alone leaves 1.86e-9 of drift.
  expect(openLotQuantity(book)).toBe(9999000.002);
  // The drift lands on the LAST lot, not on the first two or the total.
  expect(book.lots.at(-1)?.quantity).toBe(9999000.000000201);
});

test("relief drops lots that shrink to dust and clears a fully relieved book", () => {
  const book = createLotBook();
  applyBuy(book, { quantity: 1, unitCost: 100 });
  applyBuy(book, { quantity: 1, unitCost: 100 });
  applySell(book, 2 - 2e-9);

  expect(openLotQuantity(book)).toBe(0);
  expect(poolCost(book)).toBe(0);
  expect(averageCost(book)).toBeNull();
});

test("a lot left at exactly the epsilon boundary is dropped", () => {
  const book = createLotBook();
  applyBuy(book, { quantity: 2e-9, unitCost: 1 });
  applyBuy(book, { quantity: 2e-9, unitCost: 1 });
  applySell(book, 2e-9);

  // 4e-9 held, 2e-9 sold: each lot lands on exactly 1e-9 and must go.
  expect(openLotQuantity(book)).toBe(0);
});

test("a sell leaves the pool alone when the priced pool is sub-epsilon", () => {
  const book = createLotBook();
  book.lots = [{ sourceId: null, acquiredOn: null, quantity: 1, unitCost: 5 }];
  book.totalQuantity = 1e-9;
  book.totalCost = 5;

  applySell(book, 0.5);

  expect(book.totalQuantity).toBe(1e-9);
  expect(poolCost(book)).toBe(5);
  expect(openLotQuantity(book)).toBe(0.5);
});

test("an unknown-cost sell scales the priced pool pro rata instead of relieving at the average", () => {
  const book = createLotBook();
  applyBuy(book, { quantity: 10, unitCost: 20 });
  addUnknownUnits(book, 10);
  applySell(book, 10);

  // Half the open units left, so half the priced pool and half its cost stay.
  expect(openLotQuantity(book)).toBe(10);
  expect(book.totalQuantity).toBe(5);
  expect(poolCost(book)).toBe(100);
});

test("an unknown-cost sell clears a priced pool that falls to epsilon", () => {
  const book = createLotBook();
  book.lots = [
    { sourceId: "b1", acquiredOn: null, quantity: 10, unitCost: 20 },
    { sourceId: "t1", acquiredOn: null, quantity: 10, unitCost: null },
  ];
  book.totalQuantity = 2e-9;
  book.totalCost = 1e-6;
  book.unknownCost = true;

  applySell(book, 10);

  expect(book.totalQuantity).toBe(0);
  expect(poolCost(book)).toBe(0);
});

test("a priced sell clears a sub-epsilon remainder", () => {
  const book = createLotBook();
  book.lots = [{ sourceId: null, acquiredOn: null, quantity: 1, unitCost: 1e-6 }];
  book.totalQuantity = 2.5e-9;
  book.totalCost = 1e-6;

  applySell(book, 1.5e-9);

  expect(book.totalQuantity).toBe(0);
  expect(poolCost(book)).toBe(0);
});

test("a liquidation that leaves only epsilon dust resets the book", () => {
  const book = createLotBook();
  book.lots = [{ sourceId: null, acquiredOn: null, quantity: 1e-9, unitCost: 1 }];
  book.totalQuantity = 1e-9;
  book.totalCost = 1e-9;

  applySell(book, 2e-9);

  expect(openLotQuantity(book)).toBe(0);
  expect(poolCost(book)).toBe(0);
});

test("a split ignores non-positive ratios and ratios within epsilon of one", () => {
  const book = createLotBook();
  applyBuy(book, { quantity: 10, unitCost: 20 });

  applySplit(book, 0);
  applySplit(book, -1);
  applySplit(book, 1);
  applySplit(book, 1 + 1e-10);
  expect(openLotQuantity(book)).toBe(10);
  expect(poolCost(book)).toBe(200);
  expect(book.lots[0]?.unitCost).toBe(20);

  // A real ratio still applies: the guards above must not swallow it.
  applySplit(book, 3);
  expect(openLotQuantity(book)).toBe(30);
});

test("the first buy date comes from a buy, not from an earlier sell", () => {
  const replay = replayCostBasis({
    trades: [
      trade({ id: "s0", date: "2026-01-01", side: "sell", quantity: 5, price: 10, amount: 50 }),
      trade({ id: "b0", date: "2026-01-02", quantity: 10, price: 10, amount: 100 }),
    ],
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: 10,
  });
  expect(replay.firstBuyDate).toBe("2026-01-02");

  const noBuy = replayCostBasis({
    trades: [trade({ side: "sell", quantity: 5, price: 10, amount: 50 })],
    presentationCurrency: "EUR",
    fxRates: undefined,
  });
  expect(noBuy.firstBuyDate).toBeNull();
});

test("splits apply in date order even when the caller passes them unsorted", () => {
  const replay = replayCostBasis({
    trades: [
      trade({ id: "b", date: "2026-01-02", quantity: 10, price: 10, amount: 100 }),
      trade({ id: "s", date: "2026-01-15", side: "sell", quantity: 5, price: 10, amount: 50 }),
    ],
    splits: [
      { date: "2026-02-01", ratio: 2 },
      { date: "2026-01-10", ratio: 3 },
    ],
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: 50,
  });
  // Sorted: 10 → split 3 → 30 → sell 5 → 25 → trailing split 2 → 50.
  expect(replay).toMatchObject({ status: "known", quantity: 50 });
});

test("a split dated the same day as a trade applies before that trade", () => {
  const replay = replayCostBasis({
    trades: [
      trade({ id: "b", date: "2026-01-05", quantity: 10, price: 10, amount: 100 }),
      trade({ id: "s", date: "2026-01-10", side: "sell", quantity: 5, price: 10, amount: 50 }),
    ],
    splits: [{ date: "2026-01-10", ratio: 2 }],
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: 15,
  });
  // 20 shares after the split, 5 sold: 15 left. Applying it after the sell
  // would leave 10.
  expect(replay).toMatchObject({ status: "known", quantity: 15 });
});

test("a split after the final trade still restates the position", () => {
  const replay = replayCostBasis({
    trades: [trade({ id: "b", date: "2026-01-02", quantity: 10, price: 20, amount: 200 })],
    splits: [{ date: "2026-02-01", ratio: 2 }],
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: 20,
  });
  expect(replay).toMatchObject({ status: "known", quantity: 20, totalCost: 200, averageCost: 10 });
});

test("a trade's amount wins over price, and price times quantity is the fallback", () => {
  const withAmount = replayCostBasis({
    trades: [trade({ quantity: 10, price: 1, amount: 100 })],
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: 10,
  });
  expect(withAmount).toMatchObject({ status: "known", totalCost: 100 });

  const withPrice = replayCostBasis({
    trades: [trade({ quantity: 10, price: 10, amount: null })],
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: 10,
  });
  expect(withPrice).toMatchObject({ status: "known", totalCost: 100 });
});

test("a buy smaller than epsilon is a missing-price, not a zero-cost lot", () => {
  const replay = replayCostBasis({
    trades: [trade({ quantity: 1e-9, price: 10, amount: 100 })],
    presentationCurrency: "EUR",
    fxRates: undefined,
  });
  expect(replay).toMatchObject({ status: "unknown", reason: "missing-price" });
});

test("a non-FX conversion failure is rethrown, not reported as missing FX", () => {
  // A plain Error is not a MissingFxRateError/UnknownCurrencyError, so both
  // conversion call sites must let it through instead of turning it into null.
  const hostileRates = () => [
    {
      base: "EUR",
      date: "2026-01-02",
      get rates(): Record<string, number> {
        throw new Error("boom");
      },
    },
  ];

  expect(() =>
    replayCostBasis({
      trades: [trade({ currency: "USD", date: "2026-01-02" })],
      presentationCurrency: "EUR",
      fxRates: hostileRates(),
    }),
  ).toThrow("boom");

  expect(() =>
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: hostileRates(),
      manual: {
        legs: [{ amountCents: 100, currency: "USD", date: "2026-01-02", locked: true }],
      },
      calculated: unknown("no-history"),
    }),
  ).toThrow("boom");
});

test("an empty manual leg list is ignored, and a mixed lock is not a lock", () => {
  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: undefined,
      manual: { legs: [] },
      calculated: calculated(100),
    }),
  ).toMatchObject({ status: "known", source: "calculated", amountCents: 10000 });

  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: undefined,
      manual: {
        legs: [
          { amountCents: 5000, currency: "EUR", date: "2026-01-01", locked: true },
          { amountCents: 4900, currency: "EUR", date: "2026-01-01", locked: false },
        ],
      },
      calculated: calculated(100),
    }),
  ).toMatchObject({ status: "known", source: "calculated", amountCents: 10000 });

  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: undefined,
      calculated: calculated(100),
    }),
  ).toMatchObject({ status: "known", source: "calculated" });
});

test("a locked manual basis outranks a known calculated basis", () => {
  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: undefined,
      manual: {
        legs: [{ amountCents: 5000, currency: "EUR", date: "2026-01-01", locked: true }],
      },
      calculated: calculated(100),
    }),
  ).toMatchObject({ status: "known", source: "manual", amountCents: 5000, locked: true });
});

test("a provider basis is never locked", () => {
  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: undefined,
      calculated: unknown("no-history"),
      provider: { status: "complete", legs: [{ amount: 70, currency: "EUR", date: "2026-01-01" }] },
    }),
  ).toMatchObject({
    status: "known",
    source: "provider",
    amountCents: 7000,
    locked: false,
  });
});

test("the reconciler creates a basis from nothing with the right lock default", () => {
  expect(
    reconcileCostBasis(null, { source: "manual", amountCents: 5000, currency: "EUR" }),
  ).toEqual({
    value: { amountCents: 5000, currency: "EUR", source: "manual", locked: true },
    updated: true,
  });
  expect(
    reconcileCostBasis(undefined, {
      source: "manual",
      amountCents: 5000,
      currency: "EUR",
      locked: false,
    }),
  ).toEqual({
    value: { amountCents: 5000, currency: "EUR", source: "manual", locked: false },
    updated: true,
  });
  expect(
    reconcileCostBasis(null, { source: "calculated", amountCents: 5000, currency: "EUR" }),
  ).toEqual({
    value: { amountCents: 5000, currency: "EUR", source: "calculated", locked: false },
    updated: true,
  });
  expect(
    reconcileCostBasis(null, { source: "provider", amountCents: 5000, currency: "EUR" }),
  ).toEqual({
    value: { amountCents: 5000, currency: "EUR", source: "provider", locked: false },
    updated: true,
  });
});

test("provider zero or null is unknown, but a real provider amount is kept", () => {
  expect(reconcileCostBasis(null, { source: "provider", amountCents: 0, currency: "EUR" })).toEqual(
    { value: null, updated: false },
  );
  expect(
    reconcileCostBasis(null, { source: "provider", amountCents: null, currency: "EUR" }),
  ).toEqual({ value: null, updated: false });
  expect(
    reconcileCostBasis(null, { source: "provider", amountCents: 5000, currency: "EUR" }),
  ).toEqual({
    value: { amountCents: 5000, currency: "EUR", source: "provider", locked: false },
    updated: true,
  });

  // A calculated zero is a real number, unlike a provider zero.
  expect(
    reconcileCostBasis(null, { source: "calculated", amountCents: 0, currency: "EUR" }),
  ).toEqual({
    value: { amountCents: 0, currency: "EUR", source: "calculated", locked: false },
    updated: true,
  });
});

test("replaceability follows source priority, not just source equality", () => {
  // provider -> provider with a new amount replaces.
  expect(
    reconcileCostBasis(
      { amountCents: 10000, currency: "EUR", source: "provider", locked: false },
      { source: "provider", amountCents: 12000, currency: "EUR" },
    ),
  ).toEqual({
    value: { amountCents: 12000, currency: "EUR", source: "provider", locked: false },
    updated: true,
  });

  // A provider basis never replaces a calculated one.
  expect(
    reconcileCostBasis(
      { amountCents: 10000, currency: "EUR", source: "calculated", locked: false },
      { source: "provider", amountCents: 12000, currency: "EUR" },
    ).updated,
  ).toBe(false);
});

test("a stale calculated basis clears only against another calculated one", () => {
  expect(
    reconcileCostBasis(
      { amountCents: 10000, currency: "EUR", source: "provider", locked: false },
      { source: "calculated", amountCents: null, currency: "EUR" },
    ),
  ).toEqual({
    value: { amountCents: 10000, currency: "EUR", source: "provider", locked: false },
    updated: false,
  });
});

test("a same-source write only stays a no-op when amount and currency match", () => {
  expect(
    reconcileCostBasis(
      { amountCents: 10000, currency: "EUR", source: "calculated", locked: false },
      { source: "calculated", amountCents: 12000, currency: "EUR" },
    ).updated,
  ).toBe(true);

  expect(
    reconcileCostBasis(
      { amountCents: 10000, currency: "EUR", source: "calculated", locked: false },
      { source: "calculated", amountCents: 10000, currency: "USD" },
    ),
  ).toEqual({
    value: { amountCents: 10000, currency: "USD", source: "calculated", locked: false },
    updated: true,
  });
});

const position = (overrides: Partial<Position> = {}): Position => ({
  entity: "personal",
  broker: "ibkr",
  account: "U1",
  symbol: "ACME",
  quantity: 10,
  averagePrice: 100,
  marketPrice: 110,
  marketValue: 1100,
  currency: "EUR",
  asOf: "2026-01-01",
  ...overrides,
});

test("carry-forward matches on a normalized position key", () => {
  const stored = [
    position({
      symbol: "acme",
      manualCostBasis: { amountCents: 1234, currency: "EUR", locked: true },
    }),
  ];
  const incoming = [position({ symbol: "ACME", manualCostBasis: undefined })];
  expect(carryForwardCostBasis(stored, incoming)[0]?.manualCostBasis).toEqual({
    amountCents: 1234,
    currency: "EUR",
    locked: true,
  });

  // A damaged row (missing provenance, non-string symbol) still matches an
  // empty-string row instead of aborting the sync or inventing a key.
  const damaged = [
    position({
      entity: undefined as unknown as string,
      broker: undefined,
      account: undefined,
      symbol: 42 as unknown as string,
      manualCostBasis: { amountCents: 4321, currency: "EUR", locked: false },
    }),
  ];
  const restored = [position({ entity: "", broker: "", account: "", symbol: "" })];
  expect(carryForwardCostBasis(damaged, restored)[0]?.manualCostBasis).toEqual({
    amountCents: 4321,
    currency: "EUR",
    locked: false,
  });
});

test("carry-forward leaves an unmatched or manual-free position untouched", () => {
  const incoming = position({ symbol: "OTHER" });
  expect(carryForwardCostBasis([position()], [incoming])[0]).toBe(incoming);

  const [carried] = carryForwardCostBasis([position()], [position()]);
  expect(Object.hasOwn(carried!, "manualCostBasis")).toBe(false);
});

test("a broker basis carries forward only when the row did not already know one", () => {
  const known = { status: "known" as const, amount: 1000, currency: "EUR" };
  const fresh = { status: "known" as const, amount: 2000, currency: "EUR" };

  const [kept] = carryForwardCostBasis(
    [position({ brokerCost: known })],
    [position({ brokerCost: fresh })],
  );
  expect(kept?.brokerCost).toEqual(fresh);
});

test("an unknown prior broker basis is not carried forward", () => {
  const [carried] = carryForwardCostBasis(
    [position({ brokerCost: { status: "unknown", reason: "not-reported" } })],
    [position({ brokerCost: undefined })],
  );
  expect(carried?.brokerCost).toBeUndefined();
});

test("carry-forward tolerates rows with no broker cost at all", () => {
  const [carried] = carryForwardCostBasis(
    [position({ brokerCost: undefined })],
    [position({ brokerCost: undefined })],
  );
  expect(carried?.brokerCost).toBeUndefined();
});

test("a broker basis does not cross a currency or quantity change", () => {
  const known = { status: "known" as const, amount: 1000, currency: "EUR" };

  const [currencyChanged] = carryForwardCostBasis(
    [position({ brokerCost: known, currency: "EUR" })],
    [position({ brokerCost: undefined, currency: "USD" })],
  );
  expect(currencyChanged?.brokerCost).toBeUndefined();

  const [quantityChanged] = carryForwardCostBasis(
    [position({ brokerCost: known, quantity: 10 })],
    [position({ brokerCost: undefined, quantity: 12 })],
  );
  expect(quantityChanged?.brokerCost).toBeUndefined();
});

test("a broker basis carries across a quantity change within epsilon", () => {
  const known = { status: "known" as const, amount: 1000, currency: "EUR" };
  const [carried] = carryForwardCostBasis(
    [position({ brokerCost: known, quantity: 0 })],
    [position({ brokerCost: undefined, quantity: 1e-9 })],
  );
  expect(carried?.brokerCost).toEqual(known);
});

test("a fully closed position is a known zero with no average", () => {
  const replay = replayCostBasis({
    trades: [
      trade({ id: "b", date: "2026-01-02", quantity: 10, price: 20, amount: 200 }),
      trade({ id: "s", date: "2026-01-03", side: "sell", quantity: 10, price: 20, amount: 200 }),
    ],
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: 0,
  });
  expect(replay).toEqual({
    status: "known",
    totalCost: 0,
    quantity: 0,
    averageCost: null,
    firstBuyDate: "2026-01-02",
  });
});

test("an explicit null expected quantity does not demand a match", () => {
  const replay = replayCostBasis({
    trades: [trade({ quantity: 10, price: 10, amount: 100 })],
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: null,
  });
  expect(replay).toMatchObject({ status: "known", quantity: 10 });
});

test("a quantity mismatch at exactly epsilon is tolerated", () => {
  const replay = replayCostBasis({
    trades: [
      trade({ id: "b", date: "2026-01-02", quantity: 10, price: 10, amount: 100 }),
      trade({ id: "s", date: "2026-01-03", side: "sell", quantity: 10, price: 10, amount: 100 }),
    ],
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: 1e-9,
  });
  expect(replay).toMatchObject({ status: "known", quantity: 0 });
});

/* ---------------------------------------------------------------------------
 * Remaining gaps: the empty-book sell, a full close of a marked book, pro-rata
 * relief across several lots, a split over a transferred-in unit, dead split
 * ratios inside a replay, and the manual/provider selection edges.
 * ------------------------------------------------------------------------- */

test("a sell on an empty book is a no-op", () => {
  const book = createLotBook();
  applySell(book, 5);

  expect(book).toEqual({ lots: [], totalQuantity: 0, totalCost: 0, unknownCost: false });
});

test("a full close clears the lots and the unknown-cost mark of a marked book", () => {
  const book = createLotBook();
  applyBuy(book, { quantity: 10, unitCost: 20 });
  addUnknownUnits(book, 3, { sourceId: "t1", acquiredOn: "2026-01-03" });

  applySell(book, 13);

  expect(book.lots).toEqual([]);
  expect(book.totalQuantity).toBe(0);
  expect(book.totalCost).toBe(0);
  expect(book.unknownCost).toBe(false);
});

test("a partial sell scales every open lot by the same surviving fraction", () => {
  const book = createLotBook();
  applyBuy(book, { quantity: 10, unitCost: 10 });
  applyBuy(book, { quantity: 30, unitCost: 20 });

  applySell(book, 10);

  // 30 of 40 units survive: each lot keeps 75% of its units, and the 700 pool
  // relieves 10 × 17.5.
  expect(book.lots.map((lot) => lot.quantity)).toEqual([7.5, 22.5]);
  expect(book.totalQuantity).toBe(30);
  expect(book.totalCost).toBe(525);
  expect(averageCost(book)).toBe(17.5);
});

test("a split divides a known unit cost and leaves a transferred-in one null", () => {
  const book = createLotBook();
  applyBuy(book, { quantity: 10, unitCost: 20 });
  addUnknownUnits(book, 5);

  applySplit(book, 2);

  expect(book.lots[0]?.unitCost).toBe(10);
  expect(book.lots[1]).toEqual({ sourceId: null, acquiredOn: null, quantity: 10, unitCost: null });
  expect(book.totalQuantity).toBe(20);
  expect(poolCost(book)).toBe(200);
});

test("a sub-epsilon rounding drift is not pushed onto the last lot", () => {
  const book = createLotBook();
  applyBuy(book, { quantity: 1, unitCost: 10 });
  applyBuy(book, { quantity: 1, unitCost: 10 });
  applyBuy(book, { quantity: 1, unitCost: 10 });

  applySell(book, 1);

  // Three lots of 1 become three of 2/3, which sum to 1.9999999999999998: the
  // 2.2e-16 drift is below EPSILON and must not move the last lot.
  expect(book.lots.at(-1)?.quantity).toBe(2 / 3);
});

test("a negative amount is reduced to its magnitude for the basis", () => {
  const replay = replayCostBasis({
    trades: [trade({ amount: -100, price: 999, quantity: 4 })],
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: 4,
  });

  // |−100| wins over price × quantity. The sign is cash direction, not basis.
  expect(replay).toMatchObject({ status: "known", totalCost: 100, averageCost: 25 });
});

test("a transfer of zero units is ignored by a replay", () => {
  const replay = replayCostBasis({
    trades: [
      trade({ id: "b", date: "2026-01-02", quantity: 10, price: 10, amount: 100 }),
      trade({
        id: "t0",
        date: "2026-01-03",
        side: "other",
        quantity: 0,
        price: null,
        amount: null,
      }),
    ],
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: 10,
  });

  expect(replay).toMatchObject({ status: "known", quantity: 10, totalCost: 100, averageCost: 10 });
});

test("a replay drops zero, negative and unit split ratios", () => {
  const replay = replayCostBasis({
    trades: [trade({ date: "2026-01-02", quantity: 10, price: 20, amount: 200 })],
    splits: [
      { date: "2026-01-03", ratio: 0 },
      { date: "2026-01-04", ratio: -2 },
      { date: "2026-01-05", ratio: 1 },
    ],
    presentationCurrency: "EUR",
    fxRates: undefined,
    expectedQuantity: 10,
  });

  expect(replay).toMatchObject({ status: "known", quantity: 10, totalCost: 200, averageCost: 20 });
});

test("an empty manual basis sets no value and no lock", () => {
  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: undefined,
      manual: { legs: [] },
      calculated: unknown("no-history"),
    }),
  ).toMatchObject({ status: "unknown", source: null, amountCents: null, locked: false });
});

test("a manual basis is locked only when every leg is locked", () => {
  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: undefined,
      manual: {
        legs: [
          { amountCents: 1000, currency: "EUR", date: "2026-01-01", locked: true },
          { amountCents: 2000, currency: "EUR", date: "2026-01-02", locked: false },
        ],
      },
      calculated: unknown("no-history"),
    }),
  ).toMatchObject({ status: "known", source: "manual", amountCents: 3000, locked: false });
});

test("an unlocked manual basis still stands in when the calculated basis is unknown", () => {
  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: undefined,
      manual: { legs: [{ amountCents: 450, currency: "EUR", date: "2026-01-01", locked: false }] },
      calculated: unknown("transfer-in"),
    }),
  ).toMatchObject({ status: "known", source: "manual", amountCents: 450, locked: false });
});

test("an incomplete provider payload is never read as a complete basis", () => {
  const incompleteProvider = {
    status: "incomplete" as const,
    legs: [{ amount: 70, currency: "EUR", date: "2026-01-01" }],
  };
  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: undefined,
      calculated: unknown("no-history"),
      provider: incompleteProvider,
    }),
  ).toMatchObject({
    status: "unknown",
    source: null,
    amountCents: null,
    reason: "provider-incomplete",
  });
});

test("a history without a manual basis does not erase the incoming one", () => {
  const incoming = position({
    manualCostBasis: { amountCents: 500, currency: "EUR", locked: false },
  });
  const [carried] = carryForwardCostBasis([position()], [incoming]);

  expect(carried?.manualCostBasis).toEqual({ amountCents: 500, currency: "EUR", locked: false });
});

test("a split keeps an unknown lot's unit cost null, not zero", () => {
  const book = createLotBook();
  addUnknownUnits(book, 10);
  applySplit(book, 2);

  expect(book.lots[0]?.quantity).toBe(20);
  expect(book.lots[0]?.unitCost).toBeNull();
});

test("a position shrunk to dust is a known zero, not an unknown transfer-in", () => {
  const replay = replayCostBasis({
    trades: [
      trade({
        id: "t",
        date: "2026-01-02",
        side: "other",
        quantity: 10,
        price: null,
        amount: null,
      }),
    ],
    // A reverse split far below epsilon leaves exactly 1e-9 units open.
    splits: [{ date: "2026-02-01", ratio: 1e-10 }],
    presentationCurrency: "EUR",
    fxRates: undefined,
  });
  expect(replay).toMatchObject({ status: "known", quantity: 0, totalCost: 0 });
});

test("an unlocked manual basis still wins when no calculated basis exists", () => {
  expect(
    selectCostBasis({
      presentationCurrency: "EUR",
      fxRates: undefined,
      manual: {
        legs: [{ amountCents: 5000, currency: "EUR", date: "2026-01-01", locked: false }],
      },
      calculated: unknown("transfer-in"),
    }),
  ).toMatchObject({ status: "known", source: "manual", amountCents: 5000, locked: false });
});

test("a different source with the same amount and currency is still a write", () => {
  expect(
    reconcileCostBasis(
      { amountCents: 10000, currency: "EUR", source: "provider", locked: false },
      { source: "calculated", amountCents: 10000, currency: "EUR" },
    ),
  ).toEqual({
    value: { amountCents: 10000, currency: "EUR", source: "calculated", locked: false },
    updated: true,
  });
});

test("carry-forward folds case, including symbols where upper and lower disagree", () => {
  // "ß" uppercases to "SS" but lowercases to itself, so the key normalizes to
  // upper case rather than lower case.
  const stored = [
    position({
      symbol: "ß",
      manualCostBasis: { amountCents: 777, currency: "EUR", locked: true },
    }),
  ];
  const incoming = [position({ symbol: "SS", manualCostBasis: undefined })];
  expect(carryForwardCostBasis(stored, incoming)[0]?.manualCostBasis).toEqual({
    amountCents: 777,
    currency: "EUR",
    locked: true,
  });
});
