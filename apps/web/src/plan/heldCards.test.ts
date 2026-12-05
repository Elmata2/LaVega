import { expect, test } from "vitest";
import {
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
  type Account,
  type LearnedFact,
  type RewardsBalance,
} from "@lavega/core";
import { CATALOGUE_ENTRIES } from "../catalogue-rates";
import { buildHeldCards, heldCatalogueIds } from "./heldCards";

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
