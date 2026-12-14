import {
  FEE_PERIOD_MONTHS,
  closedToNewCustomers,
  readAccountFee,
  type AccountFeeEntryLike,
} from "../accountCosts.js";
import { isIsoDate, daysBetween } from "../advisor/months.js";
import type { CardBalance, CardRepayment } from "../advisor/profile.js";
import { mayAssumeNoCashback } from "../assumedCashback.js";
import { isCovered, type CatalogValue } from "../catalog.js";
import type { CatalogueEntryLike } from "../catalogRates.js";
import { norm } from "../hash.js";
import { bestRate, keptRate, type RateBenchmark } from "../interest.js";
import { isStale, type RewardsBalance } from "../rewards.js";
import type { PlanPreferences } from "./preferences.js";
import { pointsValueRange } from "./pointsValue.js";
import { PLAN_THRESHOLDS } from "./thresholds.js";

/* Card advice: pure maths over the user's own spend, his stated balances and the
 * product catalogue. Nothing here is guessed: a catalogue value that is not
 * covered (value, source, date and conditions) makes a card "not comparable", it
 * never becomes a zero. Every figure that is used keeps the source and date it
 * came with, so the screen can show "Zo is het berekend". */

/** Fewer full months than this and a yearly figure would be a guess. */
export const CARD_ADVICE_MIN_MONTHS = 3;
/** A better card is only worth recommending above this yearly gain (cents), EUR 50 (owner rule,
 *  7 Dec 2026). The plan section, Optimalisatie and the daily-message offer all read the engine's
 *  verdict, so this is the one place the threshold lives... */
export const CARD_ADVICE_MIN_GAIN_CENTS = 5_000;
/** ...or this share of the current card's net, whichever is larger. */
export const CARD_ADVICE_MIN_GAIN_SHARE = PLAN_THRESHOLDS.cards.betterCardMargin;
const FULL_YEAR_MONTHS = 12;
/** Expiry within this many days must be mentioned. */
const EXPIRY_WARN_DAYS = 90;

/** The one points programme whose value per point the issuer publishes.
 *  Membership Rewards: "1.000 Membership Rewards punten zijn gelijk aan EUR 3"
 *  (Amex NL, read 21 Aug 2026, valid for "Betalen met Punten" only; transfers
 *  to partners are worth something else that nobody publishes). Keyed by the
 *  normalised programme name, which is also the rewards balance id. */
export const POINT_REFERENCE_VALUES: Readonly<
  Record<
    string,
    {
      centsPerPoint: number;
      asOf: string;
      sourceUrl: string;
      conditions: string;
    }
  >
> = {
  [norm("American Express Membership Rewards")]: {
    centsPerPoint: 0.3,
    asOf: "2026-08-21",
    sourceUrl: "https://www.americanexpress.com/nl-nl/rewards/membership-rewards/",
    conditions:
      "alleen bij Betalen met Punten via de Amex App of het online account; Amex mag de verhouding zonder aankondiging wijzigen",
  },
};

/** The highest value per point (cents) the scan of the advice covers. A point of a
 *  Membership Rewards card has no price: the issuer's published rate is the lowest use. The
 *  scan asks what the engine would decide at every value from that rate up to this one, and
 *  says so when the answer changes. A judgment, confirmed by the owner on 3 Dec 2026; not a
 *  sourced market figure. It only bounds the scan and never enters a euro figure. */
export const POINTS_SCAN_MAX_CENTS_PER_POINT = 3;
/** The scan steps this far (cents per point) and then bisects every change it finds. It can
 *  miss an answer that holds for a range narrower than this step. */
export const POINTS_SCAN_STEP = 0.01;
/** Points are rounded to whole cents per card, so two cards within a cent of each other can
 *  swap places a few times within 1 / points cent of a located change (0,001 cent at 1.000
 *  euro a year). A claim the advice prints keeps this far from every located change. */
export const POINTS_SCAN_CLAIM_MARGIN = 0.005;
const POINTS_SCAN_BISECTIONS = 14;

/** One stretch of values per point over which the engine's decision does not change. */
export type PointsScanSegment = {
  /** keep: the baseline `cardId` stays; switch: the best card `cardId`; open: no firm answer
   *  (the engine's verdict is a break-even, an unvalued keep or has no baseline). */
  kind: "keep" | "switch" | "open";
  cardId: string;
  cardName: string;
  /** The last scanned value at which the previous segment still held (the start value for the
   *  first segment). The change lies between this and `fromCentsPerPoint`, at most a
   *  bisection step apart (0,01 / 2^14 cent). */
  afterCentsPerPoint: number;
  /** The first scanned value at which this answer holds. */
  fromCentsPerPoint: number;
  /** What the advice may say, in whole hundredths of a cent, each at least
   *  POINTS_SCAN_CLAIM_MARGIN away from a located change and rounded away from this segment's
   *  edge into it: the answer holds for every value from `claimedFrom` to `claimedUntil`. The
   *  first claims from the reference value, the last up to the scan cap. When the segment is
   *  narrower than the margins allow, `claimedFrom` is above `claimedUntil`: it states no range. */
  claimedFromCentsPerPoint: number;
  claimedUntilCentsPerPoint: number;
};

/** What a point of a programme is worth, which decides how the advice counts it.
 *  reference: valued at the issuer's published value (POINT_REFERENCE_VALUES), or at
 *    the user's own redemption examples.
 *  no-cash-value: counts as exactly 0, a firm figure. ING points buy discount coupons
 *    only, no cash (owner statement, 2 Dec 2026), so an unknown earn rate cannot block a card.
 *  unverified: the points are worth something nobody has verified (Flying Blue Miles).
 *    A card we cannot value is ranked on costs alone, and one the user holds never
 *    gets a firm "switch" that counts its points as zero. Unlisted programmes: unverified. */
export type PointsClass = "reference" | "no-cash-value" | "unverified";
export const POINTS_PROGRAMME_CLASS: Readonly<Record<string, PointsClass>> = {
  [norm("American Express Membership Rewards")]: "reference",
  [norm("ING Punten")]: "no-cash-value",
  [norm("Flying Blue (KLM/Air France)")]: "unverified",
};

/** A business or corporate card, by its catalogue id. The one test every caller shares. */
export const isBusinessCardId = (cardId: string): boolean => /business|corporate/.test(cardId);

/** The rewards programme a catalogue card earns into (the name the Punten tab
 *  lists), or null when we do not know one. Consumer American Express only. */
export function programForCard(cardId: string): string | null {
  if (isBusinessCardId(cardId)) return null;
  if (cardId.startsWith("flying-blue-american-express-")) return "Flying Blue (KLM/Air France)";
  if (cardId.startsWith("american-express-")) return "American Express Membership Rewards";
  return null;
}

/** The programme the advice counts a card's points in: programForCard, plus the two
 *  rows that other screens (checkout, the wizard) must not see as a programme yet.
 *  Business Gold earns Membership Rewards: "Met de Business Gold Card spaart u 1
 *  Membership Rewards (MR) punt per uitgegeven euro" (Amex NL, read 3 Dec 2026,
 *  https://www.americanexpress.com/nl-nl/zakelijk/kaarten/business-companion-card/gold/). */
export function pointsProgrammeOf(cardId: string): string | null {
  if (cardId === "american-express-business-gold-card")
    return "American Express Membership Rewards";
  if (/^ing-(creditcard|platinumcard)/.test(cardId)) return "ING Punten";
  return programForCard(cardId);
}

/** Business and corporate cards are offered to nobody: they need a business or an
 *  employer. A user who holds one still has it compared (see the universe below). */
const isConsumerCard = (e: CatalogueEntryLike): boolean => !isBusinessCardId(e.id);

export type SourceRef = {
  field: "fee" | "fx" | "points" | "cashback" | "pointValue";
  asOf: string | null;
  sourceUrl: string | null;
};

export type NotComparableReason =
  | "fee-unknown"
  | "fee-condition-unknown"
  /** The user holds another package that replaces the one the fee note needs: the price
   *  of the card on it is not in the catalogue. */
  | "other-package-held"
  | "fx-unknown"
  | "points-unknown"
  /** No covered cashback figure and no typed assumed zero: unknown is never zero. */
  | "cashback-unknown"
  /** Blockers of the baseline only: the card is not a consumer card in the catalogue. */
  | "not-in-catalogue";

/** A condition on the catalogue's fee that changes what the card costs the user.
 *  The catalogue states these in prose only; this table is the reviewed,
 *  structured reading of that prose (see cardAdvice.test.ts, which fails when a
 *  catalogue fee carries such a clause and the card is not listed here). */
export type FeeCondition =
  | {
      kind: "min-spend";
      /** The catalogue fee holds from this yearly spend on the card... */
      thresholdCents: number;
      /** ...and this is the yearly fee below it. */
      otherwiseCents: number;
    }
  | {
      /** The card is sold with a bank package, or needs a membership, whose price is
       *  not in the card fee. The price is read from the catalogue row `packageId`
       *  (kind betaalpakket, betaalrekening or lidmaatschap) when the advice is
       *  computed: one source for the number. A missing or uncovered price makes
       *  the card not comparable. */
      kind: "package";
      /** Display name of the package or membership. */
      name: string;
      /** Catalogue id of the row that carries the price as its accountFee. */
      packageId: string;
      /** The row is a membership, not a bank package: the screen words it so. */
      membership?: true;
      /** The card does not come with this plan: the plan is what the card's
       *  exchange-rate figure holds on, without a yearly limit. The screen words it so.
       *  Holding the CARD does not drop the price (the card exists on the free plan too);
       *  only a held plan from `plans` does. */
      forRate?: {
        /** Catalogue ids of every plan the figure holds on without a yearly limit. */
        plans: readonly string[];
        /** The free way in: the same figure up to a yearly limit, then a higher one. */
        alternative: { name: string; limitCents: number; overPct: number };
      };
    };

const ANWB_MEMBERSHIP: FeeCondition = {
  kind: "package",
  name: "ANWB-lidmaatschap",
  packageId: "anwb-lidmaatschap",
  membership: true,
};

export const FEE_CONDITIONS: Readonly<Record<string, FeeCondition>> = {
  // "Bij een minimale besteding van EUR 3.000 per jaar. Anders kost de kaart EUR 35 per jaar."
  "american-express-blue-card": {
    kind: "min-spend",
    thresholdCents: 300_000,
    otherwiseCents: 3_500,
  },
  // "Bovenop de EUR 3,45 per maand van Rabo Standaard."
  "rabobank-creditcard": { kind: "package", name: "Rabo Standaard", packageId: "rabo-standaard" },
  "rabo-goldcard": { kind: "package", name: "Rabo Standaard", packageId: "rabo-standaard" },
  // "Bovenop de EUR 4,00 per maand van het ING OranjePakket."
  "ing-creditcard": { kind: "package", name: "ING OranjePakket", packageId: "ing-oranjepakket" },
  "ing-platinumcard": { kind: "package", name: "ING OranjePakket", packageId: "ing-oranjepakket" },
  // "dus bovenop de EUR 6,00 per maand van de Knab Priverekening"
  "knab-creditcard": {
    kind: "package",
    name: "Knab Privérekening",
    packageId: "knab-priverekening",
  },
  // "Alleen binnen het ING Max-pakket (EUR 44,99 per maand)"
  "ing-creditcard-max": { kind: "package", name: "ING Max", packageId: "ing-max" },
  // "Prijs geldt bij ING Go; bij ING More is de kaart inbegrepen in het pakket"
  "ing-creditcard-more": { kind: "package", name: "ING Go", packageId: "ing-go" },
  // "Prijs geldt bij ING Go. Bij ING More EUR 2,18 (50% korting), bij ING Extra inbegrepen."
  "ing-creditcard-extra": { kind: "package", name: "ING Go", packageId: "ing-go" },
  // "Tarief bij Betaalrekening Plus Betalen"
  "regiobank-creditcard": {
    kind: "package",
    name: "RegioBank Betaalrekening Plus Betalen",
    packageId: "regiobank-plus-betalen",
  },
  // "exclusief de kosten van een ANWB lidmaatschap"; the price is the catalogue row
  // anwb-lidmaatschap (ANWB's own tariff page).
  "anwb-visa-classic-card": ANWB_MEMBERSHIP,
  "anwb-visa-silver-card": ANWB_MEMBERSHIP,
  "anwb-visa-gold-card": ANWB_MEMBERSHIP,
  // bunq's own cost sheet (16 Nov 2026): 0,5% on every plan, but on bunq Free only for the
  // first EUR 1.000 a year, then 1,5%. Core, Pro and Elite carry it with no yearly limit;
  // the engine cannot model the Free tier, so the cheapest of them is charged and the Free
  // way in is named in the note.
  "bunq-creditcard": {
    kind: "package",
    name: "bunq Core",
    packageId: "bunq-core",
    forRate: {
      plans: ["bunq-core", "bunq-pro", "bunq-elite"],
      alternative: { name: "bunq Free", limitCents: 100_000, overPct: 1.5 },
    },
  },
};

/** The plan a card's exchange-rate figure needs, or null. The one lookup the other
 *  screens (checkout, travel) share, so none of them repeats a card id: they cannot
 *  model a plan, but they can say the plan price is not in their figure. */
export function ratePlanOf(cardId: string): { name: string } | null {
  const cond = FEE_CONDITIONS[cardId];
  return cond?.kind === "package" && cond.forRate !== undefined ? { name: cond.name } : null;
}

/** Catalogue rows that are, by name, one paid bunq plan: the plan row itself (what an
 *  account named "bunq Core" resolves to) and its debit-card row (what a stated debit
 *  card resolves to). A user who has one of them pays that plan, which is how the engine
 *  can see a held plan at all. */
export const PLAN_OF_HELD_CARD: Readonly<Record<string, string>> = {
  "bunq-core": "bunq-core",
  "bunq-pro": "bunq-pro",
  "bunq-elite": "bunq-elite",
  "bunq-core-betaalpas": "bunq-core",
  "bunq-pro-betaalpas": "bunq-pro",
  "bunq-elite-betaalpas": "bunq-elite",
};

/** The same for the free plan: seen, it changes what the note may say, not the price. */
export const FREE_PLAN_HELD_CARDS: ReadonlySet<string> = new Set([
  "bunq-free",
  "bunq-free-betaalpas",
]);

/** Packages that take the place of ING Go, by their own tiers: the FEE_CONDITIONS notes
 *  above say the card is "inbegrepen" on ING Extra and 50% off on ING More, so a user on
 *  one of them pays neither the Go price nor a price this catalogue holds for the card.
 *  Only these two are named: no source read says more. */
const OTHER_TIER_OF: Readonly<Record<string, readonly string[]>> = {
  "ing-go": ["ing-more", "ing-extra"],
};

const PLAN_IDS: readonly string[] = ["bunq-core", "bunq-pro", "bunq-elite"];

/** Every id that stands for a package, plan or membership: what the user can hold. */
const PACKAGE_IDS: ReadonlySet<string> = new Set([
  ...Object.values(FEE_CONDITIONS).flatMap((c) =>
    c.kind === "package" ? [c.packageId, ...(c.forRate?.plans ?? [])] : [],
  ),
  ...Object.values(OTHER_TIER_OF).flat(),
]);

/** Where the belief that the user holds a package comes from. "stated": the user said so
 *  (a picked package or a stated debit-plan row). "account": a linked account that is
 *  itself the package or plan row. "card": an inference, nothing shows the package: the
 *  user holds a credit card that is sold with it. */
export type PackageSource = "stated" | "account" | "card";

const packageIdOf = (id: string): string | null =>
  PLAN_OF_HELD_CARD[id] ?? (PACKAGE_IDS.has(id) ? id : null);

/** The one set of packages, plans and memberships the user is believed to hold, each with
 *  its source, strongest first: stated, then account, then card. The engine, and every
 *  screen that prices a package-dependent card, read this and nothing else. Only positive
 *  evidence is in it: absence means "not known", never "does not have".
 *  - `creditIds`: the held credit cards (each is a FEE_CONDITIONS key or not).
 *  - `anyIds`: every id the account matcher or the wizard gave, debit and plan rows too.
 *  - `statedPackageIds`: packages the user picked, and the debit-card rows he stated. */
export function heldPackagesOf(i: {
  creditIds: readonly string[];
  anyIds: readonly string[];
  statedPackageIds: readonly string[];
}): Map<string, PackageSource> {
  const out = new Map<string, PackageSource>();
  const add = (id: string, source: PackageSource) => {
    const pkg = packageIdOf(id);
    if (pkg !== null && !out.has(pkg)) out.set(pkg, source);
  };
  for (const id of i.statedPackageIds) add(id, "stated");
  for (const id of i.anyIds) add(id, "account");
  // A plan he stated loses to an account that shows the free plan: the linked account is
  // what the bank says, so the price stays until a paid plan is seen on an account. A
  // stated Free row is not an account: two things he stated do not overrule each other.
  const freeSeen = i.anyIds.some((id) => FREE_PLAN_HELD_CARDS.has(id));
  if (freeSeen && !PLAN_IDS.some((p) => out.get(p) === "account"))
    for (const p of PLAN_IDS) if (out.get(p) === "stated") out.delete(p);
  for (const id of i.creditIds) {
    const cond = FEE_CONDITIONS[id];
    if (cond?.kind === "package" && cond.forRate === undefined && !out.has(cond.packageId))
      out.set(cond.packageId, "card");
  }
  return out;
}

/** True when the card's base fee is not what the card costs and the set does not say
 *  otherwise: a minimum-spend fee, or a bunq card whose rate needs a plan that is not
 *  held. The screens that show a held card's own fee (the own-cards table, the upper
 *  "Jouw kaarten" block) read this, so they agree with each other and with the advice
 *  list: unknown, never the lower base figure. */
export function feeNeedsOtherProduct(
  cardId: string,
  packages: ReadonlyMap<string, PackageSource>,
): boolean {
  const cond = FEE_CONDITIONS[cardId];
  if (cond?.kind === "min-spend") return true;
  return (
    cond?.kind === "package" &&
    cond.forRate !== undefined &&
    !cond.forRate.plans.some((p) => packages.has(p))
  );
}

/** What the fee condition did to this card's yearly fee, for the screen. */
export type FeeNote =
  | { kind: "min-spend"; thresholdCents: number; otherwiseCents: number; met: boolean }
  | {
      kind: "package";
      name: string;
      packageId: string;
      yearlyCents: number;
      /** Date and source of the package price, from its catalogue row. */
      asOf: string | null;
      sourceUrl: string | null;
      applied: boolean;
      /** True when the row is a membership, not a bank package. */
      membership: boolean;
      /** True when the plan is what the card's exchange-rate figure needs. */
      forRate: boolean;
      /** The free way in for a `forRate` note; null otherwise. */
      alternative: { name: string; limitCents: number; overPct: number } | null;
      /** `forRate` only: which plan the user's held ids show. "paid" is a plan the rate
       *  holds on (no plan price added); "free" is the free plan (price still added,
       *  the tier is not modelled); null is nothing seen. */
      seenPlan: "paid" | "free" | null;
      /** Where the belief that dropped the price comes from; null when the price is added. */
      packageSource: PackageSource | null;
    }
  | { kind: "unknown"; why: "package-price-unknown" | "other-package-held" };

export type CardOption = {
  cardId: string;
  name: string;
  held: boolean;
  /** The rewards programme the card earns into, when known. */
  programId: string | null;
  comparable: boolean;
  reasons: NotComparableReason[];
  feeCents: number | null;
  feeNote: FeeNote | null;
  /** The catalogue's own words about the fee (Dutch), when it has any. */
  feeConditions: string | null;
  /** The catalogue percentages the cents above were computed from (percentage points). */
  fxFeePct: number | null;
  fxCostCents: number | null;
  /** measured: covered catalogue figure (a covered 0 counts). assumed: typed zero of
   *  assumedCashback.ts, counted as 0. unknown: no figure, card not ranked. */
  cashbackTier: "measured" | "assumed" | "unknown";
  /** null only when the tier is unknown. */
  cashbackPct: number | null;
  cashbackCents: number | null;
  pointsPerEuro: number | null;
  pointsEarned: number | null;
  /** Median value of one point (cents) used for pointsValueCents. */
  centsPerPoint: number | null;
  /** Median value of the points earned; null when no value per point is known. */
  pointsValueCents: number | null;
  pointsValueRange: { lowCents: number; highCents: number } | null;
  /** The card earns points but no value per point is known: points are not in the net. */
  pointsUnvalued: boolean;
  /** Whose value per point priced the points in the net; null when none were priced. */
  pointsBasis: "reference" | "own-examples" | null;
  /** ING points: coupons only, counted as exactly 0 (class no-cash-value). */
  pointsNoCash: boolean;
  netCents: number | null;
  sources: SourceRef[];
};

export type PointValuation = {
  lowCentsPerPoint: number;
  medianCentsPerPoint: number;
  highCentsPerPoint: number;
  basis: "own-examples" | "reference";
  examples: number;
  asOf: string | null;
  sourceUrl: string | null;
  conditions: string | null;
} | null;

export type CardAdviceSpend = {
  /** Cardable spend over the window, cents. */
  windowCents: number;
  months: number;
  /** Of windowCents: the foreign-currency part (already in euro). */
  foreignCents: number;
  excludedForeignCount: number;
  /** Accounts that were not required to cover the months (linked late, stopped,
   *  stale): their missing months are unknown, so `windowCents` is a lower bound
   *  when this is above 0. Absent is 0. */
  leftOutCount?: number;
};

/** A card of the user that cannot be put on the comparison, and why. */
export type BaselineBlocker = {
  name: string | null;
  reasons: NotComparableReason[];
  /** Set for a connected card the app could not identify: the account to ask about. */
  accountKey?: string;
};

export type Baseline =
  | { kind: "best-held"; cardId: string; name: string; netCents: number }
  | { kind: "no-card"; netCents: 0 }
  | { kind: "unknown"; blockers: BaselineBlocker[] };

/** What a switch gain is made of, in integer cents. The four cents parts add up to
 *  the gain exactly; each is the best card's figure minus the baseline's (a no-card
 *  baseline counts as all zero). */
export type GainParts = {
  pointsCents: number;
  cashbackCents: number;
  /** Positive = the best card's fee is lower. */
  feeCents: number;
  /** Positive = the best card's FX cost is lower. */
  fxCents: number;
  /** Whose value per point priced the best card's points; null when pointsCents is 0. */
  pointsBasis: "own-examples" | "reference" | null;
  centsPerPoint: number | null;
};

export type Verdict =
  | { kind: "switch"; best: CardOption; gainCents: number; parts: GainParts }
  /** `pointsNotValued`: the card he keeps earns points nobody has valued, so its net is
   *  costs only and must not be printed as a firm figure. `referenceOnly`: the best card by
   *  total (`options[0]`) is `gainCents` ahead, at least the threshold, but without the points
   *  valued at the issuer's reference it is not; what a point is worth to him decides. */
  | { kind: "keep"; gainCents: number; pointsNotValued?: true; referenceOnly?: true }
  /** The best held card earns points nobody has valued, so there is no firm gain. `best`
   *  is the cheapest alternative on costs; switching pays only if one point is worth
   *  less than `breakEvenCentsPerPoint`. */
  | {
      kind: "points-break-even";
      best: CardOption;
      /** Yearly cost advantage of `best` over the held card, points of neither counted. */
      costDiffCents: number;
      /** Points the held card earns a year at the user's spend. */
      pointsPerYear: number;
      breakEvenCentsPerPoint: number;
    }
  | { kind: "no-card-worth-it" }
  | { kind: "unknown-baseline" }
  | { kind: "no-options" };

export type InterestAdvice = {
  cardId: string;
  name: string | null;
  balanceCents: number;
  ratePct: number | null;
  yearlyInterestCents: number | null;
  /** What one percentage point of interest costs a year on this balance. */
  perPointCents: number;
  /** Savings above the buffer in total (null: buffer or fixed costs unknown). */
  surplusCents: number | null;
  /** What was still left of it when this card's turn came (highest rate first). */
  availableCents: number | null;
  payoffCents: number;
  remainingCents: number;
  savingsRate: {
    ratePct: number;
    bank: string;
    product: string;
    asOf: string | null;
    sourceUrl: string | null;
  } | null;
  interestSavedCents: number | null;
  forgoneSavingsCents: number | null;
  netSavingCents: number | null;
  recommendation:
    | "payoff-all"
    | "payoff-partial"
    | "move-credit"
    | "keep-balance"
    | "enter-rate"
    | "unknown-buffer";
};

export type PointsAdvice = {
  programId: string;
  program: string;
  points: number;
  stale: boolean;
  valuation: PointValuation;
  valueCents: { lowCents: number; medianCents: number; highCents: number } | null;
  /** The user's own date, when he gave one; the catalogue holds no expiry. */
  expiresOn: string | null;
  expiresSoon: boolean;
};

export type CardAdvice = {
  state: "ok" | "no-spend" | "short-history";
  /** Where the spend came from: the user's transactions, or his own wizard answers
   *  (used only while there are too few full months of transactions). */
  basis: "history" | "stated";
  spend: CardAdviceSpend & { annualCents: number; annualForeignCents: number };
  baseline: Baseline;
  verdict: Verdict;
  /** Ids of held cards whose points are not valued (their net is costs only). Absent
   *  when there are none. */
  heldUnvalued?: string[];
  /** Present when the engine's decision changes with the value of a Membership Rewards point
   *  between the issuer's rate and `POINTS_SCAN_MAX_CENTS_PER_POINT`: the segments in order,
   *  the first one being the verdict above. Absent when the answer does not depend on it, when
   *  the user's own redemption examples price the points, or when no held card earns them. */
  pointsScan?: PointsScanSegment[];
  /** Comparable cards, best net first. */
  options: CardOption[];
  /** Cards left out of the ranking, with the reason, by name. */
  notComparable: CardOption[];
  interest: InterestAdvice[];
  /** A balance is carried: the card comparison does not include any card's credit
   *  interest (the catalogue holds no card rates). */
  ignoresInterest: boolean;
  points: PointsAdvice[];
};

export type BufferInput = {
  liquidSavingsCents: number | null;
  fixedCostsMonthlyCents: number | null;
  targetMonths: number | null;
} | null;

/** The one answer to "does this user carry card debt": the global repayment
 *  answer says so, or any card holds an unpaid balance. */
export function carriesCardDebt(p: {
  cardRepayment: CardRepayment | null;
  cardBalances: readonly CardBalance[];
}): boolean {
  return (
    p.cardRepayment === "sometimes" ||
    p.cardRepayment === "rarely" ||
    p.cardBalances.some((b) => !b.paysInFull && b.balanceCents > 0)
  );
}

export type CardAdviceInput = {
  spend: CardAdviceSpend;
  catalogue: readonly CatalogueEntryLike[];
  /** Catalogue ids of the credit cards the user holds (stated plus bank data). */
  heldIds: readonly string[];
  /** Packages and plans the user picked, and the debit-card rows he stated (a bunq plan
   *  row counts as that plan). Read with `heldIds` by `heldPackagesOf`. */
  statedPackageIds?: readonly string[];
  /** The user also stated a card that is not in the catalogue. */
  hasOtherCard: boolean;
  /** Connected credit cards no catalogue row was found for. Each blocks the baseline. */
  unidentifiedCards?: readonly { accountKey: string; label: string }[];
  cardBalances: readonly CardBalance[];
  cardRepayment: CardRepayment | null;
  rewards: readonly RewardsBalance[];
  preferences: PlanPreferences;
  rates: readonly RateBenchmark[];
  buffer: BufferInput;
  /** The wizard's yearly spend and foreign share (0 to 1), used only while history is
   *  shorter than `CARD_ADVICE_MIN_MONTHS`. */
  statedSpend?: { annualCents: number; foreignShare: number } | null;
  asOf: string;
};

/** Re-prices the points that are valued at the issuer's reference to `v` cents a point. This is
 *  what the engine computes when the user's own redemption value is `v`, so the decision it
 *  yields is the engine's own: the points are then his own value (`own-examples`), which count
 *  in full, where at the reference they do not make a switch. */
function repriced(options: readonly CardOption[], v: number): CardOption[] {
  return options
    .map((o) => {
      if (o.pointsBasis !== "reference" || o.pointsEarned === null) return o;
      const pv = Math.round(o.pointsEarned * v);
      return {
        ...o,
        centsPerPoint: v,
        pointsBasis: "own-examples" as const,
        pointsValueCents: pv,
        netCents: o.netCents! - (o.pointsValueCents ?? 0) + pv,
      };
    })
    .sort((a, b) => b.netCents! - a.netCents! || byName(a, b));
}

type Decision = { baseline: Baseline; verdict: Verdict; heldOptions: CardOption[] };
const decisionKey = (d: Decision): Pick<PointsScanSegment, "kind" | "cardId" | "cardName"> => {
  const v = d.verdict;
  if (v.kind === "switch") return { kind: "switch", cardId: v.best.cardId, cardName: v.best.name };
  if (v.kind === "keep" && v.pointsNotValued !== true && d.baseline.kind === "best-held")
    return { kind: "keep", cardId: d.baseline.cardId, cardName: d.baseline.name };
  return { kind: "open", cardId: v.kind, cardName: "" };
};

/** The engine's decision at every value per point from the issuer's rate up to the scan cap,
 *  as the stretches over which it does not change. Undefined when the points are not valued at
 *  the issuer's rate, or when one answer holds all the way. Guarantee: a change between two
 *  scanned values 0,01 cent apart is located to within 0,01 / 2^14 cent (when the decision is
 *  monotone there); an answer that holds for less than 0,01 cent of value per point can be
 *  missed; the claims (claimedFrom / claimedUntil) keep 0,005 cent from every change. */
function scanPointValue(
  options: readonly CardOption[],
  decide: (options: CardOption[]) => Decision,
): PointsScanSegment[] | undefined {
  const heldRef = options.find((o) => o.held && o.pointsBasis === "reference");
  if (heldRef === undefined || heldRef.centsPerPoint === null) return undefined;
  const r = heldRef.centsPerPoint;
  const keyAt = (v: number) => decisionKey(decide(repriced(options, v)));
  const same = (a: ReturnType<typeof keyAt>, b: ReturnType<typeof keyAt>) =>
    a.kind === b.kind && a.cardId === b.cardId;
  const steps = Math.ceil((POINTS_SCAN_MAX_CENTS_PER_POINT - r) / POINTS_SCAN_STEP - 1e-9);
  let prevV = r;
  let prev = keyAt(r);
  // The verdict counts the reference points as an estimate, a value of his own counts in full.
  // When the two answers differ, what he would find after entering a value is not what the
  // verdict says; the verdict then says so itself (`referenceOnly`, or a card that wins on
  // costs) and no stretch is promised.
  if (!same(prev, decisionKey(decide([...options])))) return undefined;
  const out: PointsScanSegment[] = [
    {
      ...prev,
      afterCentsPerPoint: r,
      fromCentsPerPoint: r,
      claimedFromCentsPerPoint: r,
      claimedUntilCentsPerPoint: POINTS_SCAN_MAX_CENTS_PER_POINT,
    },
  ];
  for (let n = 1; n <= steps; n++) {
    const v = Math.min(POINTS_SCAN_MAX_CENTS_PER_POINT, r + n * POINTS_SCAN_STEP);
    const k = keyAt(v);
    if (!same(k, prev)) {
      let lo = prevV;
      let hi = v;
      for (let b = 0; b < POINTS_SCAN_BISECTIONS; b++) {
        const mid = (lo + hi) / 2;
        if (same(keyAt(mid), prev)) lo = mid;
        else hi = mid;
      }
      out.push({
        ...keyAt(hi),
        afterCentsPerPoint: lo,
        fromCentsPerPoint: hi,
        claimedFromCentsPerPoint: Math.ceil((hi + POINTS_SCAN_CLAIM_MARGIN) * 100 - 1e-9) / 100,
        claimedUntilCentsPerPoint: POINTS_SCAN_MAX_CENTS_PER_POINT,
      });
      const before = out[out.length - 2]!;
      before.claimedUntilCentsPerPoint =
        Math.floor((lo - POINTS_SCAN_CLAIM_MARGIN) * 100 + 1e-9) / 100;
    }
    prev = k;
    prevV = v;
  }
  return out.length > 1 ? out : undefined;
}

/** The covered catalogue figure for one field, or null. Exported because the
 *  checkout ranking must read the same catalogue fields as the yearly advice;
 *  a second reader would drift. */
export const coveredNumber = (e: CatalogueEntryLike, key: string): CatalogValue | null => {
  const v = e.fields?.[key];
  return v !== undefined && isCovered(v) && typeof v.value === "number" && v.value >= 0 ? v : null;
};

const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name);

/** The value of one point for a programme: the user's own examples first, else
 *  the issuer's published rate, else nothing. */
export function pointValuation(programId: string, preferences: PlanPreferences): PointValuation {
  const own = pointsValueRange(preferences.redemptionExamples, programId);
  if (own !== null)
    return {
      lowCentsPerPoint: own.lowCentsPerPoint,
      medianCentsPerPoint: own.medianCentsPerPoint,
      highCentsPerPoint: own.highCentsPerPoint,
      basis: "own-examples",
      examples: own.examples,
      asOf: null,
      sourceUrl: null,
      conditions: null,
    };
  const ref = POINT_REFERENCE_VALUES[programId];
  if (ref === undefined) return null;
  return {
    lowCentsPerPoint: ref.centsPerPoint,
    medianCentsPerPoint: ref.centsPerPoint,
    highCentsPerPoint: ref.centsPerPoint,
    basis: "reference",
    examples: 0,
    asOf: ref.asOf,
    sourceUrl: ref.sourceUrl,
    conditions: ref.conditions,
  };
}

function optionFor(
  e: CatalogueEntryLike,
  held: boolean,
  annualCents: number,
  annualForeignCents: number,
  preferences: PlanPreferences,
  packages: ReadonlyMap<string, PackageSource>,
  freePlanSeen: boolean,
  byId: ReadonlyMap<string, CatalogueEntryLike>,
): CardOption {
  const reasons: NotComparableReason[] = [];
  const sources: SourceRef[] = [];

  const fee = readAccountFee(e as AccountFeeEntryLike);
  let feeCents: number | null = null;
  let feeNote: FeeNote | null = null;
  if (fee === null) reasons.push("fee-unknown");
  else {
    const base = Math.round(
      (Math.round(fee.value * 100) * FULL_YEAR_MONTHS) / FEE_PERIOD_MONTHS[fee.period],
    );
    feeCents = base;
    const cond = FEE_CONDITIONS[e.id];
    if (cond?.kind === "min-spend") {
      const met = annualCents >= cond.thresholdCents;
      feeCents = met ? base : cond.otherwiseCents;
      feeNote = {
        kind: "min-spend",
        thresholdCents: cond.thresholdCents,
        otherwiseCents: cond.otherwiseCents,
        met,
      };
    } else if (cond?.kind === "package") {
      // A package the user already pays (through this card or another held card on
      // the same package) is a cost he has anyway: only a new package is added.
      // The price comes from the package's own catalogue row, under the same
      // covered-only reading as the card's fee. No covered price: the card is not
      // ranked, the price never becomes a zero.
      const pkgEntry = byId.get(cond.packageId);
      const pkgFee =
        pkgEntry === undefined ? null : readAccountFee(pkgEntry as AccountFeeEntryLike);
      if (pkgFee === null) {
        feeCents = null;
        feeNote = { kind: "unknown", why: "package-price-unknown" };
        reasons.push("fee-condition-unknown");
      } else {
        const yearlyCents = Math.round(
          (Math.round(pkgFee.value * 100) * FULL_YEAR_MONTHS) / FEE_PERIOD_MONTHS[pkgFee.period],
        );
        // The price of a plan the card's rate needs follows the PLAN, never the card:
        // the card exists on the free plan, so holding it says nothing about the plan.
        const planSeen =
          cond.forRate === undefined ? undefined : cond.forRate.plans.find((p) => packages.has(p));
        // A held card on a package is itself in the set (source card), so it is never
        // charged the package it sits on, as before.
        const source: PackageSource | null =
          cond.forRate !== undefined
            ? planSeen === undefined
              ? null
              : packages.get(planSeen)!
            : (packages.get(cond.packageId) ?? null);
        const applied = source === null;
        const otherTier = (OTHER_TIER_OF[cond.packageId] ?? []).some((t) => packages.has(t));
        // An account that shows another tier beats a package only inferred from a card (or
        // seen on another account): only an explicit answer overrules it. A card he HOLDS
        // is exempt: its own fee is a cost he pays, whatever tier the account shows.
        if (!held && source !== "stated" && otherTier) {
          feeCents = null;
          feeNote = { kind: "unknown", why: "other-package-held" };
          reasons.push("other-package-held");
        } else {
          feeCents = applied ? base + yearlyCents : base;
          feeNote = {
            kind: "package",
            name: cond.name,
            packageId: cond.packageId,
            yearlyCents,
            asOf: pkgFee.checkedAt,
            sourceUrl: pkgFee.sourceUrl,
            applied,
            membership: cond.membership === true,
            forRate: cond.forRate !== undefined,
            alternative: cond.forRate?.alternative ?? null,
            seenPlan:
              cond.forRate === undefined ? null : !applied ? "paid" : freePlanSeen ? "free" : null,
            packageSource: source,
          };
        }
      }
    }
    sources.push({ field: "fee", asOf: fee.checkedAt, sourceUrl: fee.sourceUrl });
  }

  const fx = coveredNumber(e, "fxFeePct");
  let fxCostCents: number | null = null;
  if (fx !== null) {
    fxCostCents = Math.round((annualForeignCents * fx.value) / 100);
    sources.push({ field: "fx", asOf: fx.checkedAt, sourceUrl: fx.sourceUrl });
  } else if (annualForeignCents > 0) reasons.push("fx-unknown");

  const cb = coveredNumber(e, "cashbackPct");
  let cashbackCents: number | null = null;
  let cashbackPct: number | null = null;
  let cashbackTier: CardOption["cashbackTier"] = "unknown";
  if (cb !== null) {
    cashbackTier = "measured";
    cashbackPct = cb.value;
    cashbackCents = Math.round((annualCents * cb.value) / 100);
    sources.push({ field: "cashback", asOf: cb.checkedAt, sourceUrl: cb.sourceUrl });
  } else if (mayAssumeNoCashback(e.issuer ?? "", e.kind ?? "", e.product).ok) {
    cashbackTier = "assumed";
    cashbackPct = 0;
    cashbackCents = 0;
  } else reasons.push("cashback-unknown");

  const ppe = coveredNumber(e, "pointsPerEuro");
  const programName = programForCard(e.id);
  const programId = programName === null ? null : norm(programName);
  // The programme the points are counted in. It differs from `programId` (the Punten tab's
  // name for it) for the rows no other screen may see as a programme yet.
  const countedName = pointsProgrammeOf(e.id);
  const countedId = countedName === null ? null : norm(countedName);
  const noCash = countedId !== null && POINTS_PROGRAMME_CLASS[countedId] === "no-cash-value";
  let pointsEarned: number | null = null;
  let pointsValueCents: number | null = null;
  let centsPerPoint: number | null = null;
  let pointsValueRangeOut: CardOption["pointsValueRange"] = null;
  let pointsUnvalued = false;
  let pointsBasis: CardOption["pointsBasis"] = null;
  if (ppe === null) {
    if (!noCash) reasons.push("points-unknown");
  } else {
    sources.push({ field: "points", asOf: ppe.checkedAt, sourceUrl: ppe.sourceUrl });
    pointsEarned = Math.round((annualCents / 100) * ppe.value);
    if (pointsEarned > 0 && !noCash) {
      const v = countedId === null ? null : pointValuation(countedId, preferences);
      if (v === null) pointsUnvalued = true;
      else {
        pointsBasis = v.basis;
        centsPerPoint = v.medianCentsPerPoint;
        pointsValueCents = Math.round(pointsEarned * v.medianCentsPerPoint);
        pointsValueRangeOut = {
          lowCents: Math.round(pointsEarned * v.lowCentsPerPoint),
          highCents: Math.round(pointsEarned * v.highCentsPerPoint),
        };
        if (v.sourceUrl !== null)
          sources.push({ field: "pointValue", asOf: v.asOf, sourceUrl: v.sourceUrl });
      }
    }
  }

  const comparable = reasons.length === 0;
  const netCents =
    comparable && cashbackCents !== null
      ? (pointsValueCents ?? 0) + cashbackCents - (feeCents ?? 0) - (fxCostCents ?? 0)
      : null;
  return {
    cardId: e.id,
    name: e.product,
    held,
    programId,
    comparable,
    reasons,
    feeCents,
    feeNote,
    feeConditions: fee?.conditions ?? null,
    fxFeePct: fx?.value ?? null,
    fxCostCents,
    cashbackTier,
    cashbackPct,
    cashbackCents,
    pointsPerEuro: ppe?.value ?? null,
    pointsEarned,
    centsPerPoint,
    pointsValueCents,
    pointsValueRange: pointsValueRangeOut,
    pointsUnvalued,
    pointsBasis,
    pointsNoCash: noCash,
    netCents,
    sources,
  };
}

/** Savings above the buffer, or null when the buffer cannot be worked out. Fixed
 *  costs of zero count as missing, as in the buffer section. */
function surplusOf(buffer: BufferInput): number | null {
  if (
    buffer === null ||
    buffer.liquidSavingsCents === null ||
    buffer.fixedCostsMonthlyCents === null ||
    buffer.fixedCostsMonthlyCents <= 0 ||
    buffer.targetMonths === null
  )
    return null;
  return (
    buffer.liquidSavingsCents - Math.round(buffer.fixedCostsMonthlyCents * buffer.targetMonths)
  );
}

/** Advice per revolving card. The savings above the buffer are one pot: they go
 *  to the card with the highest known rate first, and each card sees only what
 *  is left when its turn comes. Cards without a known rate take nothing. */
function interestAdvice(
  balances: readonly CardBalance[],
  names: ReadonlyMap<string, string>,
  buffer: BufferInput,
  rates: readonly RateBenchmark[],
): InterestAdvice[] {
  const revolving = balances.filter((b) => !b.paysInFull && b.balanceCents > 0);
  const surplusCents = surplusOf(buffer);
  const best = bestRate(rates, true);
  const kept = best === null ? null : keptRate(best);
  const savingsRate =
    best === null || kept === null
      ? null
      : {
          ratePct: kept,
          bank: best.bank,
          product: best.product,
          asOf: best.asOf ?? null,
          sourceUrl: best.sourceUrl ?? null,
        };
  const order = [...revolving].sort(
    (x, y) =>
      (y.ratePct ?? -1) - (x.ratePct ?? -1) ||
      y.balanceCents - x.balanceCents ||
      x.cardId.localeCompare(y.cardId),
  );
  let left = surplusCents === null ? 0 : Math.max(surplusCents, 0);
  const out: InterestAdvice[] = [];
  for (const b of order) {
    const ratePct = b.ratePct ?? null;
    const worthIt = ratePct !== null && (savingsRate === null || ratePct > savingsRate.ratePct);
    const availableCents = surplusCents === null ? null : left;
    const payoffCents = surplusCents === null || !worthIt ? 0 : Math.min(b.balanceCents, left);
    if (worthIt) left -= payoffCents;
    const interestSavedCents = ratePct === null ? null : Math.round((payoffCents * ratePct) / 100);
    const forgoneSavingsCents =
      savingsRate === null ? null : Math.round((payoffCents * savingsRate.ratePct) / 100);
    let recommendation: InterestAdvice["recommendation"];
    if (ratePct === null) recommendation = "enter-rate";
    else if (!worthIt) recommendation = "keep-balance";
    else if (surplusCents === null) recommendation = "unknown-buffer";
    else if (payoffCents >= b.balanceCents) recommendation = "payoff-all";
    else if (payoffCents > 0) recommendation = "payoff-partial";
    else recommendation = "move-credit";
    out.push({
      cardId: b.cardId,
      name: names.get(b.cardId) ?? null,
      balanceCents: b.balanceCents,
      ratePct,
      yearlyInterestCents: ratePct === null ? null : Math.round((b.balanceCents * ratePct) / 100),
      perPointCents: Math.round(b.balanceCents / 100),
      surplusCents,
      availableCents,
      payoffCents,
      remainingCents: b.balanceCents - payoffCents,
      savingsRate,
      interestSavedCents,
      forgoneSavingsCents,
      netSavingCents:
        interestSavedCents === null || forgoneSavingsCents === null
          ? null
          : interestSavedCents - forgoneSavingsCents,
      recommendation,
    });
  }
  return out;
}

/** Where the card comparison's yearly spend came from, for every screen that prices
 *  a card on it. `measured`: the card-payable spend of `months` full months of
 *  transactions. `stated`: the intake answers, an upper bound. `none`: no spend to
 *  price. Read from the advice and never computed again, so the plan and
 *  Optimalisatie cannot disagree on the base. */
export type CardSpendBasis = {
  kind: "measured" | "stated" | "none";
  annualCents: number;
  months: number;
  /** Accounts not in a `measured` figure: above 0 it is a lower bound ("at least"). */
  leftOut: number;
};

export function cardSpendBasis(advice: CardAdvice): CardSpendBasis {
  const { annualCents, months } = advice.spend;
  if (advice.state !== "ok") return { kind: "none", annualCents: 0, months, leftOut: 0 };
  if (advice.basis === "stated") return { kind: "stated", annualCents, months, leftOut: 0 };
  return { kind: "measured", annualCents, months, leftOut: advice.spend.leftOutCount ?? 0 };
}

export function computeCardAdvice(i: CardAdviceInput): CardAdvice {
  const { spend } = i;
  const short = spend.months < CARD_ADVICE_MIN_MONTHS;
  const stated =
    short && i.statedSpend != null && i.statedSpend.annualCents > 0 ? i.statedSpend : null;
  const basis: CardAdvice["basis"] = stated === null ? "history" : "stated";
  const share =
    stated === null || !Number.isFinite(stated.foreignShare)
      ? 0
      : Math.min(1, Math.max(0, stated.foreignShare));
  // The stated figure is an upper bound (stated spend minus housing), yet a few real
  // months can show more: the real figure then wins, so the advice is never priced
  // on less spend than the user was seen to make.
  const realAnnual = (cents: number): number =>
    spend.months > 0 ? Math.round((cents * FULL_YEAR_MONTHS) / spend.months) : 0;
  const annualCents =
    stated !== null
      ? Math.max(stated.annualCents, realAnnual(spend.windowCents))
      : short
        ? 0
        : realAnnual(spend.windowCents);
  const annualForeignCents =
    stated !== null
      ? Math.max(Math.round(stated.annualCents * share), realAnnual(spend.foreignCents))
      : short
        ? 0
        : realAnnual(spend.foreignCents);
  const state: CardAdvice["state"] =
    stated !== null ? "ok" : short ? "short-history" : annualCents <= 0 ? "no-spend" : "ok";

  // Debit cards found in the bank data are not part of a credit-card comparison.
  const heldIds = i.heldIds.filter((id) => {
    const kind = i.catalogue.find((e) => e.id === id)?.kind;
    return kind === undefined || kind === "creditcard";
  });
  const held = new Set(heldIds);
  const statedPackageIds = i.statedPackageIds ?? [];
  const packages = heldPackagesOf({ creditIds: heldIds, anyIds: i.heldIds, statedPackageIds });
  const freePlanSeen = [...i.heldIds, ...statedPackageIds].some((id) =>
    FREE_PLAN_HELD_CARDS.has(id),
  );
  // A card ING (or any issuer) no longer sells is offered to nobody, but it stays here
  // for the user who holds it: dropping it would make his card "not in the catalogue"
  // and blank his verdict. The same holds for a business or corporate card he holds:
  // it is compared (with its real missing data as the reason), but never offered.
  const universe = i.catalogue.filter(
    (e) =>
      e.kind === "creditcard" &&
      (held.has(e.id) || isConsumerCard(e)) &&
      (held.has(e.id) || !closedToNewCustomers(e as AccountFeeEntryLike)),
  );
  const names = new Map(i.catalogue.map((e) => [e.id, e.product]));
  const byId = new Map(i.catalogue.map((e) => [e.id, e]));

  const all =
    state === "ok"
      ? universe.map((e) =>
          optionFor(
            e,
            held.has(e.id),
            annualCents,
            annualForeignCents,
            i.preferences,
            packages,
            freePlanSeen,
            byId,
          ),
        )
      : [];
  const options = all
    .filter((o) => o.comparable)
    .sort((a, b) => b.netCents! - a.netCents! || byName(a, b));
  const notComparable = all.filter((o) => !o.comparable).sort(byName);

  // Every card he holds must be on the comparison, else the best of the others
  // is only a lower bound and a switch against it would be a guess.
  const blockers: BaselineBlocker[] = [];
  for (const id of heldIds) {
    const o = all.find((x) => x.cardId === id);
    if (o === undefined)
      blockers.push({ name: names.get(id) ?? null, reasons: ["not-in-catalogue"] });
    else if (!o.comparable) blockers.push({ name: o.name, reasons: o.reasons });
  }
  if (i.hasOtherCard) blockers.push({ name: null, reasons: ["not-in-catalogue"] });
  const unidentified = i.unidentifiedCards ?? [];
  for (const u of unidentified)
    blockers.push({ name: u.label, reasons: ["not-in-catalogue"], accountKey: u.accountKey });
  /** The engine's decision for one ranking of the options: who the baseline is and what the
   *  verdict says. The scan below runs it again at other values per point. */
  const decide = (
    options: CardOption[],
  ): { baseline: Baseline; verdict: Verdict; heldOptions: CardOption[] } => {
    const heldOptions = options.filter((o) => o.held);
    let baseline: Baseline;
    if (heldIds.length === 0 && !i.hasOtherCard && unidentified.length === 0)
      baseline = { kind: "no-card", netCents: 0 };
    else if (blockers.length > 0 || heldOptions.length === 0)
      baseline = { kind: "unknown", blockers };
    else {
      const top = heldOptions[0]!;
      baseline = { kind: "best-held", cardId: top.cardId, name: top.name, netCents: top.netCents! };
    }

    const partsOf = (best: CardOption, base: CardOption | null): GainParts => {
      const pointsCents = (best.pointsValueCents ?? 0) - (base?.pointsValueCents ?? 0);
      // The basis describes the points the best card earns. When the points part is not a
      // gain (zero, or the held card earns more), there is no points line to explain.
      const valuation =
        pointsCents <= 0 || best.programId === null || best.centsPerPoint === null
          ? null
          : pointValuation(best.programId, i.preferences);
      return {
        pointsCents,
        cashbackCents: (best.cashbackCents ?? 0) - (base?.cashbackCents ?? 0),
        feeCents: (base?.feeCents ?? 0) - (best.feeCents ?? 0),
        fxCents: (base?.fxCostCents ?? 0) - (best.fxCostCents ?? 0),
        pointsBasis: valuation?.basis ?? null,
        centsPerPoint: valuation === null ? null : best.centsPerPoint,
      };
    };

    let verdict: Verdict;
    const best = options[0];
    if (state !== "ok" || best === undefined) verdict = { kind: "no-options" };
    else if (baseline.kind === "unknown") verdict = { kind: "unknown-baseline" };
    else {
      const gainCents = best.netCents! - baseline.netCents;
      const need = Math.max(
        CARD_ADVICE_MIN_GAIN_CENTS,
        Math.round(CARD_ADVICE_MIN_GAIN_SHARE * Math.abs(baseline.netCents)),
      );
      const base = baseline.kind === "best-held" ? heldOptions[0]! : null;
      // The gain over the baseline that holds without points valued at the issuer's reference:
      // the user's own point value and every cost or cashback figure count in full. Only a
      // reference surplus over the held card's reference points is taken off, never added.
      const referencePoints = (o: CardOption) =>
        o.pointsBasis === "reference" ? (o.pointsValueCents ?? 0) : 0;
      const firmGain = (o: CardOption) =>
        o.netCents! -
        baseline.netCents -
        Math.max(0, referencePoints(o) - (base === null ? 0 : referencePoints(base)));
      // The cards that are ahead by the threshold without those points (a card he holds never is:
      // the baseline is his best): the best card by total when it is one of them, else the one
      // with the largest firm gain.
      const ahead = options.filter((o) => firmGain(o) >= need);
      const candidate = ahead.includes(best)
        ? best
        : ahead.sort((a, b) => firmGain(b) - firmGain(a) || byName(a, b))[0];
      if (baseline.kind === "no-card")
        verdict =
          candidate !== undefined
            ? {
                kind: "switch",
                best: candidate,
                gainCents: candidate.netCents! - baseline.netCents,
                parts: partsOf(candidate, null),
              }
            : { kind: "no-card-worth-it" };
      else if (base !== null && base.pointsUnvalued) {
        // His card's points have no value we can name: a gain that counts them as zero
        // proves nothing. Compare the costs alone and say what a point must be worth.
        // An alternative whose own points are unvalued is not a candidate: its points
        // would be missing from the same comparison.
        const rival = options
          .filter((o) => !o.held && !o.pointsUnvalued)
          .map((o) => ({ o, costDiff: o.netCents! - (o.pointsValueCents ?? 0) - base.netCents! }))
          .sort((a, b) => b.costDiff - a.costDiff || byName(a.o, b.o))[0];
        if (rival !== undefined && rival.costDiff >= need && (base.pointsEarned ?? 0) > 0)
          verdict = {
            kind: "points-break-even",
            best: rival.o,
            costDiffCents: rival.costDiff,
            pointsPerYear: base.pointsEarned!,
            breakEvenCentsPerPoint: rival.costDiff / base.pointsEarned!,
          };
        else
          verdict = {
            kind: "keep",
            gainCents: Math.max(0, rival?.costDiff ?? 0),
            pointsNotValued: true,
          };
      } else if (candidate !== undefined)
        verdict = {
          kind: "switch",
          best: candidate,
          gainCents: candidate.netCents! - baseline.netCents,
          parts: partsOf(candidate, heldOptions[0]!),
        };
      else
        verdict =
          !best.held && gainCents >= need
            ? { kind: "keep", gainCents, referenceOnly: true }
            : { kind: "keep", gainCents };
    }
    return { baseline, verdict, heldOptions };
  };
  const { baseline, verdict, heldOptions } = decide(options);
  const pointsScan = scanPointValue(options, decide);

  const interest = interestAdvice(i.cardBalances, names, i.buffer, i.rates);
  const heldUnvalued = heldOptions.filter((o) => o.pointsUnvalued).map((o) => o.cardId);

  const points: PointsAdvice[] = i.rewards
    .map((r) => {
      const valuation = pointValuation(r.id, i.preferences);
      const expiresOn = i.preferences.pointsExpiry[r.id] ?? null;
      return {
        programId: r.id,
        program: r.program,
        points: r.points,
        stale: isStale(r, i.asOf),
        valuation,
        valueCents:
          valuation === null
            ? null
            : {
                lowCents: Math.round(r.points * valuation.lowCentsPerPoint),
                medianCents: Math.round(r.points * valuation.medianCentsPerPoint),
                highCents: Math.round(r.points * valuation.highCentsPerPoint),
              },
        expiresOn,
        expiresSoon:
          expiresOn !== null &&
          isIsoDate(expiresOn) &&
          daysBetween(i.asOf, expiresOn) <= EXPIRY_WARN_DAYS,
      };
    })
    .sort((a, b) => a.programId.localeCompare(b.programId));

  return {
    state,
    basis,
    spend: { ...spend, annualCents, annualForeignCents },
    baseline,
    verdict,
    ...(heldUnvalued.length > 0 ? { heldUnvalued } : {}),
    ...(pointsScan !== undefined ? { pointsScan } : {}),
    options,
    notComparable,
    interest,
    /** True when card debt is carried: the ranking compares fees and points only. */
    ignoresInterest: carriesCardDebt({
      cardRepayment: i.cardRepayment,
      cardBalances: i.cardBalances,
    }),
    points,
  };
}
