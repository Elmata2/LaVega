import { isPriceFresh } from "./calendar.js";
import type { PriceBar } from "./model.js";
import { convertCurrency, type FxRates } from "./portfolio.js";

export type QuoteQuality = "priced" | "forward-filled" | "unpriced" | "missing-fx";

/** One valuation of one holding, in the presentation currency. Every monetary
 *  fact is nullable: a quote that fails the freshness policy, or an FX rate
 *  that is missing, yields no number rather than a wrong one. */
export type PositionValuation = {
  quality: QuoteQuality;
  /** Close backing the value, or the newest supported close when it is too old
   *  to back one. Null when no close falls at or before the valuation date. */
  quoteDate: string | null;
  quoteCurrency: string | null;
  price: number | null;
  value: number | null;
  dailyChange: number | null;
  dailyChangePercentage: number | null;
};

const EPSILON = 1e-9;

function unusable(quality: QuoteQuality, bar: PriceBar | undefined): PositionValuation {
  return {
    quality,
    quoteDate: bar?.date ?? null,
    quoteCurrency: bar?.currency ?? null,
    price: null,
    value: null,
    dailyChange: null,
    dailyChangePercentage: null,
  };
}

/** The two newest closes a valuation can read, tracked without keeping the
 *  history: a per-symbol index of these answers every `valuePosition` call.
 *  Ties keep the order of `Array.prototype.sort` (stable, so a later array
 *  index is the newer observation). */
export type RecentSample = { latest: PriceBar; previous?: PriceBar };

const EMPTY_BARS: readonly PriceBar[] = [];

/** Index `bars` down to those two closes per upper-cased symbol, in one pass. */
export function indexRecentBars(
  bars: readonly PriceBar[],
  through: string,
): Map<string, RecentSample> {
  const bySymbol = new Map<string, RecentSample>();
  /* A history grouped by symbol, which is how a price store hands it over,
   * upper-cases and looks up once per run of bars instead of once per bar. */
  let groupedSymbol: string | undefined;
  let groupedKey: string | undefined;
  let grouped: RecentSample | undefined;
  for (const bar of bars) {
    if (bar.symbol !== groupedSymbol) {
      groupedSymbol = bar.symbol;
      groupedKey = bar.symbol.toUpperCase();
      grouped = bySymbol.get(groupedKey);
    }
    if (!(bar.date <= through)) continue;
    if (!grouped) {
      grouped = { latest: bar };
      bySymbol.set(groupedKey!, grouped);
    } else if (bar.date >= grouped.latest.date) {
      grouped.previous = grouped.latest;
      grouped.latest = bar;
    } else if (!grouped.previous || bar.date >= grouped.previous.date) grouped.previous = bar;
  }
  return bySymbol;
}

/** The bars a `RecentSample` stands for, ascending, as `valuePosition` expects. */
export function recentBars(sample: RecentSample | undefined): readonly PriceBar[] {
  if (!sample) return EMPTY_BARS;
  return sample.previous ? [sample.previous, sample.latest] : [sample.latest];
}

/** Value `quantity` units from `bars` under the single freshness policy: only
 *  closes at or before `valuationDate` count, and the newest of those backs a
 *  value while it is at most `MAX_MISSED_BUSINESS_DAYS` business days old.
 *
 *  Both closes are converted at the valuation date's FX rate, so a daily change
 *  reports price movement rather than same-day FX revaluation. */
export function valuePosition(input: {
  bars: readonly PriceBar[];
  quantity: number;
  valuationDate: string;
  presentationCurrency: string;
  fxRates: FxRates;
}): PositionValuation {
  /* Only the two newest closes at or before the valuation date are read, so
   * they are found in one walk. Copying the history to sort it spent the whole
   * array — and the `localeCompare` sort — to reach its last two entries. A
   * later array index wins a tie, matching the stable sort this replaced. */
  let latest: PriceBar | undefined;
  let previous: PriceBar | undefined;
  for (const bar of input.bars) {
    if (!(bar.date <= input.valuationDate)) continue;
    if (!latest || bar.date >= latest.date) {
      previous = latest;
      latest = bar;
    } else if (!previous || bar.date >= previous.date) previous = bar;
  }
  if (!latest) return unusable("unpriced", undefined);
  if (!isPriceFresh(latest.date, input.valuationDate)) return unusable("unpriced", latest);

  const convert = (value: number, currency: string) =>
    convertCurrency(
      value,
      currency,
      input.presentationCurrency,
      input.valuationDate,
      input.fxRates,
    );
  let price: number;
  try {
    price = convert(latest.close, latest.currency);
  } catch {
    return unusable("missing-fx", latest);
  }

  // A prior close only measures a daily change when it is itself a supported
  // observation of the recent past. A multiweek gap is not one day of movement.
  let dailyChange: number | null = null;
  let dailyChangePercentage: number | null = null;
  if (previous && isPriceFresh(previous.date, latest.date)) {
    try {
      const priorPrice = convert(previous.close, previous.currency);
      dailyChange = (price - priorPrice) * input.quantity;
      dailyChangePercentage =
        Math.abs(priorPrice) <= EPSILON ? null : (price - priorPrice) / priorPrice;
    } catch {
      return unusable("missing-fx", latest);
    }
  }

  return {
    quality: latest.date === input.valuationDate ? "priced" : "forward-filled",
    quoteDate: latest.date,
    quoteCurrency: latest.currency,
    price,
    value: price * input.quantity,
    dailyChange,
    dailyChangePercentage,
  };
}
