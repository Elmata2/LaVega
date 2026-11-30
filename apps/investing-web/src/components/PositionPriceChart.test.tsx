// @vitest-environment jsdom
import { act } from "react";
import type { ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { PositionPricePoint } from "@lavega/core";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const mocks = vi.hoisted(() => {
  const series = { setData: vi.fn(), createPriceLine: vi.fn() };
  const timeScale = { fitContent: vi.fn() };
  const chart = {
    addSeries: vi.fn((_definition?: unknown, _options?: unknown) => series),
    timeScale: vi.fn(() => timeScale),
    subscribeCrosshairMove: vi.fn((_handler?: unknown) => undefined),
    unsubscribeCrosshairMove: vi.fn((_handler?: unknown) => undefined),
    subscribeClick: vi.fn((_handler?: unknown) => undefined),
    unsubscribeClick: vi.fn((_handler?: unknown) => undefined),
    resize: vi.fn((_width?: number, _height?: number) => undefined),
    remove: vi.fn(),
  };
  return {
    series,
    timeScale,
    chart,
    createChart: vi.fn((_container: unknown, _options?: unknown) => chart),
    createSeriesMarkers: vi.fn((_series?: unknown, _markers?: unknown) => ({
      detach: vi.fn(),
    })),
  };
});

vi.mock("lightweight-charts", () => ({
  createChart: mocks.createChart,
  createSeriesMarkers: mocks.createSeriesMarkers,
  AreaSeries: { type: "Area" },
  LineSeries: { type: "Line" },
  CandlestickSeries: { type: "Candlestick" },
  ColorType: { Solid: "solid" },
  CrosshairMode: { Normal: 0 },
  LineStyle: { Dashed: 2 },
}));

import { PositionPriceChart } from "./PositionPriceChart";

const resizeObserver = { observe: vi.fn(), disconnect: vi.fn() };

class ResizeObserverStub {
  observe = resizeObserver.observe;
  disconnect = resizeObserver.disconnect;
  unobserve = vi.fn();
}

const points: PositionPricePoint[] = [
  {
    symbol: "ASML",
    date: "2026-01-02",
    close: 100,
    currency: "EUR",
    markers: [
      { kind: "buy", eventDate: "2026-01-02", label: "Koop 2", quantity: 2, executionPrice: 100 },
    ],
  },
  {
    symbol: "ASML",
    date: "2026-01-06",
    close: 110,
    currency: "EUR",
    markers: [
      {
        kind: "sell",
        eventDate: "2026-01-06",
        label: "Verkoop 1",
        quantity: 1,
        executionPrice: 110,
      },
    ],
  },
  {
    symbol: "ASML",
    date: "2026-01-07",
    close: 105,
    currency: "EUR",
    markers: [{ kind: "dividend", eventDate: "2026-01-07", label: "Dividend 3 EUR", amount: 3 }],
  },
];

const ohlcPoints = points.map((point) => ({
  ...point,
  open: point.close - 2,
  high: point.close + 3,
  low: point.close - 4,
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  document.documentElement.removeAttribute("data-theme");
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function renderChart(
  props: Partial<ComponentProps<typeof PositionPriceChart>> = {},
): Promise<{ container: HTMLDivElement; root: ReturnType<typeof createRoot> }> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<PositionPriceChart symbol="ASML" currency="EUR" points={points} {...props} />);
  });
  return { container, root };
}

function lastAddSeriesType() {
  const calls = mocks.chart.addSeries.mock.calls;
  return (calls.at(-1)?.[0] as { type: string } | undefined)?.type;
}

test("keeps the honest empty state and never creates a canvas without data", async () => {
  const { container, root } = await renderChart({ points: [] });
  expect(container.textContent).toContain("No price history");
  expect(mocks.createChart).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

test("renders an area series, trade markers, and the average cost price line", async () => {
  const { container, root } = await renderChart({ averageCost: 102 });

  expect(mocks.createChart).toHaveBeenCalledTimes(1);
  const options = mocks.createChart.mock.calls[0]![1] as {
    layout: { background: { color: string } };
    crosshair: { mode: number };
  };
  expect(options.layout.background.color).toBe("hsl(202.5 66.7% 2.4%)");
  expect(lastAddSeriesType()).toBe("Area");
  expect(mocks.series.setData).toHaveBeenCalledWith([
    { time: "2026-01-02", value: 100 },
    { time: "2026-01-05" },
    { time: "2026-01-06", value: 110 },
    { time: "2026-01-07", value: 105 },
  ]);
  expect(mocks.series.createPriceLine).toHaveBeenCalledWith(
    expect.objectContaining({ price: 102, title: "Avg cost" }),
  );
  expect(mocks.createSeriesMarkers).toHaveBeenCalled();
  const markers = mocks.createSeriesMarkers.mock.calls[0]![1] as Array<{
    position: string;
    shape: string;
  }>;
  expect(markers.map((marker) => [marker.position, marker.shape])).toEqual([
    ["belowBar", "arrowUp"],
    ["aboveBar", "arrowDown"],
    ["aboveBar", "circle"],
  ]);
  expect(container.textContent).toContain("Average cost €102.00");
  expect(container.querySelector('ul[aria-label="Exact price values"]')?.textContent).toContain(
    "price unknown",
  );

  await act(async () => root.unmount());
  expect(mocks.chart.remove).toHaveBeenCalledTimes(1);
  expect(resizeObserver.disconnect).toHaveBeenCalled();
});

test("switches to candlesticks only when complete OHLC bars exist", async () => {
  const { container, root } = await renderChart({ points: ohlcPoints });
  expect(lastAddSeriesType()).toBe("Area");
  const candleButton = [...container.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === "Candlesticks",
  );
  expect(candleButton).not.toBeUndefined();
  await act(async () => {
    candleButton!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  expect(lastAddSeriesType()).toBe("Candlestick");
  expect(mocks.series.setData).toHaveBeenLastCalledWith([
    { time: "2026-01-02", open: 98, high: 103, low: 96, close: 100 },
    { time: "2026-01-05" },
    { time: "2026-01-06", open: 108, high: 113, low: 106, close: 110 },
    { time: "2026-01-07", open: 103, high: 108, low: 101, close: 105 },
  ]);
  await act(async () => root.unmount());
});

test("does not offer candlesticks for close-only bars and supports the line style", async () => {
  const { container, root } = await renderChart({ seriesStyle: "line" });
  expect(lastAddSeriesType()).toBe("Line");
  expect(
    [...container.querySelectorAll("button")].some(
      (button) => button.textContent?.trim() === "Candlesticks",
    ),
  ).toBe(false);
  await act(async () => root.unmount());
});

test("follows the app theme attribute without remounting the component", async () => {
  const { root } = await renderChart();
  expect(mocks.createChart).toHaveBeenCalledTimes(1);
  await act(async () => {
    document.documentElement.dataset.theme = "light";
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(mocks.createChart).toHaveBeenCalledTimes(2);
  const options = mocks.createChart.mock.calls[1]![1] as {
    layout: { background: { color: string } };
  };
  expect(options.layout.background.color).toBe("hsl(40 27% 97%)");
  await act(async () => root.unmount());
});

test("drives the shared crosshair, tooltip, and marker activation", async () => {
  const onMarkerActivate = vi.fn();
  const { container, root } = await renderChart({ onMarkerActivate });
  const onCrosshairMove = mocks.chart.subscribeCrosshairMove.mock.calls[0]![0] as (param: {
    time?: string;
    point?: { x: number; y: number };
  }) => void;

  await act(async () => {
    onCrosshairMove({ time: "2026-01-06", point: { x: 40, y: 60 } });
  });
  const tooltip = () => container.querySelector('[data-testid="position-price-tooltip"]');
  expect(tooltip()?.textContent).toContain("6 Jan");
  expect(tooltip()?.textContent).toContain("€110.00");

  await act(async () => {
    onCrosshairMove({});
  });
  expect(tooltip()).toBeNull();

  const markerButton = [...container.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Koop 2"),
  );
  await act(async () => {
    markerButton!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  expect(onMarkerActivate).toHaveBeenCalledWith("2026-01-02");
  await act(async () => root.unmount());
});
