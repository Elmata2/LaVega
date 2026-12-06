import type { PortfolioValuePoint } from "./portfolio.js";
import { isPriceFresh } from "./calendar.js";

export const MAX_BENCHMARKS = 3;

export type BenchmarkSelection = { tenantId: string; symbols: string[] };
export interface BenchmarkSelectionStore {
  get(tenantId: string): Promise<BenchmarkSelection>;
  set(selection: BenchmarkSelection): Promise<void>;
}

export type BenchmarkInstrument = {
  symbol: string;
  name: string;
  exchange: string;
  currency: string;
};

export type BenchmarkSeries = BenchmarkInstrument & {
  points: Array<{ date: string; value: number | null }>;
  /** True when `points` were converted from the instrument's native currency
   *  into the presentation currency (see buildInvestingDashboard). */
  converted?: boolean;
};

export type ChartMode = "euros" | "indexed";
export type ReturnPoint = { date: string; cumulativeReturn: number | null };
export type MwrPoint = { date: string; xirr: number | null };
export type ExternalCashFlow = { date: string; amount: number | null };
export type IndexedSeriesPoint = {
  date: string;
  portfolioReturn: number | null;
  benchmarkReturns: Record<string, number | null>;
  portfolioValue: number | null;
  benchmarkValues: Record<string, number | null>;
  portfolioXirr: number | null;
  benchmarkXirr: Record<string, number | null>;
  unpriced: string[];
  cashUnknown: string[];
};

/** The comparison a reader starts with before choosing one, and the benchmark
 *  beta and alpha are measured against when the account has no selection. It
 *  is a global equity index quoted in the presentation currency, so no FX
 *  conversion stands between the benchmark and the portfolio return. */
export const DEFAULT_BENCHMARK_SYMBOL = "IWDA.AS";
export const DEFAULT_BENCHMARK: BenchmarkInstrument = {
  symbol: DEFAULT_BENCHMARK_SYMBOL,
  name: "MSCI World",
  exchange: "Amsterdam",
  currency: "EUR",
};

/** Yahoo's own names are inconsistent and often truncated ("DAX P", "EURO
 *  STOXX 50 I"). This is the one place a major index's display name is
 *  decided; every caller falls back to Yahoo's own name, then the symbol. */
export const KNOWN_BENCHMARK_NAMES: Readonly<Record<string, string>> = {
  "^GSPC": "S&P 500",
  "IWDA.AS": "MSCI World",
  "^GDAXI": "DAX",
  "^STOXX50E": "Euro Stoxx 50",
  "^AEX": "AEX",
  "^IXIC": "Nasdaq Composite",
  "^NDX": "Nasdaq 100",
  "^DJI": "Dow Jones",
  "^FTSE": "FTSE 100",
  "^N225": "Nikkei 225",
  "^FCHI": "CAC 40",
};

export function benchmarkDisplayName(symbol: string, fallback?: string): string {
  return KNOWN_BENCHMARK_NAMES[symbol.trim().toUpperCase()] ?? fallback ?? symbol;
}

export function validateBenchmarkSymbols(symbols: readonly string[]): string[] {
  const normalized = symbols.map((symbol) => symbol.trim().toUpperCase());
  if (normalized.some((symbol) => !symbol)) throw new Error("Benchmark symbol is required");
  if (normalized.length > MAX_BENCHMARKS)
    throw new Error(`Select at most ${MAX_BENCHMARKS} benchmarks`);
  if (new Set(normalized).size !== normalized.length)
    throw new Error("Benchmark symbols must be unique");
  return normalized;
}

export function deriveChartMode(benchmarkIds: readonly string[]): ChartMode {
  return benchmarkIds.length === 0 ? "euros" : "indexed";
}

/** Rebase on original visible-window start. Unknown start never moves the anchor. */
export function computeReturnSeries(
  points: readonly { date: string; value: number | null }[],
): ReturnPoint[] {
  const anchor = points[0]?.value;
  if (anchor === null || anchor === undefined || anchor === 0) {
    return points.map(({ date }) => ({ date, cumulativeReturn: null }));
  }
  return points.map(({ date, value }) => ({
    date,
    cumulativeReturn: value === null ? null : value / anchor - 1,
  }));
}

export function computeTimeWeightedReturnSeries(
  points: readonly { date: string; value: number | null }[],
  externalFlows: readonly ExternalCashFlow[],
): ReturnPoint[] {
  const flows = aggregateFlows(externalFlows);
  const flowTotals = createFlowTotals(flows);
  let previous: number | null = null;
  let previousDate = "";
  let cumulative: number | null = null;
  return points.map((point) => {
    const value = point.value;
    if (value === null) {
      previous = null;
      cumulative = null;
      return { date: point.date, cumulativeReturn: null };
    }
    if (previous === null || previous <= 0) {
      previous = value;
      previousDate = point.date;
      cumulative = value > 0 ? 0 : null;
      return { date: point.date, cumulativeReturn: cumulative };
    }
    const flow = flowTotals(previousDate, point.date);
    if (flow === null) {
      previous = null;
      cumulative = null;
      return { date: point.date, cumulativeReturn: null };
    }
    /* `previous > 0` is not enough to divide by. A flow bigger than the whole
     * opening capital means the period is dominated by money moving in or out,
     * not by performance, so the quotient describes nothing — EUR 6.64 growing
     * to EUR 11,116.34 against a recorded EUR 150 yielded a 165,007% day that
     * chained into a headline "+173,621.97%". Restart the chain instead, the
     * same answer this function already gives a non-positive base. */
    if (Math.abs(flow) > previous) {
      previous = value;
      previousDate = point.date;
      cumulative = value > 0 ? 0 : null;
      return { date: point.date, cumulativeReturn: cumulative };
    }
    const daily = (value - previous - flow) / previous;
    cumulative = cumulative === null ? null : (1 + cumulative) * (1 + daily) - 1;
    previous = value;
    previousDate = point.date;
    return { date: point.date, cumulativeReturn: cumulative };
  });
}

/** A flow rolled up to its day. `ms` is null for a date the calendar cannot
 *  read, which keeps such a flow from ever being read as a real one. */
type SeriesFlow = { date: string; ms: number | null; amount: number | null };

/** Epoch milliseconds of a strict `YYYY-MM-DD` day, memoized: one series asks
 *  for the same dates on every point and every solver iteration. */
const dayEpochMs = new Map<string, number | null>();

function dayOf(date: string): number | null {
  const cached = dayEpochMs.get(date);
  if (cached !== undefined) return cached;
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : Number.NaN;
  const value = Number.isFinite(parsed) ? parsed : null;
  dayEpochMs.set(date, value);
  return value;
}

/** Number of `dates` (ascending) that are <= `value`. */
function countDatesAtMost(dates: readonly string[], value: string): number {
  let low = 0;
  let high = dates.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (dates[middle]! <= value) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** `sumFlowsBetween` with the whole flow list totalled once: each window is a
 *  difference of two prefix sums, found by walking a cursor forward (a daily
 *  series only ever moves forward) or by binary search when it moves back. */
function createFlowTotals(
  flows: readonly SeriesFlow[],
): (after: string, until: string) => number | null {
  const dates = flows.map((flow) => flow.date);
  const known: number[] = [0];
  const unknown: number[] = [0];
  for (const flow of flows) {
    const amount = flow.amount;
    known.push(known[known.length - 1]! + (amount ?? 0));
    unknown.push(unknown[unknown.length - 1]! + (amount === null ? 1 : 0));
  }
  let from = 0;
  let to = 0;
  let afterSeen = "";
  let untilSeen = "";
  return (after: string, until: string): number | null => {
    if (after >= afterSeen) while (from < flows.length && dates[from]! <= after) from += 1;
    else from = countDatesAtMost(dates, after);
    if (until >= untilSeen) while (to < flows.length && dates[to]! <= until) to += 1;
    else to = countDatesAtMost(dates, until);
    afterSeen = after;
    untilSeen = until;
    if (to <= from) return 0;
    if (unknown[to]! !== unknown[from]!) return null;
    return known[to]! - known[from]!;
  };
}

function aggregateFlows(flows: readonly ExternalCashFlow[]): SeriesFlow[] {
  const byDate = new Map<string, number | null>();
  for (const flow of flows) {
    const current = byDate.get(flow.date);
    byDate.set(
      flow.date,
      current === null || flow.amount === null ? null : (current ?? 0) + flow.amount,
    );
  }
  return [...byDate.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([date, amount]) => ({ date, ms: dayOf(date), amount }));
}

type DatedAmount = { date: string; amount: number };

/** One cash flow in solver space: years from the first flow, and its amount. */
type SolverPoint = { years: number; amount: number };

const MS_PER_YEAR = 31_536_000_000;
/** The search covers rates near -100% without unstable powers. */
const XIRR_LOWER = Math.log(1e-9);
const XIRR_UPPER = Math.log(1_000_001);
const XIRR_GRID_SAMPLES = 128;

/** Aggregate the flows by day into ascending solver points. Null when the set
 *  cannot have an annualized return at all. */
function solverPoints(cashFlows: readonly DatedAmount[]): SolverPoint[] | null {
  const byDay = new Map<number, number>();
  for (const cashFlow of cashFlows) {
    if (!Number.isFinite(cashFlow.amount)) return null;
    const day = dayOf(cashFlow.date);
    if (day === null) return null;
    byDay.set(day, (byDay.get(day) ?? 0) + cashFlow.amount);
  }
  const days = [...byDay.keys()].sort((left, right) => left - right);
  const first = days[0];
  const last = days[days.length - 1];
  if (first === undefined || last === undefined || days.length < 2 || last <= first) return null;
  let hasNegative = false;
  let hasPositive = false;
  const points: SolverPoint[] = [];
  for (const day of days) {
    const amount = byDay.get(day)!;
    if (amount < 0) hasNegative = true;
    else if (amount > 0) hasPositive = true;
    points.push({ years: (day - first) / MS_PER_YEAR, amount });
  }
  return hasNegative && hasPositive ? points : null;
}

/** How many times the coefficients change sign, in date order. An exponential
 *  sum cannot cross zero more often than that, which is what makes one Newton
 *  root the only root. */
function signChanges(points: readonly SolverPoint[]): number {
  let changes = 0;
  let previous = 0;
  for (const point of points) {
    const sign = Math.sign(point.amount);
    if (sign === 0) continue;
    if (previous !== 0 && sign !== previous) changes += 1;
    previous = sign;
  }
  return changes;
}

/** Newton-Raphson on log(1 + rate) from a warm start, using the exact
 *  derivative. Null unless it converges inside the searchable range. */
function solveNewton(points: readonly SolverPoint[], startX: number): number | null {
  let x = startX;
  for (let iteration = 0; iteration < 100; iteration += 1) {
    let npv = 0;
    let slope = 0;
    for (const point of points) {
      const growth = Math.exp(-point.years * x);
      npv += point.amount * growth;
      slope -= point.years * point.amount * growth;
    }
    if (!Number.isFinite(npv) || !Number.isFinite(slope) || slope === 0) return null;
    const step = npv / slope;
    if (!Number.isFinite(step)) return null;
    x -= step;
    if (!(x > XIRR_LOWER) || !(x < XIRR_UPPER)) return null;
    if (Math.abs(step) <= 1e-7) {
      let residual = 0;
      for (const point of points) residual += point.amount * Math.exp(-point.years * x);
      return Number.isFinite(residual) && Math.abs(residual) <= 1e-9 ? x : null;
    }
  }
  return null;
}

/** A solved root together with the interval that was proven to hold it and no
 *  other: the next date's warm start, and the way to prove its own root sits in
 *  the same place. */
type XirrAdvance = { rate: number } & XirrBracket;
type XirrBracket = { x: number; left: number; right: number };

function netPresentValue(points: readonly SolverPoint[], logGrowth: number): number {
  let total = 0;
  for (const point of points) total += point.amount * Math.exp(-point.years * logGrowth);
  return total;
}

/** The bracketed grid + bisection solver: the exact answer, and the only one
 *  that can find nothing when there are two rates or none. */
function solveBracketed(points: readonly SolverPoint[]): XirrAdvance | null {
  const npv = (logGrowth: number) => netPresentValue(points, logGrowth);
  let previousX = XIRR_LOWER;
  let previousValue = npv(previousX);
  const brackets: Array<[number, number]> = [];
  for (let index = 1; index <= XIRR_GRID_SAMPLES; index += 1) {
    const x = XIRR_LOWER + ((XIRR_UPPER - XIRR_LOWER) * index) / XIRR_GRID_SAMPLES;
    const value = npv(x);
    if (
      Number.isFinite(previousValue) &&
      Number.isFinite(value) &&
      (value === 0 || Math.sign(value) !== Math.sign(previousValue))
    ) {
      brackets.push([previousX, x]);
    }
    previousX = x;
    previousValue = value;
  }
  if (brackets.length !== 1) return null;
  let [left, right] = brackets[0]!;
  let leftValue = npv(left);
  for (let iteration = 0; iteration < 160; iteration += 1) {
    const middle = (left + right) / 2;
    const middleValue = npv(middle);
    if (!Number.isFinite(middleValue)) return null;
    if (Math.abs(middleValue) < 1e-9 || Math.abs(right - left) < 1e-12) {
      const rate = Math.expm1(middle);
      if (!Number.isFinite(rate)) return null;
      return { rate, x: middle, left, right };
    }
    if (Math.sign(middleValue) === Math.sign(leftValue)) {
      left = middle;
      leftValue = middleValue;
    } else {
      right = middle;
    }
  }
  return null;
}

/** Annualized return of already-aggregated, ascending points.
 *
 *  Newton from the previous date's root answers the daily series in a handful
 *  of passes. It is only trusted where the answer cannot be a different root:
 *  the coefficients change sign at most once (an exponential sum cannot cross
 *  zero more often), and the previous date's proven bracket still has opposite
 *  signs at its ends and still contains the result. Every other case falls back
 *  to the grid and bisection solver, so a set with two rates still reports
 *  none and a solution in the flat tail where `npv` underflows to zero is not
 *  mistaken for a return. */
function solveAnnualized(
  points: readonly SolverPoint[],
  hint: XirrBracket | null,
): XirrAdvance | null {
  if (points.length === 2) {
    const ratio = points[1]!.amount / -points[0]!.amount;
    const rate = ratio > 0 ? Math.pow(ratio, 1 / points[1]!.years) - 1 : Number.NaN;
    return Number.isFinite(rate) && rate > -1
      ? { rate, x: Math.log1p(rate), left: XIRR_LOWER, right: XIRR_UPPER }
      : null;
  }
  if (hint !== null && signChanges(points) <= 1) {
    const leftValue = netPresentValue(points, hint.left);
    const rightValue = netPresentValue(points, hint.right);
    const stillBracketed =
      Number.isFinite(leftValue) &&
      Number.isFinite(rightValue) &&
      leftValue !== 0 &&
      rightValue !== 0 &&
      Math.sign(leftValue) !== Math.sign(rightValue);
    if (stillBracketed) {
      const x = solveNewton(points, hint.x);
      if (x !== null && x >= hint.left && x <= hint.right) {
        const rate = Math.expm1(x);
        if (Number.isFinite(rate)) return { rate, x, left: hint.left, right: hint.right };
      }
    }
  }
  return solveBracketed(points);
}

/** Solve annualized return with actual day distances and no fabricated fallback. */
export function solveXirr(cashFlows: readonly DatedAmount[]): number | null {
  const points = solverPoints(cashFlows);
  if (points === null) return null;
  return solveAnnualized(points, null)?.rate ?? null;
}

/** Calculate since-window money-weighted return at every possible crosshair date. */
/** A scratch list of solver points, rewritten per date instead of rebuilt:
 *  the solver only reads it. */
function writePoint(points: SolverPoint[], index: number, years: number, amount: number): void {
  const existing = points[index];
  if (existing) {
    existing.years = years;
    existing.amount = amount;
  } else points[index] = { years, amount };
}

/** Calculate since-window money-weighted return at every possible crosshair date. */
export function computeXirrSeries(
  points: readonly { date: string; value: number | null }[],
  externalFlows: readonly ExternalCashFlow[],
): MwrPoint[] {
  const start = points[0];
  if (!start || start.value === null || start.value <= 0)
    return points.map(({ date }) => ({ date, xirr: null }));
  const startValue = start.value;
  const startDay = dayOf(start.date);
  if (startDay === null) return points.map(({ date }) => ({ date, xirr: null }));
  const flows = aggregateFlows(externalFlows);
  const dates = flows.map((flow) => flow.date);
  // Flows dated on or before the start are already inside `start.value`, so
  // the window opens after them.
  const first = countDatesAtMost(dates, start.date);
  const dated: SolverPoint[] = [];
  let advance: XirrAdvance | null = null;
  return points.map((point) => {
    if (point.value === null || point.value <= 0 || point.date <= start.date)
      return { date: point.date, xirr: null };
    const through = countDatesAtMost(dates, point.date);
    let size = 0;
    writePoint(dated, size++, 0, -startValue);
    for (let index = first; index < through; index += 1) {
      const flow = flows[index]!;
      if (flow.amount === 0) continue;
      if (flow.amount === null || flow.ms === null) {
        dated.length = 0;
        return { date: point.date, xirr: null };
      }
      writePoint(dated, size++, (flow.ms - startDay) / MS_PER_YEAR, -flow.amount);
    }
    const terminal = dayOf(point.date) ?? Number.NaN;
    const terminalYears = (terminal - startDay) / MS_PER_YEAR;
    if (size > 1 && dated[size - 1]!.years === terminalYears)
      dated[size - 1]!.amount += point.value;
    else writePoint(dated, size++, terminalYears, point.value);
    dated.length = size;
    advance = solveAnnualized(dated, advance);
    return { date: point.date, xirr: advance?.rate ?? null };
  });
}

/** Align closes to requested dates with shared five-business-day fill limit. */
export function alignBenchmarkValues(
  dates: readonly string[],
  points: readonly { date: string; value: number | null }[],
): Array<{ date: string; value: number | null }> {
  const sorted = [...points]
    .filter((point) => point.value !== null)
    .sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));
  let cursor = 0;
  let latest: (typeof sorted)[number] | undefined;
  return [...dates].map((date) => {
    while (cursor < sorted.length && sorted[cursor]!.date <= date) {
      latest = sorted[cursor];
      cursor += 1;
    }
    return {
      date,
      value: !latest || !isPriceFresh(latest.date, date) ? null : latest.value,
    };
  });
}

export function computeBenchmarkXirrSeries(
  portfolio: readonly { date: string; value: number | null }[],
  benchmark: readonly { date: string; value: number | null }[],
  externalFlows: readonly ExternalCashFlow[],
): MwrPoint[] {
  const start = portfolio[0];
  const requestedDates = [
    ...new Set([...portfolio.map(({ date }) => date), ...externalFlows.map(({ date }) => date)]),
  ].sort();
  const prices = new Map(
    alignBenchmarkValues(requestedDates, benchmark).map((point) => [point.date, point.value]),
  );
  const startPrice = start ? prices.get(start.date) : null;
  if (
    !start ||
    start.value === null ||
    start.value <= 0 ||
    startPrice === null ||
    startPrice === undefined ||
    startPrice <= 0
  ) {
    return portfolio.map(({ date }) => ({ date, xirr: null }));
  }
  const flows = aggregateFlows(externalFlows);
  const dates = flows.map((flow) => flow.date);
  // A flow needs its own day's close to become benchmark units, so that is
  // looked up once rather than per crosshair date.
  const flowPrices = flows.map((flow) => prices.get(flow.date));
  const first = countDatesAtMost(dates, start.date);
  const startedAt = start.value!;
  const startDay = dayOf(start.date);
  if (startDay === null) return portfolio.map(({ date }) => ({ date, xirr: null }));
  const unitPerValue = startedAt / startPrice;
  const dated: SolverPoint[] = [];
  let advance: XirrAdvance | null = null;
  return portfolio.map((point) => {
    const terminalPrice = prices.get(point.date);
    if (
      point.date <= start.date ||
      terminalPrice === null ||
      terminalPrice === undefined ||
      terminalPrice <= 0
    )
      return { date: point.date, xirr: null };
    const through = countDatesAtMost(dates, point.date);
    let units = unitPerValue;
    let size = 0;
    writePoint(dated, size++, 0, -startedAt);
    // Same rule as `computeXirrSeries`: the start close already holds that day.
    for (let index = first; index < through; index += 1) {
      const flow = flows[index]!;
      const amount = flow.amount;
      if (amount === 0) continue;
      const flowPrice = flowPrices[index];
      if (
        amount === null ||
        flow.ms === null ||
        flowPrice === null ||
        flowPrice === undefined ||
        flowPrice <= 0
      ) {
        dated.length = 0;
        return { date: point.date, xirr: null };
      }
      units += amount / flowPrice;
      writePoint(dated, size++, (flow.ms - startDay) / MS_PER_YEAR, -amount);
    }
    const terminalValue = units * terminalPrice;
    if (!Number.isFinite(terminalValue) || terminalValue <= 0) {
      dated.length = 0;
      return { date: point.date, xirr: null };
    }
    const terminalYears = ((dayOf(point.date) ?? Number.NaN) - startDay) / MS_PER_YEAR;
    if (size > 1 && dated[size - 1]!.years === terminalYears)
      dated[size - 1]!.amount += terminalValue;
    else writePoint(dated, size++, terminalYears, terminalValue);
    dated.length = size;
    advance = solveAnnualized(dated, advance);
    return { date: point.date, xirr: advance?.rate ?? null };
  });
}

export function buildIndexedSeries(
  portfolio: readonly PortfolioValuePoint[],
  benchmarks: readonly BenchmarkSeries[],
  externalFlows: readonly ExternalCashFlow[] = [],
): IndexedSeriesPoint[] {
  const reachablePortfolio = portfolio.map((point) => ({
    date: point.date,
    value: point.cashUnknown.length ? null : point.value,
  }));
  const portfolioReturns = computeTimeWeightedReturnSeries(reachablePortfolio, externalFlows);
  const portfolioXirr = computeXirrSeries(reachablePortfolio, externalFlows);
  const alignedValues = new Map(
    benchmarks.map((benchmark) => [
      benchmark.symbol,
      alignBenchmarkValues(
        portfolio.map(({ date }) => date),
        benchmark.points,
      ),
    ]),
  );
  const benchmarkReturns = new Map(
    benchmarks.map((benchmark) => {
      const aligned = alignedValues.get(benchmark.symbol) ?? [];
      return [
        benchmark.symbol,
        new Map(computeReturnSeries(aligned).map((point) => [point.date, point.cumulativeReturn])),
      ];
    }),
  );
  const benchmarkXirr = new Map(
    benchmarks.map((benchmark) => [
      benchmark.symbol,
      computeBenchmarkXirrSeries(reachablePortfolio, benchmark.points, externalFlows),
    ]),
  );
  return portfolio.map((point, index) => ({
    date: point.date,
    portfolioReturn: portfolioReturns[index]?.cumulativeReturn ?? null,
    benchmarkReturns: Object.fromEntries(
      benchmarks.map((benchmark) => [
        benchmark.symbol,
        benchmarkReturns.get(benchmark.symbol)?.get(point.date) ?? null,
      ]),
    ),
    portfolioValue: point.value,
    benchmarkValues: Object.fromEntries(
      benchmarks.map((benchmark) => [
        benchmark.symbol,
        alignedValues.get(benchmark.symbol)?.[index]?.value ?? null,
      ]),
    ),
    portfolioXirr: portfolioXirr[index]?.xirr ?? null,
    benchmarkXirr: Object.fromEntries(
      benchmarks.map((benchmark) => [
        benchmark.symbol,
        benchmarkXirr.get(benchmark.symbol)?.[index]?.xirr ?? null,
      ]),
    ),
    unpriced: point.unpriced,
    cashUnknown: point.cashUnknown,
  }));
}
