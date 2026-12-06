import { expect, test, vi } from "vitest";
import { createInMemorySharedPriceStore } from "@lavega/adapters";
import { priceInstrumentKey } from "@lavega/core";
import { readPriceBars, readPriceBarsByGroup } from "./priceReader.js";

/* The dashboard's one price read seam. The store answers by instrument key
 * (issue #307); the read model still works in symbols, so every bar comes back
 * under every symbol that asked for that key. */

const key = (symbol: string, currency = "EUR") => priceInstrumentKey({ symbol, currency });

test("one bulk read, one symbol per key, no per-symbol fan-out", async () => {
  const store = createInMemorySharedPriceStore();
  const bars = [{ date: "2026-01-02", close: 120, currency: "USD" }];
  const getRanges = vi.fn().mockResolvedValue(new Map([[key("AAPL", "USD"), bars]]));
  const getRange = vi.spyOn(store, "getRange");
  const keys = [{ key: key("AAPL", "USD") }, { key: key("MSFT", "USD") }];
  expect(
    await readPriceBars({ ...store, getRanges }, keys, (instrument) =>
      instrument === key("AAPL", "USD") ? ["AAPL"] : ["MSFT"],
    ),
  ).toEqual({
    bars: [{ ...bars[0], symbol: "AAPL" }],
    failed: 0,
  });
  expect(getRanges).toHaveBeenCalledWith(keys);
  expect(getRange).not.toHaveBeenCalled();
});

test("failed bulk read reports degradation without retrying every key", async () => {
  const store = createInMemorySharedPriceStore();
  const getRange = vi.spyOn(store, "getRange");
  const getRanges = vi.fn().mockRejectedValue(new Error("database unavailable"));
  expect(
    await readPriceBars(
      { ...store, getRanges },
      [{ key: key("AAPL", "USD") }, { key: key("MSFT", "USD") }],
      () => ["AAPL"],
    ),
  ).toEqual({
    bars: [],
    failed: 2,
  });
  expect(getRange).not.toHaveBeenCalled();
});

test("a key shared by two broker codes serves both symbols from one series", async () => {
  const store = createInMemorySharedPriceStore();
  const instrument = "isin:US0378331005:USD";
  await store.upsert(instrument, [{ date: "2026-01-02", close: 120, currency: "USD" }]);
  const result = await readPriceBars(store, [{ key: instrument }], () => ["AAPL", "AAPL.NASDAQ"]);
  expect(result.failed).toBe(0);
  expect(result.bars.map((bar) => bar.symbol).sort()).toEqual(["AAPL", "AAPL.NASDAQ"]);
});

/* Regression: the caller names one key per symbol, so two broker codes for one
 * instrument used to reach the store as two keys and every bar came back k²
 * times. The read must deduplicate the keys before it reads and iterates. */
test("a key named twice is read once and its bars are not multiplied", async () => {
  const store = createInMemorySharedPriceStore();
  const instrument = "isin:US0378331005:USD";
  const bars = [{ date: "2026-01-02", close: 120, currency: "USD" }];
  const getRanges = vi.fn().mockResolvedValue(new Map([[instrument, bars]]));
  const result = await readPriceBars(
    { ...store, getRanges },
    [{ key: instrument }, { key: instrument }],
    () => ["AAPL", "AAPL.NASDAQ"],
  );

  expect(getRanges).toHaveBeenCalledWith([{ key: instrument }]);
  expect(result.failed).toBe(0);
  expect(result.bars).toEqual([
    { ...bars[0], symbol: "AAPL" },
    { ...bars[0], symbol: "AAPL.NASDAQ" },
  ]);
});

test("two partitions of one read share a single bulk query", async () => {
  const store = createInMemorySharedPriceStore();
  const holdings = key("AAPL", "USD");
  const benchmark = key("^GSPC", "USD");
  const getRanges = vi.fn().mockResolvedValue(
    new Map([
      [holdings, [{ date: "2026-01-02", close: 120, currency: "USD" }]],
      [benchmark, [{ date: "2026-01-02", close: 4800, currency: "USD" }]],
    ]),
  );
  const symbolsFor = (instrument: string) =>
    instrument === holdings ? ["AAPL"] : instrument === benchmark ? ["^GSPC"] : [];

  const [positions, benches] = await readPriceBarsByGroup(
    { ...store, getRanges },
    [{ key: holdings }, { key: benchmark }],
    [[{ key: holdings }], [{ key: benchmark }]],
    symbolsFor,
  );

  expect(getRanges).toHaveBeenCalledTimes(1);
  expect(positions?.bars.map((bar) => bar.symbol)).toEqual(["AAPL"]);
  expect(benches?.bars.map((bar) => bar.symbol)).toEqual(["^GSPC"]);
});
