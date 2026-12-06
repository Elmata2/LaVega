import type { FrankfurterFxProvider } from "@lavega/adapters";
import type { FxRateRepository } from "@lavega/database";
import type { FxRate } from "@lavega/core";

const DAY_MS = 86_400_000;

const nextDay = (date: string) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/** Saturday or Sunday, in UTC: the days Frankfurter never publishes a rate on. */
const isWeekend = (date: string) => {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
};

/** True when every day in `[from, to]` is a weekend, so no rate can have been
 *  published in that tail. A range longer than a week is never answered from
 *  the calendar alone: a holiday Friday plus a long window still needs the
 *  provider. */
function isAllWeekend(from: string, to: string): boolean {
  if (from > to) return true;
  let day = from;
  for (let index = 0; index <= 7; index += 1) {
    if (!isWeekend(day)) return false;
    if (day === to) return true;
    day = nextDay(day);
  }
  return false;
}

const DEFAULT_CHECKED_TTL_MS = 15 * 60_000;
const MAX_CHECKED_HEADS = 100;

/**
 * Historical rates read from storage, fetched only where storage has none.
 *
 * A published rate never changes, so the years a dashboard converts at are
 * fetched once. Frankfurter starts a range at the last published day on or
 * before its first day, and storage reads the same way, so a stored range
 * whose first rate is on or before `from` covers the start. After that only the
 * days past the last stored rate are fetched. Storage is a cache: when it
 * fails, the provider answers as it did before storage existed.
 *
 * The days past the last stored rate are the ones that cost a request on every
 * read while they stay empty — a weekend, or a TARGET holiday. Two guards keep
 * that from becoming one HTTP roundtrip per dashboard read: a tail that is
 * only Saturday/Sunday is answered from the calendar, and a tail the provider
 * already proved empty is remembered for a short while, so a holiday costs one
 * request per quarter hour instead of one per read.
 */
export function createStoredFxProvider(
  store: FxRateRepository,
  provider: FrankfurterFxProvider,
  options: { now?: () => number; checkedTtlMs?: number } = {},
): FrankfurterFxProvider {
  const now = options.now ?? Date.now;
  const checkedTtlMs = options.checkedTtlMs ?? DEFAULT_CHECKED_TTL_MS;
  /** `last|to` heads the provider answered with nothing newer, and when. */
  const checkedHeads = new Map<string, number>();

  const markChecked = (head: string) => {
    checkedHeads.delete(head);
    if (checkedHeads.size >= MAX_CHECKED_HEADS)
      checkedHeads.delete(checkedHeads.keys().next().value!);
    checkedHeads.set(head, now());
  };

  const wasChecked = (head: string) => {
    const checkedAt = checkedHeads.get(head);
    if (checkedAt === undefined) return false;
    if (now() - checkedAt >= checkedTtlMs) {
      checkedHeads.delete(head);
      return false;
    }
    return true;
  };

  return {
    ...provider,
    async getHistoricalRates(from, to) {
      const stored = await store.range("EUR", from, to).catch(() => null);
      if (!stored) return provider.getHistoricalRates(from, to);
      const first = stored[0]?.date;
      const last = stored.at(-1)?.date;
      const coversStart = first !== undefined && first <= from;
      if (coversStart && last! >= to) return { rates: stored, problems: [] };
      /* Nothing was ever published for a Saturday/Sunday tail, so asking is a
       * guaranteed-empty roundtrip: a Friday rate does not gain a weekend one. */
      if (coversStart && isAllWeekend(nextDay(last!), to)) return { rates: stored, problems: [] };
      const head = coversStart ? `${last!}|${to}` : "";
      if (head !== "" && wasChecked(head)) return { rates: stored, problems: [] };

      const fetched = await provider.getHistoricalRates(coversStart ? nextDay(last!) : from, to);
      /* Only a clean answer with no rate newer than `last` proves the head is
       * still unpublished. A problem may be a timeout that hid a published rate. */
      if (
        head !== "" &&
        fetched.problems.length === 0 &&
        fetched.rates.every((rate) => rate.date <= last!)
      )
        markChecked(head);
      await store.put(fetched.rates).catch(() => undefined);
      const byDate = new Map<string, FxRate>(stored.map((rate) => [rate.date, rate]));
      for (const rate of fetched.rates) byDate.set(rate.date, rate);
      return {
        rates: [...byDate.values()].sort((left, right) => left.date.localeCompare(right.date)),
        problems: fetched.problems,
      };
    },
  };
}
