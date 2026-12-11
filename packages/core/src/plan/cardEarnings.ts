import { isEurCurrency, type Account, type Tx } from "../model.js";
import { CREDIT_CARD_PAYMENT_CATEGORY, OWN_TRANSFER_CATEGORY } from "../categories.js";
import { pairedPaymentRows } from "../advisor/scopePersonal.js";
import { isoMonth, isIsoDate } from "../advisor/months.js";
import { norm } from "../hash.js";
import { CARD_ADVICE_MIN_MONTHS, POINT_REFERENCE_VALUES } from "./cardAdvice.js";
import { pointsValueRange } from "./pointsValue.js";

const MONTHS_PER_YEAR = 12;
/** A positive row that reads like a bill payment, not a merchant refund. */
const PAYMENT_TEXT =
  /betaling ontvangen|payment received|paiement reçu|thank you|dank u|incasso|aflossing|autopay/i;

export type CardEarningsInput = {
  account: Account;
  /** All txs; the function filters on `account.key`. */
  txs: readonly Tx[];
  asOf: string;
  /** Catalogue. */
  pointsPerEuro: number | null;
  /** Catalogue, percentage points (1 = 1%). */
  cashbackPct: number | null;
  /** Points programme name as in `POINT_REFERENCE_VALUES`. */
  programId: string | null;
  redemptions: Parameters<typeof pointsValueRange>[0];
  pointsGoal?: "cashback" | string;
  /** null = unknown; 0 when the fee is included in a package. */
  feeCents: number | null;
  /** The category of a tx, as the rest of the app resolves it. Default: the stored one. */
  categoryOf?: (t: Tx) => string;
  /** Every credit card account key, so another card's payment leg is not paired to this one.
   *  Default: this card only. */
  cardKeys?: ReadonlySet<string>;
};

export type CardEarnings =
  | { kind: "too-few-months"; months: number }
  /** More than half of the card's rows are not in euro: nothing is measured. */
  | { kind: "unsupported-currency" }
  | {
      kind: "measured";
      months: number;
      annualSpendCents: number;
      /** Per year. */
      points: number | null;
      /** null = value unknown. */
      earnedCents: number | null;
      valueBasis: "own" | "reference" | "cashback" | "cashback-goal" | null;
      centsPerPoint: number | null;
      feeCents: number | null;
      /** null when earned or fee is unknown. */
      verdict: "earns-more" | "costs-more" | null;
    };

/** Whole months strictly between `from` and `to` (both YYYY-MM), exclusive of both. */
function monthsStrictlyBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number) as [number, number];
  for (;;) {
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    const key = `${y}-${String(m).padStart(2, "0")}`;
    if (key >= to) return out;
    out.push(key);
  }
}

/** What the spend that went through one credit card earned, set against its yearly fee.
 *  Spend = purchases minus refunds per month, each month floored at 0. Only full months
 *  count: the first month with a row is partial and the current month is not over. */
export function cardEarnings(i: CardEarningsInput): CardEarnings {
  const categoryOf = i.categoryOf ?? ((t: Tx) => t.category);
  const items = i.txs
    .map((t) => ({ t, c: categoryOf(t) }))
    .filter(({ c }) => c !== OWN_TRANSFER_CATEGORY);
  const dropped = pairedPaymentRows(items, i.cardKeys ?? new Set([i.account.key]));

  const cardRows = items.filter(({ t }) => t.accountKey === i.account.key && isIsoDate(t.date));
  const foreign = cardRows.filter(({ t }) => !isEurCurrency(t.currency)).length;
  if (cardRows.length > 0 && foreign * 2 > cardRows.length) return { kind: "unsupported-currency" };

  const purchases = new Map<string, number>();
  const credits = new Map<string, number>();
  const seen = new Set<string>();
  for (const { t, c } of cardRows) {
    if (!isEurCurrency(t.currency) || dropped.has(t) || c === CREDIT_CARD_PAYMENT_CATEGORY)
      continue;
    const m = isoMonth(t.date);
    seen.add(m);
    const cents = Math.round(t.amount * 100);
    if (cents < 0) purchases.set(m, (purchases.get(m) ?? 0) - cents);
    else if (!PAYMENT_TEXT.test(`${t.description} ${t.counterparty}`))
      credits.set(m, (credits.get(m) ?? 0) + cents);
  }
  // A credit as large as the month's purchases is a payment, not a refund.
  const net = new Map<string, number>();
  for (const m of seen) {
    const bought = purchases.get(m) ?? 0;
    const credit = credits.get(m) ?? 0;
    net.set(m, credit < bought ? bought - credit : bought);
  }

  const first = [...seen].sort()[0];
  const full = first === undefined ? [] : monthsStrictlyBetween(first, isoMonth(i.asOf));
  if (full.length < CARD_ADVICE_MIN_MONTHS) return { kind: "too-few-months", months: full.length };

  const total = full.reduce((n, m) => n + (net.get(m) ?? 0), 0);
  const annualSpendCents = Math.round((total / full.length) * MONTHS_PER_YEAR);
  const annualEuros = annualSpendCents / 100;

  const points = i.pointsPerEuro === null ? null : Math.round(annualEuros * i.pointsPerEuro);
  let earnedCents: number | null = null;
  let valueBasis: "own" | "reference" | "cashback" | "cashback-goal" | null = null;
  let centsPerPoint: number | null = null;
  if (points !== null) {
    const own = i.programId === null ? null : pointsValueRange(i.redemptions, i.programId);
    const reference =
      i.programId === null ? undefined : POINT_REFERENCE_VALUES[norm(i.programId)]?.centsPerPoint;
    if (i.pointsGoal === "cashback") {
      earnedCents = 0;
      valueBasis = "cashback-goal";
    } else if (own !== null) {
      centsPerPoint = own.medianCentsPerPoint;
      valueBasis = "own";
    } else if (reference !== undefined) {
      centsPerPoint = reference;
      valueBasis = "reference";
    }
    if (centsPerPoint !== null) earnedCents = Math.round(points * centsPerPoint);
  } else if (i.cashbackPct !== null) {
    earnedCents = Math.round((annualSpendCents * i.cashbackPct) / 100);
    valueBasis = "cashback";
  }

  const verdict =
    earnedCents === null || i.feeCents === null
      ? null
      : earnedCents >= i.feeCents
        ? "earns-more"
        : "costs-more";
  return {
    kind: "measured",
    months: full.length,
    annualSpendCents,
    points,
    earnedCents,
    valueBasis,
    centsPerPoint,
    feeCents: i.feeCents,
    verdict,
  };
}
