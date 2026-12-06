import type { PriceKey, SharedPriceBar, SharedPriceStore } from "@lavega/adapters";
import type { PriceBar } from "@lavega/core";

/** Bars leave a shared price store without a symbol: the series is the
 *  instrument key (issue #307), and the read model maps it back to the symbol
 *  the caller asked for. */
export function barsBySymbol(bars: readonly SharedPriceBar[], symbol: string): PriceBar[] {
  return bars.map((bar) => ({ ...bar, symbol }));
}

/**
 * One key names one series (issue #307). A caller that names the same
 * instrument key twice — two broker codes for one ISIN, or a position that is
 * also its own benchmark — must read that series once: asking twice multiplies
 * every bar by the number of duplicates instead of deduplicating it.
 */
export function dedupePriceKeys(keys: readonly PriceKey[]): PriceKey[] {
  const seen = new Set<string>();
  const out: PriceKey[] = [];
  for (const key of keys) {
    if (seen.has(key.key)) continue;
    seen.add(key.key);
    out.push(key);
  }
  return out;
}

export type PriceBarsRead = { bars: PriceBar[]; failed: number };

/**
 * The dashboard needs two partitions of one price read — the positions' series
 * and the benchmarks' — and both live in the same store. Asking once for the
 * union and partitioning the answer in memory keeps the read at one bulk
 * query instead of two: Neon's pool max is 5, so a per-partition fan-out
 * starves the route.
 */
export async function readPriceBarsByGroup(
  priceStore: SharedPriceStore,
  keys: readonly PriceKey[],
  groups: readonly (readonly PriceKey[])[],
  symbolsFor: (key: string) => readonly string[],
): Promise<PriceBarsRead[]> {
  const deduped = dedupePriceKeys(keys);
  if (deduped.length === 0) return groups.map(() => ({ bars: [], failed: 0 }));
  try {
    const grouped = await priceStore.getRanges(deduped);
    return groups.map((group) => {
      const bars: PriceBar[] = [];
      for (const key of dedupePriceKeys(group)) {
        const stored = grouped.get(key.key) ?? [];
        for (const symbol of symbolsFor(key.key)) bars.push(...barsBySymbol(stored, symbol));
      }
      return { bars, failed: 0 };
    });
  } catch {
    return groups.map(() => ({ bars: [], failed: deduped.length }));
  }
}

/**
 * The one price read seam for the dashboard. It asks the shared store for the
 * requested keys in one bulk query and substitutes each key's own symbols.
 */
export async function readPriceBars(
  priceStore: SharedPriceStore,
  keys: readonly PriceKey[],
  symbolsFor: (key: string) => readonly string[],
): Promise<PriceBarsRead> {
  const [read] = await readPriceBarsByGroup(priceStore, keys, [keys], symbolsFor);
  return read ?? { bars: [], failed: 0 };
}
