/* The period of the Totale positie card on Home: how far back its % change and
 * its trend line reach. One preference, this browser only (like lib/homeChart):
 * never in the vault, never in a back-up. Every storage access is guarded, so a
 * blocked or throwing store gives the default and the card still renders. */

export type HomePeriod = "1w" | "1m" | "3m" | "6m" | "12m";

export const HOME_PERIODS: readonly HomePeriod[] = ["1w", "1m", "3m", "6m", "12m"];
export const DEFAULT_HOME_PERIOD: HomePeriod = "1m";

const KEY = "lavega.homePeriod";

export function readHomePeriod(): HomePeriod {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
    return HOME_PERIODS.find((p) => p === raw) ?? DEFAULT_HOME_PERIOD;
  } catch {
    return DEFAULT_HOME_PERIOD;
  }
}

export function writeHomePeriod(value: HomePeriod): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(KEY, value);
  } catch {
    /* a preference that cannot be saved is still a working card */
  }
}
