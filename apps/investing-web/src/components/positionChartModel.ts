import type { PositionMarker, PositionPricePoint } from "@lavega/core";
import type {
  CandlestickData,
  LineData,
  SeriesMarker,
  Time,
  WhitespaceData,
} from "lightweight-charts";

/** A price point that may also carry an intraday OHLC bar. Broker price
 *  histories usually store only a close, so the candlestick series is opt-in
 *  and only offered when every visible bar has a complete, finite OHLC set. */
export type PositionPriceBar = PositionPricePoint & {
  open?: number | null;
  high?: number | null;
  low?: number | null;
};

export type ChartGap = { date: string; close: null };
export type ChartPlotPoint = PositionPriceBar | ChartGap;

export type ChartThemeMode = "dark" | "light";

export type ChartTheme = {
  mode: ChartThemeMode;
  background: string;
  text: string;
  grid: string;
  border: string;
  crosshair: string;
  labelBackground: string;
  seriesLine: string;
  seriesTop: string;
  seriesBottom: string;
  candleUp: string;
  candleDown: string;
  costBasis: string;
  markers: Record<PositionMarker["kind"], string>;
};

const fallbackTokens: Record<ChartThemeMode, Record<string, string>> = {
  dark: {
    "--background": "202.5 66.7% 2.4%",
    "--foreground": "0 0% 100%",
    "--muted-foreground": "203.3 11.7% 69.8%",
    "--border": "0 0% 100% / 0.12",
    "--pos": "143.8 56.9% 60%",
    "--neg": "0 100% 78%",
    "--chart-blue": "202.1 84.5% 62.2%",
    "--chart-amber": "40.1 100% 63.9%",
  },
  light: {
    "--background": "40 27% 97%",
    "--foreground": "60 7% 10%",
    "--muted-foreground": "48 5% 41%",
    "--border": "40 12% 82%",
    "--pos": "101 38% 30%",
    "--neg": "355 60% 42%",
    "--chart-blue": "205 75% 38%",
    "--chart-amber": "38 90% 38%",
  },
};

export function readChartThemeMode(): ChartThemeMode {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

/** Build the chart palette from the same CSS tokens the rest of the app uses.
 *  `read` is injected so tests and non-browser callers never touch the DOM. */
export function buildChartTheme(read: (token: string) => string, mode: ChartThemeMode): ChartTheme {
  const fallbacks = fallbackTokens[mode];
  const token = (name: string) =>
    read(name).trim() || fallbacks[name] || fallbacks["--foreground"]!;
  const color = (name: string, alpha?: number) =>
    alpha === undefined ? `hsl(${token(name)})` : `hsl(${token(name)} / ${alpha})`;
  return {
    mode,
    background: color("--background"),
    text: color("--muted-foreground"),
    grid: color("--border"),
    border: color("--border"),
    crosshair: color("--muted-foreground"),
    labelBackground: color("--foreground"),
    seriesLine: color("--chart-blue"),
    seriesTop: color("--chart-blue", 0.32),
    seriesBottom: color("--chart-blue", 0.02),
    candleUp: color("--pos"),
    candleDown: color("--neg"),
    costBasis: color("--chart-amber"),
    markers: {
      buy: color("--pos"),
      sell: color("--neg"),
      dividend: color("--chart-amber"),
    },
  };
}

export function readChartTheme(mode: ChartThemeMode = readChartThemeMode()): ChartTheme {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return buildChartTheme(() => "", mode);
  }
  const style = getComputedStyle(document.documentElement);
  return buildChartTheme((token) => style.getPropertyValue(token), mode);
}

const isFiniteNumber = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

export function hasOhlcPoint(point: PositionPriceBar): boolean {
  return (
    isFiniteNumber(point.close) &&
    isFiniteNumber(point.open) &&
    isFiniteNumber(point.high) &&
    isFiniteNumber(point.low)
  );
}

export function hasOhlcPoints(points: readonly PositionPriceBar[]): boolean {
  return points.length > 0 && points.every(hasOhlcPoint);
}

/** Weekday gaps keep the time axis honest: a missing quote is whitespace, not
 *  a straight line through a day the market never traded. */
export function chartPointsWithGaps(points: readonly PositionPriceBar[]): ChartPlotPoint[] {
  const result: ChartPlotPoint[] = [];
  for (const [index, point] of points.entries()) {
    const previous = points[index - 1];
    if (previous) {
      const cursor = new Date(`${previous.date}T00:00:00Z`);
      const end = new Date(`${point.date}T00:00:00Z`);
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      while (cursor < end) {
        const day = cursor.getUTCDay();
        if (day !== 0 && day !== 6) {
          result.push({ date: cursor.toISOString().slice(0, 10), close: null });
        }
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
    }
    result.push(point);
  }
  return result;
}

export function toPriceSeriesData(
  points: readonly ChartPlotPoint[],
): Array<LineData<Time> | WhitespaceData<Time>> {
  return points.map((point) =>
    point.close === null
      ? { time: point.date as Time }
      : { time: point.date as Time, value: point.close },
  );
}

export function toCandlestickSeriesData(
  points: readonly ChartPlotPoint[],
): Array<CandlestickData<Time> | WhitespaceData<Time>> {
  return points.map((point) => {
    if (point.close === null || !hasOhlcPoint(point)) return { time: point.date as Time };
    return {
      time: point.date as Time,
      open: point.open!,
      high: point.high!,
      low: point.low!,
      close: point.close,
    };
  });
}

export function tradeSeriesMarkers(
  points: readonly PositionPricePoint[],
  colors: Record<PositionMarker["kind"], string>,
): SeriesMarker<Time>[] {
  const markers: SeriesMarker<Time>[] = [];
  for (const point of points) {
    for (const marker of point.markers) {
      markers.push({
        time: point.date as Time,
        position: marker.kind === "buy" ? "belowBar" : "aboveBar",
        shape: marker.kind === "buy" ? "arrowUp" : marker.kind === "sell" ? "arrowDown" : "circle",
        color: colors[marker.kind],
        size: marker.kind === "dividend" ? 1 : 1.2,
      });
    }
  }
  return markers.sort((left, right) => String(left.time).localeCompare(String(right.time)));
}

/** `param.time` is a business-day string for daily bars, but the library can
 *  also hand back a UTCTimestamp or a BusinessDay object. Normalise all three
 *  to the ISO date keys the price points use. */
export function timeKey(time: Time | BusinessDayLike | undefined): string | null {
  if (time === undefined) return null;
  if (typeof time === "string") return time;
  if (typeof time === "number") return new Date(time * 1000).toISOString().slice(0, 10);
  if (time && typeof time === "object") {
    return `${time.year}-${String(time.month).padStart(2, "0")}-${String(time.day).padStart(2, "0")}`;
  }
  return null;
}

type BusinessDayLike = { year: number; month: number; day: number };
