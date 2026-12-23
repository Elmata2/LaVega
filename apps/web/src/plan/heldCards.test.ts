import { describe, expect, test } from "vitest";
import {
  accountFees,
  computeCards,
  computeCardAdvice,
  emptyPlanPreferences,
  CATALOGUE_KINDS_FOR,
  TRAVEL_AGENT,
  factEntry,
  factId,
  factNumber,
  heldCashbackOf,
  lastTermsCheckedForIssuer,
  productOf,
  ownAccounts,
  planProfileOf,
  rankFxRoutes,
  rankSpendOptions,
  type Account,
  type CatalogueEntryLike,
  type HeldCardInput,
  type LearnedFact,
  type Tx,
  type RewardsBalance,
} from "@lavega/core";
import { CATALOGUE_ENTRIES } from "../catalogue-rates";
import {
  buildHeldCards,
  heldCatalogueIds,
  ownCardFacts,
  packagesOfBank,
  statedHeldCard,
  statedPackageOf,
  withPickedPackage,
} from "./heldCards";
import { linkedDebitCards, ownCardRows, ownFeeTotals, withLinkedDebitCards } from "./ownCards";

const acct = (key: string, o: Partial<Account> = {}): Account => ({
  key,
  iban: "",
  name: key,
  bank: "ING",
  entity: "Prive",
  currency: "EUR",
  balance: null,
  ...o,
});

const ING = acct("ing-pas", { name: "Betaalrekening", bank: "ING" });
const ABN = acct("abn-cc", { name: "Creditcard", bank: "ABN AMRO", type: "Creditcard" });
const SAVINGS = acct("ing-save", { name: "Spaarrekening", bank: "ING", type: "Spaarrekening" });

const fact = (subject: string, value: string): LearnedFact => ({
  id: factId(TRAVEL_AGENT, subject, "cashbackPct"),
  agent: TRAVEL_AGENT,
  subject,
  key: "cashbackPct",
  value,
  source: "user",
  updatedAt: "2026-09-01",
});

const base = { entries: CATALOGUE_ENTRIES, rewards: [] as RewardsBalance[] };

/** Catalogue rows written out for the numbers and condition text the own-cards foreign
 *  line is asserted on, so a weekly catalogue refresh cannot move these tests. The ids
 *  are real; the rates and the conditions text are fixed here. */
const fxRow = (
  id: string,
  product: string,
  issuer: string,
  kind: "betaalpas" | "creditcard",
  pct: number,
  conditions = "Card payments in a foreign currency.",
): (typeof CATALOGUE_ENTRIES)[number] =>
  ({
    id,
    product,
    issuer,
    kind,
    fields: {
      fxFeePct: {
        value: pct,
        route: "provider-page",
        sourceUrl: "https://example.test/terms",
        checkedAt: "2026-10-01",
        conditions,
        conditionsKnown: true,
      },
    },
  }) as (typeof CATALOGUE_ENTRIES)[number];
const FIXTURE_ENTRIES = [
  fxRow("rabobank-betaalpas", "Rabobank betaalpas", "Rabobank", "betaalpas", 1.4),
  fxRow("ing-betaalpas", "ING betaalpas", "ING", "betaalpas", 1.4),
  fxRow("ing-creditcard", "ING creditcard", "ING", "creditcard", 2),
  fxRow("trade-republic-betaalpas", "Trade Republic betaalpas", "Trade Republic", "betaalpas", 0),
  fxRow(
    "american-express-business-gold-card",
    "American Express Business Gold Card",
    "American Express",
    "creditcard",
    2.5,
  ),
  fxRow(
    "revolut-standard-betaalpas",
    "Revolut Standard betaalpas",
    "Revolut",
    "betaalpas",
    1,
    "Applies only above the monthly exchange limit.",
  ),
  fxRow(
    "ing-platinumcard",
    "ING platinum card",
    "ING",
    "creditcard",
    2,
    "Charged above the monthly allowance.",
  ),
  fxRow("bunq-creditcard", "bunq creditcard", "bunq", "creditcard", 0.5),
];

/** What Optimalisatie.tsx derives for one spendable account, written out. */
function optimalisatieDerivation(a: Account, facts: LearnedFact[], assumptionOn: boolean) {
  const product = productOf(a);
  const f = factEntry(facts, TRAVEL_AGENT, product, "cashbackPct");
  const pct = factNumber(facts, TRAVEL_AGENT, product, "cashbackPct");
  const kind = a.type === "Creditcard" ? "creditcard" : "betaalpas";
  return heldCashbackOf({
    issuer: a.bank ?? "",
    kind,
    productName: product,
    fact: pct !== null && f ? { pct, source: f.source, updatedAt: f.updatedAt } : null,
    assumptionOn,
    lastCheckedAt: lastTermsCheckedForIssuer(
      CATALOGUE_ENTRIES,
      a.bank ?? "",
      CATALOGUE_KINDS_FOR[kind],
    ),
  });
}

test("held cards: only payment instruments, with the cashback state Optimalisatie derives", () => {
  const facts = [fact("ING betaalpas", "0,5")];
  for (const assumptionOn of [true, false]) {
    const cards = buildHeldCards({ ...base, accounts: [ING, ABN, SAVINGS], facts, assumptionOn });
    expect(cards.map((c) => c.accountKey)).toEqual(["ing-pas", "abn-cc"]);
    expect(cards[0]!.cashback).toEqual(optimalisatieDerivation(ING, facts, assumptionOn));
    expect(cards[1]!.cashback).toEqual(optimalisatieDerivation(ABN, facts, assumptionOn));
  }
});

test("no measured cashback and the assumption off keeps the cashback tier unknown, never a zero", () => {
  const [card] = buildHeldCards({ ...base, accounts: [ING], facts: [], assumptionOn: false });
  expect(card!.cashback).toEqual({ tier: "uitgezet" });
});

test("a typed cashback figure wins over the assumption", () => {
  const [card] = buildHeldCards({
    ...base,
    accounts: [ING],
    facts: [fact("ING betaalpas", "1,5")],
    assumptionOn: true,
  });
  expect(card!.cashback).toMatchObject({ tier: "gemeten", pct: 1.5 });
});

test("fx fee and points rate come from the catalogue row with their date and source", () => {
  const cards = buildHeldCards({ ...base, accounts: [ING, ABN], facts: [], assumptionOn: true });
  const ing = cards[0]!;
  expect(ing.fxFeePct).toBe(1.4);
  expect(ing.provenance?.fxFeePct?.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(ing.provenance?.fxFeePct?.sourceUrl).toMatch(/^https:/);
  // ING's betaalpas row has no points rate: nothing is invented.
  expect(ing.pointsPerEuro).toBeNull();
  expect(ing.provenance?.pointsPerEuro).toBeUndefined();
  const abn = cards[1]!;
  expect(typeof abn.fxFeePct).toBe("number");
  expect(typeof abn.pointsPerEuro).toBe("number");
  expect(abn.provenance?.pointsPerEuro?.sourceUrl).toMatch(/^https:/);
});

test("a card with no catalogue row gets no figures and no provenance", () => {
  const odd = acct("odd", { name: "Pas", bank: "Onbekende Bank" });
  const [card] = buildHeldCards({ ...base, accounts: [odd], facts: [], assumptionOn: true });
  expect(card).toMatchObject({ fxFeePct: null, pointsPerEuro: null, fee: null, programId: null });
  expect(card!.provenance).toBeUndefined();
});

test("a rewards programme is linked only when exactly one name appears in the card", () => {
  const amex = acct("amex", {
    name: "Amex Membership",
    bank: "American Express",
    type: "Creditcard",
  });
  const mr: RewardsBalance = {
    id: "amex-membership",
    program: "Amex Membership",
    points: 100,
    updatedAt: "2026-10-01",
  };
  const other: RewardsBalance = {
    id: "flying-blue",
    program: "Flying Blue",
    points: 5,
    updatedAt: "2026-10-01",
  };
  const [linked] = buildHeldCards({
    ...base,
    accounts: [amex],
    facts: [],
    rewards: [mr, other],
    assumptionOn: true,
  });
  expect(linked!.programId).toBe("amex-membership");
  const [none] = buildHeldCards({
    ...base,
    accounts: [amex],
    facts: [],
    rewards: [other],
    assumptionOn: true,
  });
  expect(none!.programId).toBeNull();
});

test("a bank card the catalogue knows carries its catalogue id; one it does not know carries null", () => {
  const known = acct("abn-cc2", { name: "creditcard", bank: "ABN AMRO", type: "Creditcard" });
  const unknown = acct("x", { name: "Mijn eigen pas", bank: "Onbekende Bank" });
  const cards = buildHeldCards({
    ...base,
    accounts: [known, unknown],
    facts: [],
    assumptionOn: false,
  });
  expect(cards[0]!.catalogueId).toBe("abn-amro-creditcard");
  expect(cards[1]!.catalogueId).toBeNull();
});

test("a file-fed account with statedCardId gets that catalogue id", () => {
  const fed = acct("fed", {
    name: "Mijn kaart",
    bank: "Onbekende Bank",
    statedCardId: "abn-amro-creditcard",
  });
  const [card] = buildHeldCards({ ...base, accounts: [fed], facts: [], assumptionOn: false });
  expect(card!.catalogueId).toBe("abn-amro-creditcard");
  expect(heldCatalogueIds([fed], CATALOGUE_ENTRIES).has("abn-amro-creditcard")).toBe(true);
});

test("statedCardId wins over a name match", () => {
  const both = acct("both", {
    name: "creditcard",
    bank: "ABN AMRO",
    type: "Creditcard",
    statedCardId: "ing-creditcard",
  });
  const [card] = buildHeldCards({ ...base, accounts: [both], facts: [], assumptionOn: false });
  expect(card!.catalogueId).toBe("ing-creditcard");
  const ids = heldCatalogueIds([both], CATALOGUE_ENTRIES);
  expect(ids.has("ing-creditcard")).toBe(true);
  expect(ids.has("abn-amro-creditcard")).toBe(false);
});

test("a statedCardId that names no catalogue row falls through to the name match", () => {
  const stray = acct("stray", {
    name: "creditcard",
    bank: "ABN AMRO",
    type: "Creditcard",
    statedCardId: "no-such-card",
  });
  const [card] = buildHeldCards({ ...base, accounts: [stray], facts: [], assumptionOn: false });
  expect(card!.catalogueId).toBe("abn-amro-creditcard");
});

test("#369-2: an account answered as another or not a credit card is not matched by name", () => {
  for (const statedCardId of ["other", "not-credit"]) {
    const named = acct("named", {
      name: "creditcard",
      bank: "ABN AMRO",
      type: "Creditcard",
      statedCardId,
    });
    const [card] = buildHeldCards({ ...base, accounts: [named], facts: [], assumptionOn: false });
    expect(card!.catalogueId).toBeNull();
  }
});

test("a card account with no match has catalogueId null", () => {
  const odd = acct("odd", { name: "Pas", bank: "Onbekende Bank" });
  const [card] = buildHeldCards({ ...base, accounts: [odd], facts: [], assumptionOn: false });
  expect(card!.catalogueId).toBeNull();
});

test("only an account card with no match and no answer is unnamed", () => {
  const build = (o: Partial<Account>) =>
    buildHeldCards({
      ...base,
      accounts: [acct("odd", { name: "Pas", bank: "Onbekende Bank", ...o })],
      facts: [],
      assumptionOn: false,
    })[0]!;
  expect(build({}).unnamed).toBe(true);
  expect(build({ statedCardId: "other" }).unnamed).toBeUndefined();
  expect(build({ bank: "ING" }).unnamed).toBeUndefined();
  const entry = CATALOGUE_ENTRIES.find((e) => e.id === "abn-amro-creditcard")!;
  expect(statedHeldCard(entry).unnamed).toBeUndefined();
});

test("an unmatched debit account named under Betaalpassen is linked to its catalogue row", () => {
  const revolut = acct("rev", { name: "Pas", bank: "Revolut" });
  const accounts = [revolut];
  const statedDebit = ["revolut-standard-betaalpas"];
  const build = (as: Account[]) =>
    buildHeldCards({ ...base, accounts: as, facts: [], assumptionOn: false })[0]!;
  expect(build(accounts).unnamed).toBe(true);
  const link = linkedDebitCards({ accounts, entries: CATALOGUE_ENTRIES, statedDebit });
  const card = build(withLinkedDebitCards(accounts, link));
  expect(card).toMatchObject({ catalogueId: "revolut-standard-betaalpas", fxFeePct: 1 });
  expect(card.unnamed).toBeUndefined();
});

test("stated credit cards are added with catalogue facts; held and other ones are not", () => {
  const abnCard = buildHeldCards({ ...base, accounts: [ABN], facts: [], assumptionOn: true });
  const abnEntry = CATALOGUE_ENTRIES.find((e) => e.id === "abn-amro-creditcard")!;
  expect(abnEntry).toBeDefined();
  // not held: added once, with the catalogue's fx fee and its source
  const out = buildHeldCards({
    ...base,
    accounts: [],
    facts: [],
    assumptionOn: true,
    statedCreditIds: ["abn-amro-creditcard", "abn-amro-creditcard", "other", "gone-id"],
  });
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({
    accountKey: "stated:abn-amro-creditcard",
    label: abnEntry.product,
    fxFeePct: 2,
    // the comparison assumes 0% for an ordinary Dutch issuer, so the stated row does too (C2)
    cashback: { tier: "aangenomen", pct: 0 },
    provenance: { fxFeePct: { asOf: expect.any(String) } },
  });
  // also in bank data: counts once (the bank one)
  const both = buildHeldCards({
    ...base,
    accounts: [ABN],
    facts: [],
    assumptionOn: true,
    statedCreditIds: ["abn-amro-creditcard"],
  });
  expect(both).toHaveLength(1);
  expect(both[0]!.accountKey).toBe("abn-cc");
  expect(abnCard).toHaveLength(1);
});

test("without stated cards the output is the bank cards only", () => {
  const a = buildHeldCards({ ...base, accounts: [ABN], facts: [], assumptionOn: true });
  const b = buildHeldCards({
    ...base,
    accounts: [ABN],
    facts: [],
    assumptionOn: true,
    statedCreditIds: [],
  });
  expect(b).toEqual(a);
});

test("an account named like a bunq plan reaches the card advice as a plan the rate holds on", () => {
  // The real caller path: the account becomes a held card (buildHeldCards), its
  // catalogue id goes into heldIds (cards.ts), and the advice must see the plan.
  const bunq = (name: string, o: Partial<Account> = {}) =>
    acct("bunq-" + name, { name, bank: "bunq", ...o });
  const ids = (a: Account) =>
    buildHeldCards({
      accounts: [a],
      facts: [],
      entries: CATALOGUE_ENTRIES,
      rewards: [],
      assumptionOn: false,
    }).flatMap((c) => (c.catalogueId ? [c.catalogueId] : []));
  const heldIds = [
    ...ids(bunq("bunq Core")),
    ...ids(bunq("x", { statedCardId: "bunq-free-betaalpas" })),
  ];
  expect(heldIds).toEqual(["bunq-core", "bunq-free-betaalpas"]);
  const note = (held: string[]) =>
    computeCardAdvice({
      spend: { windowCents: 600_000, months: 6, foreignCents: 60_000, excludedForeignCount: 0 },
      catalogue: CATALOGUE_ENTRIES,
      heldIds: held,
      hasOtherCard: false,
      cardBalances: [],
      cardRepayment: null,
      rewards: [],
      preferences: emptyPlanPreferences(),
      rates: [],
      buffer: null,
      asOf: "2026-12-02",
    }).options.find((o) => o.cardId === "bunq-creditcard")!.feeNote;
  expect(note(["bunq-creditcard", ...ids(bunq("bunq Core"))])).toMatchObject({
    applied: false,
    seenPlan: "paid",
  });
  expect(
    note(["bunq-creditcard", ...ids(bunq("x", { statedCardId: "bunq-free-betaalpas" }))]),
  ).toMatchObject({
    applied: true,
    seenPlan: "free",
  });
});

test("a linked ING credit-card account keeps its closed card as the held card, in the advice", () => {
  // Real caller path: account -> buildHeldCards -> catalogue id -> heldIds -> advice. Same on master.
  const ing = (name: string, o: Partial<Account> = {}) =>
    acct("ing-" + name, { name, bank: "ING", type: "Creditcard", ...o });
  const idOf = (a: Account) =>
    buildHeldCards({
      accounts: [a],
      facts: [],
      entries: CATALOGUE_ENTRIES,
      rewards: [],
      assumptionOn: false,
    }).map((c) => c.catalogueId);
  // A card named for what it is, or stated, resolves to the old row; a generic name to ing-creditcard.
  expect(idOf(ing("Platinumcard"))).toEqual(["ing-platinumcard"]);
  expect(idOf(ing("x", { statedCardId: "ing-platinumcard" }))).toEqual(["ing-platinumcard"]);
  expect(idOf(ing("Creditcard"))).toEqual(["ing-creditcard"]);
  const advice = (heldIds: string[]) =>
    computeCardAdvice({
      spend: { windowCents: 600_000, months: 6, foreignCents: 60_000, excludedForeignCount: 0 },
      catalogue: CATALOGUE_ENTRIES,
      heldIds,
      hasOtherCard: false,
      cardBalances: [],
      cardRepayment: null,
      rewards: [],
      preferences: emptyPlanPreferences(),
      rates: [],
      buffer: null,
      asOf: "2026-12-02",
    });
  const old = advice(["ing-creditcard"]);
  expect(old.baseline.kind).toBe("best-held");
  expect(old.options.find((o) => o.cardId === "ing-creditcard")?.held).toBe(true);
  const plat = advice(["ing-platinumcard"]);
  // No points figure, but ING points have no cash value (owner, 2 Dec 2026): ranked, held,
  // never "not in the catalogue".
  expect(plat.options.find((o) => o.cardId === "ing-platinumcard")?.held).toBe(true);
  if (plat.baseline.kind === "unknown")
    for (const b of plat.baseline.blockers) expect(b.reasons).not.toContain("not-in-catalogue");
});

test("a stated credit card's cashback is the one the comparison uses, for every catalogue credit card (C2)", () => {
  const credit = CATALOGUE_ENTRIES.filter((e) => e.kind === "creditcard");
  let compared = 0;
  for (const e of credit) {
    const [held] = buildHeldCards({
      ...base,
      accounts: [],
      facts: [],
      assumptionOn: true,
      statedCreditIds: [e.id],
    });
    const advice = computeCardAdvice({
      spend: { windowCents: 600_000, months: 6, foreignCents: 0, excludedForeignCount: 0 },
      catalogue: CATALOGUE_ENTRIES,
      heldIds: [e.id],
      hasOtherCard: false,
      cardBalances: [],
      cardRepayment: null,
      rewards: [],
      preferences: emptyPlanPreferences(),
      rates: [],
      buffer: null,
      asOf: "2026-12-02",
    });
    const opt = [...advice.options, ...advice.notComparable].find((o) => o.cardId === e.id);
    if (opt === undefined) continue;
    const tier = { measured: "gemeten", assumed: "aangenomen", unknown: "onbekend" }[
      opt.cashbackTier
    ];
    expect(held!.cashback.tier, e.id).toBe(tier);
    if (opt.cashbackPct !== null)
      expect(held!.cashback, e.id).toMatchObject({ pct: opt.cashbackPct });
    compared += 1;
  }
  expect(compared).toBeGreaterThan(20);
});

test("a stated credit card with the assumption off keeps its cashback unknown, never a zero (C2)", () => {
  const [card] = buildHeldCards({
    ...base,
    accounts: [],
    facts: [],
    assumptionOn: false,
    statedCreditIds: ["ing-creditcard"],
  });
  expect(card!.cashback).toEqual({ tier: "uitgezet" });
});

test("an account-held credit card reads its cashback the way a stated one does (C2)", () => {
  const credit = CATALOGUE_ENTRIES.filter((e) => e.kind === "creditcard");
  let compared = 0;
  for (const e of credit) {
    const a = acct("held", {
      name: e.product,
      bank: e.issuer ?? "",
      type: "Creditcard",
      statedCardId: e.id,
    });
    const [viaAccount] = buildHeldCards({ ...base, accounts: [a], facts: [], assumptionOn: true });
    const [viaStated] = buildHeldCards({
      ...base,
      accounts: [],
      facts: [],
      assumptionOn: true,
      statedCreditIds: [e.id],
    });
    if (viaAccount === undefined || viaStated === undefined) continue;
    expect(viaAccount.catalogueId, e.id).toBe(e.id);
    expect(viaAccount.cashback.tier, e.id).toBe(viaStated.cashback.tier);
    expect(viaAccount.cashback, e.id).toMatchObject(
      viaStated.cashback.tier === "gemeten" || viaStated.cashback.tier === "aangenomen"
        ? { pct: viaStated.cashback.pct }
        : {},
    );
    compared += 1;
  }
  expect(compared).toBeGreaterThan(20);
});

test("a learned cashback fact still wins over the catalogue figure for an account-held card (C2)", () => {
  const a = acct("held", {
    name: "Gold Card",
    bank: "American Express",
    type: "Creditcard",
    statedCardId: "american-express-gold-card",
  });
  const [card] = buildHeldCards({
    ...base,
    accounts: [a],
    facts: [fact(productOf(a), "2")],
    assumptionOn: true,
  });
  expect(card!.cashback).toMatchObject({ tier: "gemeten", pct: 2 });
});

test("a card whose surcharge has a limit or a cap in the catalogue text is marked, a plain one is not", () => {
  const held = (id: string, type?: Account["type"]) =>
    buildHeldCards({
      ...base,
      entries: FIXTURE_ENTRIES,
      accounts: [acct("k", { name: id, bank: "Zz", ...(type ? { type } : {}), statedCardId: id })],
      facts: [],
      assumptionOn: false,
    })[0]!;
  // Revolut: 1% only above a monthly limit, on weekends.
  expect(held("revolut-standard-betaalpas").fxCaveat).toBe(true);
  expect(held("ing-platinumcard", "Creditcard").fxCaveat).toBe(true);
  for (const id of ["rabobank-betaalpas", "ing-betaalpas", "ing-creditcard"])
    expect(held(id).fxCaveat).toBeFalsy();
  expect(held("american-express-business-gold-card", "Creditcard").fxCaveat).toBeFalsy();
  // No catalogue row: no text, nothing marked.
  expect(held("not-a-card").fxCaveat).toBeFalsy();
});

// The own-cards foreign line on the real catalogue rows, synthetic amounts.
const MONTHS = Array.from(
  { length: 12 },
  (_, n) => `${2025 + Math.floor((9 + n) / 12)}-${String(((9 + n) % 12) + 1).padStart(2, "0")}`,
);
const tx = (accountKey: string, date: string, amount: number, o: Partial<Tx> = {}): Tx => ({
  id: `${accountKey}-${date}-${amount}-${o.currency ?? "EUR"}`,
  accountKey,
  date,
  amount,
  currency: "EUR",
  counterparty: "Shop",
  description: "",
  category: "Boodschappen",
  manual: false,
  ...o,
});
const heldAccounts = (held: HeldSpec[]): Account[] =>
  held.map((h) =>
    acct(h.key, {
      name: h.bank,
      bank: h.bank,
      statedCardId: h.id,
      balance: 0,
      balanceDate: "2026-10-20",
      ...(h.credit ? { type: "Creditcard" as const } : {}),
    }),
  );
type HeldSpec = { key: string; id: string; bank: string; credit?: boolean; perMonth: number };
function foreignLine(held: HeldSpec[], foreignOn: string | null, facts: LearnedFact[] = []) {
  const accounts = heldAccounts(held);
  const txs = [
    ...held.flatMap((h) =>
      MONTHS.flatMap((m) => [
        tx(h.key, `${m}-01`, 1, { category: "Salaris" }),
        tx(h.key, `${m}-15`, -h.perMonth),
      ]),
    ),
    ...(foreignOn === null
      ? []
      : MONTHS.map((m) => tx(foreignOn, `${m}-16`, -250, { currency: "USD", category: "Reizen" }))),
  ];
  const heldCards = buildHeldCards({
    ...base,
    entries: FIXTURE_ENTRIES,
    accounts,
    facts,
    assumptionOn: false,
  });
  const r = computeCards({
    profile: planProfileOf(null),
    txs,
    accounts,
    entityProfiles: [],
    rules: [],
    own: ownAccounts(accounts),
    rewards: [],
    catalogue: FIXTURE_ENTRIES,
    rates: [],
    heldCards,
    preferences: emptyPlanPreferences(),
    events: [],
    mode: "convert",
    fxHistory: { USD: Object.fromEntries(MONTHS.map((m) => [`${m}-16`, 1])) },
    movedCategories: new Set(),
    asOf: "2026-10-24",
  });
  return r.figures.heldForeign;
}

test("real rows: a bank debit card and a credit card, 3,000 foreign on the credit card, are priced", () => {
  const r = foreignLine(
    [
      { key: "CC", id: "ing-creditcard", bank: "ING", credit: true, perMonth: 900 },
      { key: "DB", id: "rabobank-betaalpas", bank: "Rabobank", perMonth: 50 },
    ],
    "CC",
  );
  expect(r).toMatchObject({
    cheapest: { pct: 1.4, conditional: false },
    main: { pct: 2, conditional: false },
    saving: { annualCents: 1800 },
  });
});

test("real rows: the owner's five cards, 3,000 foreign on the bank debit card: the 0% broker card is named with the amount", () => {
  const r = foreignLine(
    [
      { key: "DB", id: "rabobank-betaalpas", bank: "Rabobank", perMonth: 600 },
      { key: "BR", id: "trade-republic-betaalpas", bank: "Trade Republic", perMonth: 50 },
      { key: "CC", id: "ing-creditcard", bank: "ING", credit: true, perMonth: 50 },
      {
        key: "AX",
        id: "american-express-business-gold-card",
        bank: "American Express",
        credit: true,
        perMonth: 50,
      },
    ],
    "DB",
  );
  expect(r).toMatchObject({
    cheapest: { pct: 0, conditional: false },
    main: { pct: 1.4 },
    saving: { annualCents: 4200 },
  });
});

test("real rows: a neobank card whose 1% holds only above a limit is flagged, and so is the amount", () => {
  const r = foreignLine(
    [
      { key: "DB", id: "rabobank-betaalpas", bank: "Rabobank", perMonth: 600 },
      { key: "NE", id: "revolut-standard-betaalpas", bank: "Revolut", perMonth: 50 },
      { key: "CC", id: "ing-creditcard", bank: "ING", credit: true, perMonth: 50 },
    ],
    "DB",
  );
  expect(r).toMatchObject({
    cheapest: { pct: 1, conditional: true },
    main: { pct: 1.4 },
    saving: null,
  });
});

test("real rows: one credit card, or two with the same surcharge, say nothing", () => {
  expect(
    foreignLine(
      [{ key: "CC", id: "ing-creditcard", bank: "ING", credit: true, perMonth: 900 }],
      "CC",
    ),
  ).toBeNull();
  expect(
    foreignLine(
      [
        { key: "A", id: "rabobank-betaalpas", bank: "Rabobank", perMonth: 600 },
        { key: "B", id: "ing-betaalpas", bank: "ING", perMonth: 50 },
      ],
      "A",
    ),
  ).toBeNull();
});

test("real rows: the bunq credit card's 0.5% needs a bunq plan the account does not show: flagged, no amount", () => {
  const r = foreignLine(
    [
      { key: "DB", id: "rabobank-betaalpas", bank: "Rabobank", perMonth: 600 },
      { key: "BQ", id: "bunq-creditcard", bank: "bunq", credit: true, perMonth: 50 },
    ],
    "DB",
  );
  expect(r).toMatchObject({ cheapest: { pct: 0.5, conditional: true }, saving: null });
});

const fxFact = (subject: string, value: string): LearnedFact => ({
  id: factId(TRAVEL_AGENT, subject, "fxFeePct"),
  agent: TRAVEL_AGENT,
  subject,
  key: "fxFeePct",
  value,
  source: "user",
  updatedAt: "2026-09-01",
});
const PAIR: HeldSpec[] = [
  { key: "DB", id: "rabobank-betaalpas", bank: "Rabobank", perMonth: 600 },
  { key: "BR", id: "trade-republic-betaalpas", bank: "Trade Republic", perMonth: 50 },
];
const same = [fxFact("Rabobank betaalpas", "1,4"), fxFact("Trade Republic betaalpas", "0")];

test("a learned fact that differs from the catalogue figure marks the held card; an equal or no fact does not", () => {
  const mark = (facts: LearnedFact[]) =>
    buildHeldCards({ ...base, accounts: heldAccounts(PAIR), facts, assumptionOn: false }).map(
      (c) => c.fxFactDiffers === true,
    );
  expect(mark([])).toEqual([false, false]);
  expect(mark(same)).toEqual([false, false]);
  expect(
    mark([fxFact("Rabobank betaalpas", "1,4"), fxFact("Trade Republic betaalpas", "3")]),
  ).toEqual([false, true]);
});

test("a fact equal to the catalogue figure within rounding is not a difference; a fact on a card with no catalogue figure is", () => {
  const mark = (facts: LearnedFact[], entries = FIXTURE_ENTRIES) =>
    buildHeldCards({
      ...base,
      entries,
      accounts: heldAccounts(PAIR),
      facts,
      assumptionOn: false,
    }).map((c) => c.fxFactDiffers === true);
  expect(mark([fxFact("Rabobank betaalpas", "1,4000000001")])).toEqual([false, false]);
  expect(mark([fxFact("Rabobank betaalpas", "1,5")])).toEqual([true, false]);
  const noFigure = FIXTURE_ENTRIES.map((e) =>
    e.id === "rabobank-betaalpas" ? { ...e, fields: {} } : e,
  );
  expect(mark([fxFact("Rabobank betaalpas", "1,4")], noFigure)).toEqual([true, false]);
  // The disputed card carries the fact's figure, so the foreign line can tell a fact that
  // is below the cheapest known rate from one that is not.
  const pcts = buildHeldCards({
    ...base,
    entries: noFigure,
    accounts: heldAccounts(PAIR),
    facts: [fxFact("Rabobank betaalpas", "1,4")],
    assumptionOn: false,
  }).map((c) => c.fxFactPct);
  expect(pcts).toEqual([1.4, undefined]);
});

test("smoke on the real catalogue: a bank debit card and the 0% broker card give a line, shape only", () => {
  const accounts = heldAccounts(PAIR);
  const cards = buildHeldCards({ ...base, accounts, facts: [], assumptionOn: false });
  const r = computeCards({
    profile: planProfileOf(null),
    txs: PAIR.flatMap((h) =>
      MONTHS.flatMap((m) => [
        tx(h.key, `${m}-01`, 1, { category: "Salaris" }),
        tx(h.key, `${m}-15`, -h.perMonth),
      ]),
    ),
    accounts,
    entityProfiles: [],
    rules: [],
    own: ownAccounts(accounts),
    rewards: [],
    catalogue: CATALOGUE_ENTRIES,
    rates: [],
    heldCards: cards,
    preferences: emptyPlanPreferences(),
    events: [],
    mode: "convert",
    fxHistory: {},
    movedCategories: new Set(),
    asOf: "2026-10-24",
  }).figures.heldForeign;
  expect(r).not.toBeNull();
  expect(r!.cheapest.pct).toBeLessThan(r!.main.pct);
});

describe("the own-cards line agrees with Valuta and the travel block", () => {
  const options = (facts: LearnedFact[]) => rankSpendOptions(heldAccounts(PAIR), facts);
  const routes = (facts: LearnedFact[]) =>
    rankFxRoutes({
      accounts: heldAccounts(PAIR),
      facts,
      entries: FIXTURE_ENTRIES,
      amountEur: 1000,
    });
  const pctOf = (rows: { bank: string; pct: number | null }[], bank: string) =>
    rows.find((r) => r.bank === bank)?.pct ?? null;

  test("same figures everywhere: the card the line calls cheaper is not ranked dearer by either screen", () => {
    const line = foreignLine(PAIR, "DB", same)!;
    expect(line).toMatchObject({
      cheapest: { name: "Trade Republic betaalpas", pct: 0 },
      main: { name: "Rabobank betaalpas", pct: 1.4 },
    });
    const travel = options(same);
    expect(travel.findIndex((o) => o.provider === "Trade Republic betaalpas")).toBeLessThan(
      travel.findIndex((o) => o.provider === "Rabobank betaalpas"),
    );
    const valuta = routes(same);
    expect(pctOf(valuta, "Trade Republic")).toBeLessThan(pctOf(valuta, "Rabobank")!);
  });

  test("a corrected figure on the travel side silences the line: the screens would disagree", () => {
    const corrected = [
      fxFact("Rabobank betaalpas", "1,4"),
      fxFact("Trade Republic betaalpas", "3"),
    ];
    expect(foreignLine(PAIR, "DB", corrected)).toBeNull();
    // The other screens now rank Trade Republic dearer, which the line would have denied.
    const travel = options(corrected);
    expect(travel[0]!.provider).toBe("Rabobank betaalpas");
  });

  test("no facts: the travel block ranks nothing, so it cannot contradict the line", () => {
    expect(options([]).every((o) => o.netCostPct === null)).toBe(true);
    expect(foreignLine(PAIR, "DB", [])).toMatchObject({
      cheapest: { name: "Trade Republic betaalpas" },
    });
  });
});

describe("a current account the person named a debit card for", () => {
  const named = (id: string, bank: string) => acct("named", { name: bank, bank, statedCardId: id });

  test("carries the fee of the named card row, a known zero included", () => {
    const [card] = buildHeldCards({
      ...base,
      accounts: [named("212-card", "Trading 212")],
      facts: [],
      assumptionOn: false,
    });
    expect(card?.catalogueId).toBe("212-card");
    expect(card?.fee?.productId).toBe("212-card");
    expect(card?.fee?.amount.perYearCents).toBe(0);
  });

  test("the plan's own-card row shows that zero, not onbekend, and counts it", () => {
    const accounts = [named("212-card", "Trading 212")];
    const heldCards = buildHeldCards({ ...base, accounts, facts: [], assumptionOn: false });
    const figures = computeCards({
      profile: planProfileOf(null),
      txs: [],
      accounts,
      entityProfiles: [],
      rules: [],
      own: ownAccounts(accounts),
      rewards: [],
      catalogue: CATALOGUE_ENTRIES,
      rates: [],
      heldCards,
      preferences: emptyPlanPreferences(),
      events: [],
      mode: "convert",
      fxHistory: {},
      movedCategories: new Set(),
      asOf: "2026-10-24",
    }).figures;
    const rows = ownCardRows({
      criteria: figures.criteria,
      accounts,
      entries: CATALOGUE_ENTRIES,
      statedCredit: [],
      statedDebit: [],
      packages: new Map(),
      labels: { otherCredit: "a", otherDebit: "b", unknown: "u" },
    });
    expect(rows[0]?.fee?.value).toBe(0);
    expect(ownFeeTotals(rows)).toEqual({ totalCents: 0, notCounted: 0 });
  });

  test("carries the covered cashback of the named card row, a stated zero included", () => {
    const [card] = buildHeldCards({
      ...base,
      accounts: [named("212-card", "Trading 212")],
      facts: [],
      assumptionOn: true,
    });
    expect(card?.cashback).toMatchObject({ tier: "gemeten", pct: 0 });
    // 11 December 2026: the 212 Card points rate is a stated zero (owner decision), no longer unknown.
    expect(card?.pointsPerEuro).toBe(0);
  });

  test("the plan's own-card row shows that cashback zero and the comparison nets it", () => {
    const accounts = [named("212-card", "Trading 212")];
    const heldCards = buildHeldCards({ ...base, accounts, facts: [], assumptionOn: true });
    const figures = computeCards({
      profile: planProfileOf(null),
      txs: [],
      accounts,
      entityProfiles: [],
      rules: [],
      own: ownAccounts(accounts),
      rewards: [],
      catalogue: CATALOGUE_ENTRIES,
      rates: [],
      heldCards,
      preferences: emptyPlanPreferences(),
      events: [],
      mode: "convert",
      fxHistory: {},
      movedCategories: new Set(),
      asOf: "2026-12-11",
    }).figures;
    const rows = ownCardRows({
      criteria: figures.criteria,
      accounts,
      entries: CATALOGUE_ENTRIES,
      statedCredit: [],
      statedDebit: [],
      packages: new Map(),
      labels: { otherCredit: "a", otherDebit: "b", unknown: "u" },
    });
    expect(rows[0]?.cashback).toMatchObject({ value: 0 });
    expect(figures.nets.find((n) => n.cardKey === "named")?.netCents).not.toBeNull();
  });

  test("a named card whose row has no fee stays unknown", () => {
    const [card] = buildHeldCards({
      ...base,
      accounts: [named("revolut-plus-betaalpas", "Revolut")],
      facts: [],
      assumptionOn: false,
    });
    expect(card?.fee).toBeNull();
  });
});

describe("ownCardFacts: the Optimalisatie column reads the plan's held card", () => {
  const planOf = (id: string, bank: string) =>
    buildHeldCards({
      ...base,
      accounts: [acct("named", { name: bank, bank, statedCardId: id })],
      facts: [],
      assumptionOn: true,
    })[0];

  test("a Revolut Standard card: catalogue fee 0, fx 1, stated zero cashback", () => {
    const f = ownCardFacts({
      typedFeeCents: undefined,
      costYearlyCents: null,
      plan: planOf("revolut-standard-betaalpas", "Revolut"),
    });
    expect(f.feeYearlyCents).toBe(0);
    expect(f.fxFeePct).toBe(1);
    expect(f.cashback).toMatchObject({ tier: "gemeten", pct: 0 });
  });

  test("a 212 Card: stated zero cashback is measured, fee 0, fx 0", () => {
    const f = ownCardFacts({
      typedFeeCents: undefined,
      costYearlyCents: null,
      plan: planOf("212-card", "Trading 212"),
    });
    expect(f).toMatchObject({ feeYearlyCents: 0, fxFeePct: 0 });
    expect(f.cashback).toMatchObject({ tier: "gemeten", pct: 0 });
  });

  test("a typed fee beats the cost lane, which beats the catalogue", () => {
    const plan = planOf("revolut-standard-betaalpas", "Revolut");
    expect(ownCardFacts({ typedFeeCents: 1_200, costYearlyCents: 500, plan }).feeYearlyCents).toBe(
      1_200,
    );
    expect(
      ownCardFacts({ typedFeeCents: undefined, costYearlyCents: 500, plan }).feeYearlyCents,
    ).toBe(500);
  });

  test("no plan card: nothing is invented", () => {
    expect(
      ownCardFacts({ typedFeeCents: undefined, costYearlyCents: null, plan: undefined }),
    ).toEqual({ feeYearlyCents: null, cashback: null, fxFeePct: null });
  });

  test("a card in a bank package keeps package semantics: cost lane or null, no card fee", () => {
    const plan = planOf("ing-betaalpas", "ING");
    expect(plan?.catalogueId).toBe("ing-betaalpas");
    // (a) a typed card fee is ignored
    expect(
      ownCardFacts({ typedFeeCents: 999, costYearlyCents: null, plan }).feeYearlyCents,
    ).toBeNull();
    expect(ownCardFacts({ typedFeeCents: 999, costYearlyCents: 600, plan }).feeYearlyCents).toBe(
      600,
    );
    // (b) a fabricated catalogue fee on the row is ignored
    const fabricated: HeldCardInput | undefined =
      plan === undefined
        ? undefined
        : {
            ...plan,
            fee: {
              ...accountFees([CATALOGUE_ENTRIES.find((e) => e.id === "212-card")!])[0]!,
              amount: {
                ...accountFees([CATALOGUE_ENTRIES.find((e) => e.id === "212-card")!])[0]!.amount,
                perYearCents: 12_345,
              },
            },
          };
    expect(
      ownCardFacts({ typedFeeCents: undefined, costYearlyCents: null, plan: fabricated })
        .feeYearlyCents,
    ).toBeNull();
  });
});

describe("a package the person stated prices the account's included card", () => {
  const fee = (value: number, period: "maand" | "jaar" = "maand") => ({
    value,
    period,
    route: "provider-pdf" as const,
    sourceUrl: `https://example.test/${value}`,
    checkedAt: "2026-06-15",
    conditions: "c",
    conditionsKnown: true,
  });
  const pkg = (id: string, issuer: string, kind: string, f: number) => ({
    id,
    product: id,
    issuer,
    kind,
    fields: { accountFee: fee(f) },
  });
  const entries = [
    pkg("ing-student", "ING Bank N.V.", "betaalrekening", 0),
    pkg("ing-go", "ING Bank N.V.", "betaalpakket", 4),
    pkg("abn-basispakket-betalen", "ABN AMRO Bank N.V.", "betaalpakket", 4.3),
    pkg("ing-creditcard", "ING Bank N.V.", "creditcard", 0),
  ] as unknown as CatalogueEntryLike[];
  const of = (ids: string[], bank = "ING") =>
    statedPackageOf({ bank, statedPackageIds: ids, entries });
  const plan = buildHeldCards({
    ...base,
    accounts: [acct("named", { name: "ING", bank: "ING", statedCardId: "ing-betaalpas" })],
    facts: [],
    assumptionOn: true,
  })[0];

  test("one stated package of the bank: its yearly price and source", () => {
    expect(of(["ing-student"])).toMatchObject({
      yearlyCents: 0,
      sourceUrl: "https://example.test/0",
    });
    expect(of(["ing-go"])?.yearlyCents).toBe(4_800);
  });
  test("two packages of the bank, none, another bank, or a card row: null", () => {
    expect(of(["ing-student", "ing-go"])).toBeNull();
    expect(of([])).toBeNull();
    expect(of(["abn-basispakket-betalen"])).toBeNull();
    expect(of(["ing-creditcard"])).toBeNull();
    expect(
      statedPackageOf({ bank: undefined, statedPackageIds: ["ing-student"], entries }),
    ).toBeNull();
  });
  test("a packaged card takes the stated price; a measured cost wins", () => {
    expect(plan?.catalogueId).toBe("ing-betaalpas");
    const stated = { typedFeeCents: undefined, plan, statedPackageCents: 4_800 };
    expect(ownCardFacts({ ...stated, costYearlyCents: null }).feeYearlyCents).toBe(4_800);
    expect(ownCardFacts({ ...stated, costYearlyCents: 600 }).feeYearlyCents).toBe(600);
    expect(
      ownCardFacts({ typedFeeCents: undefined, costYearlyCents: null, plan }).feeYearlyCents,
    ).toBeNull();
  });
  test("picking a package replaces that bank's others and keeps other banks'", () => {
    expect(
      withPickedPackage(["ing-go", "abn-basispakket-betalen"], "ING", "ing-student", entries),
    ).toEqual(["abn-basispakket-betalen", "ing-student"]);
  });
});

describe("packagesOfBank matches the bank the way accountCosts does", () => {
  test("Rabobank finds the Rabo packages and a stated Rabo package resolves", () => {
    const ids = packagesOfBank("Rabobank", CATALOGUE_ENTRIES).map((e) => e.id);
    expect(ids).toContain("rabo-comfort");
    expect(
      statedPackageOf({
        bank: "Rabobank",
        statedPackageIds: ["rabo-comfort"],
        entries: CATALOGUE_ENTRIES,
      })?.id,
    ).toBe("rabo-comfort");
  });

  test("the personal picker leaves out business-scope packages", () => {
    for (const bank of ["bunq", "N26", "ING", "Rabobank"]) {
      const rows = packagesOfBank(bank, CATALOGUE_ENTRIES);
      expect(rows.length, bank).toBeGreaterThan(0);
      expect(
        rows.filter((e) => e.scope === "business").map((e) => e.id),
        bank,
      ).toEqual([]);
    }
  });
});
