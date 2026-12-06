import {
  buildIndexedSeries,
  deriveChartMode,
  type BenchmarkInstrument,
  type BenchmarkSeries,
  type IndexedSeriesPoint,
  type PortfolioRange,
  type PortfolioValuePoint,
} from "@lavega/core";
import { requestRefresh } from "../lib/syncSession";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Line, LineChart, ReferenceArea, ReferenceLine, XAxis, YAxis } from "recharts";
import { EmptyState } from "./EmptyState";
import { LineSwatch } from "./Swatch";
import { Card, CardContent, CardHeader, CardTitle } from "@lavega/ui";
import { Segmented } from "./ui/segmented";
import { axisTick, ChartContainer, ChartTooltip } from "./ui/chart";
import { chartRanges, pointsInWindow, useChartWindow, type ChartWindow } from "./useChartWindow";
import { axisDateFormatter, shortDate } from "../lib/dates.js";
import { compactMoney } from "../lib/utils.js";
// The portfolio series is always chart-blue; benchmarks take the rest in order.
// Never pos/neg/coral: a series colour must not read as gain or loss.
const portfolioColor = "chart-blue";
const colors = ["chart-purple", "chart-teal", "chart-amber", "chart-coral"];
type Props = {
  data: Partial<Record<PortfolioRange, PortfolioValuePoint[]>>;
  benchmarks?: BenchmarkSeries[];
  externalCashFlows?: Array<{ date: string; amount: number | null }>;
  currency?: string;
};
type SearchPayload = { results?: BenchmarkInstrument[]; fallback?: boolean; problems?: string[] };
type SearchPhase =
  | { kind: "idle" }
  | { kind: "searching" }
  | { kind: "ready"; results: BenchmarkInstrument[]; fallback: boolean }
  | { kind: "error"; message: string };
export type VisibleWindow = ChartWindow;
// Stable identities: a fresh `[]` default prop would bust the derived memos on every render.
const periodOptions = [...chartRanges, { value: "custom" as const, label: "Custom" }];
const noBenchmarks: BenchmarkSeries[] = [];
const noExternalCashFlows: NonNullable<Props["externalCashFlows"]> = [];

const money = (value: number, currency: string) =>
  value.toLocaleString("en-GB", { style: "currency", currency, maximumFractionDigits: 2 });
const percent = (value: number) =>
  value.toLocaleString("en-GB", {
    style: "percent",
    minimumFractionDigits: 1,
    maximumFractionDigits: 2,
  });
const dateLabel = shortDate;
const benchmarkLabel = (benchmark: { name: string; converted?: boolean }): string =>
  benchmark.converted ? `${benchmark.name} (converted)` : benchmark.name;
const valueOrUnknown = (value: number | null, formatter: (value: number) => string) =>
  value === null ? "Unknown" : formatter(value);
const signedPercent = (value: number) => `${value > 0 ? "+" : ""}${percent(value)}`;
const cappedXirrText = (value: number, format: (value: number) => string) =>
  value > 9.99 ? "> +999%" : value < -0.99 ? "< -99%" : format(value);
const cappedXirr = (value: number | null) =>
  value === null ? "Unknown" : cappedXirrText(value, percent);
const signedCappedXirr = (value: number | null) =>
  value === null ? "Unknown" : cappedXirrText(value, signedPercent);

function allPoints(data: Props["data"]): PortfolioValuePoint[] {
  if (data.All) return data.All;
  return [
    ...new Map(
      Object.values(data)
        .flatMap((points) => points ?? [])
        .map((point) => [point.date, point]),
    ).values(),
  ].sort((left, right) => left.date.localeCompare(right.date));
}

export function pointsForWindow(data: Props["data"], window: VisibleWindow): PortfolioValuePoint[] {
  return pointsInWindow(
    allPoints(data),
    window,
    (range) => data[range] ?? (range === "All" ? allPoints(data) : []),
  );
}

export function PortfolioBenchmarkChart({
  data,
  benchmarks = noBenchmarks,
  externalCashFlows = noExternalCashFlows,
  currency = "EUR",
}: Props) {
  const [selected, setSelected] = useState<string[]>(
    benchmarks.map((benchmark) => benchmark.symbol),
  );
  const [visible, setVisible] = useState<Set<string>>(new Set(["portfolio", ...selected]));
  const [comparing, setComparing] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<SearchPhase>({ kind: "idle" });
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const editedRef = useRef(false);
  /* The newest selection this page asked the server for. Toggles read it
   * instead of the render's `selected`, so two clicks dispatched before React
   * re-renders build on each other instead of each rebuilding from the same
   * stale list. */
  const selectedRef = useRef<string[]>(selected);
  const confirmedSelectedRef = useRef<string[]>(selected);
  /* One generation per save: only the newest PUT may apply its answer, so a
   * slow one cannot overwrite the state a newer toggle already owns. */
  const selectionGeneration = useRef(0);
  const selectionRequest = useRef<AbortController | null>(null);
  const fullPoints = useMemo(() => allPoints(data), [data]);
  const presetPoints = useCallback(
    (range: PortfolioRange) => data[range] ?? (range === "All" ? fullPoints : []),
    [data, fullPoints],
  );
  const chart = useChartWindow({ allPoints: fullPoints, presetPoints, minimumWheelPoints: 5 });
  const {
    points,
    focusIndex,
    pointerRatio,
    selection,
    chartRef,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    dateError,
    minDate,
    maxDate,
  } = chart;

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/investing/benchmarks", { signal: controller.signal })
      .then(async (response) =>
        response.ok ? ((await response.json()) as { symbols?: string[] }) : {},
      )
      .then((payload) => {
        if (controller.signal.aborted || editedRef.current || !Array.isArray(payload.symbols))
          return;
        selectedRef.current = payload.symbols;
        confirmedSelectedRef.current = payload.symbols;
        setSelected(payload.symbols);
        setVisible(new Set(["portfolio", ...payload.symbols]));
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
    };
  }, []);

  useEffect(() => {
    if (!comparing) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearch({ kind: "searching" });
      void fetch(`/api/investing/benchmarks/search?q=${encodeURIComponent(query)}`, {
        signal: controller.signal,
      })
        .then(async (response) => {
          if (!response.ok) throw new Error("Search failed");
          return (await response.json()) as SearchPayload;
        })
        .then((payload) => {
          if (controller.signal.aborted) return;
          setSearch({
            kind: "ready",
            results: (payload.results ?? []).filter((result) => !selected.includes(result.symbol)),
            fallback: payload.fallback === true,
          });
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === "AbortError") return;
          setSearch({ kind: "error", message: "Search unavailable" });
        });
    }, 250);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [comparing, query, selected]);

  async function replaceSelection(update: (current: string[]) => string[]) {
    editedRef.current = true;
    const previous = selectedRef.current;
    const symbols = update(previous);
    const generation = (selectionGeneration.current += 1);
    selectedRef.current = symbols;
    /* A newer save owns the state now; this request's answer is not wanted. */
    selectionRequest.current?.abort();
    const controller = new AbortController();
    selectionRequest.current = controller;
    setBusy(true);
    setSelectionError(null);
    try {
      const response = await fetch("/api/investing/benchmarks", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ symbols }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Failed to save selection");
      if (generation !== selectionGeneration.current) return;
      confirmedSelectedRef.current = symbols;
      setSelected(symbols);
      /* Functional derives from the colours on screen right now: a symbol this
       * save added becomes visible, one it kept keeps its current visibility. */
      setVisible(
        (current) =>
          new Set([
            "portfolio",
            ...symbols.filter((symbol) => current.has(symbol) || !previous.includes(symbol)),
          ]),
      );
      window.dispatchEvent(new Event("lavega:dashboard-refresh"));
      await requestRefresh();
    } catch (error) {
      if (generation !== selectionGeneration.current) return;
      selectedRef.current = confirmedSelectedRef.current;
      setSelectionError(error instanceof Error ? error.message : "Failed to save selection");
    } finally {
      if (selectionRequest.current === controller) selectionRequest.current = null;
      if (generation === selectionGeneration.current) setBusy(false);
    }
  }

  const results = search.kind === "ready" ? search.results : [];
  const searchStatusText =
    search.kind === "searching"
      ? "Searching…"
      : search.kind === "ready" && search.fallback
        ? "European suggestions"
        : search.kind === "error"
          ? search.message
          : null;

  const selectedSeries = useMemo(
    () =>
      selected.map(
        (symbol) =>
          benchmarks.find((benchmark) => benchmark.symbol === symbol) ?? {
            symbol,
            name: symbol,
            exchange: "Yahoo Finance",
            currency: "EUR",
            points: [],
          },
      ),
    [selected, benchmarks],
  );
  // Saved selection can arrive before benchmark prices. Ignore placeholders.
  const loadedSeries = useMemo(
    () => selectedSeries.filter((benchmark) => benchmark.points.length > 0),
    [selectedSeries],
  );
  const visibleBenchmarks = useMemo(
    () => selectedSeries.filter((benchmark) => visible.has(benchmark.symbol)),
    [selectedSeries, visible],
  );
  const mode = deriveChartMode(selected);
  const indexed = useMemo(
    () => buildIndexedSeries(points, loadedSeries, externalCashFlows),
    [points, loadedSeries, externalCashFlows],
  );
  const chartPoints = useMemo(
    () =>
      mode === "euros"
        ? points
        : points.map((base, index) => {
            const point = indexed[index]!;
            return {
              ...base,
              ...point,
              ...Object.fromEntries(
                Object.entries(point.benchmarkReturns).map(([symbol, value]) => [
                  `benchmark:${symbol}`,
                  value,
                ]),
              ),
            };
          }),
    [mode, points, indexed],
  );
  const label = mode === "euros" ? "Portfolio value" : "Indexed return";
  const summaryPoint = indexed[focusIndex ?? indexed.length - 1] ?? null;
  const periodLabel = periodLabelFor(chart.window);
  const applyTypedDates = (event: React.FormEvent) => {
    event.preventDefault();
    chart.applyTypedDates();
  };

  return (
    <Card>
      <CardHeader gap="wide" className="sm:flex-row sm:items-start sm:justify-between">
        <CardTitle>{mode === "euros" ? "Portfolio value" : "Indexed return"}</CardTitle>
        <Segmented
          label="Choose period"
          value={chart.window.kind === "preset" ? chart.window.range : "custom"}
          options={periodOptions}
          onValueChange={(next) => {
            if (next !== "custom") return chart.applyPreset(next);
            if (points.length === 0) return;
            chart.openCustom(points[0]!.date, points.at(-1)!.date);
          }}
        />
      </CardHeader>
      <CardContent>
        <div className="mb-4 flex flex-wrap items-center gap-2" aria-label="Selected benchmarks">
          {selected.map((symbol, index) => {
            const item = benchmarks.find((entry) => entry.symbol === symbol);
            return (
              <span
                key={symbol}
                className="inline-flex items-center gap-2 rounded-pill bg-secondary px-3 py-1.5 text-xs font-semibold"
              >
                <LineSwatch dashed color={`hsl(var(--${colors[index]}))`} />
                {item ? benchmarkLabel(item) : symbol}
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`${symbol} remove`}
                  onClick={() =>
                    void replaceSelection((current) => current.filter((entry) => entry !== symbol))
                  }
                  className="pressable -mr-1 rounded-full px-1 text-muted-foreground hover:text-foreground"
                >
                  ×
                </button>
              </span>
            );
          })}
          {selected.length < 3 && !comparing && (
            <button
              type="button"
              onClick={() => setComparing(true)}
              className="pressable rounded-pill border border-dashed border-border px-3 py-1.5 text-xs font-semibold text-accent"
            >
              + Compare
            </button>
          )}
        </div>
        {selectionError && (
          <p role="alert" className="mb-4 text-sm text-negative">
            {selectionError}
          </p>
        )}
        {comparing && (
          <div className="mb-5 rounded-card border border-border bg-secondary/30 p-3">
            <div className="flex gap-2">
              <label className="min-w-0 flex-1 text-xs font-semibold">
                Search benchmarks
                <input
                  autoFocus
                  role="combobox"
                  aria-expanded="true"
                  aria-controls="benchmark-results"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="AEX, DAX, ETF…"
                  className="mt-1.5 w-full rounded-tile border border-input bg-background px-3 py-2 text-sm font-normal"
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  setComparing(false);
                  setSearch({ kind: "idle" });
                }}
                className="pressable self-end rounded-tile px-3 py-2 text-sm font-semibold"
              >
                Close
              </button>
            </div>
            {searchStatusText && (
              <p role="status" className="mt-2 text-xs text-muted-foreground">
                {searchStatusText}
              </p>
            )}
            <ul id="benchmark-results" role="listbox" className="mt-2 grid gap-1 sm:grid-cols-2">
              {results.map((result) => (
                <li key={result.symbol} role="option" aria-selected="false">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      void replaceSelection((current) => [...current, result.symbol]);
                      setComparing(false);
                      setSearch({ kind: "idle" });
                      setQuery("");
                    }}
                    className="pressable w-full rounded-tile px-3 py-2 text-left hover:bg-background"
                  >
                    <span className="block text-sm font-semibold">{result.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {result.symbol} · {result.exchange} · {result.currency}
                    </span>
                    {result.currency !== currency && (
                      <span className="block text-xs text-muted-foreground">
                        Converted to {currency} at each day&apos;s ECB rate.
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {points.length === 0 ? (
          <EmptyState
            title="No portfolio data"
            description="The value chart is built from your transaction history. While your broker provides no transactions for it, it stays empty."
          />
        ) : (
          <>
            {mode === "indexed" && summaryPoint && (
              <PerformanceSummary
                point={summaryPoint}
                benchmarks={visibleBenchmarks}
                currency={currency}
              />
            )}
            <form
              onSubmit={applyTypedDates}
              aria-label="Choose date range"
              className="mb-3 flex flex-wrap items-end gap-2 text-xs"
            >
              {chart.window.kind === "custom" && (
                <>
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
                </>
              )}
              {chart.window.kind === "custom" && (
                <button
                  type="button"
                  onClick={chart.clearZoom}
                  aria-label="Clear zoom"
                  className="pressable rounded-pill bg-secondary px-3 py-1.5 font-semibold"
                >
                  Zoom: {dateLabel(chart.window.from)} – {dateLabel(chart.window.to)} ×
                </button>
              )}
            </form>
            {dateError && (
              <p role="alert" className="mb-3 text-xs text-negative">
                {dateError}
              </p>
            )}
            <div
              ref={chartRef}
              role="img"
              tabIndex={0}
              aria-label={`${label}. Use arrow keys for exact values, Home and End for start and end, Escape to clear zoom.`}
              className="touch-pan-y select-none rounded-tile"
              {...chart.handlers}
            >
              <ChartContainer className="h-[320px]" aria-hidden="true">
                <LineChart
                  data={chartPoints}
                  margin={{ top: 20, right: 12, left: 8, bottom: 0 }}
                  onMouseMove={(state) => {
                    if (typeof state?.activeTooltipIndex === "number")
                      chart.focus(state.activeTooltipIndex);
                  }}
                >
                  <XAxis
                    dataKey="date"
                    tick={axisTick}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={axisDateFormatter(
                      chartPoints[0]?.date,
                      chartPoints.at(-1)?.date,
                    )}
                  />
                  <YAxis
                    tick={axisTick}
                    tickLine={false}
                    axisLine={false}
                    width={72}
                    domain={["auto", "auto"]}
                    tickFormatter={(value: number) =>
                      mode === "euros" ? compactMoney(value, currency) : percent(value)
                    }
                  />
                  {mode === "indexed" && (
                    <ReferenceLine
                      y={0}
                      stroke="hsl(var(--foreground))"
                      strokeOpacity={0.35}
                      strokeWidth={1.5}
                    />
                  )}
                  {focusIndex !== null && chartPoints[focusIndex] && (
                    <ReferenceLine
                      x={chartPoints[focusIndex]!.date}
                      stroke="hsl(var(--foreground))"
                      strokeOpacity={0.4}
                      strokeDasharray="3 3"
                    />
                  )}
                  {selection && (
                    <ReferenceArea
                      x1={selection.from}
                      x2={selection.to}
                      fill="hsl(var(--chart-blue))"
                      fillOpacity={0.12}
                      strokeOpacity={0}
                    />
                  )}
                  <ChartTooltip
                    isAnimationActive={false}
                    reverseDirection={{ x: pointerRatio > 0.62, y: false }}
                    content={
                      <PerformanceTooltip
                        mode={mode}
                        benchmarks={visibleBenchmarks}
                        currency={currency}
                      />
                    }
                  />
                  <Line
                    dataKey={mode === "euros" ? "value" : "portfolioReturn"}
                    name="Your portfolio"
                    hide={!visible.has("portfolio")}
                    connectNulls={false}
                    stroke={`hsl(var(--${portfolioColor}))`}
                    strokeWidth={2.5}
                    dot={false}
                    activeDot={{ r: 4 }}
                    isAnimationActive={false}
                    label={
                      <EndMarker
                        last={chartPoints.length - 1}
                        color={`hsl(var(--${portfolioColor}))`}
                      />
                    }
                  />
                  {mode === "indexed" &&
                    loadedSeries.map((benchmark, index) => (
                      <Line
                        key={benchmark.symbol}
                        dataKey={`benchmark:${benchmark.symbol}`}
                        name={benchmarkLabel(benchmark)}
                        hide={!visible.has(benchmark.symbol)}
                        connectNulls={false}
                        stroke={`hsl(var(--${colors[index]}))`}
                        strokeWidth={1.5}
                        strokeDasharray="5 3"
                        dot={false}
                        activeDot={{ r: 4 }}
                        isAnimationActive={false}
                      />
                    ))}
                </LineChart>
              </ChartContainer>
            </div>
            <p aria-live="polite" className="sr-only">
              {summaryPoint
                ? accessiblePoint(summaryPoint, selectedSeries, currency, periodLabel)
                : "No values available"}
            </p>
            <ul className="sr-only" aria-label="Exact chart values">
              {indexed.map((point) => (
                <li key={point.date}>
                  {accessiblePoint(point, selectedSeries, currency, periodLabel)}
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap gap-2 text-xs" aria-label="Chart series">
              <button
                type="button"
                aria-pressed={visible.has("portfolio")}
                onClick={() => setVisible(toggle(visible, "portfolio"))}
                className="pressable inline-flex items-center gap-2 rounded-pill px-2 py-1 font-semibold text-foreground"
              >
                <LineSwatch thick color={`hsl(var(--${portfolioColor}))`} />
                Your portfolio
              </button>
              {selectedSeries.map((benchmark, index) => (
                <button
                  key={benchmark.symbol}
                  type="button"
                  aria-pressed={visible.has(benchmark.symbol)}
                  onClick={() => setVisible(toggle(visible, benchmark.symbol))}
                  className="pressable inline-flex items-center gap-2 rounded-pill px-2 py-1 text-muted-foreground"
                >
                  <LineSwatch dashed color={`hsl(var(--${colors[index]}))`} />
                  {benchmarkLabel(benchmark)}
                </button>
              ))}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Solid marker on the last point of the portfolio line, ringed in the page
 *  color so it reads on any line crossing. A text label here collided with the
 *  line itself; the legend already names the series. Recharts calls this for
 *  every point; only the last one draws. */
function EndMarker({
  x,
  y,
  index,
  last,
  color,
}: {
  x?: number;
  y?: number;
  index?: number;
  last: number;
  color: string;
}) {
  if (index !== last || typeof x !== "number" || typeof y !== "number") return null;
  return (
    <circle
      cx={x}
      cy={y}
      r={5}
      fill={color}
      stroke="var(--color-card)"
      strokeWidth={2}
      aria-hidden="true"
    />
  );
}

function PerformanceSummary({
  point,
  benchmarks,
  currency,
}: {
  point: IndexedSeriesPoint;
  benchmarks: BenchmarkSeries[];
  currency: string;
}) {
  return (
    <section
      aria-label="Return on selected date"
      className="mb-4 rounded-tile border border-border bg-secondary/30 p-3"
    >
      <p className="mb-2 text-xs font-semibold text-muted-foreground">
        {dateLabel(point.date)} · Portfolio{" "}
        {valueOrUnknown(point.portfolioValue, (value) => money(value, currency))}
      </p>
      <div className="flex flex-wrap gap-3">
        {benchmarks.map((benchmark) => {
          const hasHistory = benchmark.points.length > 0;
          const benchmarkTwr = point.benchmarkReturns[benchmark.symbol] ?? null;
          const benchmarkMwr = point.benchmarkXirr[benchmark.symbol] ?? null;
          return (
            <div key={benchmark.symbol} className="min-w-[220px] flex-1 rounded-tile bg-card p-3">
              <p className="mb-2 text-xs font-semibold">vs. {benchmarkLabel(benchmark)}</p>
              {!hasHistory ? (
                <p className="text-xs text-muted-foreground">
                  No price history for {benchmark.symbol}.
                </p>
              ) : (
                <>
                  <p className="mb-2 text-sm font-semibold">
                    Portfolio {valueOrUnknown(point.portfolioReturn, signedPercent)} ·{" "}
                    {benchmarkLabel(benchmark)} {valueOrUnknown(benchmarkTwr, signedPercent)}
                  </p>
                  <p className="mb-2 text-sm font-semibold">
                    XIRR p.a. Portfolio {signedCappedXirr(point.portfolioXirr)} ·{" "}
                    {benchmarkLabel(benchmark)} {signedCappedXirr(benchmarkMwr)}
                  </p>
                  <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-border pt-2 text-2xs text-muted-foreground">
                    <span>
                      Portfolio value{" "}
                      {valueOrUnknown(point.portfolioValue, (value) => money(value, currency))}
                    </span>
                    <span>
                      {benchmarkLabel(benchmark)} price{" "}
                      {valueOrUnknown(point.benchmarkValues[benchmark.symbol] ?? null, (value) =>
                        money(value, benchmark.currency),
                      )}
                    </span>
                  </div>
                  {benchmark.converted && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      {benchmark.name} is converted to {currency} using each day's ECB rate; its
                      return will not match the {benchmark.symbol} figure quoted in its own
                      currency.
                    </p>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function PerformanceTooltip({
  active,
  payload,
  mode,
  benchmarks,
  currency,
}: {
  active?: boolean;
  payload?: Array<{ payload?: IndexedSeriesPoint & PortfolioValuePoint }>;
  mode: "euros" | "indexed";
  benchmarks: BenchmarkSeries[];
  currency: string;
}) {
  const point = active ? payload?.[0]?.payload : null;
  if (!point) return null;
  return (
    <div className="max-w-[min(420px,80vw)] rounded-tile border border-border bg-card px-3 py-2 text-xs shadow-xl">
      <p className="mb-2 text-muted-foreground">{dateLabel(point.date)}</p>
      {mode === "euros" ? (
        <p className="flex items-center gap-2 font-semibold">
          <LineSwatch thick color={`hsl(var(--${portfolioColor}))`} />
          Your portfolio: {valueOrUnknown(point.value, (value) => money(value, currency))}
        </p>
      ) : (
        <div className="flex flex-wrap gap-3">
          {benchmarks.map((benchmark) => {
            const portfolioTwr = point.portfolioReturn ?? null;
            const portfolioMwr = point.portfolioXirr ?? null;
            const benchmarkTwr = point.benchmarkReturns?.[benchmark.symbol] ?? null;
            const benchmarkMwr = point.benchmarkXirr?.[benchmark.symbol] ?? null;
            return (
              <div key={benchmark.symbol} className="min-w-[180px] flex-1">
                <p className="mb-1 font-semibold">vs. {benchmarkLabel(benchmark)}</p>
                <p className="mb-1 text-sm font-semibold">
                  Your portfolio {valueOrUnknown(portfolioTwr, signedPercent)} ·{" "}
                  {benchmarkLabel(benchmark)} {valueOrUnknown(benchmarkTwr, signedPercent)}
                </p>
                <p className="text-sm font-semibold">
                  XIRR p.a. Your portfolio {signedCappedXirr(portfolioMwr)} ·{" "}
                  {benchmarkLabel(benchmark)} {signedCappedXirr(benchmarkMwr)}
                </p>
              </div>
            );
          })}
        </div>
      )}
      {(point.unpriced.length > 0 || point.cashUnknown.length > 0) && (
        <p className="mt-2 border-t border-border pt-1 text-negative">
          Unknown: {[...point.unpriced, ...point.cashUnknown].join(", ")}
        </p>
      )}
    </div>
  );
}

/** Name the window a TWR belongs to, so a short chart and the lifetime KPI
 *  cannot read as contradictory numbers. Custom windows have no fixed label. */
function periodLabelFor(activeWindow: ChartWindow): string {
  if (activeWindow.kind === "custom") return "Custom";
  const { range } = activeWindow;
  return chartRanges.find((item) => item.value === range)?.label ?? "Selected period";
}

function accessiblePoint(
  point: IndexedSeriesPoint,
  benchmarks: BenchmarkSeries[],
  currency: string,
  periodLabel: string,
): string {
  const unknown = [...point.unpriced, ...point.cashUnknown];
  return `${dateLabel(point.date)}: portfolio ${valueOrUnknown(point.portfolioValue, (value) => money(value, currency))}, ${periodLabel} TWR ${valueOrUnknown(point.portfolioReturn, percent)}, XIRR ${cappedXirr(point.portfolioXirr)}${benchmarks.map((benchmark) => `, ${benchmarkLabel(benchmark)} TWR ${valueOrUnknown(point.benchmarkReturns[benchmark.symbol] ?? null, percent)}, XIRR ${cappedXirr(point.benchmarkXirr[benchmark.symbol] ?? null)}`).join("")}${unknown.length ? `, unknown: ${unknown.join(", ")}` : ""}`;
}

function toggle(current: Set<string>, key: string): Set<string> {
  const next = new Set(current);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}
