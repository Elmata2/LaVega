import { isShowable, type PublicFact } from "../advisor/publicFact.js";

/* Outside reference figures for "Uitgaven per categorie". Every number below
 * was read from its source on READ_ON; the source URL is on the entry. They
 * stay hidden until the owner signs them off (SPENDING_REFERENCE_SIGNOFF in
 * publicFacts.ts): the publish gate for outside facts. Two layers:
 *   - floor: Nibud minimum example budget for food (the social minimum, July
 *     2025). A floor, not a norm.
 *   - typical: the CBS household budget survey (2020, the latest published),
 *     average spend of a household type, moved to 2025 prices with the CBS
 *     consumer price index of the same category.
 * Only categories whose LaVega meaning matches the source category are here:
 * Boodschappen (food) and Eten & drinken (catering, hotels taken out).
 * "Kleding & winkelen" holds more than clothing, so it has no reference. */

export const READ_ON = "2026-10-27";

export const NIBUD_SOURCE = {
  id: "nibud-minimum-2025",
  name: "Nibud minimumvoorbeeldbegrotingen, juli 2025",
  url: "https://www.nvvk.nl/l/library/download/urn:uuid:a0154979-3659-4407-8462-4009aab6144c/nibud+minimumvoorbeeldbegrotingen+juli+2025%5B13%5D.pdf",
} as const;
export const CBS_SPEND_SOURCE = {
  id: "cbs-85419",
  name: "CBS StatLine 85419NED, Bestedingen huishoudens (budgetonderzoek 2020)",
  url: "https://opendata.cbs.nl/#/CBS/nl/dataset/85419NED/table",
} as const;
export const CBS_CPI_SOURCE = {
  id: "cbs-83131",
  name: "CBS StatLine 83131NED, Consumentenprijzen (2015=100), jaargemiddelde 2020 en 2025, met wegingscoëfficiënten 2020",
  url: "https://opendata.cbs.nl/#/CBS/nl/dataset/83131NED/table",
} as const;
export type ReferenceSource = typeof NIBUD_SOURCE | typeof CBS_SPEND_SOURCE | typeof CBS_CPI_SOURCE;

/** The household types the references exist for. `kids` counts children under
 *  18 and is 0..3 (Nibud publishes no row for more). */
export type HouseholdRef = { kind: "alone" | "together"; kids: number };

/** Nibud food, whole euros per month, rows 0, 1, 2, 3 children. The children in
 *  the Nibud example are 8; 8 and 13; 11, 13 and 15 years old. */
const NIBUD_MIN_FOOD = {
  alone: [272, 381, 508, 696],
  together: [495, 534, 634, 822],
} as const;

/** The ages the Nibud example assumes, per number of children. */
export const NIBUD_EXAMPLE_AGES: readonly (readonly number[])[] = [[], [8], [8, 13], [11, 13, 15]];

type CbsType = "alone" | "couple" | "couple-kids" | "single-parent";
/** CBS 2020, thousand euros per year (the table has one decimal). */
const CBS_2020_KEUR = {
  food: { alone: 2.7, couple: 4.8, "couple-kids": 6.5, "single-parent": 4.1 },
  /** Division 11 "Restaurants en hotels": hotels are taken out below. */
  restaurants: { alone: 0.9, couple: 1.9, "couple-kids": 2.6, "single-parent": 1.4 },
} as const;
/** CBS consumer price index 2015=100, year averages [2020, 2025]: food (01) and
 *  catering services (111), the part of division 11 without accommodation. */
const CPI = {
  food: [110.74, 144.81],
  restaurants: [114.61, 151.48],
} as const;
/** CBS CPI weights 2020 (83131NED): catering services 5389 of restaurants and
 *  hotels 6294. Accommodation (905) is not eating out. */
export const CATERING_WEIGHT = { catering: 5389, division: 6294 } as const;
type CbsGroup = keyof typeof CBS_2020_KEUR;

export const cbsTypeOf = (h: HouseholdRef): CbsType =>
  h.kind === "alone"
    ? h.kids > 0
      ? "single-parent"
      : "alone"
    : h.kids > 0
      ? "couple-kids"
      : "couple";

/** A category LaVega has a reference for, and what the reference is made of. */
export type ReferenceKey = "Boodschappen" | "Eten & drinken";
const MAP: Record<
  ReferenceKey,
  { nibud: boolean; cbs: CbsGroup; nibudLabel: string | null; cbsLabel: string; share: boolean }
> = {
  Boodschappen: {
    nibud: true,
    cbs: "food",
    nibudLabel: "voeding",
    cbsLabel: "voedingsmiddelen en alcoholvrije dranken",
    share: false,
  },
  "Eten & drinken": {
    nibud: false,
    cbs: "restaurants",
    nibudLabel: null,
    cbsLabel: "restaurants, cafés en andere horeca (zonder hotels)",
    share: true,
  },
};

export const hasReference = (category: string): category is ReferenceKey => category in MAP;

export type Reference = {
  /** Typical monthly spend for this household type, 2025 prices, cents. */
  typicalCents: number;
  /** Nibud minimum, cents per month; null when Nibud has none for the category. */
  floorCents: number | null;
  /** The numbers behind `typicalCents`, so the page can show the sum. */
  typical: {
    cbsYearlyCents2020: number;
    cpi2020: number;
    cpi2025: number;
    type: CbsType;
    /** Share of the CBS category kept (catering of restaurants and hotels); null = all. */
    share: { part: number; whole: number } | null;
  };
  nibudAges: readonly number[] | null;
  sources: ReferenceSource[];
  cbsLabel: string;
  nibudLabel: string | null;
};

/** The reference for a category and household, or null when there is none
 *  (the category is not covered, or the household is outside what is published). */
export function referenceFor(category: string, h: HouseholdRef): Reference | null {
  if (!hasReference(category)) return null;
  if (!Number.isInteger(h.kids) || h.kids < 0 || h.kids > 3) return null;
  const m = MAP[category];
  const type = cbsTypeOf(h);
  const yearly2020 = Math.round(CBS_2020_KEUR[m.cbs][type] * 1000 * 100);
  const [a, b] = CPI[m.cbs];
  const keep = m.share ? CATERING_WEIGHT.catering / CATERING_WEIGHT.division : 1;
  const typicalCents = Math.round((yearly2020 / 12 / 100) * keep * (b / a)) * 100;
  const floor = m.nibud ? NIBUD_MIN_FOOD[h.kind][h.kids]! * 100 : null;
  return {
    typicalCents,
    floorCents: floor,
    typical: {
      cbsYearlyCents2020: yearly2020,
      cpi2020: a,
      cpi2025: b,
      type,
      share: m.share ? { part: CATERING_WEIGHT.catering, whole: CATERING_WEIGHT.division } : null,
    },
    nibudAges: floor === null ? null : (NIBUD_EXAMPLE_AGES[h.kids] ?? null),
    sources:
      floor === null
        ? [CBS_SPEND_SOURCE, CBS_CPI_SOURCE]
        : [NIBUD_SOURCE, CBS_SPEND_SOURCE, CBS_CPI_SOURCE],
    cbsLabel: m.cbsLabel,
    nibudLabel: m.nibudLabel,
  };
}

export type Signoff = { verifiedOn: string; verifiedBy: string };

/** Every figure above as a PublicFact (value + source + date). Without a
 *  sign-off the facts carry no verifiedOn/verifiedBy and are not showable. */
export function spendingReferenceFacts(signoff: Signoff | null): PublicFact[] {
  const out: PublicFact[] = [];
  const base =
    signoff === null ? {} : { verifiedOn: signoff.verifiedOn, verifiedBy: signoff.verifiedBy };
  (["alone", "together"] as const).forEach((kind) =>
    NIBUD_MIN_FOOD[kind].forEach((v, kids) =>
      out.push({
        id: `spendref:nibud:${kind}:${kids}:voeding`,
        textKey: "spendref.nibud.voeding",
        value: v,
        source: NIBUD_SOURCE.name,
        sourceUrl: NIBUD_SOURCE.url,
        ...base,
      }),
    ),
  );
  for (const g of Object.keys(CBS_2020_KEUR) as CbsGroup[]) {
    for (const [t, v] of Object.entries(CBS_2020_KEUR[g]))
      out.push({
        id: `spendref:cbs:${g}:${t}`,
        textKey: `spendref.cbs.${g}`,
        value: v,
        source: CBS_SPEND_SOURCE.name,
        sourceUrl: CBS_SPEND_SOURCE.url,
        ...base,
      });
    out.push({
      id: `spendref:cpi:${g}`,
      textKey: `spendref.cpi.${g}`,
      value: `${CPI[g][0]} -> ${CPI[g][1]}`,
      source: CBS_CPI_SOURCE.name,
      sourceUrl: CBS_CPI_SOURCE.url,
      ...base,
    });
  }
  out.push({
    id: "spendref:cpi-weight:catering",
    textKey: "spendref.cpi-weight.catering",
    value: `${CATERING_WEIGHT.catering} / ${CATERING_WEIGHT.division}`,
    source: CBS_CPI_SOURCE.name,
    sourceUrl: CBS_CPI_SOURCE.url,
    ...base,
  });
  return out;
}

/** True only when every reference fact is showable in `facts` (the publish
 *  gate): until the owner signs them off, no judgement is made. */
export function referencesShowable(facts: readonly PublicFact[]): boolean {
  const ok = new Set(facts.filter(isShowable).map((f) => f.id));
  return spendingReferenceFacts(null).every((f) => ok.has(f.id));
}
