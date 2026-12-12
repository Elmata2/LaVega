import type { FeePeriod } from "./accountCosts.js";
import type { EntityScope } from "./entities.js";

/** Who can open a catalogue product. Omitted defaults to `"personal"` so existing
 *  consumer entries remain valid and business entries never leak into Particulier. */
export type CatalogScope = EntityScope;

/** First-class promotional or welcome rate attached to a standing `CatalogValue`.
 *  `endDate` is `null` only when the source states no sign-up deadline. */
export type CatalogPromo = {
  /** Promotional rate or value (same unit as `CatalogValue.value`, e.g. % for interestPct). */
  rate: number;
  /** Plain-language conditions (eligibility, duration, balance cap). */
  conditions: string;
  /** ISO date (YYYY-MM-DD, inclusive) when sign-up ends, or null when unstated. */
  endDate: string | null;
  /** Months the promo rate runs after opening, when stated. */
  durationMonths?: number;
  /** Balance cap in whole EUR where the promo rate applies, when stated. */
  capAmount?: number;
  /** True when restricted to new customers. */
  newCustomersOnly?: boolean;
};

/** How a figure was obtained, best first. The tier travels WITH the value
 *  because "99% covered" that is half model-derived is a different product from
 *  99% primary, and one number would hide that. */
export type CatalogRoute = "provider-page" | "provider-pdf" | "wayback" | "comparison" | "agent";

/* accountFee hoort in deze lijst omdat er inmiddels negen van in de catalogus
 * staan (wat een rekening kost om te HOUDEN). Stond hij er niet in, dan kende het
 * type een veld niet dat het bestand wel draagt — en dan is de eerste die er een
 * Record over legt degene die het stilletjes weggooit. */
export type CatalogField =
  | "fxFeePct"
  | "convertFeePct"
  | "cashbackPct"
  | "pointsPerEuro"
  | "interestPct"
  | "accountFee";

export type CatalogValue = {
  value: number;
  /** accountFee only: the unit of `value`. A fee is a value and a period; a read
   *  equals the stored figure only when both match. */
  period?: FeePeriod;
  route: CatalogRoute;
  /** Where it came from. A number without one is a rumour. */
  sourceUrl: string;
  /** The date the SOURCE stated, else the sweep date. Never the date we fetched
   *  it under a different source's stamp — that shipped twice. */
  checkedAt: string;
  /** Last date a run read this same value from the source; `checkedAt` stays the
   *  date the source states. */
  confirmedAt?: string;
  /** null means genuinely unconditional. It does NOT mean unknown; that is what
   *  `conditionsKnown` is for, and conflating the two is the whole reason this
   *  field exists. */
  conditions: string | null;
  conditionsKnown: boolean;
  /** Internal working notes: provenance, how a date was read, owner decisions,
   *  instructions to whoever next re-reads this row. NEVER shown to a user and
   *  never read by a guard. User-facing sentences belong in `conditions`. The
   *  sweep carries it over while the figure itself is unchanged (catalogMerge.ts). */
  notes?: string;
  /** Optional structured promotional rate alongside the standing `value`. */
  promo?: CatalogPromo;
};

export type CatalogEntry = {
  id: string;
  product: string;
  /** Audience scope; omitted means `"personal"`. */
  scope?: CatalogScope;
  fields: Partial<Record<CatalogField, CatalogValue>>;
};

export function entryScope(entry: { scope?: CatalogScope }): CatalogScope {
  return entry.scope ?? "personal";
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Structural guard for a promotional rate entry: finite rate, non-empty
 *  conditions, and either null or ISO `YYYY-MM-DD` end date. */
export function isValidPromo(promo: CatalogPromo): boolean {
  if (!Number.isFinite(promo.rate)) return false;
  if (!promo.conditions.trim()) return false;
  if (promo.endDate !== null && !ISO_DATE.test(promo.endDate)) return false;
  if (
    promo.durationMonths !== undefined &&
    (!Number.isFinite(promo.durationMonths) || promo.durationMonths <= 0)
  ) {
    return false;
  }
  if (
    promo.capAmount !== undefined &&
    (!Number.isFinite(promo.capAmount) || promo.capAmount <= 0)
  ) {
    return false;
  }
  return true;
}

/** True while a promo can still be joined on `today` (ISO `YYYY-MM-DD`, inclusive).
 *  A promo with `endDate: null` (source states no deadline) stays active. */
export function isPromoActive(promo: CatalogPromo | undefined, today: string): boolean {
  if (!promo || !isValidPromo(promo)) return false;
  if (promo.endDate === null) return true;
  return today <= promo.endDate;
}

/** Covered = a value, a source, a date, AND its conditions. All four.
 *  Revolut is the standing example of what the fourth one costs. */
export function isCovered(v: CatalogValue | undefined): boolean {
  if (!v) return false;
  if (!Number.isFinite(v.value)) return false;
  if (!v.sourceUrl.trim()) return false;
  if (!v.checkedAt.trim()) return false;
  return v.conditionsKnown;
}

const ROUTES: CatalogRoute[] = ["provider-page", "provider-pdf", "wayback", "comparison", "agent"];

export function coverage(
  entries: readonly CatalogEntry[],
  field: CatalogField,
): { covered: number; total: number; byRoute: Record<CatalogRoute, number> } {
  const byRoute = Object.fromEntries(ROUTES.map((r) => [r, 0])) as Record<CatalogRoute, number>;
  let covered = 0;
  for (const e of entries) {
    const v = e.fields[field];
    if (!isCovered(v)) continue;
    covered++;
    byRoute[(v as CatalogValue).route]++;
  }
  return { covered, total: entries.length, byRoute };
}
