import { PLAN_THRESHOLDS } from "./thresholds.js";
import {
  hasReference,
  referenceFor,
  type HouseholdRef,
  type Reference,
} from "./spendingReferences.js";

/** Categories that are money moving, not spending: never judged. */
const NOT_SPENDING: ReadonlySet<string> = new Set([
  "Sparen & beleggen",
  "Overboekingen",
  "Eigen overboeking",
  "Tussen personen",
  "Creditcard afbetaald",
  "Inkomen",
]);

export type Level = "high" | "normal" | "low";
export type NoJudgement =
  | "no-reference"
  | "reference-pending"
  | "no-household"
  | "household-unsupported";

export type Trend = { earlierCents: number; laterCents: number; direction: "up" | "down" | "flat" };

export type CategoryJudgement = {
  category: string;
  /** Mean per month over the full months used (a month without spend counts 0). */
  monthlyCents: number;
  months: number;
  level: Level | null;
  /** Why there is no level; null when there is one. */
  why: NoJudgement | null;
  reference: Reference | null;
  /** monthlyCents / typical, when judged. */
  ratio: number | null;
  /** Spending is below the Nibud minimum for the household (only where Nibud has one). */
  belowFloor: boolean;
  trend: Trend | null;
};

export type Recommendation =
  | {
      kind: "reference-gap";
      category: string;
      savingMonthlyCents: number;
      monthlyCents: number;
      typicalCents: number;
      reference: Reference;
      /** The user's own takeaway orders, when the category is eating out. */
      takeaway: { ordersPerMonth: number; monthlyCents: number } | null;
    }
  | {
      kind: "overlap-subscription";
      category: null;
      savingMonthlyCents: number;
      group: string;
      names: string[];
      monthlyCents: number[];
    };

export type SpendingAdvice = {
  judgements: CategoryJudgement[];
  recommendations: Recommendation[];
  /** Judged low: where the household spends little. */
  low: CategoryJudgement[];
  /** Delivery orders from the user's own transactions: a fact, with no saving. */
  takeaway: { ordersPerMonth: number; monthlyCents: number } | null;
};

export type AdviceSub = {
  key: string;
  name: string;
  monthlyCents: number;
  overlapGroup: string | null;
};

export type AdviceInput = {
  /** Full months, oldest first. */
  months: readonly string[];
  byCategory: ReadonlyMap<string, ReadonlyMap<string, number>>;
  /** null: the intake has no household answer. */
  household: HouseholdRef | null | "unsupported";
  /** Takeaway orders per month inside the window (from the user's transactions). */
  takeaway: ReadonlyMap<string, { cents: number; count: number }>;
  subs: readonly AdviceSub[] | null;
  /** The reference figures passed the publish gate (owner sign-off). */
  referencesVerified: boolean;
};

/** Children under 18 per the birth year; 0..3 only. An adult child or more than
 *  three children is outside what Nibud publishes. */
export function householdRefOf(
  kind: "alone" | "together" | null,
  children: readonly { birthYear: number }[],
  year: number,
): HouseholdRef | null | "unsupported" {
  if (kind === null) return null;
  if (children.some((c) => year - c.birthYear >= 18)) return "unsupported";
  if (children.length > 3) return "unsupported";
  return { kind, kids: children.length };
}

const mean = (xs: readonly number[]): number =>
  xs.length === 0 ? 0 : Math.round(xs.reduce((s, v) => s + v, 0) / xs.length);

function trendOf(values: readonly number[]): Trend | null {
  if (values.length < 4) return null;
  const half = Math.floor(values.length / 2);
  const earlierCents = mean(values.slice(0, half));
  const laterCents = mean(values.slice(values.length - half));
  const d = laterCents - earlierCents;
  return {
    earlierCents,
    laterCents,
    direction: Math.abs(d) < PLAN_THRESHOLDS.noise.cents ? "flat" : d > 0 ? "up" : "down",
  };
}

export function adviseSpending(i: AdviceInput): SpendingAdvice {
  const T = PLAN_THRESHOLDS.spending;
  const n = i.months.length;
  const judgements: CategoryJudgement[] = [];
  const recommendations: Recommendation[] = [];

  if (n >= T.judgeMinMonths) {
    for (const [category, per] of i.byCategory) {
      if (NOT_SPENDING.has(category)) continue;
      const values = i.months.map((m) => per.get(m) ?? 0);
      const monthlyCents = mean(values);
      if (monthlyCents <= 0) continue;
      const trend = trendOf(values);
      const none = (why: NoJudgement): CategoryJudgement => ({
        category,
        monthlyCents,
        months: n,
        level: null,
        why,
        reference: null,
        ratio: null,
        belowFloor: false,
        trend,
      });
      if (i.household === null) {
        judgements.push(none("no-household"));
        continue;
      }
      if (i.household === "unsupported") {
        judgements.push(none("household-unsupported"));
        continue;
      }
      const ref = hasReference(category) ? referenceFor(category, i.household) : null;
      if (ref === null) {
        judgements.push(none("no-reference"));
        continue;
      }
      if (!i.referencesVerified) {
        judgements.push(none("reference-pending"));
        continue;
      }
      const ratio = monthlyCents / ref.typicalCents;
      const level: Level = ratio > T.highAbove ? "high" : ratio < T.lowBelow ? "low" : "normal";
      judgements.push({
        category,
        monthlyCents,
        months: n,
        level,
        why: null,
        reference: ref,
        ratio,
        belowFloor: ref.floorCents !== null && monthlyCents < ref.floorCents,
        trend,
      });
      if (level === "high") {
        const tk = category === "Eten & drinken" ? takeawayOf(i.months, i.takeaway) : null;
        recommendations.push({
          kind: "reference-gap",
          category,
          savingMonthlyCents: monthlyCents - ref.typicalCents,
          monthlyCents,
          typicalCents: ref.typicalCents,
          reference: ref,
          takeaway: tk,
        });
      }
    }
  }

  const householdOk = i.household !== null && i.household !== "unsupported";
  if (i.subs !== null && n >= T.judgeMinMonths && householdOk) {
    const groups = new Map<string, AdviceSub[]>();
    for (const s of i.subs)
      if (s.overlapGroup !== null)
        groups.set(s.overlapGroup, [...(groups.get(s.overlapGroup) ?? []), s]);
    for (const [group, subs] of groups) {
      if (subs.length < 2) continue;
      const sorted = [...subs].sort((a, b) => a.monthlyCents - b.monthlyCents);
      recommendations.push({
        kind: "overlap-subscription",
        category: null,
        savingMonthlyCents: sorted[0]!.monthlyCents,
        group,
        names: subs.map((s) => s.name),
        monthlyCents: subs.map((s) => s.monthlyCents),
      });
    }
  }

  recommendations.sort(
    (a, b) =>
      b.savingMonthlyCents - a.savingMonthlyCents ||
      (a.category ?? a.kind).localeCompare(b.category ?? b.kind),
  );
  judgements.sort(
    (a, b) => b.monthlyCents - a.monthlyCents || a.category.localeCompare(b.category),
  );
  return {
    judgements,
    recommendations,
    low: judgements.filter((j) => j.level === "low"),
    takeaway: n >= T.judgeMinMonths ? takeawayOf(i.months, i.takeaway) : null,
  };
}

function takeawayOf(
  months: readonly string[],
  takeaway: ReadonlyMap<string, { cents: number; count: number }>,
): { ordersPerMonth: number; monthlyCents: number } | null {
  let cents = 0;
  let count = 0;
  for (const m of months) {
    const t = takeaway.get(m);
    if (t) {
      cents += t.cents;
      count += t.count;
    }
  }
  if (count === 0) return null;
  return {
    ordersPerMonth: Math.round((count / months.length) * 10) / 10,
    monthlyCents: Math.round(cents / months.length),
  };
}
