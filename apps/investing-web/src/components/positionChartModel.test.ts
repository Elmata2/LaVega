import { expect, test } from "vitest";
import type { PositionMarker, PositionPricePoint } from "@lavega/core";
import {
  buildChartTheme,
  chartPointsWithGaps,
  hasOhlcPoints,
  timeKey,
  toCandlestickSeriesData,
  toPriceSeriesData,
  tradeSeriesMarkers,
  type PositionPriceBar,
} from "./positionChartModel";

const marker = (kind: PositionMarker["kind"], eventDate: string): PositionMarker => ({
  kind,
  eventDate,
  label: `${kind} ${eventDate}`,
});

function point(
  date: string,
  close: number,
  markers: PositionMarker[] = [],
  ohlc?: { open: number; high: number; low: number },
): PositionPriceBar {
  return {
    symbol: "ASML",
    date,
    close,
    currency: "EUR",
    markers,
    ...(ohlc ? ohlc : {}),
  };
}

const bars: PositionPriceBar[] = [
  point("2026-01-02", 100, [marker("buy", "2026-01-02")]),
  point("2026-01-06", 110, [marker("sell", "2026-01-06")]),
];

test("fills weekday gaps with whitespace but never invents a close", () => {
  const plotted = chartPointsWithGaps(bars);
  expect(plotted.map((item) => item.date)).toEqual(["2026-01-02", "2026-01-05", "2026-01-06"]);
  expect(plotted[1]).toEqual({ date: "2026-01-05", close: null });
  expect(toPriceSeriesData(plotted)).toEqual([
    { time: "2026-01-02", value: 100 },
    { time: "2026-01-05" },
    { time: "2026-01-06", value: 110 },
  ]);
});

test("only offers candlesticks when every visible bar has a finite OHLC set", () => {
  const ohlc = bars.map((bar) => ({
    ...bar,
    open: bar.close - 2,
    high: bar.close + 3,
    low: bar.close - 4,
  }));
  expect(hasOhlcPoints(bars)).toBe(false);
  expect(hasOhlcPoints(ohlc)).toBe(true);
  expect(hasOhlcPoints([...ohlc.slice(0, 1), { ...ohlc[1]!, high: Number.NaN }])).toBe(false);
  expect(toCandlestickSeriesData(chartPointsWithGaps(ohlc))).toEqual([
    { time: "2026-01-02", open: 98, high: 103, low: 96, close: 100 },
    { time: "2026-01-05" },
    { time: "2026-01-06", open: 108, high: 113, low: 106, close: 110 },
  ]);
});

test("maps trade history to directional markers sorted by time", () => {
  const points: PositionPricePoint[] = [
    { ...bars[1]!, markers: [marker("dividend", "2026-01-06")] },
    { ...bars[0]!, markers: [marker("buy", "2026-01-02"), marker("sell", "2026-01-02")] },
  ];
  const markers = tradeSeriesMarkers(points, {
    buy: "green",
    sell: "red",
    dividend: "amber",
  });
  expect(markers.map((item) => [item.time, item.position, item.shape, item.color])).toEqual([
    ["2026-01-02", "belowBar", "arrowUp", "green"],
    ["2026-01-02", "aboveBar", "arrowDown", "red"],
    ["2026-01-06", "aboveBar", "circle", "amber"],
  ]);
});

test("builds both themes from CSS tokens with translucent series fills", () => {
  const tokens: Record<string, string> = {
    "--background": "200 50% 10%",
    "--chart-blue": "202 85% 62%",
    "--pos": "144 57% 60%",
    "--neg": "0 100% 78%",
    "--chart-amber": "40 100% 64%",
  };
  const dark = buildChartTheme((token) => tokens[token] ?? "", "dark");
  expect(dark.background).toBe("hsl(200 50% 10%)");
  expect(dark.seriesTop).toBe("hsl(202 85% 62% / 0.32)");
  expect(dark.markers).toEqual({
    buy: "hsl(144 57% 60%)",
    sell: "hsl(0 100% 78%)",
    dividend: "hsl(40 100% 64%)",
  });
  const light = buildChartTheme(() => "", "light");
  expect(light.background).toBe("hsl(40 27% 97%)");
  expect(light.markers.buy).toBe("hsl(101 38% 30%)");
});

test("normalises every time shape the crosshair can return", () => {
  expect(timeKey("2026-01-02")).toBe("2026-01-02");
  expect(timeKey(1_767_312_000 as never)).toBe("2026-01-02");
  expect(timeKey({ year: 2026, month: 1, day: 2 } as never)).toBe("2026-01-02");
  expect(timeKey(undefined)).toBeNull();
});
