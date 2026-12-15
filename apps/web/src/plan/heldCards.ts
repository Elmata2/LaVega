import {
  CATALOGUE_KINDS_FOR,
  STATED_CARD_NOT_CREDIT,
  STATED_CARD_OTHER,
  STATED_CARD_PREFIX,
  accountFees,
  TRAVEL_AGENT,
  accountCosts,
  accountLabel,
  accountType,
  bankNameMatches,
  factEntry,
  factNumber,
  feeIncludedIn,
  fxCaveat,
  heldCashbackOf,
  isCovered,
  isSpendable,
  issuerToBank,
  lastTermsCheckedForIssuer,
  normalizeComparisonText,
  productOf,
  type Account,
  type CatalogueEntryLike,
  type FeeIncluded,
  type HeldCardInput,
  type HeldCashback,
  type LearnedFact,
  type RewardsBalance,
} from "@lavega/core";
import { OTHER_CARD } from "../intake/wizard/cardOptions";
import { yearlyFee } from "./statedCards";

type Provenance = NonNullable<HeldCardInput["provenance"]>;

const norm = normalizeComparisonText;

/** The one answer to "is this card part of its bank's package price": the bank's own
 *  statement for the first catalogue id the row or column resolves to, else null. Both
 *  screens read a card row and a card column through this. */
export function feeIncludedOfCard(
  ...ids: readonly (string | null | undefined)[]
): FeeIncluded | null {
  const id = ids.find((x) => x !== null && x !== undefined);
  return id === undefined || id === null ? null : feeIncludedIn(id);
}

/** The catalogue row that describes this card: the row the fee matcher named,
 *  else the row whose product is exactly "<bank> <betaalpas|creditcard>". More
 *  than one candidate is no match: a wrong source is worse than none. */
function entryFor(
  account: Account,
  entries: readonly CatalogueEntryLike[],
  feeProductId: string | null,
): CatalogueEntryLike | null {
  if (feeProductId !== null) {
    const byId = entries.find((e) => e.id === feeProductId);
    if (byId !== undefined) return byId;
  }
  const want = norm(productOf(account));
  if (want === "") return null;
  const same = entries.filter((e) => norm(e.product) === want);
  return same.length === 1 ? same[0]! : null;
}

/** The one answer to "which catalogue row is this account": the card the person
 *  stated for it (a file import or the question in the plan) when that names a
 *  catalogue row, else the matcher's row, else null. */
function catalogueIdOf(
  account: Account,
  entries: readonly CatalogueEntryLike[],
  feeProductId: string | null,
): string | null {
  const stated = account.statedCardId;
  if (stated === STATED_CARD_OTHER || stated === STATED_CARD_NOT_CREDIT) return null;
  if (stated !== undefined && entries.some((e) => e.id === stated)) return stated;
  return entryFor(account, entries, feeProductId)?.id ?? null;
}

type CostOf = ReturnType<typeof accountCosts>["rows"][number]["cost"];

const feeProductIdOf = (cost: CostOf | undefined): string | null =>
  cost?.kind === "known" && cost.matchedBy === "product-name" ? cost.fee.productId : null;

/** The catalogue ids that the person's card accounts already resolve to, by the
 *  same matcher the held-card list uses. A stated card with one of these ids is
 *  that held card and is not listed a second time. */
export function heldCatalogueIds(
  accounts: readonly Account[],
  entries: readonly CatalogueEntryLike[],
): Set<string> {
  const cards = accounts.filter(isSpendable);
  const costs = new Map(accountCosts(cards, entries).rows.map((r) => [r.account.key, r.cost]));
  const ids = new Set<string>();
  for (const account of cards) {
    const id = catalogueIdOf(account, entries, feeProductIdOf(costs.get(account.key)));
    if (id !== null) ids.add(id);
  }
  return ids;
}

/** The catalogue id of each given account, by the matcher `heldCatalogueIds`
 *  uses; null when none is known. A card the person named for the account counts
 *  even when this screen's catalogue lacks the row: the plan's advice holds that
 *  id too. Lets a screen tie an account to the advice's card tile instead of
 *  guessing from a name. */
export function catalogueIdByAccount(
  accounts: readonly Account[],
  entries: readonly CatalogueEntryLike[],
): Map<string, string | null> {
  const costs = new Map(accountCosts(accounts, entries).rows.map((r) => [r.account.key, r.cost]));
  const idOf = (a: Account): string | null => {
    const stated = a.statedCardId;
    if (stated !== undefined && stated !== STATED_CARD_OTHER && stated !== STATED_CARD_NOT_CREDIT) {
      return stated;
    }
    return catalogueIdOf(a, entries, feeProductIdOf(costs.get(a.key)));
  };
  return new Map(accounts.map((a) => [a.key, idOf(a)]));
}

/** A covered catalogue figure with the date and source it carries; anything
 *  else gives nothing, and the plan then shows the figure as unknown. */
function sourced(
  entry: CatalogueEntryLike | null,
  key: "fxFeePct" | "pointsPerEuro" | "interestPct",
): {
  value: number;
  provenance: { asOf: string; sourceUrl: string | null };
  conditions: string | null;
} | null {
  const v = entry?.fields?.[key];
  if (v === undefined || !isCovered(v) || typeof v.value !== "number") return null;
  return {
    value: v.value,
    provenance: { asOf: v.checkedAt, sourceUrl: v.sourceUrl ?? null },
    conditions: v.conditions ?? null,
  };
}

/** The held card's fx surcharge has a limit or a cap in the catalogue text (the travel
 *  block's own reader, `fxCaveat`): only true when the figure is a covered one. */
const fxCaveatOf = (fx: { conditions: string | null } | null): Pick<HeldCardInput, "fxCaveat"> =>
  fx !== null && fxCaveat(fx.conditions) !== null ? { fxCaveat: true } : {};

/** The rewards programme whose name the card's bank-and-name contains, when
 *  exactly one does. Null otherwise. */
function programFor(account: Account, rewards: readonly RewardsBalance[]): string | null {
  const hay = ` ${norm(`${account.bank ?? ""} ${account.name}`)} `;
  const hits = rewards.filter((r) => {
    const name = norm(r.program);
    return name !== "" && hay.includes(` ${name} `);
  });
  return hits.length === 1 ? hits[0]!.id : null;
}

/** A card the person stated, as a held row: no account and no learned cashback
 *  fact. `cashback` defaults to unknown, never an assumed zero; the plan passes
 *  the figure the comparison uses (`statedCashback`). */
export function statedHeldCard(
  entry: CatalogueEntryLike,
  cashback: HeldCashback = { tier: "onbekend", reason: "soort-onbekend" },
): HeldCardInput {
  const fx = sourced(entry, "fxFeePct");
  const pts = sourced(entry, "pointsPerEuro");
  const provenance: Provenance = {
    ...(fx === null ? {} : { fxFeePct: fx.provenance }),
    ...(pts === null ? {} : { pointsPerEuro: pts.provenance }),
  };
  const interest = sourced(entry, "interestPct");
  return {
    accountKey: `${STATED_CARD_PREFIX}${entry.id}`,
    label: entry.product,
    cashback,
    fee: accountFees([entry])[0] ?? null,
    fxFeePct: fx?.value ?? null,
    ...fxCaveatOf(fx),
    pointsPerEuro: pts?.value ?? null,
    programId: null,
    ...(interest === null ? {} : { interestPct: interest.value }),
    ...(Object.keys(provenance).length === 0 ? {} : { provenance }),
  };
}

/** The catalogue's own cashback figure for a card, when it is covered (value,
 *  source and date), in the shape a learned fact has. */
function catalogueCashbackFact(
  entry: CatalogueEntryLike | null,
): { pct: number; source: "agent"; updatedAt: string } | null {
  const v = entry?.fields?.cashbackPct;
  return v !== undefined && isCovered(v) && typeof v.value === "number" && v.value >= 0
    ? { pct: v.value, source: "agent", updatedAt: v.checkedAt }
    : null;
}

/** The cashback of a stated credit card, by the rule the comparison reads it
 *  with: a covered catalogue figure is measured, else the same assumption gate
 *  (`mayAssumeNoCashback`, through `heldCashbackOf`) gives an assumed zero or
 *  unknown. The person's assumption switch still turns the assumed zero off. */
function statedCashback(
  entry: CatalogueEntryLike,
  entries: readonly CatalogueEntryLike[],
  assumptionOn: boolean,
): HeldCashback {
  const issuer = entry.issuer ?? "";
  return heldCashbackOf({
    issuer,
    kind: entry.kind ?? "",
    productName: entry.product,
    fact: catalogueCashbackFact(entry),
    assumptionOn,
    lastCheckedAt: lastTermsCheckedForIssuer(entries, issuer, CATALOGUE_KINDS_FOR.creditcard),
  });
}

/** The current-account and package rows of a bank whose price the catalogue holds. */
export function packagesOfBank(
  bank: string | undefined,
  entries: readonly CatalogueEntryLike[],
): CatalogueEntryLike[] {
  const own = bank?.trim() ?? "";
  if (own === "") return [];
  return entries.filter(
    (e) =>
      (e.kind === "betaalrekening" || e.kind === "betaalpakket") &&
      yearlyFee(e) !== null &&
      bankNameMatches(issuerToBank(e.issuer ?? ""), own),
  );
}

/** The package the person stated for this account's bank, with its yearly price and source.
 *  Exactly one stated package of the bank: then that is the account's package. Zero, two or
 *  more: null, never a guess. */
export function statedPackageOf(i: {
  bank: string | undefined;
  statedPackageIds: readonly string[];
  entries: readonly CatalogueEntryLike[];
}): { id: string; name: string; yearlyCents: number; sourceUrl: string } | null {
  const ids = new Set(i.statedPackageIds);
  const stated = packagesOfBank(i.bank, i.entries).filter((e) => ids.has(e.id));
  const fee = stated.length === 1 ? yearlyFee(stated[0]!) : null;
  return fee === null
    ? null
    : {
        id: stated[0]!.id,
        name: stated[0]!.product,
        yearlyCents: fee.value,
        sourceUrl: fee.sourceUrl,
      };
}

/** The stated packages after the person picks `id` for `bank`: that bank's other packages
 *  go, every other bank's stay. */
export function withPickedPackage(
  stated: readonly string[],
  bank: string,
  id: string,
  entries: readonly CatalogueEntryLike[],
): string[] {
  const ofBank = new Set(packagesOfBank(bank, entries).map((e) => e.id));
  return [...stated.filter((x) => x !== id && !ofBank.has(x)), id];
}

/** What a held payment account shows as its fee, foreign-payment surcharge and cashback,
 *  read from the plan's held card (`buildHeldCards`) so Optimalisatie and the plan agree.
 *  Fee: what the person typed, then the measured cost lane, then the catalogue. A card
 *  included in the bank's package has only the package price: the measured cost lane, else
 *  the package the person stated (`statedPackageOf`). Cashback and fx come from the plan's
 *  card; a missing fact stays null, never a zero. */
export function ownCardFacts(i: {
  typedFeeCents: number | undefined;
  costYearlyCents: number | null;
  plan: HeldCardInput | undefined;
  /** Yearly price of the package the person stated for this bank, when exactly one. */
  statedPackageCents?: number | null;
}): { feeYearlyCents: number | null; cashback: HeldCashback | null; fxFeePct: number | null } {
  // A card included in its bank's package has no price of its own: only the package price
  // speaks, never a typed or catalogue card fee (as `ownCardRows` reads it). A measured cost
  // beats the stated package.
  const packaged = feeIncludedOfCard(i.plan?.catalogueId) !== null;
  return {
    feeYearlyCents: packaged
      ? (i.costYearlyCents ?? i.statedPackageCents ?? null)
      : (i.typedFeeCents ?? i.costYearlyCents ?? i.plan?.fee?.amount.perYearCents ?? null),
    cashback: i.plan?.cashback ?? null,
    fxFeePct: i.plan?.fxFeePct ?? null,
  };
}

/** The cards the cards section works on. The cashback state is derived exactly
 *  as Optimalisatie derives it (this is the only place the web layer touches
 *  `heldCashbackOf` for the plan); the fee comes from the same matcher as the
 *  costs lane; fx fee and points rate carry the catalogue row's date and
 *  source, or are left out. */
export function buildHeldCards(i: {
  accounts: Account[];
  facts: readonly LearnedFact[];
  entries: readonly CatalogueEntryLike[];
  rewards: RewardsBalance[];
  assumptionOn: boolean;
  /** Catalogue ids of credit cards the person stated; "other" is skipped. */
  statedCreditIds?: readonly string[];
}): HeldCardInput[] {
  const cards = i.accounts.filter(isSpendable);
  const costs = new Map(accountCosts(cards, i.entries).rows.map((r) => [r.account.key, r.cost]));
  const interestOf = (entry: CatalogueEntryLike | null): Pick<HeldCardInput, "interestPct"> => {
    const v = sourced(entry, "interestPct");
    return v === null ? {} : { interestPct: v.value };
  };
  const bank = cards.map((account) => {
    const product = productOf(account);
    const fact = factEntry(i.facts, TRAVEL_AGENT, product, "cashbackPct");
    const pct = product ? factNumber(i.facts, TRAVEL_AGENT, product, "cashbackPct") : null;
    const kind = accountType(account) === "Creditcard" ? "creditcard" : "betaalpas";
    const cost = costs.get(account.key);
    const catalogueId = catalogueIdOf(account, i.entries, feeProductIdOf(cost));
    const entry = i.entries.find((e) => e.id === catalogueId) ?? null;
    // What the person typed wins; else the catalogue's covered figure, as the comparison reads it.
    const cashback = heldCashbackOf({
      issuer: account.bank ?? "",
      kind,
      productName: product,
      fact:
        pct !== null && fact
          ? { pct, source: fact.source, updatedAt: fact.updatedAt }
          : catalogueCashbackFact(entry),
      assumptionOn: i.assumptionOn,
      lastCheckedAt: lastTermsCheckedForIssuer(
        i.entries,
        account.bank ?? "",
        CATALOGUE_KINDS_FOR[kind],
      ),
    });
    // The fee lane prices a current account by current-account rows only, so a debit card
    // the person named for it (a "betaalpas" row) never matches there. The named row's own
    // fee is read directly: the person said which card this is.
    const namedEntry = account.statedCardId === catalogueId ? entry : null;
    const fee =
      cost?.kind === "known"
        ? cost.matchedBy === "product-name"
          ? cost.fee
          : (cost.agreeing[0] ?? null)
        : namedEntry === null
          ? null
          : (accountFees([namedEntry])[0] ?? null);
    const fx = sourced(entry, "fxFeePct");
    const pts = sourced(entry, "pointsPerEuro");
    // Valuta and the travel block read the learned fact (a correction outranks the
    // catalogue); the plan reads the catalogue. Where the two differ the plan says so.
    const factFx = product ? factNumber(i.facts, TRAVEL_AGENT, product, "fxFeePct") : null;
    const fxFactDiffers = factFx !== null && (fx === null || Math.abs(factFx - fx.value) > 1e-9);
    const provenance: Provenance = {
      ...(fx === null ? {} : { fxFeePct: fx.provenance }),
      ...(pts === null ? {} : { pointsPerEuro: pts.provenance }),
    };
    return {
      accountKey: account.key,
      label: accountLabel(account),
      catalogueId,
      ...(account.statedCardId === undefined && catalogueId === null
        ? { unnamed: true as const }
        : {}),
      cashback,
      fee,
      fxFeePct: fx?.value ?? null,
      ...fxCaveatOf(fx),
      ...(fxFactDiffers && factFx !== null ? { fxFactDiffers, fxFactPct: factFx } : {}),
      pointsPerEuro: pts?.value ?? null,
      programId: programFor(account, i.rewards),
      ...interestOf(entry),
      ...(Object.keys(provenance).length === 0 ? {} : { provenance }),
    };
  });
  const held = heldCatalogueIds(i.accounts, i.entries);
  const byId = new Map(i.entries.map((e) => [e.id, e]));
  // A stated card has no account and no learned cashback fact: its cashback is
  // read the way the comparison reads it (see `statedCashback`).
  const stated = [...new Set(i.statedCreditIds ?? [])].flatMap((id): HeldCardInput[] => {
    const entry = byId.get(id);
    if (id === OTHER_CARD || entry === undefined || held.has(id)) return [];
    return [statedHeldCard(entry, statedCashback(entry, i.entries, i.assumptionOn))];
  });
  return [...bank, ...stated];
}
