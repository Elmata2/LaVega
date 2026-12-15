import { looksLikeLender } from "../advisor/lenders.js";
import { daysBetween, isIsoDate } from "../advisor/months.js";
import { personalView } from "../advisor/scopePersonal.js";
import { cashbackPctOf, type HeldCashback } from "../assumedCashback.js";
import { accountType } from "../balance.js";
import { hash } from "../hash.js";
import { fxCaveat } from "../travel.js";
import {
  holdingCostOfProduct,
  netBenefit,
  type HoldingCost,
  type NetBenefit,
} from "../netBenefit.js";
import { isStale } from "../rewards.js";
import {
  CARD_ADVICE_MIN_MONTHS,
  cardSpendBasis,
  carriesCardDebt,
  computeCardAdvice,
  coveredNumber,
  feeNeedsOtherProduct,
  heldPackagesOf,
  ratePlanOf,
  type BufferInput,
  type CardAdvice,
  type PackageSource,
} from "./cardAdvice.js";
import { STATED_CARD_NOT_CREDIT, STATED_CARD_OTHER, type Tx } from "../model.js";
import type { ForeignSpend, SpendArea } from "../advisor/profile.js";
import { heldForeignState, type HeldForeign } from "./heldForeign.js";
import { deriveCardRoles, type CardRoles } from "./cardRoles.js";
import { fig } from "./internal.js";
import { spendHistory, type SpendHistory, type SpendHistoryInput } from "./spending.js";
import { pointsValueRange, type PointsValueRange } from "./pointsValue.js";
import { PLAN_THRESHOLDS } from "./thresholds.js";
import type {
  CalcStep,
  FigureValue,
  HeldCardInput,
  Missing,
  PlanFact,
  PlanInput,
  SectionResult,
  StatusReason,
} from "./types.js";

/** Every key this section puts in `flat` (the change log labels each one). */
export const CARDS_FLAT_IDS = [
  "cards_held_count",
  "cards_cardable_spend",
  "cards_months",
  "cards_foreign_excluded",
  "cards_in_use_net",
] as const;
export type CardsFlatId = (typeof CARDS_FLAT_IDS)[number];

export const CARDS_CALC_IDS = [
  "cardable-spend",
  "card-earned",
  "card-fee",
  "card-net",
  "break-even",
  "points-value",
] as const;
export type CardsCalcId = (typeof CARDS_CALC_IDS)[number];

/** Spending that cannot be paid by card: housing (rent, mortgage, energy), taxes,
 *  insurance, payments to the user's own savings, accounts and cards, transfers
 *  between people, cash and bank fees. Moved categories (own transfers, savings,
 *  card settlement) are dropped by the caller as well; loan repayments are
 *  recognised by the lender's name. */
export const NOT_CARDABLE_CATEGORIES: ReadonlySet<string> = new Set([
  "Wonen & energie",
  "Belastingen & overheid",
  "Verzekeringen",
  "Sparen & beleggen",
  "Eigen overboeking",
  "Creditcard afbetaald",
  "Overboekingen",
  "Geldopname",
  "Bankkosten",
]);
/** The same idea for categories the user named himself ("Huur", "Hypotheek",
 *  "Belasting", "Lening aflossing"): matched on the start of the name. */
const NOT_CARDABLE_NAME =
  /^(wonen|huur|hypotheek|energie|belasting|verzeker|lening|aflossing|sparen|overboeking|eigen overboeking|geldopname|bankkosten|creditcard afbetaald)/i;
const notCardable = (t: Tx, category: string): boolean =>
  NOT_CARDABLE_CATEGORIES.has(category) ||
  NOT_CARDABLE_NAME.test(category.trim()) ||
  looksLikeLender(`${t.counterparty} ${t.description}`);

/** Expiry within this many days (or already past) must be mentioned. */
const EXPIRY_WARN_DAYS = 90;
/** Beyond this float noise a net counts as larger. */
const EPS = 1e-9;

/** Where a figure sits: a number the user or a source stated (`measured`), our
 *  zero for an ordinary NL card (`assumed`), or nothing (`unknown`, never 0). */
export type CardTier = "measured" | "assumed" | "unknown";

export type CriteriaValue = {
  value: number | null;
  tier: CardTier;
  asOf: string | null;
  sourceUrl: string | null;
};

export type CardCriteriaRow = {
  cardKey: string;
  name: string;
  held: boolean;
  annualFee: {
    cents: number | null;
    known: boolean;
    asOf: string | null;
    sourceUrl: string | null;
  };
  /** Percentage points (1 = 1%), like the catalogue. */
  cashbackPct: CriteriaValue;
  /** Percentage points (2 = 2%), like the catalogue. */
  fxFeePct: CriteriaValue;
  pointsPerEuro: CriteriaValue;
  /** Typed placeholders: the catalogue has no such fields and no verified source (spec 15.4). */
  earnByCategory: "unknown";
  pointsExpiry: string | null;
  transferRatio: "unknown";
  insurance: "unknown";
};

/** Account key prefix of a card the person stated but the bank data lacks. */
export const STATED_CARD_PREFIX = "stated:";
const isStatedCard = (c: HeldCardInput): boolean => c.accountKey.startsWith(STATED_CARD_PREFIX);

/** Share of spend abroad per stated answer; travel moves the answer one step up. */
const FOREIGN_SHARE = { never: 0, sometimes: 0.05, often: 0.15 } as const;
const FOREIGN_STEP_UP = {
  never: "sometimes",
  sometimes: "often",
  often: "often",
} as const;

/** The share of card spend assumed to be in a foreign currency, from the stated
 *  answer alone (null answer: nothing is assumed, as before). */
export function foreignShareOf(
  answer: ForeignSpend | null,
  spendMix: readonly SpendArea[],
): number {
  if (answer === null) return 0;
  return FOREIGN_SHARE[spendMix.includes("travel") ? FOREIGN_STEP_UP[answer] : answer];
}

export type CardInterest = {
  cardKey: string;
  name: string;
  /** From the catalogue; null when the catalogue has none (nothing is invented). */
  interestPct: number | null;
  /** Yearly interest on one month of spend carried as a balance; null when
   *  either the rate or the monthly spend is unknown. */
  yearlyCents: number | null;
};

export type CardNet = {
  cardKey: string;
  name: string;
  programId: string | null;
  /** Spend the comparison runs on: the whole cardable spend, as if on this card. */
  spendCents: number;
  earnedCents: number | null;
  /** The fee over the same horizon; null when the fee is unknown. */
  feeShareCents: number | null;
  cashbackTier: CardTier;
  /** null when the cashback is unknown. */
  net: NetBenefit | null;
  /** From kinds net / no-recommendation only; null otherwise. Never 0 for unknown. */
  netCents: number | null;
  /** Foreign-currency fees on the stated foreign share of the spend, already
   *  included in `net` and `netCents`. Present only when a foreign share is
   *  assumed; null = the card's fx fee is unknown, so nothing was taken off. */
  fxFeeCents?: number | null;
  pointsEarned: number | null;
  pointsValueRange: {
    lowCents: number;
    medianCents: number;
    highCents: number;
  } | null;
  /** The advice ranks this card (`advice.options`) and shows its figure, so the
   *  screen does not print this per-card line a second time. Set by `computeCards`. */
  inAdvice?: boolean;
};

export type CardsFigures = {
  criteria: CardCriteriaRow[];
  /** Yearly fees of the held cards whose fee is known, added up; null when none
   *  is known. Always read with `heldFeeNotCounted`: the total leaves those out. */
  heldFeeYearCents: number | null;
  /** Held cards whose fee is unknown and so are not in the total. */
  heldFeeNotCounted: number;
  nets: CardNet[];
  cardInUseKey: string | null;
  /** Where `cardInUseKey` came from: the user's choice, or the card with the most measured
   *  spend; null when there is none. */
  mainCardSource: "chosen" | "measured" | null;
  cardableSpendCents: number;
  /** Outgoing spend in the same window that cannot be paid by card (rent, tax,
   *  insurance, own transfers, loan repayments, cash): left out of the above. */
  notCardableSpendCents: number;
  /** Full months the cardable spend covers (at most 12); nothing is extrapolated. */
  months: number;
  breakEven: { cardKey: string; annualSpendCents: number | null }[];
  balances: {
    programId: string;
    points: number;
    stale: boolean;
    expiresOn: string | null;
    valueRange: PointsValueRange;
  }[];
  /** Foreign-currency card spend left out (no conversion). */
  excludedForeignCount: number;
  /** Which held card costs least on foreign-currency spend, set against the main card;
   *  null when there is nothing true to say. Beside `advice`, never in it: the daily
   *  message reads the advice. */
  heldForeign: HeldForeign | null;
  /** Who pays and who pays abroad, derived once; "Jouw plan" and Optimalisatie both read it. */
  roles: CardRoles;
  /** Recommendations over the whole catalogue, the stated balances and points. */
  advice: CardAdvice;
  /** Only when the person said they do not always pay the card off. Cards are
   *  listed lowest interest first, unknown last; `nets` follow the same order. */
  interest?: { monthlySpendCents: number | null; cards: CardInterest[] };
  sharedCases: true;
};

const tierOf = (k: HeldCashback): CardTier =>
  k.tier === "gemeten" ? "measured" : k.tier === "aangenomen" ? "assumed" : "unknown";

const FULL_YEAR_MONTHS = 12;

/** A cashback figure the maths may use: finite and not negative (a negative
 *  one is a data error, so it is unknown, never a loss or a zero). */
function validPct(k: HeldCashback): number | null {
  const pct = cashbackPctOf(k);
  return pct !== null && Number.isFinite(pct) && pct >= 0 ? pct : null;
}

/** Under a full year the fee is charged for the covered months only, at the
 *  yearly rate, whatever period the fee is billed in: round(perYear * months
 *  / 12). Spend is never extrapolated, so the cost is not either. A full year
 *  keeps the catalogue amount untouched. */
function proratedCost(cost: HoldingCost, months: number): HoldingCost {
  if (cost.kind !== "known" || months >= FULL_YEAR_MONTHS) return cost;
  const cents = Math.round((cost.amount.perYearCents * Math.max(months, 0)) / FULL_YEAR_MONTHS);
  return {
    ...cost,
    amount: {
      cents,
      period: "maand",
      perYearCents: cents,
      perYearDerived: true,
    },
  };
}

/** The cost of a card the person HOLDS. `holdingCostOfProduct` refuses a fee
 *  whose conditions say it sits on top of another product ("bovenop de ..."):
 *  that gate stops a card they would have to OPEN from looking cheaper than it
 *  is. A held card's fee is a cost they pay, and the comparison and the stated
 *  block already read it that way, so every candidate here reads it ungated.
 *  Except a fee the comparison itself changes: a minimum-spend fee, or a fee
 *  that adds a plan price (`FEE_CONDITIONS`). The base fee is then not what the
 *  card costs, so it stays unknown here, never a lower figure. */
const NO_PACKAGES: ReadonlyMap<string, PackageSource> = new Map();

const heldCostOf = (
  c: Pick<HeldCardInput, "fee" | "catalogueId" | "accountKey">,
  packages: ReadonlyMap<string, PackageSource> = NO_PACKAGES,
): HoldingCost => {
  // A stated card has no account, so its catalogue id is the end of its key.
  const id =
    c.catalogueId ??
    (c.accountKey.startsWith(STATED_CARD_PREFIX)
      ? c.accountKey.slice(STATED_CARD_PREFIX.length)
      : undefined);
  if (id !== undefined && feeNeedsOtherProduct(id, packages))
    return { kind: "unknown", reason: "needs-another-product" };
  return holdingCostOfProduct(c.fee ? { ...c.fee, pricedOnItsOwn: true } : c.fee);
};

/** Net value of putting `spendCents` (spend over `horizonMonths`) on this card:
 *  cashback earned minus the fee over the same horizon. Pure; shared with the
 *  extension through cardCases.json. */
export function netForCard(
  card: HeldCardInput,
  spendCents: number,
  horizonMonths: number,
  packages: ReadonlyMap<string, PackageSource> = NO_PACKAGES,
): CardNet {
  const pct = validPct(card.cashback); // percentage points
  const earnedCents = pct === null ? null : Math.round((spendCents * pct) / 100);
  const cost = proratedCost(heldCostOf(card, packages), horizonMonths);
  const net =
    earnedCents === null
      ? null
      : netBenefit({
          benefit: { kind: "one-off", cents: earnedCents },
          cost,
          // prorated cost is already the whole window's fee: one period
          horizonMonths: horizonMonths < FULL_YEAR_MONTHS ? 1 : horizonMonths,
        });
  const netCents = net !== null && net.kind !== "gross-cost-unknown" ? net.netCents : null;
  const feeShareCents = net !== null && net.kind !== "gross-cost-unknown" ? net.costCents : null;
  const pointsEarned =
    card.pointsPerEuro === null || card.provenance?.pointsPerEuro === undefined
      ? null
      : Math.round((spendCents / 100) * card.pointsPerEuro);
  return {
    cardKey: card.accountKey,
    name: card.label,
    programId: card.programId,
    spendCents,
    earnedCents,
    feeShareCents,
    cashbackTier: pct === null ? "unknown" : tierOf(card.cashback),
    net,
    netCents,
    pointsEarned,
    pointsValueRange: null,
  };
}

/** Ids carry no raw key: hash unless already a safe slug (ruling P5). */
const idPart = (s: string): string => (/^[a-z0-9_-]+$/.test(s) ? s : hash(s));

const criteriaValue = (
  value: number | null,
  tier: CardTier,
  asOf: string | null = null,
  sourceUrl: string | null = null,
): CriteriaValue => ({ value, tier, asOf, sourceUrl });

/** A number whose source we cannot name is not shown. */
const provenanced = (
  value: number | null,
  p: { asOf: string; sourceUrl: string | null } | undefined,
): CriteriaValue =>
  value === null || p === undefined
    ? criteriaValue(null, "unknown")
    : criteriaValue(value, "measured", p.asOf, p.sourceUrl);

const byName =
  <T extends { name: string }>(key: (x: T) => string) =>
  (a: T, b: T): number =>
    a.name.localeCompare(b.name) || key(a).localeCompare(key(b));

/** The spend history a card can pay on, over the cards window: what the plan
 *  prices cards against. */
function cardableHistory(
  i: Omit<SpendHistoryInput, "skip" | "windowMonths" | "includeCurrentMonth">,
): SpendHistory {
  return spendHistory({
    ...i,
    windowMonths: PLAN_THRESHOLDS.cards.horizonMonths,
    skip: notCardable,
  });
}

export function computeCards(
  i: PlanInput,
  buffer: BufferInput = null,
): SectionResult<CardsFigures> {
  const view = personalView(i.accounts, i.txs, i.entityProfiles);
  const personalKeys = new Set(view.accounts.map((a) => a.key));
  const seen = new Set<string>();
  const byLabel = (a: HeldCardInput, b: HeldCardInput): number =>
    a.label.localeCompare(b.label) || a.accountKey.localeCompare(b.accountKey);
  const dedupe = (cards: HeldCardInput[], ok: (c: HeldCardInput) => boolean): HeldCardInput[] =>
    cards
      .filter((c) => {
        if (!ok(c) || seen.has(c.accountKey)) return false;
        seen.add(c.accountKey);
        return true;
      })
      .sort(byLabel);
  // An account the user said is not a credit card is no card at all, whatever its
  // name matched.
  const notCredit = new Set(
    view.accounts.filter((a) => a.statedCardId === STATED_CARD_NOT_CREDIT).map((a) => a.key),
  );
  const held = dedupe(
    i.heldCards,
    (c) => !isStatedCard(c) && personalKeys.has(c.accountKey) && !notCredit.has(c.accountKey),
  );
  const stated = dedupe(i.heldCards, isStatedCard);
  const candidates = [...held, ...stated].sort(byLabel);
  // The packages and plans the user is believed to hold. Here it only decides whether a
  // bunq card's fee is known (a plan is held); the advice below reads the same inputs.
  const packages = heldPackagesOf({
    creditIds: [],
    anyIds: [
      ...i.profile.statedCardIds,
      ...candidates.flatMap((c) => (c.catalogueId ? [c.catalogueId] : [])),
    ],
    statedPackageIds: i.profile.statedPackageIds,
  });

  const history = (keys?: ReadonlySet<string>, lateAccounts = false) =>
    cardableHistory({
      lateAccounts,
      txs: i.txs,
      accounts: i.accounts,
      entityProfiles: i.entityProfiles,
      rules: i.rules,
      own: i.own,
      asOf: i.asOf,
      mode: i.mode,
      fxHistory: i.fxHistory,
      movedCategories: i.movedCategories,
      accountKeys: keys,
    });
  const totalOf = (h: ReturnType<typeof history>, only?: ReadonlySet<string>): number => {
    let n = 0;
    for (const per of h.byCategory.values())
      for (const [m, c] of per) if (only === undefined || only.has(m)) n += c;
    return n;
  };

  const all = history(new Set(held.map((c) => c.accountKey)));
  const cardableSpendCents = held.length === 0 ? 0 : totalOf(all);
  const notCardableSpendCents = held.length === 0 ? 0 : all.skippedCents;
  const months = held.length === 0 ? 0 : all.months.length;
  const excludedForeignCount = held.length === 0 ? 0 : all.excludedForeignCount;
  const horizon = Math.max(1, Math.min(months, PLAN_THRESHOLDS.cards.horizonMonths));

  // Card in use: largest actual spend on its own account; ties go to the lower key.
  const own = new Map(
    held.map((c) => [c.accountKey, totalOf(history(new Set([c.accountKey])), new Set(all.months))]),
  );
  let measuredKey: string | null = null;
  for (const c of [...held].sort((a, b) => a.accountKey.localeCompare(b.accountKey))) {
    const s = own.get(c.accountKey) ?? 0;
    if (s > 0 && (measuredKey === null || s > (own.get(measuredKey) ?? 0)))
      measuredKey = c.accountKey;
  }
  // The card the user named wins over the measured one, if it is still one of his cards.
  const chosenKey =
    i.profile.mainCardKey !== null && candidates.some((c) => c.accountKey === i.profile.mainCardKey)
      ? i.profile.mainCardKey
      : null;
  const cardInUseKey = chosenKey ?? measuredKey;
  const mainCardSource: CardsFigures["mainCardSource"] =
    chosenKey !== null ? "chosen" : measuredKey !== null ? "measured" : null;

  // Without cardable spend history the comparison runs on a year of the stated
  // monthly spend: the midpoint of the range minus the stated housing (floor 0).
  // Tax and the like are not taken out of a stated total.
  const statedRange = i.profile.spendStatedRange;
  const statedMonthlyCents =
    statedRange === null
      ? null
      : Math.max(
          0,
          Math.round((statedRange.lowCents + statedRange.highCents) / 2) -
            (i.profile.housingMonthlyCents ?? 0),
        );
  const statedBasis = stated.length > 0 && cardableSpendCents === 0 && statedMonthlyCents !== null;
  const spendBasisCents = statedBasis ? statedMonthlyCents * FULL_YEAR_MONTHS : cardableSpendCents;
  const basisHorizon = statedBasis ? FULL_YEAR_MONTHS : horizon;
  const anySpend = spendBasisCents > 0;

  // Bank cardable spend already leaves out foreign-currency lines, so the
  // stated share only applies to a stated spend.
  const foreignShare = statedBasis ? foreignShareOf(i.profile.foreignSpend, i.profile.spendMix) : 0;
  const cashbackGoal = i.profile.pointsGoal === "cashback";
  const examples = i.preferences.redemptionExamples;
  const nets: CardNet[] = candidates.map((c) => {
    const n0 = netForCard(c, spendBasisCents, basisHorizon, packages);
    const range = c.programId === null ? null : pointsValueRange(examples, c.programId);
    let n: CardNet =
      n0.pointsEarned === null
        ? n0
        : cashbackGoal
          ? {
              ...n0,
              pointsValueRange: { lowCents: 0, medianCents: 0, highCents: 0 },
            }
          : range === null
            ? n0
            : {
                ...n0,
                pointsValueRange: {
                  lowCents: Math.round(n0.pointsEarned * range.lowCentsPerPoint),
                  medianCents: Math.round(n0.pointsEarned * range.medianCentsPerPoint),
                  highCents: Math.round(n0.pointsEarned * range.highCentsPerPoint),
                },
              };
    if (foreignShare > 0) {
      const fx =
        c.fxFeePct === null || !Number.isFinite(c.fxFeePct) || c.fxFeePct < 0
          ? null
          : Math.round((spendBasisCents * foreignShare * c.fxFeePct) / 100);
      n = { ...n, fxFeeCents: fx };
      // One value: net and netCents both carry the fx fee.
      if (fx !== null && n.net !== null && n.net.kind !== "gross-cost-unknown") {
        const netCents = n.net.netCents - fx;
        n = {
          ...n,
          netCents,
          net: {
            ...n.net,
            kind: netCents > 0 ? "net" : "no-recommendation",
            netCents,
            costCents: n.net.costCents + fx,
          },
        };
      }
    }
    return n;
  });
  nets.sort(byName<CardNet>((n) => n.cardKey));

  // Someone who does not always pay in full: interest outweighs cashback, so
  // the cards are ranked by interest, and one month of spend carried for a year
  // is priced at each card's catalogue rate.
  const revolver = carriesCardDebt(i.profile);
  const interestMonthlyCents = statedBasis
    ? statedMonthlyCents
    : months > 0
      ? Math.round(cardableSpendCents / months)
      : null;
  const validInterest = (c: HeldCardInput): number | null =>
    c.interestPct != null && Number.isFinite(c.interestPct) && c.interestPct >= 0
      ? c.interestPct
      : null;
  const interestCards: CardInterest[] = revolver
    ? candidates
        .map((c) => {
          const pct = validInterest(c);
          return {
            cardKey: c.accountKey,
            name: c.label,
            interestPct: pct,
            yearlyCents:
              pct === null || interestMonthlyCents === null
                ? null
                : Math.round((interestMonthlyCents * pct) / 100),
          };
        })
        .sort(
          (a, b) =>
            (a.interestPct ?? Infinity) - (b.interestPct ?? Infinity) ||
            byName<CardInterest>((x) => x.cardKey)(a, b),
        )
    : [];
  if (revolver) {
    const rank = new Map(interestCards.map((c, idx) => [c.cardKey, idx]));
    nets.sort((a, b) => rank.get(a.cardKey)! - rank.get(b.cardKey)!);
  }

  const yearlyFee = (c: HeldCardInput): number | null => {
    const cost = heldCostOf(c, packages);
    return cost.kind === "known" ? cost.amount.perYearCents : null;
  };
  const breakEven = candidates
    .map((c) => {
      const pct = validPct(c.cashback);
      const cost = heldCostOf(c, packages);
      const annual =
        pct === null || pct <= 0 || cost.kind !== "known"
          ? null
          : Math.round((cost.amount.perYearCents * 100) / pct);
      return { cardKey: c.accountKey, annualSpendCents: annual };
    })
    .sort((a, b) => a.cardKey.localeCompare(b.cardKey));

  // Criteria: the cards the user holds, in a neutral sort. Cards the user does
  // not hold are not listed (no catalogue of other products next to their numbers).
  const feeCriteria = (c: HeldCardInput): CardCriteriaRow["annualFee"] => {
    const cost = heldCostOf(c, packages);
    return cost.kind === "known"
      ? {
          cents: cost.amount.perYearCents,
          known: true,
          asOf: cost.asOf,
          sourceUrl: cost.sourceUrl,
        }
      : { cents: null, known: false, asOf: null, sourceUrl: null };
  };
  const criteria: CardCriteriaRow[] = candidates.map((c) => {
    const cb = c.cashback;
    return {
      cardKey: c.accountKey,
      name: c.label,
      held: true,
      annualFee: feeCriteria(c),
      cashbackPct:
        validPct(cb) === null
          ? criteriaValue(null, "unknown")
          : cb.tier === "gemeten"
            ? criteriaValue(cb.pct, "measured", cb.updatedAt)
            : cb.tier === "aangenomen"
              ? criteriaValue(0, "assumed")
              : criteriaValue(null, "unknown"),
      fxFeePct: provenanced(c.fxFeePct, c.provenance?.fxFeePct),
      pointsPerEuro: provenanced(c.pointsPerEuro, c.provenance?.pointsPerEuro),
      earnByCategory: "unknown",
      pointsExpiry: c.programId === null ? null : (i.preferences.pointsExpiry[c.programId] ?? null),
      transferRatio: "unknown",
      insurance: "unknown",
    };
  });
  criteria.sort(byName<CardCriteriaRow>((c) => c.cardKey));

  const balances = i.rewards
    .map((b) => ({
      programId: b.id,
      points: b.points,
      stale: isStale(b, i.asOf),
      expiresOn: i.preferences.pointsExpiry[b.id] ?? null,
      valueRange: pointsValueRange(examples, b.id),
    }))
    .sort((a, b) => a.programId.localeCompare(b.programId));

  // Advice looks at everything a card could pay on every personal account, not
  // only at the cards the user holds: the user may have stated a card that no
  // bank data shows.
  const adviceSpend = history(undefined, true);
  const creditKeys = new Set(
    view.accounts.filter((a) => accountType(a) === "Creditcard").map((a) => a.key),
  );
  const isNonCreditRow = (id: string) => {
    const kind = i.catalogue.find((e) => e.id === id)?.kind;
    return kind !== undefined && kind !== "creditcard";
  };
  // The card the user (or a file import) named for the account. A named debit card is that
  // debit card, not an unknown credit card, so it is not asked about.
  const statedByKey = new Map(view.accounts.map((a) => [a.key, a.statedCardId]));
  // Two accounts of one brand share the held-card label (the bank); the question
  // adds what tells them apart: the account's own name or its last digits.
  const nameByKey = new Map(view.accounts.map((a) => [a.key, (a.name ?? "").trim()]));
  const askLabel = (c: HeldCardInput): string => {
    const name = nameByKey.get(c.accountKey) ?? "";
    const lower = (s: string) => s.toLowerCase();
    if (name === "" || lower(name) === lower(c.label)) return c.label;
    if (lower(name).includes(lower(c.label))) return name;
    return lower(c.label).includes(lower(name)) ? c.label : `${c.label} ${name}`;
  };
  const wizardIds = i.profile.statedCardIds.filter((id) => id !== STATED_CARD_OTHER);
  // The wizard's "other card" is one card beyond the cards it named. It is resolved
  // only when the connected accounts hold more identified credit cards than the
  // wizard named: then one of them must be the card that was missing. Fewer, and
  // the unlisted card is still unaccounted for. Debit cards never count.
  const identifiedCredit = new Set(
    held.flatMap((c) =>
      c.catalogueId && i.catalogue.some((e) => e.id === c.catalogueId && e.kind === "creditcard")
        ? [c.catalogueId]
        : [],
    ),
  );
  const identifiedOnAccount = identifiedCredit.size > wizardIds.length;
  const hasOtherCard =
    (i.profile.statedCardIds.includes(STATED_CARD_OTHER) && !identifiedOnAccount) ||
    [...statedByKey.values()].includes(STATED_CARD_OTHER);
  const advice = computeCardAdvice({
    spend: {
      windowCents: totalOf(adviceSpend),
      months: adviceSpend.months.length,
      leftOutCount: adviceSpend.leftOut.length,
      foreignCents: adviceSpend.foreignCents,
      excludedForeignCount: adviceSpend.excludedForeignCount,
    },
    catalogue: i.catalogue,
    heldIds: [
      ...new Set([...wizardIds, ...held.flatMap((c) => (c.catalogueId ? [c.catalogueId] : []))]),
    ],
    statedPackageIds: i.profile.statedPackageIds,
    hasOtherCard,
    // A connected credit card with no catalogue row: asked about, never ignored.
    // A debit card or current account without a match is not a credit card. A credit
    // account whose catalogue row is not a credit card (betaalpas, prepaid ...) is a
    // wrong match: the engine drops that id, so the card is asked about instead.
    unidentifiedCards: held
      .filter(
        (c) =>
          creditKeys.has(c.accountKey) &&
          statedByKey.get(c.accountKey) !== STATED_CARD_OTHER &&
          (!c.catalogueId ||
            (isNonCreditRow(c.catalogueId) && statedByKey.get(c.accountKey) !== c.catalogueId)),
      )
      .map((c) => ({ accountKey: c.accountKey, label: askLabel(c) })),
    cardBalances: i.profile.cardBalances,
    cardRepayment: i.profile.cardRepayment,
    rewards: i.rewards,
    preferences: i.preferences,
    rates: i.rates,
    buffer,
    statedSpend:
      statedMonthlyCents === null
        ? null
        : {
            annualCents: statedMonthlyCents * FULL_YEAR_MONTHS,
            foreignShare: foreignShareOf(i.profile.foreignSpend, i.profile.spendMix),
          },
    asOf: i.asOf,
  });

  const advised = new Set(advice.options.map((o) => o.cardId));
  const catalogueOf = new Map(candidates.map((c) => [c.accountKey, c.catalogueId ?? null]));
  const knownFees = criteria.flatMap((c) =>
    c.annualFee.cents === null ? [] : [c.annualFee.cents],
  );
  // Foreign spend is a measure only on a long enough history, with no foreign line left
  // out, in the advice's own words ("measured"). Each card's share is read on its own
  // account over the same months; where the months differ it is not read at all.
  const foreignMeasured =
    cardSpendBasis(advice).kind === "measured" &&
    months >= CARD_ADVICE_MIN_MONTHS &&
    excludedForeignCount === 0 &&
    advice.spend.excludedForeignCount === 0;
  const sameMonths = (h: { months: readonly string[] }) =>
    h.months.length === all.months.length && h.months.every((m, n) => m === all.months[n]);
  // No main card from every held card's history (one was linked too recently): name it
  // among the held cards with enough measured months, and say so. Rates only then.
  let lateMainKey: string | null = null;
  if (cardInUseKey === null && held.length > 0) {
    const lateAll = history(new Set(held.map((c) => c.accountKey)), true);
    // Nothing left out means no newer card is being passed over: nothing to say.
    if (lateAll.months.length >= CARD_ADVICE_MIN_MONTHS && lateAll.leftOut.length > 0) {
      const out = new Set(lateAll.leftOut);
      const lateMonths = new Set(lateAll.months);
      let bestKey: string | null = null;
      let best = 0;
      for (const c of [...held].sort((a, b) => a.accountKey.localeCompare(b.accountKey))) {
        if (out.has(c.accountKey)) continue;
        const s = totalOf(history(new Set([c.accountKey])), lateMonths);
        if (s > best) {
          best = s;
          bestKey = c.accountKey;
        }
      }
      lateMainKey = bestKey;
    }
  }
  const foreignState = heldForeignState({
    cards: criteria.map((row) => {
      const c = candidates.find((h) => h.accountKey === row.cardKey)!;
      const id = c.catalogueId ?? null;
      const own = isStatedCard(c) || !foreignMeasured ? null : history(new Set([c.accountKey]));
      return {
        cardKey: row.cardKey,
        // The catalogue's product name, as the pay role names the card; the account label
        // ("ING") is only the fallback.
        name: (id === null ? undefined : i.catalogue.find((e) => e.id === id)?.product) ?? row.name,
        pct: row.fxFeePct.value,
        // A card whose rate needs a plan is conditional exactly when the engine does not
        // see the plan held; any other card by the catalogue text's own limit or cap.
        conditional:
          id !== null && ratePlanOf(id) !== null
            ? feeNeedsOtherProduct(id, packages)
            : c.fxCaveat === true,
        disputed: c.fxFactDiffers === true,
        unnamed: c.unnamed === true,
        ...(c.fxFactPct === undefined ? {} : { factPct: c.fxFactPct }),
        foreignCents: isStatedCard(c)
          ? 0
          : own === null
            ? null
            : own.foreignCents === 0 || sameMonths(own)
              ? own.foreignCents
              : null,
      };
    }),
    mainKey: cardInUseKey ?? lateMainKey,
    // A saving needs measured spend on every card; a main card the user named is not measured.
    measured: foreignMeasured && chosenKey === null ? { months } : null,
    ...(cardInUseKey === null && lateMainKey !== null ? { amongMeasured: true } : {}),
  });
  const heldForeign = foreignState.kind === "advice" ? foreignState.value : null;

  const switchTargetFxConditional = (): boolean => {
    if (advice.state !== "ok" || advice.verdict.kind !== "switch") return false;
    const id = advice.verdict.best.cardId;
    if (ratePlanOf(id) !== null) return feeNeedsOtherProduct(id, packages);
    const entry = i.catalogue.find((e) => e.id === id);
    const fx = entry === undefined ? null : coveredNumber(entry, "fxFeePct");
    return fx !== null && fxCaveat(fx.conditions) !== null;
  };

  const figures: CardsFigures = {
    criteria,
    heldFeeYearCents: knownFees.length === 0 ? null : knownFees.reduce((a, b) => a + b, 0),
    heldFeeNotCounted: criteria.length - knownFees.length,
    nets: nets.map((n) => {
      const id = catalogueOf.get(n.cardKey) ?? null;
      return { ...n, inAdvice: id !== null && advised.has(id) };
    }),
    cardInUseKey,
    mainCardSource,
    cardableSpendCents,
    notCardableSpendCents,
    months,
    breakEven,
    balances,
    excludedForeignCount,
    heldForeign,
    advice,
    roles: deriveCardRoles({
      advice,
      foreign: foreignState,
      cardInUseId: cardInUseKey === null ? null : (catalogueOf.get(cardInUseKey) ?? null),
      switchTargetFxConditional: switchTargetFxConditional(),
    }),
    ...(revolver
      ? {
          interest: {
            monthlySpendCents: interestMonthlyCents,
            cards: interestCards,
          },
        }
      : {}),
    sharedCases: true,
  };

  // The status compares against measured spend, so a chosen card only counts once there is some.
  const inUse =
    nets.find((n) => n.cardKey === (cardableSpendCents > 0 ? cardInUseKey : measuredKey)) ?? null;
  const missing: Missing[] = [];
  let status: SectionResult<CardsFigures>["status"];
  let statusReason: StatusReason;
  // Stated cards alone, ranked on the stated spend: there is a comparison to
  // show, so this is not "no card data". No card is in use, so nothing is
  // compared to it.
  const statedRanked = held.length === 0 && statedBasis && nets.some((n) => n.netCents !== null);
  if (statedRanked) {
    status = "on-track";
    statusReason = { key: "no-better-card" };
  } else if (held.length === 0) {
    status = "not-enough-data";
    statusReason = { key: "no-card-data" };
    missing.push({ kind: "cards", action: "import" });
  } else if (cardableSpendCents === 0 || inUse === null) {
    status = "not-enough-data";
    statusReason = { key: "no-cardable-spend" };
    missing.push({ kind: "cardable-spend", action: "connect-bank" });
  } else if (inUse.netCents === null) {
    status = "not-enough-data";
    statusReason = { key: "in-use-card-unknown" };
    missing.push({ kind: "cards", action: "enter-figure", ref: inUse.cardKey });
  } else {
    const base = inUse.netCents;
    const better = nets.filter(
      (n) =>
        n.cardKey !== inUse.cardKey &&
        n.netCents !== null &&
        n.netCents - base - PLAN_THRESHOLDS.cards.betterCardMargin * Math.abs(base) > EPS,
    );
    // Another held card netting more is a fact to show, not a reason for
    // concern: the status stays on-track either way.
    status = "on-track";
    statusReason = {
      key: better.length > 0 ? "other-card-nets-more" : "no-better-card",
    };
  }

  // The advice rests on all of the user's spending, so a user whose card
  // accounts alone cannot be judged still has a section with a verdict. One
  // story: the status follows the advice, and no "import a card" request stays.
  if (status === "not-enough-data" && advice.state === "ok" && advice.options.length > 0) {
    status = "on-track";
    statusReason = { key: "card-advice" };
    missing.length = 0;
  }

  // The body says the current cards cannot be compared, so the status cannot say
  // "on track". Whichever path above produced it, the section needs a look.
  if (status === "on-track" && advice.verdict.kind === "unknown-baseline") {
    status = "attention";
    statusReason = { key: "card-baseline-unknown" };
  }
  // A held card whose points nobody can value, next to a cheaper named alternative: the
  // answer depends on what the points are worth, which is not "on track".
  if (status === "on-track" && advice.verdict.kind === "points-break-even") {
    status = "attention";
    statusReason = { key: "card-points-depend" };
  }

  const calc: CalcStep[] = [];
  if (held.length > 0)
    calc.push({
      id: "cardable-spend",
      inputs: {
        months: fig("count", months),
        foreign_excluded: fig("count", excludedForeignCount),
        not_cardable: fig("cents", notCardableSpendCents),
      },
      output: fig("cents", cardableSpendCents),
    });
  if (anySpend)
    for (const n of nets) {
      const c = candidates.find((h) => h.accountKey === n.cardKey)!;
      calc.push({
        id: "card-earned",
        inputs: {
          spend: fig("cents", n.spendCents),
          cashback_pct: fig("pct", validPct(c.cashback)),
        },
        output: fig("cents", n.earnedCents),
      });
      calc.push({
        id: "card-fee",
        inputs: {
          months: fig("months", basisHorizon),
          fee_year: fig("cents", yearlyFee(c)),
          prorated: fig("count", basisHorizon < FULL_YEAR_MONTHS ? 1 : 0),
        },
        output: fig("cents", n.feeShareCents),
      });
      calc.push({
        id: "card-net",
        inputs: {
          earned: fig("cents", n.earnedCents),
          fee: fig("cents", n.feeShareCents),
        },
        output: fig("cents", n.netCents),
      });
      if (n.pointsValueRange !== null && n.pointsEarned !== null)
        calc.push({
          id: "points-value",
          inputs: { points: fig("count", n.pointsEarned) },
          output: fig("cents", n.pointsValueRange.medianCents),
        });
    }
  for (const b of breakEven) {
    if (b.annualSpendCents === null) continue;
    const c = candidates.find((h) => h.accountKey === b.cardKey)!;
    const cost = heldCostOf(c, packages);
    calc.push({
      id: "break-even",
      inputs: {
        fee_year: fig("cents", cost.kind === "known" ? cost.amount.perYearCents : null),
        cashback_pct: fig("pct", validPct(c.cashback)),
      },
      output: fig("cents", b.annualSpendCents),
    });
  }

  const flat: Record<CardsFlatId, FigureValue> = {
    cards_held_count: fig("count", held.length),
    cards_cardable_spend: fig("cents", cardableSpendCents),
    cards_months: fig("count", months),
    cards_foreign_excluded: fig("count", excludedForeignCount),
    cards_in_use_net: fig("cents", inUse?.netCents ?? null),
  };

  const facts: PlanFact[] = [];
  const used = new Set<string>();
  const fact = (
    id: string,
    f: Omit<PlanFact, "factId" | "section" | "polarity" | "mustMention"> &
      Partial<Pick<PlanFact, "polarity" | "mustMention">>,
  ): void => {
    let factId = id;
    for (let n = 2; used.has(factId); n++) factId = `${id}-${n}`;
    used.add(factId);
    facts.push({
      section: "cards",
      polarity: "neutral",
      mustMention: false,
      ...f,
      factId,
    });
  };
  if (anySpend) {
    for (const n of nets) {
      const h = hash(n.cardKey);
      if (n.netCents !== null)
        fact(`card_net:${h}`, {
          exact: n.netCents,
          unit: "cents",
          polarity: n.netCents < 0 ? "negative" : "neutral",
        });
    }
    for (const n of [...nets].sort((a, b) => a.cardKey.localeCompare(b.cardKey))) {
      if (n.programId !== null && n.pointsEarned !== null)
        fact(`card_points_year:${idPart(n.programId)}`, {
          exact: n.pointsEarned,
          unit: "count",
          ...(n.pointsValueRange === null
            ? {}
            : {
                range: {
                  low: n.pointsValueRange.lowCents,
                  expected: n.pointsValueRange.medianCents,
                  high: n.pointsValueRange.highCents,
                  assumption: "own-redemption-examples",
                },
              }),
        });
    }
    for (const b of breakEven)
      if (b.annualSpendCents !== null)
        fact(`card_break_even:${hash(b.cardKey)}`, {
          exact: b.annualSpendCents,
          unit: "cents",
        });
  }
  for (const b of balances) {
    if (b.expiresOn === null || !isIsoDate(b.expiresOn)) continue;
    const soon = daysBetween(i.asOf, b.expiresOn) <= EXPIRY_WARN_DAYS;
    fact(`points_expiry:${idPart(b.programId)}`, {
      exact: b.expiresOn,
      unit: "date",
      polarity: soon ? "negative" : "neutral",
      mustMention: soon,
    });
  }

  return {
    section: "cards",
    figures,
    flat,
    headline: inUse?.netCents == null ? null : fig("cents", inUse.netCents),
    status,
    statusReason,
    missing,
    calc,
    facts,
  };
}

export { pointsValueRange, type PointsValueRange } from "./pointsValue.js";
