import {
  accountTypeKind,
  cardSpendBasis,
  isRecommendation,
  MR_NL_TRANSFER,
  pointsProgrammeOf,
  transferAll,
  type Account,
  type CardAdvice,
  type CardRoles,
  type CardSpendBasis,
  type FeeIncluded,
  type NetBenefit,
  type TransferResult,
} from "@lavega/core";
import type { BankPick } from "./bankPick.js";
import { feeIncludedOfCard } from "../../plan/heldCards.js";
import type { CardNetwork } from "../ui/CardArt.js";
import type { OptimalisatieCopy } from "../../copy/optimise.js";
import {
  cashbackFact,
  feeFact,
  fxFact,
  tilesFromAdvice,
  type TileFact,
  type TileFlag,
  type TileFormat,
} from "./cardTileModel.js";

/* The model behind "Jouw beste opstelling" on Optimalisatie. Pure. It takes
 * figures the engines already computed (card advice, interest analysis, account
 * costs, cashback ranking) and decides only what to SHOW: one sentence and one
 * column per product. The only arithmetic is `percentOf` (a rate on a base the
 * engines measured) and adding the engines' own per-product figures. A fact that
 * is not known stays `null` and becomes a flag, never a zero. */

type Copy = OptimalisatieCopy;

/** A catalogue conditions text as fold lines; none when empty. */
const asList = (text: string | null): string[] => (text ? [text] : []);

export type NetCell =
  | { kind: "exact" | "atLeast" | "atMost"; cents: number; text: string; flag?: TileFlag }
  | { kind: "unknown"; flag: TileFlag };

export type SetupColumn = {
  id: string;
  name: string;
  sub?: string;
  tone: "held" | "recommended" | "placeholder";
  tag: string;
  /** Data for the decorative card art; absent for products that are no card. */
  art?: { bank?: string; product?: string; network?: CardNetwork };
  accountKey?: string;
  fee: TileFact;
  fx: TileFact;
  cashback: TileFact;
  rate: TileFact;
  net: NetCell;
  marker?: string;
  /** The catalogue's own conditions text (Dutch), shown behind a fold. */
  conditions?: string[];
  /** App copy saying where the conditions come from; in the fold, in the UI language. */
  sourceNote?: string;
  /** Set for own accounts: the key the rate correction is saved under. */
  rateKey?: string;
  /** The user's own rate (source "manual"): the correction field starts from it. */
  rateManualPct?: number;
  /** The account a typed yearly fee is saved under; absent where no account stands behind the column. */
  feeKey?: string;
  /** The fee the user typed, shown in the fee cell when no source states one. */
  feeUserCents?: number;
  /** The bank's own statement that the card is part of the account's package price. The
   *  fee cell then says so; no fee, no flag, no editor. */
  feeIncluded?: FeeIncluded;
  /** A payment-account column whose card the bank includes in the package: the column keeps
   *  its package cost (or its unknown-package flag); this only adds the note and the source. */
  cardIncluded?: FeeIncluded;
  /** Set with the unknown-package flag: the bank's packages to pick from. */
  packagePick?: PackagePick;
  issues: TileFlag[];
};

/** WHICH ACCOUNTS ARE IN THE COMPARISON. Home's Kaarten block shows every
 *  account; this comparison shows every one that pays or earns: a credit card, a
 *  payment account and a savings account, whatever its balance (a card's is
 *  usually negative, a payment account may sit at zero). What is left out has no
 *  card, payment or interest role to compare: investment/broker accounts, loans,
 *  property, vehicles and other assets or debts. Decided on the account's kind
 *  (`accountTypeKind`), never on a balance or on whether spend was measured. */
export type ComparisonRole = "credit" | "current" | "savings";

export function comparisonRole(a: Account): ComparisonRole | null {
  const kind = accountTypeKind(a);
  return kind === "credit" || kind === "current" || kind === "savings" ? kind : null;
}

/** A connected credit card the plan's advice speaks for: matched to its tile by
 *  catalogue id, else it gets a column of its own. */
export type CardAccountRef = {
  key: string;
  name: string;
  cardId: string | null;
  /** Ask "which card is this": only when nothing says what the account is. An
   *  account the user called "not a credit card" or "another card" is not asked. */
  identify: boolean;
  /** The yearly fee the user typed for this account. */
  annualFeeCents?: number;
};

/** One connected account of the user, with what the engines hold about it. */
/** The packages of one bank the person can pick from, each with its price in the label. */
export type PackagePick = {
  bank: string;
  options: { id: string; label: string }[];
  /** The package the fee comes from, when the person stated it. */
  selectedId?: string;
};

export type OwnProduct = {
  key: string;
  role: ComparisonRole;
  name: string;
  /** A credit card the plan's advice already covers is left out by the caller. */
  balanceCents: number | null;
  spendYearCents: number | null;
  spendable: boolean;
  feeYearlyCents: number | null;
  /** The catalogue card this account resolves to, when any. */
  cardId?: string | null;
  cashbackPct: number | null;
  cashbackAssumed: boolean;
  /** The catalogue's sourced foreign-payment surcharge for this card, when it has one. */
  fxFeePct?: number | null;
  ratePct: number | null;
  /** Where the rate came from (`AccountRate.source`). */
  rateSource: "manual" | "detected" | "benchmark" | "assumed" | "unknown";
  /** The source's conditions for the account's price, e.g. an age limit. */
  conditions: string | null;
  /** The bank and its own packages, offered when the account's card is in a package of unknown price. */
  packagePick?: PackagePick;
};

export type StatedProduct = {
  id: string;
  kind: "credit" | "debit";
  label: string;
  feeYearlyCents: number | null;
  cashbackPct: number | null;
};

/** The savings account `analyzeInterest` recommends, with its own figures. */
export type SavingsPick = {
  bank: string;
  product: string;
  keptPct: number;
  /** Sum of the balances the engine moves (its suggestions). */
  movedBalanceCents: number;
  /** What those balances earn today: the same balances at their own rates. */
  ownInterestMovedCents: number;
  /** `totalExtraPerYearCents` of the engine. */
  extraPerYearCents: number;
  /** `interest.net` of the engine. */
  net: NetBenefit;
  /** The moved balances' own rates are estimates (benchmark or assumed). */
  ownRateEstimated: boolean;
  /** The rate row's conditions (bands, caps), and its source. */
  conditions: string | null;
  sourceUrl: string | null;
  asOf: string | null;
  /** The key of a connected account that already is this product, if any. */
  heldKey: string | null;
};

/** The best prepaid/crypto card of the cashback ranking, against his own best. */
export type OfferPick = {
  product: string;
  bank: string;
  pct: number;
  conditions: string | null;
  /** The catalogue ties the rate to a condition the app cannot check (a stake, a
   *  tier, a plan, a cap): the figure is a ceiling, never a firm "pay with". */
  conditional: boolean;
  /** The full months the plan's card-payable spend, which prices this offer, was measured over. */
  spendMonths: number;
  sourceUrl: string | null;
  asOf: string | null;
  /** What his own best rate earns on the measured spend. */
  ownCashbackCents: number;
  /** `cashbackSwitchGain().extraPerYearCents` of the engine. */
  extraPerYearCents: number;
  net: NetBenefit;
};

/** The spend the cashback offer is priced on: the plan's own card-payable spend
 *  (`cardSpendBasis`), and only when it was measured in full. A stated figure is an
 *  upper bound, a measured figure with accounts left out is a lower bound, and no
 *  spend at all is no base, so all three give null and the offer shows no euro
 *  gain. Spend already on a credit card is taken out, because the base is
 *  multiplied by a DEBIT rate and the plan prices that spend against the card. A
 *  credit account with transactions but no measurable year leaves the base unknown. */
export function tipSpendBaseCents(
  basis: CardSpendBasis,
  credit: readonly { perYearCents: number | null; observedDays: number }[],
): number | null {
  if (basis.kind !== "measured" || basis.leftOut > 0) return null;
  let onCredit = 0;
  for (const c of credit) {
    if (c.perYearCents !== null) onCredit += c.perYearCents;
    else if (c.observedDays > 0) return null;
  }
  const base = basis.annualCents - onCredit;
  return base > 0 ? base : null;
}

export type RoutingPick = { toKey: string; toBank: string; toPct: number };

export type SetupInput = {
  copy: Copy;
  fmt: TileFormat;
  own: readonly OwnProduct[];
  /** Credit cards the advice speaks for (only when `advice` is shown). */
  cardAccounts: readonly CardAccountRef[];
  /** The catalogue id each account resolves to, to see which cards are included in a package. */
  cardIdByAccount?: ReadonlyMap<string, string | null>;
  /** Null: the plan's advice is not shown (business scope, still loading). */
  advice: CardAdvice | null;
  /** Who pays and who pays abroad, the plan's own figures (`figures.roles`); null with `advice`. */
  roles: CardRoles | null;
  stated: readonly StatedProduct[];
  savings: SavingsPick | null;
  offer: OfferPick | null;
  routing: RoutingPick | null;
  /** The Bank line: the payment accounts' package advice; null when no payment account counts. */
  bank: BankPick | null;
  /** The flag for an abroad role that names no card (`roles.abroad.kind === "unknown"`); the
   *  caller picks it from the card-advice copy, so the model needs no second copy module. */
  abroadFlag: { label: string; detail: string } | null;
  /** The flag on a keep that rests on what a point is worth (`pay.pointsCaveat`). */
  payCaveatFlag: { label: string; detail: string };
};

const MR_PROGRAMME = "American Express Membership Rewards";

export type SetupRole = "bank" | "pay" | "abroad" | "save";
export type SetupMiles = {
  points: number;
  cardId: string;
  cardName: string;
  results: TransferResult[];
  asOf: string;
  sourceUrl: string;
};
export type SetupLine = {
  role: SetupRole;
  /** The existing sentence for this role (payWith, keepPaying, payAbroad, saveAt, ...). */
  text: string;
  /** "+€ 32,00 per jaar", "bespaart € 12,00 per jaar", "-€ 56,40 per jaar"; null when not known. */
  figure: string | null;
  /** A flag in place of, or next to, the figure. */
  flag: { label: string; detail: string } | null;
  /** The bank's packages to pick from, on a Bank line that asks which package it is. */
  packagePick?: PackagePick;
};
export type SetupBasis =
  | { kind: "measured"; months: number; atLeast: boolean }
  | { kind: "stated" }
  | null;

export type BestSetup = {
  /** At most one line per role, in the order bank, pay, abroad, save. */
  lines: SetupLine[];
  /** A Membership Rewards card: what its yearly points become at each partner. Its own row
   *  after Betalen; it never carries a figure and never counts in the total. */
  miles?: SetupMiles;
  /** What the figures rest on; null when no advice is shown. */
  basis: SetupBasis;
  columns: SetupColumn[];
  /** The balance the interest figures rest on; null when no interest is counted. */
  interestBaseCents: number | null;
  /** "+€ X per jaar t.o.v. nu", from the engines' totals; null when not computable. */
  gain: string | null;
  /** Nothing is recommended AND a column's figures are not known: "nothing better
   *  found" would be untrue, the engines could not compare. */
  notEnoughData: boolean;
};

/** A net in euros; a loss reads "-€ 204,00", not "€ -204,00". */
const money = (fmt: TileFormat, cents: number): string =>
  cents < 0 ? `-${fmt.eur(-cents)}` : fmt.eur(cents);

/** A rate in percent on a base in cents. */
export const percentOf = (cents: number, pct: number): number => Math.round((cents * pct) / 100);

type Part = number | "unknown";
/** A cost: known, unknown, or "at least this much" (a known part plus an unknown one). */
type Cost = Part | { atLeast: number };

/** Gains minus cost, in the honest state: exact, at least (a gain is unknown),
 *  at most (the cost is unknown), or no figure (both unknown). */
export function netCell(
  gains: readonly Part[],
  cost: Cost,
  name: string,
  copy: Copy,
  fmt: TileFormat,
  estimate = false,
): NetCell {
  const s = copy.setup;
  const unknownGain = gains.includes("unknown");
  const unknownCost = cost === "unknown" || typeof cost === "object";
  const costKnownPart =
    typeof cost === "number" ? cost : typeof cost === "object" ? cost.atLeast : 0;
  const known =
    gains.reduce<number>((sum, g) => sum + (g === "unknown" ? 0 : g), 0) - costKnownPart;
  if (unknownGain && unknownCost) {
    return {
      kind: "unknown",
      flag: { label: s.netUnknown, detail: s.netUnknownDetail(name), fix: "accounts" },
    };
  }
  if (unknownCost) {
    // Nothing earned and nothing known to pay: an upper bound of zero says nothing. A dash.
    if (known === 0 && costKnownPart === 0 && gains.every((g) => g === 0))
      return { kind: "atMost", cents: 0, text: "—" };
    return {
      kind: "atMost",
      cents: known,
      text: s.atMost(money(fmt, known)),
      flag: { label: s.atMost(money(fmt, known)), detail: s.atMostDetail, fix: "accounts" },
    };
  }
  if (unknownGain) {
    return {
      kind: "atLeast",
      cents: known,
      text: s.atLeast(money(fmt, known)),
      flag: { label: s.atLeast(money(fmt, known)), detail: s.atLeastDetail, fix: "accounts" },
    };
  }
  return {
    kind: "exact",
    cents: known,
    text: estimate ? s.estimate(money(fmt, known)) : money(fmt, known),
  };
}

/** Foreign spend is not priced: a known cost then only has a floor. */
const withFx = (cost: Part, fxUnknown: boolean): Cost =>
  cost !== "unknown" && fxUnknown ? { atLeast: cost } : cost;

const costPart = (net: NetBenefit): Part =>
  net.kind === "gross-cost-unknown" ? "unknown" : net.costCents;

/** A row's gain figure: the product's gain minus its own cost, "+" only when positive and
 *  never above the total, which subtracts the same cost. A bound or an estimate stays in
 *  the wording; no positive net gives no figure. */
function netGainFigure(
  copy: Copy,
  fmt: TileFormat,
  gains: readonly Part[],
  cost: Cost,
  estimate: boolean,
): string | null {
  const s = copy.setup;
  const g = netCell(gains, cost, "", copy, fmt);
  if (g.kind === "unknown" || g.cents <= 0) return null;
  const plus = `+${fmt.eur(g.cents)}`;
  const base = estimate ? s.estimate(plus) : plus;
  return s.perYear(
    g.kind === "atMost" ? s.atMost(base) : g.kind === "atLeast" ? s.atLeast(base) : base,
  );
}

function rateFact(
  copy: Copy,
  fmt: TileFormat,
  name: string,
  pct: number | null,
  dash: string,
  applies: boolean,
  source?: OwnProduct["rateSource"],
): TileFact {
  const lean = copy.lean;
  // An assumed zero is no figure: a dash, no "assumed" note. A sourced 0% stays "0%".
  const assumedZero = source === "assumed" && pct === 0;
  const note = source === undefined || source === "unknown" ? "" : copy.setup.rateSource[source];
  return {
    key: "rate",
    label: copy.setup.rowRate,
    value: !applies || assumedZero ? dash : pct === null ? null : fmt.pct(pct),
    ...(note === "" || pct === null || !applies || assumedZero ? {} : { note }),
    flag: {
      label: lean.interest.noRate,
      detail: copy.setup.rateUnknownDetail(name),
      fix: "accounts",
    },
  };
}

function ownColumn(
  o: OwnProduct,
  i: SetupInput,
  recommended: boolean,
  fxCostUnknown: boolean,
): SetupColumn {
  const { copy, fmt } = i;
  const t = copy.lean.cards;
  const s = copy.setup;
  const dash = copy.common.dash;
  const name = o.name || t.unknownCard;
  const cashbackGain: Part = !o.spendable
    ? o.role === "credit"
      ? "unknown"
      : 0
    : o.cashbackPct === null
      ? "unknown"
      : o.cashbackPct === 0
        ? 0
        : o.spendYearCents === null
          ? "unknown"
          : percentOf(o.spendYearCents, o.cashbackPct);
  // Interest is earned on a positive balance only: a card's debt is no gain.
  const interestGain: Part =
    o.balanceCents !== null && o.balanceCents < 0
      ? 0
      : o.ratePct === null
        ? "unknown"
        : o.ratePct === 0
          ? 0
          : o.balanceCents === null
            ? "unknown"
            : percentOf(o.balanceCents, o.ratePct);
  const fee = feeFact(t, fmt, name, o.feeYearlyCents);
  const cardIncluded = feeIncludedOfCard(o.cardId);
  // Foreign spend is not priced per account: while it is positive or unknown, the
  // FX cost of a payment account is an unknown cost, so its net is "at most".
  const cost: Cost =
    o.feeYearlyCents === null
      ? "unknown"
      : o.spendable && fxCostUnknown
        ? { atLeast: o.feeYearlyCents }
        : o.feeYearlyCents;
  const estimatedRate =
    (o.rateSource === "benchmark" || o.rateSource === "assumed") &&
    o.ratePct !== null &&
    o.ratePct > 0;
  const terms = asList(o.conditions);
  const cashback: TileFact =
    o.spendable || o.role === "credit"
      ? cashbackFact(t, fmt, name, o.cashbackPct, o.cashbackAssumed)
      : { ...cashbackFact(t, fmt, name, 0), value: dash };
  return {
    id: `own:${o.key}`,
    name,
    ...(o.role !== "savings" ? { art: { product: name } } : {}),
    ...(o.balanceCents !== null && o.balanceCents > 0
      ? { sub: s.balanceSub(fmt.eur(o.balanceCents)) }
      : {}),
    tone: recommended ? "recommended" : "held",
    tag: recommended ? t.recommended : t.yours,
    fee:
      cardIncluded !== null && fee.value === null
        ? {
            ...fee,
            flag: {
              label: s.feePackageUnknown,
              detail: s.feePackageUnknownDetail(name),
              fix: "none",
            },
          }
        : fee,
    ...(cardIncluded === null ? {} : { cardIncluded }),
    ...(cardIncluded === null ||
    o.packagePick === undefined ||
    (fee.value !== null && o.packagePick.selectedId === undefined)
      ? {}
      : { packagePick: o.packagePick }),
    fx: o.fxFeePct == null ? fxUnknown(t, name) : fxFact(t, fmt, name, o.fxFeePct),
    cashback,
    rate: rateFact(copy, fmt, name, o.ratePct, dash, true, o.rateSource),
    net: netCell([cashbackGain, interestGain], cost, name, copy, fmt, estimatedRate),
    rateKey: o.key,
    ...(o.rateSource === "manual" && o.ratePct !== null ? { rateManualPct: o.ratePct } : {}),
    ...(terms.length > 0 ? { conditions: terms } : {}),
    issues: [],
  };
}

function fxUnknown(t: Copy["lean"]["cards"], name: string): TileFact {
  return {
    key: "fx",
    label: t.fx,
    value: null,
    flag: { label: t.fxUnknown, detail: t.fxUnknownDetail(name), fix: "accounts" },
  };
}

export function buildBestSetup(i: SetupInput): BestSetup {
  const { copy, fmt, advice } = i;
  const t = copy.lean.cards;
  const s = copy.setup;
  const dash = copy.common.dash;
  const columns: SetupColumn[] = [];
  const lines: SetupLine[] = [];

  // 1. The user's own products first.
  const fxCostUnknown = advice === null || advice.spend.annualForeignCents > 0;
  for (const o of i.own) columns.push(ownColumn(o, i, false, fxCostUnknown));

  const adviceTiles = advice === null ? [] : tilesFromAdvice(advice, t, fmt);
  const recId =
    advice !== null && advice.verdict.kind === "switch"
      ? `recommended:${advice.verdict.best.cardId}`
      : null;
  // One column per account: a held tile is matched to the account that names its
  // card (once per tile); an account nothing matches gets its own column below.
  const identified = new Set(adviceTiles.flatMap((x) => (x.accountKey ? [x.accountKey] : [])));
  const heldTileIds = new Set(adviceTiles.flatMap((x) => (x.cardId ? [x.cardId] : [])));
  const claimedBy = new Map<string, string>();
  const unmatched: CardAccountRef[] = [];
  for (const ref of i.cardAccounts) {
    if (identified.has(ref.key)) continue;
    if (ref.cardId !== null && heldTileIds.has(ref.cardId) && !claimedBy.has(ref.cardId)) {
      claimedBy.set(ref.cardId, ref.key);
    } else {
      unmatched.push(ref);
    }
  }
  const cardColumn = (tile: (typeof adviceTiles)[number]): SetupColumn => {
    const claimed = tile.cardId === undefined ? undefined : claimedBy.get(tile.cardId);
    const fact = (key: TileFact["key"]) => tile.facts.find((f) => f.key === key);
    const name = tile.name;
    const accountKey = tile.accountKey ?? claimed;
    const typed = i.cardAccounts.find((r) => r.key === accountKey)?.annualFeeCents;
    const tileFee = fact("fee") ?? feeFact(t, fmt, name, null);
    const userFee = tileFee.value === null && typed !== undefined;
    return {
      id: `card:${tile.id}`,
      name,
      art: { product: name },
      tone: tile.tone,
      tag: tile.tag,
      ...(tile.accountKey === undefined && claimed === undefined
        ? {}
        : { accountKey: tile.accountKey ?? claimed }),
      fee: userFee ? { ...feeFact(t, fmt, name, typed), note: s.feeSetByYou } : tileFee,
      ...(accountKey === undefined ? {} : { feeKey: accountKey }),
      ...(userFee ? { feeUserCents: typed } : {}),
      fx: fact("fx") ?? fxUnknown(t, name),
      cashback: fact("cashback") ?? cashbackFact(t, fmt, name, null),
      rate: rateFact(copy, fmt, name, null, dash, false),
      net:
        tile.netCents === undefined
          ? {
              kind: "unknown",
              flag: { label: s.netUnknown, detail: s.netUnknownDetail(name), fix: "accounts" },
            }
          : { kind: "exact", cents: tile.netCents, text: money(fmt, tile.netCents) },
      ...(tile.marker === undefined ? {} : { marker: tile.marker }),
      ...(tile.conditions === undefined ? {} : { conditions: tile.conditions }),
      issues: tile.issues,
    };
  };
  const heldCards = adviceTiles.filter((x) => x.id !== recId);
  const recCard = adviceTiles.find((x) => x.id === recId && x.tone === "recommended");
  for (const tile of heldCards) columns.push(cardColumn(tile));

  // A connected card the advice has no tile for: held, every fact unknown (a flag,
  // never a zero), and a way to say which card it is. Not part of any pick.
  for (const ref of unmatched) {
    const name = ref.name || t.unknownCard;
    // A second account on a card the advice already prices: same card, same facts.
    const twin = ref.cardId === null ? undefined : adviceTiles.find((x) => x.cardId === ref.cardId);
    if (twin !== undefined) {
      const typed = ref.annualFeeCents;
      const col = cardColumn(twin);
      const userFee = col.fee.value === null && typed !== undefined;
      columns.push({
        ...col,
        id: `card-account:${ref.key}`,
        accountKey: ref.key,
        feeKey: ref.key,
        ...(userFee
          ? {
              fee: { ...feeFact(t, fmt, name, typed), note: s.feeSetByYou },
              feeUserCents: typed,
            }
          : {}),
        ...(ref.name ? { name } : {}),
      });
      continue;
    }
    columns.push({
      id: `card-account:${ref.key}`,
      name,
      art: { product: name },
      tone: "held",
      tag: t.yours,
      accountKey: ref.key,
      feeKey: ref.key,
      fee:
        ref.annualFeeCents === undefined
          ? feeFact(t, fmt, name, null)
          : { ...feeFact(t, fmt, name, ref.annualFeeCents), note: s.feeSetByYou },
      ...(ref.annualFeeCents === undefined ? {} : { feeUserCents: ref.annualFeeCents }),
      fx: fxUnknown(t, name),
      cashback: cashbackFact(t, fmt, name, null),
      rate: rateFact(copy, fmt, name, null, dash, false),
      net: {
        kind: "unknown",
        flag: { label: s.netUnknown, detail: s.netUnknownDetail(name), fix: "accounts" },
      },
      issues: ref.identify
        ? [{ label: t.unidentified, detail: t.unidentifiedDetail(name), fix: "identify" }]
        : [],
    });
  }

  for (const r of i.stated) {
    // The advice already holds this stated credit card as a tile.
    if (r.kind === "credit" && heldTileIds.has(r.id)) continue;
    const name = r.label;
    columns.push({
      id: `stated:${r.id}`,
      name,
      art: { product: name },
      tone: "placeholder",
      tag: t.notConnected,
      fee: feeFact(t, fmt, name, r.feeYearlyCents),
      fx: fxUnknown(t, name),
      cashback: cashbackFact(t, fmt, name, r.cashbackPct),
      rate: rateFact(copy, fmt, name, null, dash, false),
      net: {
        kind: "unknown",
        flag: { label: s.netUnknown, detail: s.netUnknownDetail(name), fix: "accounts" },
      },
      issues: [{ label: t.notConnectedFlag, detail: t.notConnectedDetail(name), fix: "accounts" }],
    });
  }

  // 2. The pay role: one product, the engines' own pick, in this order.
  let paid = false;
  let gainParts: { gains: Part[]; cost: Cost[] } = { gains: [], cost: [] };
  let gainEstimated = false;

  // The bank role comes first: the cheapest package or bank for the payment accounts.
  const bk = i.bank;
  if (bk?.kind === "change") {
    lines.push({
      role: "bank",
      text: bk.scope === "otherBank" ? s.bankSwitch(bk.toProduct) : s.bankChange(bk.toProduct),
      figure: s.abroadSaving(fmt.eur(bk.savingPerYearCents)),
      flag: bk.scope === "otherBank" ? s.bankSwitchFlag : null,
    });
    gainParts.gains.push(bk.savingPerYearCents);
    gainParts.cost.push(0);
  } else if (bk?.kind === "keep") {
    lines.push({ role: "bank", text: s.bankKeep, figure: null, flag: null });
  } else if (bk?.kind === "unknown") {
    lines.push({
      role: "bank",
      text: s.bankUnknown,
      figure: null,
      flag: { label: s.bankUnknownFlag.label, detail: s.bankUnknownFlag.detail(bk.bank) },
      ...(bk.packagePick === undefined ? {} : { packagePick: bk.packagePick }),
    });
  }

  const v = advice?.verdict;
  let payCardId: string | null = null;
  // The engine's answer changes with what a Membership Rewards point is worth (see Jouw plan):
  // a firm "pay with", a "keep paying" and a gain would each contradict the plan's own scan.
  const payRole = i.roles?.pay;
  const keepNamed = payRole?.kind === "product" && payRole.mode === "keep";
  const scanned = advice !== null && advice.pointsScan !== undefined && !keepNamed;
  if (scanned) {
    lines.push({ role: "pay", text: s.pointsDependOpen, figure: null, flag: null });
    paid = true;
  }
  if (
    !scanned &&
    recCard !== undefined &&
    advice !== null &&
    advice.verdict.kind === "switch" &&
    payRole?.kind === "product" &&
    payRole.mode === "switch"
  ) {
    const b = advice.verdict.best;
    payCardId = b.cardId;
    columns.push(cardColumn(recCard));
    const gainText =
      v !== undefined && v.kind === "switch"
        ? s.perYear(
            v.parts.pointsCents > 0
              ? s.estimate(`+${fmt.eur(v.gainCents)}`)
              : `+${fmt.eur(v.gainCents)}`,
          )
        : null;
    lines.push({
      role: "pay",
      text: s.payWith(recCard.name, [
        ...(b.cashbackPct !== null && b.cashbackPct > 0
          ? [s.cashbackWord(fmt.pct(b.cashbackPct))]
          : []),
        ...(b.feeCents === 0 ? [s.freeWord] : []),
        ...(b.fxFeePct === 0 ? [s.noFxWord] : []),
      ]),
      figure: gainText,
      flag: null,
    });
    paid = true;
    if (v !== undefined && v.kind === "switch") {
      // Points are an estimate: the gain line counts the rest and says "at least".
      // pointsCents is new minus held points and can be negative (the held card
      // earns more points): the points-free gain is then never above the plan's.
      gainParts.gains.push(Math.min(v.gainCents, v.gainCents - v.parts.pointsCents));
      if (v.parts.pointsCents > 0) gainParts.gains.push("unknown");
    }
  }
  // The plan answers the card question first. An offer from the cashback ranking may speak
  // only where the plan has no card answer of its own (no advice shown, an unknown baseline
  // or no options): after a switch, a keep, a points break-even or "no card worth it" it
  // would be a second, different answer on the same spend.
  const planSilent = advice === null || v?.kind === "unknown-baseline" || v?.kind === "no-options";
  let gainCapped = false;
  if (!paid && planSilent && i.offer !== null && isRecommendation(i.offer.net)) {
    const o = i.offer;
    const name =
      o.bank && !o.product.toLowerCase().startsWith(o.bank.toLowerCase())
        ? `${o.bank} ${o.product}`
        : o.product;
    const feeCents = o.net.kind === "gross-cost-unknown" ? null : o.net.costCents;
    const offerTerms = asList(o.conditions);
    const offerSource =
      o.sourceUrl !== null && o.asOf !== null ? s.sourceLine(o.sourceUrl, o.asOf) : null;
    const net = netCell(
      [o.ownCashbackCents + o.extraPerYearCents],
      withFx(costPart(o.net), fxCostUnknown),
      name,
      copy,
      fmt,
    );
    // A rate under a condition the app cannot check is a ceiling: the net says "at most" and
    // the condition sits in the cell next to the figure, not only behind the fold.
    gainCapped = o.conditional;
    const shownNet: NetCell =
      o.conditional && net.kind !== "unknown"
        ? {
            kind: "atMost",
            cents: net.cents,
            text: s.atMost(money(fmt, net.cents)),
            flag: {
              label: s.atMost(money(fmt, net.cents)),
              detail: s.offerConditionalDetail(o.conditions),
              fix: "none",
            },
          }
        : net;
    columns.push({
      id: `offer:${o.product}`,
      name,
      art: { ...(o.bank ? { bank: o.bank } : {}), product: o.product },
      tone: "recommended",
      tag: t.recommended,
      fee: feeFact(t, fmt, name, feeCents),
      fx: fxUnknown(t, name),
      cashback: cashbackFact(t, fmt, name, o.pct),
      rate: rateFact(copy, fmt, name, null, dash, false),
      net: shownNet,
      marker: s.spendBasisMeasured(o.spendMonths),
      ...(offerTerms.length > 0 ? { conditions: offerTerms } : {}),
      ...(offerSource === null ? {} : { sourceNote: offerSource }),
      issues: [],
    });
    lines.push({
      role: "pay",
      text: o.conditional
        ? s.offerUpTo(name, fmt.pct(o.pct))
        : s.payWith(name, [s.cashbackWord(fmt.pct(o.pct))]),
      figure: o.conditional
        ? null
        : netGainFigure(
            copy,
            fmt,
            [o.extraPerYearCents],
            withFx(costPart(o.net), fxCostUnknown),
            false,
          ),
      flag: null,
    });
    paid = true;
    gainParts.gains.push(o.extraPerYearCents);
    gainParts.cost.push(withFx(costPart(o.net), fxCostUnknown));
  }
  if (
    !paid &&
    advice !== null &&
    advice.baseline.kind === "best-held" &&
    advice.verdict.kind === "points-break-even"
  ) {
    // "Keep paying" would say the card wins; it only wins if the points are worth enough.
    lines.push({
      role: "pay",
      text: s.pointsDepend(
        advice.baseline.name,
        fmt.num(Math.floor(advice.verdict.breakEvenCentsPerPoint * 100) / 100),
      ),
      figure: null,
      flag: null,
    });
    paid = true;
  }
  if (!paid && payRole?.kind === "product" && payRole.mode === "keep") {
    // The kept card's column from the advice (the caller leaves covered credit cards out of
    // `own`); its net is the figure.
    const keptTile = adviceTiles.find((x) => x.cardId === payRole.cardId && x.id !== recId);
    const keptCell =
      keptTile === undefined ? undefined : columns.find((c) => c.id === `card:${keptTile.id}`)?.net;
    // "Keep paying" only when this is the card he pays with; otherwise it is an instruction.
    payCardId = payRole.cardId;
    lines.push({
      role: "pay",
      text: payRole.inUse === true ? s.keepPaying(payRole.name) : s.payWith(payRole.name, []),
      // The cell text already says "≤" / "ten minste" / "ca."; its flag rides along, but the
      // points caveat takes the one flag slot.
      figure:
        keptCell === undefined || keptCell.kind === "unknown" ? null : s.netPerYear(keptCell.text),
      flag: payRole.pointsCaveat
        ? i.payCaveatFlag
        : keptCell?.flag === undefined
          ? null
          : { label: keptCell.flag.label, detail: keptCell.flag.detail },
    });
    paid = true;
  }
  // A keep the engine could not check (points not valued, card interest left out): no flat
  // line, and no other pick may speak after it. The plan shows the flag.
  if (!paid && payRole?.kind === "unknown" && advice?.verdict.kind === "keep") paid = true;
  if (!paid && i.routing !== null) {
    const to = i.routing.toKey;
    const idx = columns.findIndex((c) => c.id === `own:${to}`);
    if (idx >= 0) {
      columns[idx] = { ...columns[idx]!, tone: "recommended", tag: t.recommended };
      lines.push({
        role: "pay",
        text: s.payWith(i.routing.toBank, [s.cashbackWord(fmt.pct(i.routing.toPct))]),
        figure: null,
        flag: null,
      });
      paid = true;
    }
  }

  // The abroad role: the plan's own answer, only when it names a card.
  const abroad = i.roles?.abroad;
  if (abroad?.kind === "product")
    lines.push({
      role: "abroad",
      text: s.payAbroad(
        abroad.name,
        fmt.pct(abroad.pct),
        abroad.conditional,
        abroad.savingCents === null ? null : fmt.eur(abroad.savingCents),
      ),
      figure: abroad.savingCents === null ? null : s.abroadSaving(fmt.eur(abroad.savingCents)),
      flag: null,
    });
  else if (abroad?.kind === "unknown" && i.abroadFlag !== null)
    lines.push({ role: "abroad", text: s.abroadUnknown, figure: null, flag: i.abroadFlag });

  // 3. The save role: the engine's best savings move, when it pays after cost.
  let interestBase: number | null = null;
  const sv = i.savings;
  if (sv !== null && isRecommendation(sv.net)) {
    const name = sv.bank;
    const feeCents = sv.net.kind === "gross-cost-unknown" ? null : sv.net.costCents;
    const savingsTerms = asList(sv.conditions);
    const savingsSource =
      sv.sourceUrl !== null && sv.asOf !== null ? s.sourceLine(sv.sourceUrl, sv.asOf) : null;
    const heldIdx =
      sv.heldKey === null ? -1 : columns.findIndex((c) => c.id === `own:${sv.heldKey}`);
    if (heldIdx >= 0) {
      // He already holds the winner: his own column carries the advice, once.
      columns[heldIdx] = { ...columns[heldIdx]!, tone: "recommended", tag: t.recommended };
    } else {
      columns.push({
        id: `save:${sv.bank}:${sv.product}`,
        name,
        sub: sv.product,
        tone: "recommended",
        tag: t.recommended,
        fee: feeFact(t, fmt, name, feeCents),
        fx: { ...fxUnknown(t, name), value: dash },
        cashback: { ...cashbackFact(t, fmt, name, 0), value: dash },
        rate: rateFact(copy, fmt, name, sv.keptPct, dash, true),
        net: netCell(
          [sv.ownInterestMovedCents + sv.extraPerYearCents],
          costPart(sv.net),
          name,
          copy,
          fmt,
          sv.ownRateEstimated,
        ),
        ...(savingsTerms.length > 0 ? { conditions: savingsTerms } : {}),
        ...(savingsSource === null ? {} : { sourceNote: savingsSource }),
        issues: [],
      });
    }
    lines.push({
      role: "save",
      text: s.saveAt(name, fmt.pct(sv.keptPct)),
      figure: netGainFigure(
        copy,
        fmt,
        [sv.extraPerYearCents],
        costPart(sv.net),
        sv.ownRateEstimated,
      ),
      flag: null,
    });
    interestBase = sv.movedBalanceCents;
    gainParts.gains.push(sv.extraPerYearCents);
    if (sv.ownRateEstimated) gainEstimated = true;
    gainParts.cost.push(costPart(sv.net));
  } else {
    const base = i.own.reduce(
      (sum, o) =>
        o.ratePct !== null && o.ratePct > 0 && o.balanceCents !== null && o.balanceCents > 0
          ? sum + o.balanceCents
          : sum,
      0,
    );
    interestBase = base > 0 ? base : null;
  }

  // One gain line from the engines' own totals: the card's gain, the cashback
  // extra and the interest extra, minus the cost of what is opened.
  let gain: string | null = null;
  // A flag-only line (abroad card unknown) is no recommendation: it neither opens the gain
  // line nor makes "nothing better found" untrue.
  // A keep is an answer, but not a recommendation: it opens no gain line.
  const recommended = lines.filter(
    (l) => (l.flag === null || l.figure !== null) && !(l.role === "bank" && l.figure === null),
  );
  if (gainParts.gains.length > 0 && recommended.length > 0) {
    const costs = gainParts.cost;
    const floor = costs.reduce<number>(
      (n, c) => n + (typeof c === "object" ? c.atLeast : c === "unknown" ? 0 : c),
      0,
    );
    const total: Cost = costs.includes("unknown")
      ? "unknown"
      : costs.some((c) => typeof c === "object")
        ? { atLeast: floor }
        : floor;
    const g = netCell(gainParts.gains, total, "", copy, fmt);
    // A ceiling and a floor cannot be one figure: with both, the line is left out.
    if (g.kind !== "unknown" && g.cents > 0 && !(gainCapped && g.kind === "atLeast")) {
      const bound = gainCapped && g.kind === "exact" ? "atMost" : g.kind;
      const amount = "+" + fmt.eur(g.cents);
      gain = s.gainLine(gainEstimated ? s.estimate(amount) : amount, bound);
    }
  }

  // Only the user's connected products count: a stated card that is not connected
  // always has an unknown net, and it never blocked the engines' comparison.
  const notEnoughData =
    recommended.length === 0 &&
    columns.some(
      (c) => c.tone !== "recommended" && c.tone !== "placeholder" && c.net.kind === "unknown",
    );
  const marked = columns.map((c): SetupColumn => {
    const cardId = c.id.startsWith("stated:")
      ? c.id.slice("stated:".length)
      : c.feeKey === undefined
        ? null
        : (i.cardIdByAccount?.get(c.feeKey) ?? null);
    const included = feeIncludedOfCard(cardId);
    if (included === null) return c;
    const { feeKey: _k, feeUserCents: _u, ...rest } = c;
    return { ...rest, fee: { ...c.fee, value: s.feeIncluded }, feeIncluded: included };
  });
  const payLine = lines.find((l) => l.role === "pay");
  let miles: SetupMiles | undefined;
  if (payLine !== undefined && advice !== null) {
    const earnsMr = (o: (typeof advice.options)[number]) =>
      pointsProgrammeOf(o.cardId) === MR_PROGRAMME && (o.pointsEarned ?? 0) > 0;
    const card =
      advice.options.find((o) => o.cardId === payCardId && earnsMr(o)) ??
      advice.options.find((o) => o.held && earnsMr(o));
    if (card !== undefined) {
      const earned = card.pointsEarned ?? 0;
      miles = {
        points: earned,
        cardId: card.cardId,
        cardName: card.name,
        results: transferAll(earned),
        asOf: MR_NL_TRANSFER.asOf,
        sourceUrl: MR_NL_TRANSFER.sourceUrl,
      };
    }
  }
  const spendBasis = advice === null ? null : cardSpendBasis(advice);
  const basis: SetupBasis =
    spendBasis === null || spendBasis.kind === "none"
      ? null
      : spendBasis.kind === "stated"
        ? { kind: "stated" }
        : { kind: "measured", months: spendBasis.months, atLeast: spendBasis.leftOut > 0 };
  return {
    lines,
    ...(miles === undefined ? {} : { miles }),
    basis,
    columns: marked,
    interestBaseCents: interestBase,
    gain,
    notEnoughData,
  };
}
