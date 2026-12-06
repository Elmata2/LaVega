import { crossRate, UnknownCurrencyError, type FxRate } from "../fx.js";
import type { Dividend } from "./dividend.js";
import type {
  CashBalance,
  CashFlow,
  CashHistoryCoverage,
  Position,
  PriceBar,
  Trade,
} from "./model.js";
import { businessDateRange, isPriceFresh } from "./calendar.js";
import { ownershipKey, type Ownership } from "./ownership.js";
import { tradeDelta } from "./quantity.js";

export type PortfolioValuePoint = {
  date: string;
  positionsValue: number | null;
  cashValue: number | null;
  value: number | null;
  unpriced: string[];
  /** Valued at a close from before this date with no later close yet: the
   *  session has not settled, so the value can still move. */
  forwardFilled: string[];
  cashUnknown: string[];
  /** Wallets whose balance here was walked from a history the broker could not
   *  prove complete. The figure is what the reported movements support, not a
   *  statement, and absent when no wallet on this date needed one. */
  cashEstimated?: string[];
  /** For a wallet that could not be valued because its movements do not total
   *  back to an empty account, what they total to instead, per wallet. The
   *  amount is what the history is missing and the sign is which side of it. */
  cashShortfall?: Record<string, number>;
  /** Holdings inferred from a later snapshot without dated ownership evidence. */
  holdingsUnknown?: string[];
  /** Value, in `presentationCurrency`, of the `unpriced`/`holdingsUnknown`/
   *  `forwardFilled` symbols on this date — what `buildHistoricalRisk`'s
   *  materiality gate weighs against `value`. An unpriced symbol is bounded
   *  by its own last known value, never invented. Present only when one of
   *  those three sets is non-empty. Null when an unpriced symbol has no
   *  known value at all (nothing to bound the gap by), which keeps the date
   *  disqualifying. */
  unaccountedValue?: number | null;
  /** Return since the previous date of the holdings held then, repriced here.
   *  Trades and cash cannot move it, so it stays measurable when the cash
   *  history cannot be proven. Null when a holding of the previous date is
   *  priced on only one of the two dates; absent on the first date. */
  holdingsReturn?: number | null;
};
export type PortfolioRange = "1M" | "6M" | "1Y" | "YTD" | "All";
/** Undefined means the FX provider failed. Conversions then throw and every
 *  caller already reports that as missing-fx rather than a wrong number. */
export type FxRates = FxRate | FxRate[] | undefined;
const FX_CARRY_DAYS = 10;
const sortedFxRates = new WeakMap<FxRate[], FxRate[]>();
/** Epoch milliseconds for a `YYYY-MM-DD` day. The same handful of dates is
 *  asked for on every holding of every day of the series, and `Date.parse` is
 *  not free, so each distinct string is parsed once. */
const isoEpochMs = new Map<string, number>();

function epochMs(date: string): number {
  const cached = isoEpochMs.get(date);
  if (cached !== undefined) return cached;
  const parsed = Date.parse(`${date}T00:00:00Z`);
  isoEpochMs.set(date, parsed);
  return parsed;
}

function daysSince(observation: string, date: string): number | null {
  const observedAt = epochMs(observation);
  const requestedAt = epochMs(date);
  if (!Number.isFinite(observedAt) || !Number.isFinite(requestedAt)) return null;
  return (requestedAt - observedAt) / 86_400_000;
}

/** No candidate rate reaches `date`, either because none was supplied or
 *  because the nearest one is more than `FX_CARRY_DAYS` stale. Carries the
 *  pair and date so a caller can report exactly what is missing, and so
 *  `calculatePositionReturn` can tell this apart from any other failure a
 *  conversion might raise (e.g. `UnknownCurrencyError` from `crossRate`). */
export class MissingFxRateError extends Error {
  readonly from: string;
  readonly to: string;
  readonly date: string;
  constructor(from: string, to: string, date: string) {
    super(`No FX rate available for ${date} (${from} to ${to})`);
    this.name = "MissingFxRateError";
    this.from = from;
    this.to = to;
    this.date = date;
  }
}

function rateFor(rates: FxRates, from: string, to: string, date: string): FxRate {
  const rate = rateForOrNull(rates, from, to, date);
  if (rate === null) throw new MissingFxRateError(from, to, date);
  return rate;
}

/** The same lookup as `rateFor`, without throwing: a series that prices a
 *  hundred symbols on a thousand dates asks for rates a million times, and a
 *  rate the provider did not publish is a normal answer, not an exception. */
function rateForOrNull(rates: FxRates, from: string, to: string, date: string): FxRate | null {
  const candidates = rates === undefined ? [] : Array.isArray(rates) ? rates : [rates];
  if (candidates.length === 0) return null;
  const sorted = Array.isArray(rates) ? sortedRows(rates) : candidates;
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (sorted[middle]!.date <= date) low = middle + 1;
    else high = middle;
  }
  const rate = sorted[low - 1];
  const age = rate ? daysSince(rate.date, date) : null;
  if (age === null || age < 0 || age > FX_CARRY_DAYS) return null;
  return rate;
}

/** Ascending rate rows, sorted once per supplied array. */
function sortedRows(rates: FxRate[]): FxRate[] {
  const cached = sortedFxRates.get(rates);
  if (cached) return cached;
  const sorted = [...rates].sort((left, right) =>
    left.date < right.date ? -1 : left.date > right.date ? 1 : 0,
  );
  sortedFxRates.set(rates, sorted);
  return sorted;
}

/** Whether a rate row is close enough to `date` to convert at. */
function rateIsCurrent(rate: FxRate | undefined, date: string): rate is FxRate {
  if (!rate) return false;
  const age = daysSince(rate.date, date);
  return age !== null && age >= 0 && age <= FX_CARRY_DAYS;
}

export function isFxConversionError(
  error: unknown,
): error is MissingFxRateError | UnknownCurrencyError {
  return error instanceof MissingFxRateError || error instanceof UnknownCurrencyError;
}

export function convertCurrency(
  value: number,
  from: string,
  to: string,
  date: string,
  fxRates: FxRates,
): number {
  if (from === to) return value;
  return value * crossRate(from, to, rateFor(fxRates, from, to, date));
}

export function tryConvertCurrency(
  value: number,
  from: string,
  to: string,
  date: string,
  fxRates: FxRates,
): number | null {
  if (from === to) return value;
  const rate = rateForOrNull(fxRates, from, to, date);
  if (rate === null) return null;
  try {
    return value * crossRate(from, to, rate);
  } catch (error) {
    if (isFxConversionError(error)) return null;
    throw error;
  }
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Earliest date in a list, without copying and sorting it to read one field. */
function earliestDate(rows: readonly { date: string }[]): string | undefined {
  let earliest: string | undefined;
  for (const row of rows) if (earliest === undefined || row.date < earliest) earliest = row.date;
  return earliest;
}

/** Oldest statement. Its date is the line the walk back from an empty wallet
 *  leans on, so it is read once per wallet rather than sorted for per date. */
function earliestAnchor(anchors: readonly Anchor[]): Anchor | undefined {
  let earliest: Anchor | undefined;
  for (const anchor of anchors)
    if (earliest === undefined || anchor.asOf < earliest.asOf) earliest = anchor;
  return earliest;
}

function businessCalendar(from: string, to: string, priceBars: readonly PriceBar[]): string[] {
  /* The bars are read once, in place: filtering and mapping them built two
   * full copies of the history to collect the ~1,200 days it names. */
  const dates = new Set<string>();
  for (let i = 0; i < priceBars.length; i++) {
    const bar = priceBars[i]!;
    if (bar.date >= from && bar.date <= to) dates.add(bar.date);
  }
  for (const date of businessDateRange(from, to)) dates.add(date);
  return [...dates].sort();
}

function cashKey(value: { entity: string; broker: string; currency: string }): string {
  return `${value.entity}\u0000${value.broker}\u0000${value.currency}`;
}

function displayCashKey(value: { broker: string; currency: string }): string {
  return `${value.broker}:${value.currency}`;
}

function uniqueByIdentity<T extends { id: string }>(
  items: readonly T[],
  brokerId: (item: T) => string | undefined,
): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const identity = brokerId(item) ?? item.id;
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
}

type CashEvent = { date: string; amount: number };
type Anchor = { asOf: string; amount: number };

/* ------------------------------------------------------------------ indexes
 *
 * The daily loop asks every holding and wallet the same question on every
 * date: what did the broker state on or before this day, and what moved
 * between then and now. Answered straight from the raw arrays, each question
 * copied and sorted the whole history again. These indexes sort each array
 * once, then answer from a binary search over prefix sums. */

type EventIndex = {
  /** Event dates, ascending. */
  eventDates: string[];
  /** `eventPrefix[i]` sums the amounts before index `i`, leaving a non-finite
   *  one out; `eventNaN` counts them, so an unknown amount still makes exactly
   *  the ranges it covers unknown. */
  eventPrefix: number[];
  eventNaN: number[];
};

/** Number of `dates` (ascending) that are <= `value`. */
function countAtMost(dates: readonly string[], value: string): number {
  let low = 0;
  let high = dates.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (dates[middle]! <= value) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** First index of `dates` (ascending) that is >= `value`. */
function firstAtLeast(dates: readonly string[], value: string): number {
  let low = 0;
  let high = dates.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (dates[middle]! < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

function indexEvents(events: readonly CashEvent[]): EventIndex & { events: CashEvent[] } {
  const sorted = [...events].sort((left, right) =>
    left.date < right.date ? -1 : left.date > right.date ? 1 : 0,
  );
  const eventDates: string[] = [];
  const eventPrefix: number[] = [0];
  const eventNaN: number[] = [0];
  for (const event of sorted) {
    const unknown = Number.isFinite(event.amount) ? 0 : 1;
    eventDates.push(event.date);
    eventPrefix.push(eventPrefix[eventPrefix.length - 1]! + (unknown === 0 ? event.amount : 0));
    eventNaN.push(eventNaN[eventNaN.length - 1]! + unknown);
  }
  return { events: sorted, eventDates, eventPrefix, eventNaN };
}

/** Signed movements in `(from, to]` of an ascending index, NaN when one of
 *  them is unknown. */
function betweenIndexes(index: EventIndex, from: number, to: number): number {
  if (to <= from) return 0;
  if (index.eventNaN[to]! !== index.eventNaN[from]!) return Number.NaN;
  return index.eventPrefix[to]! - index.eventPrefix[from]!;
}

/** Signed movements in `(after, through]`, NaN when one of them is unknown. */
function sumBetweenIndexed(index: EventIndex, after: string, through: string): number {
  return betweenIndexes(
    index,
    countAtMost(index.eventDates, after),
    countAtMost(index.eventDates, through),
  );
}

/** `anchoredAmountOnDate` over `anchors[from..to)`, which are ascending. */
function anchoredAmountBetween(
  date: string,
  anchors: readonly Anchor[],
  anchorDates: readonly string[],
  events: EventIndex,
  from: number,
  to: number,
): number | null {
  let low = from;
  let high = to;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (anchorDates[middle]! <= date) low = middle + 1;
    else high = middle;
  }
  if (low > from) {
    const before = anchors[low - 1]!;
    return before.amount + sumBetweenIndexed(events, before.asOf, date);
  }
  if (from >= to) return null;
  const after = anchors[from]!;
  return after.amount - sumBetweenIndexed(events, date, after.asOf);
}

/** A balance a broker's own statements disagree with is not a balance.
 *
 *  Two statements with no movement between them that explains the difference
 *  mean the history is missing something, and walking either one across the
 *  gap states a figure the other contradicts. */
const RECONCILIATION_TOLERANCE = 0.01;

/**
 * How far a total may drift before it means something.
 *
 *  Every amount a broker reports is rounded to its currency's last place, and
 *  a foreign one is rounded again by the rate that converts it, so a total of
 *  many of them carries the error of all of them. A cent per movement is what
 *  that comes to at worst, and it grows with the count because that is where
 *  it comes from.
 *
 *  It stays far below what a missing movement looks like. A live account
 *  reconciled to 1.15 EUR across some eighteen hundred movements, while the
 *  same account with its purchases dropped was out by 16,627: the whole of its
 *  funding, and three orders of magnitude past any rounding.
 */
function reconciliationTolerance(movements: number): number {
  return Math.max(RECONCILIATION_TOLERANCE, movements * RECONCILIATION_TOLERANCE);
}

function bracketsReconcile(prepared: PreparedLeg, date: string): boolean {
  const reached = countAtMost(prepared.anchorDates, date);
  const before = prepared.anchors[reached - 1];
  const after = prepared.anchors[reached];
  if (!before || !after) return true;
  const implied = before.amount + sumBetweenIndexed(prepared, before.asOf, after.asOf);
  return Number.isFinite(implied) && Math.abs(implied - after.amount) <= RECONCILIATION_TOLERANCE;
}

/**
 * Does the whole history close on an empty wallet?
 *
 *  A wallet begins empty. Walk every movement back off the earliest statement
 *  and the day before the first of them must come to nothing, because there
 *  was nothing there yet. Anything else is the size of what the history is
 *  missing, and it is missing in a direction the number itself names: too
 *  negative and the spending is recorded without the funding, too positive and
 *  the funding is recorded without the spending.
 *
 *  This is the check that a declaration cannot stand in for. A broker naming
 *  its trade-cash stream is the broker's word; this is the arithmetic. The two
 *  came apart in production, where rows stored before that field existed read
 *  as a broker that had named nothing, so trades were dropped and the walk put
 *  a wallet 16,627 EUR overdrawn on the day it was opened, months before its
 *  owner had spent anything. Nothing in the reported movements was wrong; the
 *  set of them was incomplete, and only totalling them says so.
 */
function historyResidual(leg: CashLeg): number | null {
  const earliest = earliestAnchor(leg.anchors);
  if (!earliest) return null;
  const movements = leg.events.filter((event) => event.date <= earliest.asOf);
  if (movements.length === 0) return 0;
  const opening = earliest.amount - movements.reduce((sum, event) => sum + event.amount, 0);
  return Number.isFinite(opening) ? opening : null;
}

function historyCloses(leg: CashLeg): boolean {
  const residual = historyResidual(leg);
  if (residual === null) return false;
  const earliest = earliestAnchor(leg.anchors);
  const counted = leg.events.filter((event) => event.date <= (earliest?.asOf ?? "")).length;
  return Math.abs(residual) <= reconciliationTolerance(counted);
}

/**
 * Walk a balance back to an earlier date through the movements reported
 * between them, or null once the walk would overdraw the wallet.
 *
 *  A history that does not close is missing something, but not necessarily
 *  anything recent: a sync dates its balance after the last market day, and
 *  the days just before it are best read off that balance and the movements
 *  in between. A wallet cannot hold less than nothing, so the first day the
 *  walk would put it there proves a movement is missing between that day and
 *  the balance, and from there back nothing is stated.
 */
function walkBackUntilOverdrawn(
  date: string,
  anchor: Anchor,
  prepared: PreparedLeg,
): number | null {
  const days = prepared.daysDesc;
  let index = 0;
  while (index < days.length && days[index]! > anchor.asOf) index += 1;
  /* Only an end-of-day balance can overdraw: a statement lists a day's lines in
   * order, and undoing them one by one backwards dips below nothing on a day
   * whose closing balance never did. */
  let balance = anchor.amount;
  let seen = 0;
  while (index < days.length && days[index]! > date) {
    const day = prepared.perDay.get(days[index]!)!;
    balance -= day.sum;
    seen += day.count;
    if (!Number.isFinite(balance) || balance < -reconciliationTolerance(seen)) return null;
    index += 1;
  }
  return balance;
}

/** What a leg held on a date, and whether the broker's history proves it.
 *
 *  A walk may only cross the proven window. Outside it the balance is known on
 *  the broker's own statement dates, and the last known balance (the latest
 *  statement, or the window's end when that is later) stands for later dates
 *  until the wallet's next cash flow, dividend or trade: unknown history must
 *  not hide the current balance, and an unwalked movement must not hide behind
 *  it.
 *
 *  Past those the walk still runs, and what it returns is marked an estimate.
 *  A history we cannot prove complete is not a history we lack: every movement
 *  the broker did report is dated, so walking them back from a live balance is
 *  the best the evidence supports. Refusing to state it is not the cautious
 *  choice it resembles, because cash is one part of a portfolio and withholding
 *  it withholds the whole value and every return drawn from it. A wallet
 *  holding a rounding error would erase the reported performance of everything
 *  beside it. The estimate is only offered where the statements it sits between
 *  agree with the movements reported between them. */
function cashAmountOnDate(
  date: string,
  prepared: PreparedLeg,
): { amount: number | null; estimated: boolean } {
  const result = cashAmountFromHistory(date, prepared);
  const { proven } = prepared.leg;
  if (result.amount !== null || !proven || date >= proven.from) return result;
  /* Before the proven window the broker has stated nothing. When it also moved
   * nothing before it (no cash events, no trades), the opening balance is the
   * balance all along, so it stands in, marked estimated. Any earlier movement
   * would make that a fabricated flat line, so the walk's null stands. */
  if (prepared.movedBeforeProven) return result;
  const opening = anchoredAmountBetween(
    proven.from,
    prepared.anchors,
    prepared.anchorDates,
    prepared,
    prepared.from,
    prepared.to,
  );
  return opening === null || !Number.isFinite(opening)
    ? result
    : { amount: opening, estimated: true };
}

function cashAmountFromHistory(
  date: string,
  prepared: PreparedLeg,
): { amount: number | null; estimated: boolean } {
  const known = (amount: number | null) => ({ amount, estimated: false });
  const { leg } = prepared;
  const { proven } = leg;
  const walk = (day: string) =>
    proven
      ? anchoredAmountBetween(
          day,
          prepared.anchors,
          prepared.anchorDates,
          prepared,
          prepared.from,
          prepared.to,
        )
      : null;
  if (proven && date >= proven.from && date <= proven.to) return known(walk(date));
  const reached = countAtMost(prepared.anchorDates, date);
  const statement = prepared.anchors[reached - 1];
  if (statement && statement.asOf === date) return known(statement.amount);
  const latest = prepared.latest;
  const carried =
    proven && proven.to >= (latest?.asOf ?? "")
      ? { asOf: proven.to, amount: walk(proven.to) }
      : latest;
  if (carried && date > carried.asOf) {
    const moved =
      countAtMost(prepared.movedDates, date) > countAtMost(prepared.movedDates, carried.asOf);
    if (!moved) return known(carried.amount);
  }
  if (!bracketsReconcile(prepared, date)) return known(null);
  if (!leg.tradeCashResolved || !prepared.closes) {
    const next = prepared.anchors[reached];
    const walked =
      next && leg.tradeCashResolved ? walkBackUntilOverdrawn(date, next, prepared) : null;
    return walked === null ? known(null) : { amount: walked, estimated: true };
  }
  const estimate = anchoredAmountBetween(
    date,
    prepared.anchors,
    prepared.anchorDates,
    prepared,
    0,
    prepared.anchors.length,
  );
  return estimate === null || !Number.isFinite(estimate)
    ? known(null)
    : { amount: estimate, estimated: true };
}

type CashLeg = {
  entity: string;
  broker: string;
  /** It is settled which stream books the cash a trade moves: the broker named
   *  it, or one reading of the movements closed and the other did not. While
   *  it is unsettled the walk cannot know whether trades are among these
   *  events, so what it sums may be missing every purchase. */
  tradeCashResolved: boolean;
  currency: string;
  proven?: { from: string; to: string };
  anchors: CashBalance[];
  events: CashEvent[];
  /** Every trade date of the owner, whatever stream books its cash: a trade
   *  may settle in any of the owner's wallets. */
  tradeDates: string[];
};

/** One wallet, indexed for the daily walk: sorted statements and movements,
 *  prefix sums over those movements, and the date-independent answers the walk
 *  would otherwise recompute on every date. */
type PreparedLeg = EventIndex & {
  leg: CashLeg;
  /** `broker:currency`, the label a point reports for this wallet. */
  key: string;
  anchors: CashBalance[];
  anchorDates: string[];
  /** Every date some movement falls on, ascending (events and trades). */
  movedDates: string[];
  /** The latest statement, or undefined when the broker stated no balance. */
  latest: CashBalance | undefined;
  /** `anchors[from..to)` are the statements inside the proven window: the only
   *  ones a walk may cross. */
  from: number;
  to: number;
  /** What the movements come to against an empty wallet, and whether they come
   *  to nothing. Date-independent, so asked once instead of once per date. */
  residual: number | null;
  closes: boolean;
  movedBeforeProven: boolean;
  /** Movements per day, and the same days descending, for the walk back. */
  perDay: Map<string, { sum: number; count: number }>;
  daysDesc: string[];
};

/** One symbol held by one owner, indexed for the daily quantity walk. */
type PreparedHolding = EventIndex & {
  owner: Ownership;
  anchors: Anchor[];
  anchorDates: string[];
  /** The oldest statement's date, absent when the broker stated nothing. */
  firstAnchor: string | undefined;
  /** What the holding must have opened with for its movements to reach that
   *  oldest statement. */
  inferredOpening: number;
};

/** One symbol's date loop state: its closes, its cursor into them, and the last
 *  value it was priced at. */
type PreparedSymbol = {
  symbol: string;
  /** One cursor per statement: the day's quantity advances them, never re-searches. */
  cursors: readonly HoldingCursor[];
  /** Statements that need the ownership walk back from their first anchor. */
  walks: readonly HoldingWalk[];
  bars: PriceBar[];
  index: number;
  latest: PriceBar | null;
  /** Absent until the symbol has been priced once: an unpriced day is bounded
   *  by it, never invented from it. */
  lastKnownValue?: number;
  /** The usable rate row and quote currency this symbol was last converted at,
   *  and its factor: a new date re-resolves whenever the usable row or quote
   *  currency changed, and stale FX (null usable row) never reuses a prior rate. */
  rateRow?: FxRate | null;
  rateCurrency?: string;
  multiplier?: number | null;
  /** Total quantity as a step function of the date. A holding's quantity only
   *  moves on a statement or a movement, so the day loop advances this list
   *  instead of re-walking every statement on every date. */
  quantity: QuantityTimeline;
  /** Whether `bars` arrived ascending, so an already ordered history is not
   *  sorted again. */
  barsAscending: boolean;
};

type QuantityTimeline = {
  /** Dates on which the total changes, ascending. */
  dates: string[];
  index: number;
  /** The total as of the current change point. */
  value: number;
  /** The change point `value` was computed at. */
  computed: number;
};

/** A statement older than its own movements can prove, with the trade window
 *  that proves it resolved once instead of once per date. */
type HoldingWalk = {
  cursor: HoldingCursor;
  firstAnchor: string;
  window: { from: string; to: string } | undefined;
};

function prepareLeg(leg: CashLeg): PreparedLeg {
  const anchors = [...leg.anchors].sort((left, right) =>
    left.asOf < right.asOf ? -1 : left.asOf > right.asOf ? 1 : 0,
  );
  const anchorDates = anchors.map((anchor) => anchor.asOf);
  const index = indexEvents(leg.events);
  const movedDates = [...new Set([...index.eventDates, ...leg.tradeDates])].sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  const perDay = new Map<string, { sum: number; count: number }>();
  for (const event of index.events) {
    const day = perDay.get(event.date);
    if (day) {
      day.sum += event.amount;
      day.count += 1;
    } else perDay.set(event.date, { sum: event.amount, count: 1 });
  }
  const proven = leg.proven;
  const from = proven ? Math.min(firstAtLeast(anchorDates, proven.from), anchors.length) : 0;
  const to = proven ? countAtMost(anchorDates, proven.to) : anchors.length;
  return {
    leg,
    key: displayCashKey(leg),
    anchors,
    anchorDates,
    movedDates,
    latest: anchors.at(-1),
    from: Math.min(from, to),
    to,
    residual: historyResidual(leg),
    closes: historyCloses(leg),
    movedBeforeProven:
      proven !== undefined && movedDates.length > 0 && movedDates[0]! <= proven.from,
    perDay,
    daysDesc: [...perDay.keys()].sort((left, right) => (left > right ? -1 : left < right ? 1 : 0)),
    ...index,
  };
}

function prepareHolding(holding: Holding): PreparedHolding {
  const anchors: Anchor[] = [];
  for (const [asOf, amount] of holding.anchors) anchors.push({ asOf, amount });
  anchors.sort((left, right) => (left.asOf < right.asOf ? -1 : left.asOf > right.asOf ? 1 : 0));
  const index = indexEvents(holding.events);
  const firstAnchor = anchors[0]?.asOf;
  return {
    owner: holding.owner,
    anchors,
    anchorDates: anchors.map((anchor) => anchor.asOf),
    firstAnchor,
    inferredOpening:
      firstAnchor === undefined
        ? 0
        : anchors[0]!.amount - sumBetweenIndexed(index, "", firstAnchor),
    ...index,
  };
}

/** A statement walk that remembers where it was. The series' dates only move
 *  forward, so the day's index among the movements and the statement that
 *  covers it advance instead of being re-searched on every one of them. */
type HoldingCursor = {
  holding: PreparedHolding;
  /** Movements at or before the date. */
  through: number;
  anchorsThrough: number;
  /** Movements at or before the newest statement that covers the date. */
  afterAnchor: number;
  /** Movements at or before the oldest statement, for dates that precede it. */
  beforeFirst: number;
  /** Movements at or before the empty string, which is every movement dated "". */
  fromStart: number;
};

function holdingCursor(holding: PreparedHolding): HoldingCursor {
  return {
    holding,
    through: 0,
    anchorsThrough: 0,
    afterAnchor: 0,
    beforeFirst: countAtMost(holding.eventDates, holding.anchors[0]?.asOf ?? ""),
    fromStart: countAtMost(holding.eventDates, ""),
  };
}

/** The same answer `anchoredAmountBetween` walks to, in O(1) per date. */
function cursorQuantity(cursor: HoldingCursor, date: string): number {
  const holding = cursor.holding;
  const eventDates = holding.eventDates;
  while (cursor.through < eventDates.length && eventDates[cursor.through]! <= date)
    cursor.through += 1;
  const total = holding.anchors.length;
  while (cursor.anchorsThrough < total && holding.anchorDates[cursor.anchorsThrough]! <= date) {
    cursor.anchorsThrough += 1;
    cursor.afterAnchor = countAtMost(eventDates, holding.anchors[cursor.anchorsThrough - 1]!.asOf);
  }
  if (cursor.anchorsThrough > 0) {
    const before = holding.anchors[cursor.anchorsThrough - 1]!;
    return before.amount + betweenIndexes(holding, cursor.afterAnchor, cursor.through);
  }
  if (total === 0) return betweenIndexes(holding, cursor.fromStart, cursor.through);
  const after = holding.anchors[0]!;
  return after.amount - betweenIndexes(holding, cursor.through, cursor.beforeFirst);
}

function preparedQuantityOnDate(date: string, cursors: readonly HoldingCursor[]): number {
  let total = 0;
  for (let i = 0; i < cursors.length; i++) total += cursorQuantity(cursors[i]!, date);
  return total;
}

/** Every date on which one of these statements can change the total, ascending
 *  and deduplicated: a statement date moves the anchor, a movement date moves
 *  the sum after it. */
function quantityChangeDates(cursors: readonly HoldingCursor[]): string[] {
  const all: string[] = [];
  for (const cursor of cursors) {
    for (const date of cursor.holding.anchorDates) all.push(date);
    for (const date of cursor.holding.eventDates) all.push(date);
  }
  all.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  const dates: string[] = [];
  for (const date of all) if (dates[dates.length - 1] !== date) dates.push(date);
  return dates;
}

/** Signed cash events a trade moved: the broker's own wallet figure when
 *  reported, otherwise the execution amount in `trade.currency` plus the
 *  commission in `trade.commissionCurrency ?? trade.currency`. Keeping a
 *  foreign fee in its own currency prevents mixing e.g. EUR fees into a USD
 *  trade leg (while single-wallet brokers still fold unanchored legs at the
 *  day's FX rate). NaN when neither amount is known, leaving every date the
 *  walk crosses it unknown. */
function tradeSettlementEvents(trade: Trade): Array<{ currency: string; amount: number }> {
  if (trade.settlement) return [trade.settlement];
  const gross = Math.abs(trade.amount ?? Number.NaN);
  const commission = Math.abs(trade.commission ?? 0);
  const feeCurrency = trade.commissionCurrency ?? trade.currency;
  if (commission === 0 || feeCurrency === trade.currency) {
    const amount =
      trade.side === "buy" ? -gross - commission : trade.side === "sell" ? gross - commission : 0;
    return [{ currency: trade.currency, amount }];
  }
  const executionAmount = trade.side === "buy" ? -gross : trade.side === "sell" ? gross : 0;
  return [
    { currency: trade.currency, amount: executionAmount },
    { currency: feeCurrency, amount: -commission },
  ];
}

/** Every cash wallet with its broker anchors and the events that move it.
 *
 *  A broker that reports one cash balance per entity (Trading 212) holds one
 *  wallet: a movement it lists in another currency was converted into that
 *  wallet, so it folds in at the day's rate instead of forming a leg no anchor
 *  can ever reach. Brokers that anchor each currency keep separate legs. */
function ownerKey(value: { entity: string; broker: string }): string {
  return `${value.entity}\u0000${value.broker}`;
}

function cashLegs(
  cashBalances: readonly CashBalance[],
  cashFlows: readonly CashFlow[],
  dividends: readonly Dividend[],
  trades: readonly Trade[],
  cashCoverage: readonly CashHistoryCoverage[],
  fxRates: FxRates,
): CashLeg[] {
  const coverage = new Map(cashCoverage.map((value) => [ownerKey(value), value] as const));
  const proven = new Map(
    cashCoverage.flatMap((value) =>
      value.status === "complete" ? [[ownerKey(value), value] as const] : [],
    ),
  );

  const build = (countTrades: boolean): CashLeg[] => {
    const legs = new Map<string, CashLeg>();
    const leg = (value: { entity: string; broker: string; currency: string }): CashLeg => {
      const key = cashKey(value);
      const existing = legs.get(key);
      if (existing) return existing;
      const window = proven.get(ownerKey(value));
      const created: CashLeg = {
        entity: value.entity,
        broker: value.broker,
        currency: value.currency,
        tradeCashResolved: false,
        ...(window ? { proven: { from: window.from, to: window.to } } : {}),
        anchors: [],
        events: [],
        tradeDates: [],
      };
      legs.set(key, created);
      return created;
    };
    for (const balance of cashBalances) leg(balance).anchors.push(balance);
    for (const flow of [...cashFlows, ...dividends])
      leg(flow).events.push({ date: flow.date, amount: flow.amount ?? Number.NaN });
    if (countTrades)
      for (const trade of trades) {
        if (!trade.broker) continue;
        for (const settlement of tradeSettlementEvents(trade)) {
          leg({
            entity: trade.entity,
            broker: trade.broker,
            currency: settlement.currency,
          }).events.push({ date: trade.date, amount: settlement.amount });
        }
      }

    const wallets = new Map<string, CashLeg[]>();
    for (const candidate of legs.values()) {
      if (candidate.anchors.length === 0) continue;
      const owner = ownerKey(candidate);
      const wallet = wallets.get(owner);
      if (wallet) wallet.push(candidate);
      else wallets.set(owner, [candidate]);
    }
    for (const [key, candidate] of legs) {
      if (candidate.anchors.length > 0) continue;
      const owned = wallets.get(ownerKey(candidate));
      if (owned?.length !== 1) continue;
      const wallet = owned[0]!;
      for (const event of candidate.events) {
        const converted = tryConvertCurrency(
          event.amount,
          candidate.currency,
          wallet.currency,
          event.date,
          fxRates,
        );
        wallet.events.push({ date: event.date, amount: converted ?? Number.NaN });
      }
      legs.delete(key);
    }
    for (const candidate of legs.values())
      candidate.tradeDates = trades
        .filter((trade) => trade.entity === candidate.entity && trade.broker === candidate.broker)
        .map((trade) => trade.date);
    return [...legs.values()];
  };

  const counted = build(true);
  const uncounted = build(false);
  const owners = new Set([...counted, ...uncounted].map(ownerKey));
  const chosen: CashLeg[] = [];
  for (const owner of owners) {
    const mine = (from: CashLeg[]) => from.filter((candidate) => ownerKey(candidate) === owner);
    const declared = coverage.get(owner)?.tradeCash;
    if (declared === "trade-settlement" || declared === "cash-flows") {
      const picked = mine(declared === "trade-settlement" ? counted : uncounted);
      for (const candidate of picked) candidate.tradeCashResolved = true;
      chosen.push(...picked);
      continue;
    }
    /* Nothing said where this broker books trade cash, so the movements are
     * asked instead. A wallet begins empty: whichever reading totals back to
     * nothing on the day before its first movement is the reading that has all
     * of them. Both readings closing means the trades net to nothing over the
     * whole history, which the ledger reading already accounts for. */
    const closes = (from: CashLeg[]) => {
      const anchored = from.filter((candidate) => candidate.anchors.length > 0);
      return anchored.length > 0 && anchored.every(historyCloses);
    };
    const withTrades = mine(counted);
    const withoutTrades = mine(uncounted);
    const countedCloses = closes(withTrades);
    const uncountedCloses = closes(withoutTrades);
    const picked =
      countedCloses && !uncountedCloses
        ? withTrades
        : uncountedCloses && !countedCloses
          ? withoutTrades
          : countedCloses && uncountedCloses
            ? withoutTrades
            : withTrades;
    for (const candidate of picked) candidate.tradeCashResolved = countedCloses !== uncountedCloses;
    chosen.push(...picked);
  }
  return chosen;
}

/** One symbol held by one owner: broker quantity snapshots plus signed trades.
 *
 *  The owner is the full ownership identity, not just the entity. Two brokers
 *  holding the same instrument for the same entity each report their own dated
 *  snapshots; folded into one holding those dates read as a single timeline and
 *  whichever broker synced last silently replaces the other's anchor. */
type Holding = {
  owner: Ownership;
  anchors: Map<string, number>;
  events: CashEvent[];
};

function holdingsBySymbol(
  positions: readonly Position[],
  trades: readonly Trade[],
): Map<string, Holding[]> {
  const byKey = new Map<string, Holding>();
  const bySymbol = new Map<string, Holding[]>();
  const holding = (symbol: string, owner: Ownership): Holding => {
    const key = `${symbol}\u0000${ownershipKey(owner)}`;
    const existing = byKey.get(key);
    if (existing) return existing;
    const created: Holding = {
      owner: { entity: owner.entity, broker: owner.broker, account: owner.account },
      anchors: new Map(),
      events: [],
    };
    byKey.set(key, created);
    const group = bySymbol.get(symbol) ?? [];
    group.push(created);
    bySymbol.set(symbol, group);
    return created;
  };
  for (const position of positions) {
    const anchors = holding(position.symbol, position).anchors;
    anchors.set(position.asOf, (anchors.get(position.asOf) ?? 0) + position.quantity);
  }
  for (const trade of trades)
    holding(trade.symbol, trade).events.push({
      date: trade.date,
      amount: tradeDelta(trade),
    });
  return bySymbol;
}

/** Build cash-aware daily portfolio values from trade history and broker anchors. */
export function computePortfolioValueSeries(
  positions: readonly Position[],
  trades: readonly Trade[],
  priceBars: readonly PriceBar[],
  presentationCurrency: string,
  fxRates: FxRates,
  options: {
    cashBalances?: readonly CashBalance[];
    cashFlows?: readonly CashFlow[];
    dividends?: readonly Dividend[];
    cashCoverage?: readonly CashHistoryCoverage[];
    today?: string;
  } = {},
): PortfolioValuePoint[] {
  const firstTrade = earliestDate(trades);
  // Market history is not evidence that the account owned a position then.
  const start = [
    firstTrade,
    ...positions.map((position) => position.asOf),
    ...(options.cashBalances ?? []).map((balance) => balance.asOf),
    ...(options.cashFlows ?? []).map((flow) => flow.date),
  ]
    .filter((date): date is string => Boolean(date))
    .sort()[0];
  if (!start) return [];
  const today = options.today ?? isoDate(new Date());
  const dates = businessCalendar(start, today, priceBars);
  const symbols = [
    ...new Set([
      ...trades.map((trade) => trade.symbol),
      ...positions.map((position) => position.symbol),
    ]),
  ].sort();
  // Indexed once each: the same questions are asked on every date of the
  // series, so the statements and movements are sorted and prefix-summed here
  // rather than per symbol per day.
  const holdings = new Map<string, PreparedHolding[]>();
  for (const [symbol, held] of holdingsBySymbol(positions, trades))
    holdings.set(symbol, held.map(prepareHolding));
  const cashFlows = uniqueByIdentity(
    options.cashFlows ?? [],
    (flow) => `${cashKey(flow)}\u0000${flow.brokerFlowId ?? flow.id}`,
  );
  const dividends = uniqueByIdentity(
    options.dividends ?? [],
    (dividend) => `${cashKey(dividend)}\u0000${dividend.brokerDividendId ?? dividend.id}`,
  );
  const legs = cashLegs(
    options.cashBalances ?? [],
    cashFlows,
    dividends,
    trades,
    options.cashCoverage ?? [],
    fxRates,
  );
  const preparedLegs = legs.map(prepareLeg);
  const tradeWindows = new Map(
    (options.cashCoverage ?? []).flatMap((value) =>
      value.status === "complete" && value.quantityProvenFrom
        ? [[ownerKey(value), { from: value.quantityProvenFrom, to: value.to }] as const]
        : [],
    ),
  );
  /* One flat row per symbol, in symbol order, holding everything the day loop
   * asks about it: its statements, the ownership walks those statements need,
   * its own ascending close cursor, and its last known value. The day loop then
   * never re-enters a map or re-derives an owner key. */
  const prepared: PreparedSymbol[] = symbols.map((symbol) => {
    const cursors = (holdings.get(symbol) ?? []).map(holdingCursor);
    const walks: HoldingWalk[] = [];
    for (const cursor of cursors) {
      const { holding } = cursor;
      const firstAnchor = holding.firstAnchor;
      if (!firstAnchor || Math.abs(holding.inferredOpening) < 1e-8) continue;
      const window = holding.owner.broker
        ? tradeWindows.get(ownerKey({ entity: holding.owner.entity, broker: holding.owner.broker }))
        : undefined;
      walks.push({ cursor, firstAnchor, window });
    }
    return {
      symbol,
      cursors,
      walks,
      bars: [],
      index: 0,
      latest: null,
      barsAscending: true,
      quantity: { dates: quantityChangeDates(cursors), index: 0, value: 0, computed: -1 },
    };
  });
  const preparedBySymbol = new Map(prepared.map((row) => [row.symbol, row]));
  /* A history grouped by symbol, which is how a price store hands it over,
   * resolves its row once per run of bars instead of once per bar. */
  let groupedSymbol: string | undefined;
  let groupedRow: PreparedSymbol | undefined;
  for (const bar of priceBars) {
    if (bar.symbol !== groupedSymbol) {
      groupedSymbol = bar.symbol;
      groupedRow = preparedBySymbol.get(bar.symbol);
    }
    const row = groupedRow;
    if (!row) continue;
    const last = row.bars[row.bars.length - 1];
    if (last && last.date > bar.date) row.barsAscending = false;
    row.bars.push(bar);
  }
  for (const row of prepared)
    if (!row.barsAscending)
      row.bars.sort((left, right) =>
        left.date < right.date ? -1 : left.date > right.date ? 1 : 0,
      );
  /* Per-day FX resolution: a cursor over the ascending rate rows (they only
   * move forward with the dates) and one conversion factor per currency, so a
   * hundred symbols across three currencies share three `crossRate` calls. */
  const fxRows: FxRate[] =
    fxRates === undefined ? [] : Array.isArray(fxRates) ? sortedRows(fxRates) : [fxRates];
  let fxIndex = -1;
  const fxMultipliers = new Map<string, number | null>();

  /* Day-scoped holdings as flat arrays indexed like `prepared`: a holdings
   * return needs only the previous date's priced symbols, which was a Map
   * holding a fresh `{ quantity, value }` for every symbol of every date. */
  const count = prepared.length;
  let prevQuantity = new Float64Array(count);
  let prevValue = new Float64Array(count);
  let prevPriced = new Uint8Array(count);
  let currQuantity = new Float64Array(count);
  let currValue = new Float64Array(count);
  let currPriced = new Uint8Array(count);
  let hasPrevious = false;

  return dates.map((date) => {
    /* Pushed in symbol order, which is the order they are reported in, so no
     * set has to be built and sorted again per date. */
    const unpriced: string[] = [];
    const forwardFilled: string[] = [];
    const holdingsUnknown: string[] = [];
    let positionsValue = 0;
    let held = 0;
    let priced = 0;
    let unaccountedValue = 0;
    let unaccountedUnknown = false;

    while (fxIndex + 1 < fxRows.length && fxRows[fxIndex + 1]!.date <= date) fxIndex += 1;
    const dayRate = fxRows[fxIndex];
    const usableRate = rateIsCurrent(dayRate, date) ? dayRate : null;
    fxMultipliers.clear();
    const multiplierFor = (currency: string): number | null => {
      const cached = fxMultipliers.get(currency);
      if (cached !== undefined) return cached;
      let multiplier: number | null = null;
      if (usableRate) {
        try {
          multiplier = crossRate(currency, presentationCurrency, usableRate);
        } catch (error) {
          if (!isFxConversionError(error)) throw error;
        }
      }
      fxMultipliers.set(currency, multiplier);
      return multiplier;
    };
    /** The same answer `tryConvertCurrency` gives for this date, without the
     *  per-symbol rate lookup and sort. */
    const convert = (value: number, currency: string): number | null => {
      if (currency === presentationCurrency) return value;
      const multiplier = multiplierFor(currency);
      return multiplier === null ? null : value * multiplier;
    };
    /** An unpriced symbol is bounded by its own last known value, never
     *  invented from it. */
    const bound = (symbol: PreparedSymbol): void => {
      unpriced.push(symbol.symbol);
      const known = symbol.lastKnownValue;
      if (known === undefined) unaccountedUnknown = true;
      else unaccountedValue += Math.abs(known);
    };

    currPriced.fill(0);
    for (let i = 0; i < count; i++) {
      const symbol = prepared[i]!;
      const timeline = symbol.quantity;
      while (timeline.index < timeline.dates.length && timeline.dates[timeline.index]! <= date)
        timeline.index += 1;
      if (timeline.index !== timeline.computed) {
        timeline.value = preparedQuantityOnDate(date, symbol.cursors);
        timeline.computed = timeline.index;
      }
      const quantity = timeline.value;
      if (Math.abs(quantity) < 1e-12) continue;
      let symbolHoldingUnknown = false;
      for (const walk of symbol.walks) {
        if (date >= walk.firstAnchor) continue;
        /* A complete trade list from `from` through the anchor leaves no room
         * for an unseen execution after `from`, so the walk back from the
         * anchor is exact there. A negative result contradicts that proof and
         * stays unknown rather than becoming a short position. */
        const window = walk.window;
        const walked = window !== undefined && date >= window.from && walk.firstAnchor <= window.to;
        if (!walked || cursorQuantity(walk.cursor, date) < 0) {
          if (!symbolHoldingUnknown) holdingsUnknown.push(symbol.symbol);
          symbolHoldingUnknown = true;
        }
      }
      held += 1;
      const bars = symbol.bars;
      while (symbol.index < bars.length && bars[symbol.index]!.date <= date)
        symbol.latest = bars[symbol.index++]!;
      const latest = symbol.latest;
      const exact = latest?.date === date ? latest : undefined;
      if (!latest || (!exact && !isPriceFresh(latest.date, date))) {
        bound(symbol);
        continue;
      }
      /* Inlined conversion against the symbol's own cached factor: the day's
       * rate row rarely changes, and a hundred symbols asking the map again is
       * the bulk of what this loop does. */
      const currency = latest.currency;
      const gross = quantity * latest.close;
      let symbolValue: number | null;
      if (currency === presentationCurrency) {
        symbolValue = gross;
      } else if (!usableRate) {
        symbolValue = null;
      } else {
        if (symbol.rateRow !== usableRate || symbol.rateCurrency !== currency) {
          symbol.rateRow = usableRate;
          symbol.rateCurrency = currency;
          symbol.multiplier = multiplierFor(currency);
        }
        const multiplier = symbol.multiplier;
        symbolValue = multiplier === null || multiplier === undefined ? null : gross * multiplier;
      }
      if (symbolValue === null) {
        bound(symbol);
      } else {
        positionsValue += symbolValue;
        priced += 1;
        symbol.lastKnownValue = symbolValue;
        currQuantity[i] = quantity;
        currValue[i] = symbolValue;
        currPriced[i] = 1;
        // A later bar means the market traded again after this date, so the
        // gap was a closed session and the last close is the true value.
        const tradedLater = symbol.index < bars.length;
        const symbolForwardFilled = !exact && !tradedLater;
        if (symbolForwardFilled) forwardFilled.push(symbol.symbol);
        if (symbolHoldingUnknown || symbolForwardFilled) unaccountedValue += Math.abs(symbolValue);
      }
    }

    let cashValue = 0;
    let reachableCashLegs = 0;
    const cashUnknown = new Set<string>();
    const cashEstimated = new Set<string>();
    const cashShortfall: Record<string, number> = {};
    for (const wallet of preparedLegs) {
      const { amount, estimated } = cashAmountOnDate(date, wallet);
      const unknown = amount === null || !Number.isFinite(amount);
      if (unknown || estimated) {
        /* What the movements come to when they do not come to nothing. This
         * is the size of the history that is missing, and its sign says which
         * side: below zero the spending is recorded without the funding,
         * above it the funding without the spending. */
        const residual = wallet.residual;
        if (residual !== null && !wallet.closes) cashShortfall[wallet.key] = residual;
      }
      if (unknown) {
        cashUnknown.add(wallet.key);
        continue;
      }
      const convertedCash = convert(amount, wallet.leg.currency);
      if (convertedCash === null) {
        cashUnknown.add(wallet.key);
      } else {
        cashValue += convertedCash;
        reachableCashLegs += 1;
        if (estimated) cashEstimated.add(wallet.key);
      }
    }

    let holdingsReturn: number | null | undefined;
    if (hasPrevious) {
      let before = 0;
      let after = 0;
      for (let i = 0; i < count; i++) {
        if (!prevPriced[i]) continue;
        const previousQuantity = prevQuantity[i];
        const previousValue = prevValue[i];
        if (currPriced[i]) {
          before += previousValue;
          after += (currValue[i] * previousQuantity) / currQuantity[i];
          continue;
        }
        const symbol = prepared[i]!;
        if (Math.abs(preparedQuantityOnDate(date, symbol.cursors)) >= 1e-12) continue;
        const bars = symbol.bars;
        while (symbol.index < bars.length && bars[symbol.index]!.date <= date)
          symbol.latest = bars[symbol.index++]!;
        const latest = symbol.latest;
        let repriced: number | null = null;
        if (latest && (latest.date === date || isPriceFresh(latest.date, date)))
          repriced = convert(previousQuantity * latest.close, latest.currency);
        if (repriced === null) {
          before = Number.NaN;
          break;
        }
        before += previousValue;
        after += repriced;
      }
      holdingsReturn = Number.isFinite(before) && before > 0 ? after / before - 1 : null;
    }
    [prevQuantity, currQuantity] = [currQuantity, prevQuantity];
    [prevValue, currValue] = [currValue, prevValue];
    [prevPriced, currPriced] = [currPriced, prevPriced];
    hasPrevious = true;

    const knownPositionsValue = held > 0 && priced === 0 ? null : positionsValue;
    const knownCashValue = legs.length === 0 || reachableCashLegs === 0 ? null : cashValue;
    const reachableValues = [knownPositionsValue, knownCashValue].filter(
      (value): value is number => value !== null,
    );
    return {
      date,
      positionsValue: knownPositionsValue,
      cashValue: knownCashValue,
      value:
        reachableValues.length === 0
          ? null
          : reachableValues.reduce((sum, value) => sum + value, 0),
      unpriced,
      forwardFilled,
      cashUnknown: [...cashUnknown].sort(),
      ...(cashEstimated.size ? { cashEstimated: [...cashEstimated].sort() } : {}),
      ...(Object.keys(cashShortfall).length ? { cashShortfall } : {}),
      ...(holdingsUnknown.length ? { holdingsUnknown } : {}),
      ...(unpriced.length || holdingsUnknown.length || forwardFilled.length
        ? { unaccountedValue: unaccountedUnknown ? null : unaccountedValue }
        : {}),
      ...(holdingsReturn !== undefined ? { holdingsReturn } : {}),
    };
  });
}

/** Calendar-month arithmetic for range windows. `setUTCMonth` rolls a day that
 *  the target month does not have into the next month (31 March minus one month
 *  became 3 March), which silently shortened or lengthened the window. Clamp to
 *  the target month's last day instead. */
function subtractMonths(date: string, months: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const target = new Date(Date.UTC(year!, month! - 1 - months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const clampedDay = Math.min(day!, lastDay);
  const targetMonth = String(target.getUTCMonth() + 1).padStart(2, "0");
  return `${target.getUTCFullYear()}-${targetMonth}-${String(clampedDay).padStart(2, "0")}`;
}

export function filterPortfolioValueRange<T extends { date: string }>(
  points: T[],
  range: PortfolioRange,
): T[] {
  if (points.length === 0 || range === "All") return [...points];
  const latest = [...points].sort((a, b) => a.date.localeCompare(b.date)).at(-1)!.date;
  const start =
    range === "YTD"
      ? `${latest.slice(0, 4)}-01-01`
      : subtractMonths(latest, range === "1M" ? 1 : range === "6M" ? 6 : 12);
  return points.filter((point) => point.date >= start);
}
