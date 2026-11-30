import type { PositionMarker, PositionPricePoint } from "@lavega/core";
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  LineSeries,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type MouseEventParams,
  type SeriesType,
} from "lightweight-charts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@lavega/ui";
import { EmptyState } from "./EmptyState";
import { LineSwatch, Swatch } from "./Swatch";
import { Segmented } from "./ui/segmented";
import { chartRanges, positionPointsForRange, useChartWindow } from "./useChartWindow";
import { shortDate } from "../lib/dates.js";
import {
  chartPointsWithGaps,
  hasOhlcPoints,
  readChartTheme,
  readChartThemeMode,
  timeKey,
  toCandlestickSeriesData,
  toPriceSeriesData,
  tradeSeriesMarkers,
  type ChartThemeMode,
  type PositionPriceBar,
} from "./positionChartModel";

type PositionPriceChartProps = {
  symbol: string;
  currency: string;
  points: PositionPricePoint[];
  /** Broker or replayed average cost per share, drawn as a horizontal line. */
  averageCost?: number | null;
  /** Area is the default; line keeps the same axis with no fill. */
  seriesStyle?: "area" | "line";
  onMarkerActivate?: (date: string) => void;
};

const markerColors = {
  buy: "hsl(var(--pos))",
  sell: "hsl(var(--neg))",
  dividend: "hsl(var(--chart-amber))",
} as const;
const dateLabel = shortDate;
const priceLabel = (value: number, currency: string) =>
  value.toLocaleString("en-GB", { style: "currency", currency, maximumFractionDigits: 2 });
const chartHeight = 300;

type HoverPoint = { x: number; y: number; date: string; close: number };

function useChartThemeMode(): ChartThemeMode {
  const [mode, setMode] = useState<ChartThemeMode>(readChartThemeMode);
  useEffect(() => {
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => setMode(readChartThemeMode()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class"],
    });
    return () => observer.disconnect();
  }, []);
  return mode;
}

function MarkerDetails({
  close,
  date,
  markers,
  currency,
}: {
  close: number;
  date: string;
  markers: PositionMarker[];
  currency: string;
}) {
  return (
    <section
      role="status"
      aria-live="polite"
      className="rounded-tile border border-border bg-secondary/30 p-3 text-xs"
    >
      <p className="font-semibold">
        {dateLabel(date)} · Close {priceLabel(close, currency)}
      </p>
      {markers.length === 0 ? (
        <p className="mt-1 text-muted-foreground">No activity on this date.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {markers.map((marker, index) => (
            <li key={`${marker.eventDate}-${marker.kind}-${index}`}>
              <span className="font-semibold">
                {marker.kind === "buy" ? "Buy" : marker.kind === "sell" ? "Sell" : "Dividend"}
              </span>
              <span className="text-muted-foreground">
                {" "}
                · event {dateLabel(marker.eventDate)}
                {marker.quantity === undefined
                  ? ""
                  : ` · ${marker.quantity.toLocaleString("en-GB")} shares`}
                {marker.executionPrice == null
                  ? ""
                  : ` · price ${priceLabel(marker.executionPrice, marker.currency ?? currency)}`}
                {marker.amount === undefined
                  ? ""
                  : ` · amount ${priceLabel(marker.amount, marker.currency ?? currency)}`}
                {marker.commission == null
                  ? ""
                  : ` · commission ${priceLabel(marker.commission, marker.currency ?? currency)}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function PositionPriceChart({
  symbol,
  currency,
  points,
  averageCost = null,
  seriesStyle = "area",
  onMarkerActivate,
}: PositionPriceChartProps) {
  const all = useMemo(
    () =>
      [...(points as PositionPriceBar[])].sort((left, right) =>
        left.date.localeCompare(right.date),
      ),
    [points],
  );
  const [activeEventDate, setActiveEventDate] = useState<string | null>(null);
  const [candleMode, setCandleMode] = useState(false);
  const [hover, setHover] = useState<HoverPoint | null>(null);
  const [chartUnavailable, setChartUnavailable] = useState(false);
  const chartHostRef = useRef<HTMLDivElement>(null);
  const chartApiRef = useRef<IChartApi | null>(null);
  const themeMode = useChartThemeMode();
  const presetPoints = useCallback(
    (range: Parameters<typeof positionPointsForRange>[1]) => positionPointsForRange(all, range),
    [all],
  );
  const chart = useChartWindow({
    allPoints: all,
    presetPoints,
    leftInset: 64,
    rightInset: 16,
    wheelZoom: false,
    dragZoom: false,
  });
  const {
    points: visible,
    focusIndex,
    chartRef,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    dateError,
    minDate,
    maxDate,
    focus,
  } = chart;
  const [prevWindow, setPrevWindow] = useState(chart.window);
  if (chart.window !== prevWindow) {
    setPrevWindow(chart.window);
    setActiveEventDate(null);
    setCandleMode(false);
  }
  const active = visible[focusIndex ?? visible.length - 1] ?? null;
  const plotPoints = useMemo(() => chartPointsWithGaps(visible), [visible]);
  const missingDates = plotPoints.flatMap((point) => (point.close === null ? [point.date] : []));
  const markers = visible.flatMap((point, pointIndex) =>
    point.markers.map((marker, markerIndex) => ({ marker, point, pointIndex, markerIndex })),
  );
  const ohlcAvailable = useMemo(() => hasOhlcPoints(visible), [visible]);
  const seriesKind = candleMode && ohlcAvailable ? "candles" : seriesStyle;

  const activateMarker = useCallback(
    (pointIndex: number, eventDate: string) => {
      focus(pointIndex);
      setActiveEventDate(eventDate);
      onMarkerActivate?.(eventDate);
    },
    [focus, onMarkerActivate],
  );

  useEffect(() => {
    const host = chartHostRef.current;
    if (!host || plotPoints.length === 0) return;
    const theme = readChartTheme(themeMode);
    let instance: IChartApi;
    try {
      instance = createChart(host, {
        width: Math.max(1, host.clientWidth || 600),
        height: chartHeight,
        layout: {
          background: { type: ColorType.Solid, color: theme.background },
          textColor: theme.text,
          fontSize: 11,
        },
        grid: {
          vertLines: { color: theme.grid },
          horzLines: { color: theme.grid },
        },
        rightPriceScale: { borderColor: theme.border },
        timeScale: { borderColor: theme.border, rightOffset: 2, minBarSpacing: 0.5 },
        crosshair: {
          mode: CrosshairMode.Normal,
          vertLine: {
            color: theme.crosshair,
            labelBackgroundColor: theme.labelBackground,
            width: 1,
            style: LineStyle.Dashed,
          },
          horzLine: {
            color: theme.crosshair,
            labelBackgroundColor: theme.labelBackground,
            width: 1,
            style: LineStyle.Dashed,
          },
        },
        localization: {
          locale: "en-GB",
          priceFormatter: (value: number) =>
            value.toLocaleString("en-GB", { maximumFractionDigits: 2 }),
        },
        handleScroll: {
          mouseWheel: true,
          pressedMouseMove: true,
          horzTouchDrag: true,
          vertTouchDrag: false,
        },
        handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
        autoSize: false,
      });
    } catch {
      // Creating a canvas requires a real 2D context; report once it is known.
      queueMicrotask(() => setChartUnavailable(true));
      return;
    }
    chartApiRef.current = instance;

    let series: ISeriesApi<SeriesType>;
    if (seriesKind === "candles") {
      const candles = instance.addSeries(CandlestickSeries, {
        upColor: theme.markers.buy,
        downColor: theme.markers.sell,
        borderVisible: false,
        wickUpColor: theme.markers.buy,
        wickDownColor: theme.markers.sell,
      });
      candles.setData(toCandlestickSeriesData(plotPoints));
      series = candles;
    } else if (seriesKind === "line") {
      const line = instance.addSeries(LineSeries, {
        color: theme.seriesLine,
        lineWidth: 2,
        priceLineVisible: true,
        lastValueVisible: true,
        crosshairMarkerVisible: true,
      });
      line.setData(toPriceSeriesData(plotPoints));
      series = line;
    } else {
      const area = instance.addSeries(AreaSeries, {
        lineColor: theme.seriesLine,
        topColor: theme.seriesTop,
        bottomColor: theme.seriesBottom,
        lineWidth: 2,
        priceLineVisible: true,
        lastValueVisible: true,
        crosshairMarkerVisible: true,
      });
      area.setData(toPriceSeriesData(plotPoints));
      series = area;
    }

    if (averageCost !== null && Number.isFinite(averageCost) && averageCost > 0) {
      series.createPriceLine({
        price: averageCost,
        color: theme.costBasis,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: "Avg cost",
      });
    }

    const markersApi = createSeriesMarkers(series, tradeSeriesMarkers(visible, theme.markers));

    const onCrosshairMove = (param: MouseEventParams) => {
      const date = timeKey(param.time);
      if (!date) {
        setHover(null);
        focus(null);
        return;
      }
      const index = visible.findIndex((point) => point.date === date);
      const point = index >= 0 ? visible[index] : null;
      focus(index >= 0 ? index : null);
      setHover(
        point && param.point
          ? { x: param.point.x, y: param.point.y, date, close: point.close }
          : null,
      );
    };
    const onClick = (param: MouseEventParams) => {
      const date = timeKey(param.time);
      if (!date) return;
      const index = visible.findIndex((point) => point.date === date);
      if (index < 0) return;
      const marker = visible[index]!.markers[0];
      if (!marker) return;
      activateMarker(index, marker.eventDate);
    };
    instance.subscribeCrosshairMove(onCrosshairMove);
    instance.subscribeClick(onClick);
    instance.timeScale().fitContent();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver((entries) => {
        const width = Math.floor(entries[0]?.contentRect.width ?? 0);
        if (width > 0) instance.resize(width, chartHeight);
      });
      observer.observe(host);
    }

    return () => {
      observer?.disconnect();
      instance.unsubscribeCrosshairMove(onCrosshairMove);
      instance.unsubscribeClick(onClick);
      markersApi.detach();
      chartApiRef.current = null;
      instance.remove();
    };
  }, [activateMarker, averageCost, focus, plotPoints, seriesKind, themeMode, visible]);

  function applyDates(event: React.FormEvent) {
    event.preventDefault();
    chart.applyTypedDates();
    setActiveEventDate(null);
  }

  return (
    <Card>
      <CardHeader gap="wide" className="sm:flex-row sm:items-start sm:justify-between">
        <CardTitle>Price history</CardTitle>
        <Segmented
          label="Choose period"
          value={chart.window.kind === "preset" ? chart.window.range : null}
          options={chartRanges}
          onValueChange={(range) => {
            chart.applyPreset(range);
            setActiveEventDate(null);
          }}
        />
      </CardHeader>
      <CardContent>
        {all.length === 0 ? (
          <EmptyState
            title="No price history"
            description="Price data appears once the first sync is done."
          />
        ) : (
          <>
            <form
              onSubmit={applyDates}
              aria-label="Choose date range"
              className="mb-3 flex flex-wrap items-end gap-2 text-xs"
            >
              <label className="font-semibold text-muted-foreground">
                From
                <input
                  type="date"
                  aria-label="From date"
                  min={minDate}
                  max={maxDate}
                  value={dateFrom}
                  onChange={(event) => setDateFrom(event.target.value)}
                  className="mt-1 block rounded-chip border border-input bg-background px-2 py-1.5 font-normal text-foreground"
                />
              </label>
              <label className="font-semibold text-muted-foreground">
                To
                <input
                  type="date"
                  aria-label="To date"
                  min={minDate}
                  max={maxDate}
                  value={dateTo}
                  onChange={(event) => setDateTo(event.target.value)}
                  className="mt-1 block rounded-chip border border-input bg-background px-2 py-1.5 font-normal text-foreground"
                />
              </label>
              <button
                type="submit"
                className="pressable rounded-pill border border-border px-3 py-1.5 font-semibold"
              >
                Apply
              </button>
              {chart.window.kind === "custom" && (
                <button
                  type="button"
                  onClick={() => {
                    chart.clearZoom();
                    setActiveEventDate(null);
                  }}
                  aria-label="Clear zoom"
                  className="pressable rounded-pill bg-secondary px-3 py-1.5 font-semibold"
                >
                  Zoom: {dateLabel(chart.window.from)} – {dateLabel(chart.window.to)} ×
                </button>
              )}
              <button
                type="button"
                onClick={() => chartApiRef.current?.timeScale().fitContent()}
                className="pressable rounded-pill border border-border px-3 py-1.5 font-semibold"
              >
                Reset view
              </button>
            </form>
            {dateError && (
              <p role="alert" className="mb-3 text-xs text-negative">
                {dateError}
              </p>
            )}
            {ohlcAvailable && (
              <div className="mb-3">
                <Segmented
                  label="Chart style"
                  value={candleMode ? "candles" : "price"}
                  options={[
                    { value: "price", label: "Price line" },
                    { value: "candles", label: "Candlesticks" },
                  ]}
                  onValueChange={(value) => setCandleMode(value === "candles")}
                />
              </div>
            )}
            <div
              ref={chartRef}
              role="img"
              tabIndex={0}
              aria-label={`Price history of ${symbol}. Drag to pan and scroll to zoom. Use arrow keys for exact values, Home and End for start and end, Escape to clear zoom.`}
              className="relative touch-pan-y select-none rounded-tile outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              onKeyDown={(event) => {
                chart.handlers.onKeyDown(event);
                setActiveEventDate(null);
              }}
            >
              <div
                ref={chartHostRef}
                aria-hidden="true"
                data-testid="position-price-canvas"
                className="h-[300px] w-full"
              />
              {hover && (
                <div
                  role="status"
                  data-testid="position-price-tooltip"
                  className="pointer-events-none absolute top-(--tooltip-y) left-(--tooltip-x) z-10 rounded-tile border border-border bg-card px-2.5 py-1.5 text-xs shadow-xl"
                  style={
                    {
                      "--tooltip-x": `${hover.x + 12}px`,
                      "--tooltip-y": `${Math.max(8, hover.y - 44)}px`,
                    } as CSSProperties
                  }
                >
                  <p className="font-semibold">{dateLabel(hover.date)}</p>
                  <p className="text-muted-foreground">Close {priceLabel(hover.close, currency)}</p>
                </div>
              )}
            </div>
            {chartUnavailable && (
              <p role="status" className="mt-2 text-xs text-muted-foreground">
                Interactive chart unavailable in this browser.
              </p>
            )}
            {active && (
              <div className="mt-3">
                <MarkerDetails
                  close={active.close}
                  date={activeEventDate ?? active.date}
                  markers={
                    activeEventDate
                      ? active.markers.filter((marker) => marker.eventDate === activeEventDate)
                      : active.markers.filter((marker) => marker.eventDate === active.date)
                  }
                  currency={currency}
                />
              </div>
            )}
            <div aria-label="Chart series" className="mt-4 flex flex-wrap gap-2 text-xs">
              <span className="inline-flex items-center gap-2 px-2 py-1 font-semibold text-foreground">
                <LineSwatch thick color="hsl(var(--chart-blue))" />
                {symbol} price in {currency}
              </span>
              {averageCost !== null && Number.isFinite(averageCost) && averageCost > 0 && (
                <span className="inline-flex items-center gap-2 px-2 py-1 font-semibold text-foreground">
                  <LineSwatch dashed color="hsl(var(--chart-amber))" />
                  Average cost {priceLabel(averageCost, currency)}
                </span>
              )}
            </div>
            <div aria-label="Price markers" className="mt-4 flex flex-wrap gap-2 text-xs">
              {markers.map(({ marker, pointIndex, markerIndex }) => (
                <button
                  type="button"
                  key={`${marker.eventDate}-${marker.kind}-${markerIndex}`}
                  onClick={() => activateMarker(pointIndex, marker.eventDate)}
                  className="pressable inline-flex items-center gap-1.5 rounded-pill border border-border px-2.5 py-1.5 font-semibold"
                >
                  <Swatch className="size-2 rounded-full" color={markerColors[marker.kind]} />
                  {dateLabel(marker.eventDate)} · {marker.label}
                </button>
              ))}
            </div>
            <ul className="sr-only" aria-label="Exact price values">
              {visible.map((point) => (
                <li key={point.date}>
                  {dateLabel(point.date)}: {priceLabel(point.close, currency)}
                  {point.markers.length
                    ? `, ${point.markers.map((marker) => marker.label).join(", ")}`
                    : ""}
                </li>
              ))}
              {missingDates.map((date) => (
                <li key={`missing-${date}`}>{dateLabel(date)}: price unknown</li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}
