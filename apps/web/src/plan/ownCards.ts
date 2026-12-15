import {
  STATED_CARD_PREFIX,
  accountType,
  cardEarnings,
  type CardEarnings,
  type CardEarningsInput,
  issuerToBank,
  normalizeComparisonText,
  type Account,
  type CardCriteriaRow,
  type CatalogueEntryLike,
  type CriteriaValue,
  type FeeIncluded,
  type PackageSource,
} from "@lavega/core";
import { OTHER_CARD } from "../intake/wizard/cardOptions";
import { catalogueIdByAccount, feeIncludedOfCard, heldCatalogueIds } from "./heldCards";
import { sourced, statedCardRows, yearlyFee, type CardFact } from "./statedCards";

/** One figure of a card with the date and source it carries. `assumed` is a stated
 *  assumption (a plain card pays no cashback), not a measured fact. */
export type OwnFact = {
  value: number;
  asOf: string | null;
  sourceUrl: string | null;
  assumed: boolean;
  conditions?: string;
  /** Yearly fee only: the amount as the source bills it, when that is not per year. */
  billed?: { cents: number; period: "maand" | "jaar" };
  /** Yearly fee only: the person typed it, no source states it. */
  byUser?: boolean;
} | null;

/** A card of the person, listed once. `comparable` is false for a card the catalogue
 *  does not hold ("other", or an id the catalogue lost): it has no facts. */
export type OwnCardRow = {
  key: string;
  name: string;
  kind: "credit" | "debit" | null;
  comparable: boolean;
  fee: OwnFact;
  /** The bank's own statement that this card is part of the account's package price.
   *  Set only with `fee` null: the card has no price of its own. */
  feeIncluded: FeeIncluded | null;
  /** The account a typed fee is stored on; null when no account stands behind the row. */
  feeAccountKey: string | null;
  /** The day of the month the card bill is paid, from the account; null when none is set
   *  or no account stands behind the row. */
  paymentDueDay: number | null;
  fx: OwnFact;
  points: OwnFact;
  cashback: OwnFact;
  expiry: string | null;
  /** What the card's own spend earned against its fee; null for a card that is not a
   *  measured credit card account. */
  earnings: CardEarnings | null;
};

/** What `ownCardRows` needs to measure a credit card's earnings. */
export type OwnCardEarningsInput = Pick<
  CardEarningsInput,
  "txs" | "asOf" | "redemptions" | "pointsGoal" | "categoryOf" | "cardKeys"
> & {
  /** The points programme of a card, as in the plan's card figures. */
  programOf: (cardKey: string) => string | null;
};

const fromStated = (f: CardFact): OwnFact =>
  f === null
    ? null
    : {
        value: f.value,
        asOf: f.checkedAt,
        sourceUrl: f.sourceUrl,
        assumed: false,
        ...(f.conditions === undefined ? {} : { conditions: f.conditions }),
        ...(f.billed === undefined ? {} : { billed: f.billed }),
      };

const fromCriteria = (v: CriteriaValue): OwnFact =>
  v.value === null || v.tier === "unknown"
    ? null
    : { value: v.value, asOf: v.asOf, sourceUrl: v.sourceUrl, assumed: v.tier === "assumed" };

const feeFromCriteria = (r: CardCriteriaRow): OwnFact =>
  r.annualFee.known && r.annualFee.cents !== null
    ? {
        value: r.annualFee.cents,
        asOf: r.annualFee.asOf,
        sourceUrl: r.annualFee.sourceUrl,
        assumed: false,
      }
    : null;

/** Which stated debit card is a connected account without a catalogue row: account key ->
 *  stated debit id. One shared answer for the plan's card list and Optimalisatie's columns.
 *  The account must be a debit account with no card named for it and no catalogue match,
 *  of the issuer's bank, and the only such account; no rival stated card of that bank. */
export function linkedDebitCards(i: {
  accounts: readonly Account[];
  entries: readonly CatalogueEntryLike[];
  statedDebit: readonly string[];
}): Map<string, string> {
  const byId = new Map(i.entries.map((e) => [e.id, e]));
  const matcherId = catalogueIdByAccount(i.accounts, i.entries);
  const linkable = i.accounts.filter(
    (a) =>
      accountType(a) !== "Creditcard" &&
      a.statedCardId === undefined &&
      matcherId.get(a.key) === null,
  );
  const bankOf = (name: string | undefined): string => normalizeComparisonText(name ?? "");
  const debitIds = [...new Set(i.statedDebit)].filter((id) => byId.has(id));
  const issuerBank = (id: string) => bankOf(issuerToBank(byId.get(id)?.issuer ?? ""));
  // The issuer reads "ING Bank N.V." where the account's bank reads "ING".
  const sameBank = (id: string, bank: string) =>
    bank !== "" && (issuerBank(id) === bank || issuerBank(id).startsWith(`${bank} `));
  const linkOf = new Map<string, string>();
  for (const id of debitIds) {
    const same = linkable.filter((a) => sameBank(id, bankOf(a.bank)));
    const rivals = debitIds.filter(
      (o) => o !== id && same.some((a) => sameBank(o, bankOf(a.bank))),
    );
    if (same.length === 1 && rivals.length === 0) linkOf.set(same[0]!.key, id);
  }
  return linkOf;
}

/** The accounts with each linked debit account's stated card named (`statedCardId`), so
 *  `buildHeldCards` resolves it to its catalogue row. */
export const withLinkedDebitCards = (
  accounts: readonly Account[],
  link: ReadonlyMap<string, string>,
): Account[] =>
  accounts.map((a) => (link.has(a.key) ? { ...a, statedCardId: link.get(a.key)! } : a));

/** Every card of the person once. Where a figure has a source here, the card is one of:
 *  - a row of the plan's own card figures (a connected account, or a stated credit card
 *    the engine holds): the figure is the one the advice reads;
 *  - a stated card the engine does not hold (debit, or a credit card not in the figures):
 *    the figure is read from the catalogue row of the id the person stated.
 *  A stated debit card is the same card as a connected account only when the account
 *  matches no catalogue row, is of the same bank, and is the only such account; the
 *  stated card's figures then fill what the account row lacks. Anything less certain
 *  stays two rows: a wrong merge hides a card, a wrong split shows one extra row. */
export function ownCardRows(i: {
  criteria: readonly CardCriteriaRow[];
  accounts: readonly Account[];
  entries: readonly CatalogueEntryLike[];
  statedCredit: readonly string[];
  statedDebit: readonly string[];
  packages: ReadonlyMap<string, PackageSource>;
  labels: { otherCredit: string; otherDebit: string; unknown: string };
  /** Without it no row carries earnings. */
  earnings?: OwnCardEarningsInput;
}): OwnCardRow[] {
  const byId = new Map(i.entries.map((e) => [e.id, e]));
  const matcherId = catalogueIdByAccount(i.accounts, i.entries);
  const accountOf = new Map(i.accounts.map((a) => [a.key, a]));
  const idOf = (r: CardCriteriaRow): string | null =>
    r.cardKey.startsWith(STATED_CARD_PREFIX)
      ? r.cardKey.slice(STATED_CARD_PREFIX.length)
      : (matcherId.get(r.cardKey) ?? null);
  const kindOf = (r: CardCriteriaRow): OwnCardRow["kind"] => {
    if (r.cardKey.startsWith(STATED_CARD_PREFIX)) return "credit";
    const a = accountOf.get(r.cardKey);
    return a === undefined ? null : accountType(a) === "Creditcard" ? "credit" : "debit";
  };

  const linkOf = linkedDebitCards({
    accounts: i.criteria.flatMap((r) => accountOf.get(r.cardKey) ?? []),
    entries: i.entries,
    statedDebit: i.statedDebit,
  });

  const covered = new Set<string>([
    ...heldCatalogueIds([...i.accounts], i.entries),
    ...linkOf.values(),
  ]);
  for (const r of i.criteria) if (r.cardKey.startsWith(STATED_CARD_PREFIX)) covered.add(idOf(r)!);
  const stated = statedCardRows(
    i.statedCredit,
    i.statedDebit,
    covered,
    { credit: i.labels.otherCredit, debit: i.labels.otherDebit },
    i.labels.unknown,
    i.packages,
  );
  const statedById = (id: string) =>
    statedCardRows([], [id], new Set(), { credit: "", debit: "" }, "", i.packages)[0];

  const fromCriteriaRow = (r: CardCriteriaRow): OwnCardRow => {
    const entry = byId.get(idOf(r) ?? "");
    const fxCond = entry === undefined ? undefined : sourced(entry, "fxFeePct")?.conditions;
    const ptsCond = entry === undefined ? undefined : sourced(entry, "pointsPerEuro")?.conditions;
    const feeRow = entry === undefined ? null : yearlyFee(entry);
    const fee = feeFromCriteria(r);
    const withCond = (f: OwnFact, c: string | undefined): OwnFact =>
      f === null || f.assumed || c === undefined ? f : { ...f, conditions: c };
    const feeSame = fee !== null && feeRow !== null && feeRow.value === fee.value;
    const linkedId = linkOf.get(r.cardKey);
    const link = linkedId === undefined ? undefined : statedById(linkedId);
    const included = feeIncludedOfCard(linkedId, idOf(r));
    const account = accountOf.get(r.cardKey);
    const typedFee: OwnFact =
      account?.annualFeeCents === undefined
        ? null
        : {
            value: account.annualFeeCents,
            asOf: null,
            sourceUrl: null,
            assumed: false,
            byUser: true,
          };
    const base: OwnCardRow = {
      key: r.cardKey,
      // A connected account is named by its product once the catalogue knows it, so two
      // cards of one bank ("ING creditcard", "ING betaalpas") are not both called "ING".
      name: accountOf.has(r.cardKey) && entry !== undefined ? entry.product : r.name,
      kind: kindOf(r),
      comparable: true,
      fee: feeSame
        ? {
            ...fee,
            ...(feeRow.conditions === undefined ? {} : { conditions: feeRow.conditions }),
            ...(feeRow.billed === undefined ? {} : { billed: feeRow.billed }),
          }
        : fee,
      feeIncluded: null,
      feeAccountKey: account === undefined ? null : account.key,
      paymentDueDay: account?.paymentDueDay ?? null,
      fx: withCond(fromCriteria(r.fxFeePct), fxCond),
      points: withCond(fromCriteria(r.pointsPerEuro), ptsCond),
      cashback: fromCriteria(r.cashbackPct),
      expiry: r.pointsExpiry,
      earnings: null,
    };
    const withFee = (row: OwnCardRow): OwnCardRow =>
      included !== null
        ? { ...row, fee: null, feeIncluded: included }
        : { ...row, fee: row.fee ?? typedFee };
    const withEarnings = (row: OwnCardRow): OwnCardRow => {
      const e = i.earnings;
      if (e === undefined || account === undefined || row.kind !== "credit") return row;
      return {
        ...row,
        earnings: cardEarnings({
          ...e,
          account,
          pointsPerEuro: row.points === null || row.points.assumed ? null : row.points.value,
          cashbackPct: row.cashback === null || row.cashback.assumed ? null : row.cashback.value,
          programId: e.programOf(row.key),
          feeCents: row.feeIncluded !== null ? 0 : (row.fee?.value ?? null),
        }),
      };
    };
    if (link === undefined) return withEarnings(withFee(base));
    return withEarnings(
      withFee({
        ...base,
        name: link.name,
        fee: base.fee ?? fromStated(link.yearlyFee),
        fx: base.fx ?? fromStated(link.fxFeePct),
        points: base.points ?? fromStated(link.pointsPerEuro),
      }),
    );
  };

  const fromStatedRow = (r: ReturnType<typeof statedById> & object): OwnCardRow => {
    const comparable = r.id !== OTHER_CARD && byId.has(r.id);
    const included = feeIncludedOfCard(r.id);
    return {
      key: `${r.kind}:${r.id}`,
      name: r.name,
      kind: r.kind,
      comparable,
      fee: included === null ? fromStated(r.yearlyFee) : null,
      feeIncluded: included,
      feeAccountKey: null,
      paymentDueDay: null,
      fx: fromStated(r.fxFeePct),
      points: fromStated(r.pointsPerEuro),
      cashback: null,
      expiry: null,
      earnings: null,
    };
  };

  return [...i.criteria.map(fromCriteriaRow), ...stated.map(fromStatedRow)];
}

/** The header figure and the list are one number: the known fees of the listed cards, and
 *  the listed cards with an unknown fee. A card included in the bank package is a known 0:
 *  its package price is an account cost, not added here. No known fee at all is `null`, a
 *  known fee of 0 is 0. */
export function ownFeeTotals(rows: readonly OwnCardRow[]): {
  totalCents: number | null;
  notCounted: number;
} {
  const known = rows.flatMap((r) =>
    r.fee !== null ? [r.fee.value] : r.feeIncluded !== null ? [0] : [],
  );
  return {
    totalCents: known.length === 0 ? null : known.reduce((x, y) => x + y, 0),
    notCounted: rows.length - known.length,
  };
}

/** A field is shown only when at least one listed card has a value for it. */
export function shownFields(rows: readonly OwnCardRow[]) {
  const any = (f: (r: OwnCardRow) => unknown) => rows.some((r) => f(r) !== null);
  return {
    fee: any((r) => r.fee ?? r.feeIncluded ?? r.feeAccountKey),
    fx: any((r) => r.fx),
    points: any((r) => r.points),
    cashback: any((r) => r.cashback),
    expiry: any((r) => r.expiry),
  };
}
