import { describe, expect, test } from "vitest";
import {
  FEE_INCLUDED_IN_PACKAGE,
  STATED_CARD_PREFIX,
  type Account,
  type CardCriteriaRow,
  type Tx,
} from "@lavega/core";
import { CATALOGUE_ENTRIES } from "../catalogue-rates";
import { ownCardRows, ownFeeTotals, shownFields, type OwnCardRow } from "./ownCards";
import { yearlyFee } from "./statedCards";

/** A figure read from the catalogue row itself, so a weekly refresh cannot turn a test red. */
const entry = (id: string) => CATALOGUE_ENTRIES.find((e) => e.id === id)!;
const catalogueFx = (id: string): number =>
  (entry(id).fields as Record<string, { value: number }>).fxFeePct!.value;
const catalogueFee = (id: string): number => yearlyFee(entry(id))!.value;

const LABELS = {
  otherCredit: "Another card",
  otherDebit: "Another debit card",
  unknown: "Unknown",
};

const acct = (key: string, o: Partial<Account> = {}): Account => ({
  key,
  iban: "",
  name: "Account",
  bank: "ING",
  entity: "Prive",
  currency: "EUR",
  balance: null,
  ...o,
});

const crit = (
  cardKey: string,
  name: string,
  o: Partial<CardCriteriaRow> = {},
): CardCriteriaRow => ({
  cardKey,
  name,
  held: true,
  annualFee: { cents: null, known: false, asOf: null, sourceUrl: null },
  cashbackPct: { value: 0, tier: "assumed", asOf: null, sourceUrl: null },
  fxFeePct: { value: null, tier: "unknown", asOf: null, sourceUrl: null },
  pointsPerEuro: { value: null, tier: "unknown", asOf: null, sourceUrl: null },
  earnByCategory: "unknown",
  pointsExpiry: null,
  transferRatio: "unknown",
  insurance: "unknown",
  ...o,
});

const fee = (cents: number): CardCriteriaRow["annualFee"] => ({
  cents,
  known: true,
  asOf: "2026-11-01",
  sourceUrl: "https://example.test/fee",
});

const rows = (i: {
  criteria?: CardCriteriaRow[];
  accounts?: Account[];
  credit?: string[];
  debit?: string[];
}) =>
  ownCardRows({
    criteria: i.criteria ?? [],
    accounts: i.accounts ?? [],
    entries: CATALOGUE_ENTRIES,
    statedCredit: i.credit ?? [],
    statedDebit: i.debit ?? [],
    packages: new Map(),
    labels: LABELS,
  });

const ids = ["ing-creditcard", "ing-betaalpas", "bunq-core-betaalpas", "abn-amro-betaalpas"];
test("the catalogue ids this file reads exist", () => {
  for (const id of ids) expect(CATALOGUE_ENTRIES.some((e) => e.id === id)).toBe(true);
});

describe("each card once", () => {
  test("connected only: one row per criteria row, kind from the account", () => {
    const out = rows({
      accounts: [acct("cc", { type: "Creditcard" }), acct("cur", { type: "Betaalrekening" })],
      criteria: [crit("cc", "ING"), crit("cur", "ING")],
    });
    expect(out.map((r) => r.kind)).toEqual(["credit", "debit"]);
  });

  test("stated only: a stated credit card the engine does not hold gets one row from its catalogue row", () => {
    const out = rows({ credit: ["ing-creditcard"] });
    expect(out).toHaveLength(1);
    expect(out[0]!.kind).toBe("credit");
    expect(out[0]!.comparable).toBe(true);
  });

  test("stated credit card the engine holds (stated: key) is not added twice", () => {
    const out = rows({
      credit: ["ing-creditcard"],
      criteria: [crit(`${STATED_CARD_PREFIX}ing-creditcard`, "ING creditcard", { held: false })],
    });
    expect(out).toHaveLength(1);
  });

  test("stated and connected with the same catalogue id: one row", () => {
    // the account's name resolves to ing-betaalpas by the matcher
    const out = rows({
      accounts: [acct("cur", { name: "ING betaalpas", type: "Betaalrekening" })],
      criteria: [crit("cur", "ING")],
      debit: ["ing-betaalpas"],
    });
    expect(out.filter((r) => r.kind === "debit")).toHaveLength(1);
  });

  test("the id the user stated for the account wins: that account row is the stated card", () => {
    const out = rows({
      accounts: [acct("cc", { type: "Creditcard", statedCardId: "ing-creditcard" })],
      criteria: [
        crit("cc", "ING", {
          fxFeePct: {
            value: 2,
            tier: "measured",
            asOf: "2026-11-01",
            sourceUrl: "https://example.test/fx",
          },
        }),
      ],
      credit: ["ing-creditcard"],
    });
    expect(out).toHaveLength(1);
    expect(out[0]!.fx?.value).toBe(2);
  });
});

describe("a stated debit card and a connected account that no catalogue row matches", () => {
  const bunq = acct("bq", { bank: "bunq", name: "bunq", type: "Betaalrekening" });
  test("is one row that carries the stated row's facts, not 'onbekend'", () => {
    const out = rows({
      accounts: [bunq],
      criteria: [crit("bq", "bunq")],
      debit: ["bunq-core-betaalpas"],
    });
    expect(out).toHaveLength(1);
    expect(out[0]!.name).toBe("bunq Core betaalpas");
    expect(out[0]!.fx?.value).toBe(catalogueFx("bunq-core-betaalpas"));
    expect(out[0]!.fx?.sourceUrl).toMatch(/^https:/);
    expect(out[0]!.fx?.asOf).not.toBeNull();
  });

  test("two candidate accounts of that bank: no guess, two rows", () => {
    const out = rows({
      accounts: [bunq, { ...bunq, key: "bq2" }],
      criteria: [crit("bq", "bunq"), crit("bq2", "bunq")],
      debit: ["bunq-core-betaalpas"],
    });
    expect(out).toHaveLength(3);
  });

  test("two stated debit cards of that bank compete for the one account: no guess", () => {
    const out = rows({
      accounts: [bunq],
      criteria: [crit("bq", "bunq")],
      debit: ["bunq-core-betaalpas", "bunq-pro-betaalpas"],
    });
    expect(out).toHaveLength(3);
  });

  test("the merged row keeps the account row's own surcharge over the stated one", () => {
    const out = rows({
      accounts: [bunq],
      criteria: [
        crit("bq", "bunq", {
          fxFeePct: { value: 9, tier: "measured", asOf: "2026-11-01", sourceUrl: "https://x.test" },
        }),
      ],
      debit: ["bunq-core-betaalpas"],
    });
    expect(out).toHaveLength(1);
    expect(out[0]!.fx?.value).toBe(9);
  });

  test("a connected credit card is never the stated debit card", () => {
    const out = rows({
      accounts: [acct("rv", { bank: "Revolut", name: "Revolut", type: "Creditcard" })],
      criteria: [crit("rv", "Revolut")],
      debit: ["revolut-standard-betaalpas"],
    });
    expect(out).toHaveLength(2);
  });

  test("an account the person named a card for is not linked by bank", () => {
    const out = rows({
      accounts: [{ ...bunq, statedCardId: "other" }],
      criteria: [crit("bq", "bunq")],
      debit: ["bunq-core-betaalpas"],
    });
    expect(out).toHaveLength(2);
  });

  // The matcher resolves "Trade Republic" itself; a shortened bank name leaves the account
  // without a catalogue row, so the link rule decides. That row carries a known fee of 0.
  const tr = acct("tr", { bank: "Trade", name: "Account", type: "Betaalrekening" });
  const mergeWith = (annualFee?: CardCriteriaRow["annualFee"]) =>
    rows({
      accounts: [tr],
      criteria: [crit("tr", "Trade", annualFee === undefined ? {} : { annualFee })],
      debit: ["trade-republic-betaalpas"],
    });

  test("the merged row takes the stated fee when the account row has none", () => {
    const out = mergeWith();
    expect(out).toHaveLength(1);
    expect(out[0]!.fee?.value).toBe(catalogueFee("trade-republic-betaalpas"));
  });

  test("the merged row keeps the account row's own fee over the stated one", () => {
    const out = mergeWith(fee(777));
    expect(out).toHaveLength(1);
    expect(out[0]!.fee?.value).toBe(777);
  });

  test("another bank's account is not linked", () => {
    const out = rows({
      accounts: [acct("x", { bank: "Revolut", type: "Betaalrekening" })],
      criteria: [crit("x", "Revolut")],
      debit: ["bunq-core-betaalpas"],
    });
    expect(out).toHaveLength(2);
  });

  test("an account the matcher resolves to a different row is never overridden", () => {
    const out = rows({
      accounts: [acct("cur", { name: "ING betaalpas", type: "Betaalrekening" })],
      criteria: [crit("cur", "ING")],
      debit: ["abn-amro-betaalpas"],
    });
    expect(out).toHaveLength(2);
  });
});

describe("a stated card that cannot be compared", () => {
  test("'other' credit and 'other' debit are one row each, flagged, with no facts", () => {
    const out = rows({ credit: ["other"], debit: ["other"] });
    expect(out.map((r) => [r.name, r.kind, r.comparable])).toEqual([
      ["Another card", "credit", false],
      ["Another debit card", "debit", false],
    ]);
    expect(out.every((r) => r.fee === null && r.fx === null && r.points === null)).toBe(true);
  });

  test("an id the catalogue no longer has is the same kind of row", () => {
    const out = rows({ credit: ["gone-card"] });
    expect(out[0]).toMatchObject({ name: "Unknown", comparable: false });
  });
});

describe("stated debit cards carry the fee the card row states", () => {
  test("a known fee reaches the row, with its source", () => {
    const out = rows({ debit: ["abn-amro-betaalpas"] });
    expect(out[0]!.fee?.value).toBe(catalogueFee("abn-amro-betaalpas"));
    expect(out[0]!.fee?.sourceUrl).toMatch(/^https:/);
  });
});

describe("one total", () => {
  const r = (fee: number | null, comparable = true): OwnCardRow => ({
    key: String(Math.random()),
    name: "x",
    kind: "credit",
    comparable,
    fee: fee === null ? null : { value: fee, asOf: null, sourceUrl: null, assumed: false },
    fx: null,
    points: null,
    cashback: null,
    expiry: null,
    feeIncluded: null,
    feeAccountKey: null,
    earnings: null,
    paymentDueDay: null,
  });
  test("sum of the known fees and the count of the listed unknowns", () => {
    expect(ownFeeTotals([r(2400), r(1800), r(null), r(null, false)])).toEqual({
      totalCents: 4200,
      notCounted: 2,
    });
  });
  test("no known fee is null, a known fee of 0 is 0", () => {
    expect(ownFeeTotals([r(null)])).toEqual({ totalCents: null, notCounted: 1 });
    expect(ownFeeTotals([r(0)])).toEqual({ totalCents: 0, notCounted: 0 });
    expect(ownFeeTotals([])).toEqual({ totalCents: null, notCounted: 0 });
  });
  test("a connected credit card with fee 24 plus a stated debit with fee 18: 42, once each", () => {
    const out = rows({
      accounts: [acct("cc", { type: "Creditcard" })],
      criteria: [crit("cc", "ING", { annualFee: fee(2400) })],
      debit: ["abn-amro-betaalpas"],
    });
    expect(ownFeeTotals(out)).toEqual({
      totalCents: 2400 + catalogueFee("abn-amro-betaalpas"),
      notCounted: 0,
    });
  });
  test("the same card stated and connected is counted once", () => {
    const out = rows({
      accounts: [
        acct("cur", { name: "ABN AMRO betaalpas", bank: "ABN AMRO", type: "Betaalrekening" }),
      ],
      criteria: [crit("cur", "ABN AMRO", { annualFee: fee(1800) })],
      debit: ["abn-amro-betaalpas"],
    });
    expect(ownFeeTotals(out)).toEqual({ totalCents: 1800, notCounted: 0 });
  });
});

describe("what a connected row carries", () => {
  test("an assumed cashback is marked assumed", () => {
    const out = rows({ accounts: [acct("cur")], criteria: [crit("cur", "ING")] });
    expect(out[0]!.cashback).toMatchObject({ value: 0, assumed: true });
  });

  test("a monthly-billed fee keeps its billed amount", () => {
    const out = rows({
      accounts: [acct("cc", { name: "ING creditcard", type: "Creditcard" })],
      criteria: [crit("cc", "ING", { annualFee: fee(2400) })],
    });
    expect(out[0]!.fee?.billed).toEqual({ cents: 200, period: "maand" });
  });

  test("a figure's source condition travels with a connected row", () => {
    const out = rows({
      accounts: [acct("cc", { name: "ING creditcard", type: "Creditcard" })],
      criteria: [
        crit("cc", "ING", {
          fxFeePct: { value: 2, tier: "measured", asOf: "2026-11-01", sourceUrl: "https://x.test" },
        }),
      ],
    });
    expect(out[0]!.fx?.conditions).toEqual(expect.any(String));
  });
});

describe("fields shown", () => {
  test("a field unknown for every card is not shown; known for one card it is", () => {
    const out = rows({ debit: ["abn-amro-betaalpas"] });
    const none = shownFields([
      { ...out[0]!, fx: null, points: null, cashback: null, expiry: null },
    ]);
    const noneFee = shownFields([{ ...out[0]!, fee: null }]);
    expect(noneFee.fee).toBe(false);
    expect(none.cashback).toBe(false);
    expect(none.fx).toBe(false);
    expect(none.points).toBe(false);
    expect(none.expiry).toBe(false);
    const some = shownFields([
      { ...out[0]!, fx: null },
      { ...out[0]!, fx: { value: 1, asOf: null, sourceUrl: null, assumed: false } },
    ]);
    expect(some.fx).toBe(true);
  });
});

describe("a debit card included in the bank package", () => {
  const ING = { name: "ING betaalpas", bank: "ING", type: "Betaalrekening" } as const;

  test("every table id is a debit row of the catalogue with no price of its own", () => {
    for (const id of Object.keys(FEE_INCLUDED_IN_PACKAGE)) {
      expect(entry(id).kind).toBe("betaalpas");
      expect(yearlyFee(entry(id))).toBeNull();
      expect(FEE_INCLUDED_IN_PACKAGE[id]!.sourceUrl).toMatch(/^https:/);
    }
  });

  test("a stated ING pas carries the source and no fee", () => {
    const out = rows({ debit: ["ing-betaalpas"] });
    expect(out[0]!.fee).toBeNull();
    expect(out[0]!.feeIncluded?.quote).toContain("incl. fysieke Betaalpas");
  });

  test("a connected ING account with that card is included too", () => {
    const out = rows({
      accounts: [acct("cur", { ...ING, statedCardId: "ing-betaalpas" })],
      criteria: [crit("cur", "ING")],
    });
    expect(out[0]!.feeIncluded).not.toBeNull();
    expect(out[0]!.fee).toBeNull();
  });

  test("included counts as 0 and is not counted as unknown; the package price is not added", () => {
    const out = rows({ debit: ["ing-betaalpas"] });
    expect(ownFeeTotals(out)).toEqual({ totalCents: 0, notCounted: 0 });
    const mixed = rows({ debit: ["ing-betaalpas", "abn-amro-betaalpas"] });
    expect(ownFeeTotals(mixed)).toEqual({
      totalCents: catalogueFee("abn-amro-betaalpas"),
      notCounted: 0,
    });
  });

  test("a card priced by its own row is never included", () => {
    expect(rows({ debit: ["abn-amro-betaalpas"] })[0]!.feeIncluded).toBeNull();
  });

  test("an included card ignores a typed fee: it never shows both", () => {
    const out = rows({
      accounts: [acct("cur", { ...ING, statedCardId: "ing-betaalpas", annualFeeCents: 999 })],
      criteria: [crit("cur", "ING")],
    });
    expect(out[0]!.fee).toBeNull();
    expect(out[0]!.feeIncluded).not.toBeNull();
  });

  test("the fee field is shown when every card is included", () => {
    expect(shownFields(rows({ debit: ["ing-betaalpas"] })).fee).toBe(true);
  });
});

describe("the payment day", () => {
  const credit = { name: "Mijn kaart", bank: "Onbekend", type: "Creditcard" } as const;

  test("a connected card carries the day set on its account", () => {
    const out = rows({
      accounts: [acct("cur", { ...credit, paymentDueDay: 15 })],
      criteria: [crit("cur", "Mijn kaart")],
    });
    expect(out[0]!.paymentDueDay).toBe(15);
    expect(out[0]!.kind).toBe("credit");
  });

  test("no day set, or a stated card with no account, is null", () => {
    const out = rows({
      accounts: [acct("cur", credit)],
      criteria: [crit("cur", "Mijn kaart")],
    });
    expect(out[0]!.paymentDueDay).toBeNull();
    expect(rows({ credit: ["ing-creditcard"] })[0]!.paymentDueDay).toBeNull();
  });
});

describe("a fee the person typed", () => {
  const plain = { name: "Mijn pas", bank: "Onbekend", type: "Betaalrekening" } as const;

  test("fills an unknown fee, marked as the person's own, and counts in the total", () => {
    const out = rows({
      accounts: [acct("cur", { ...plain, annualFeeCents: 1250 })],
      criteria: [crit("cur", "Mijn pas")],
    });
    expect(out[0]!.fee).toMatchObject({ value: 1250, byUser: true, assumed: false });
    expect(out[0]!.feeAccountKey).toBe("cur");
    expect(ownFeeTotals(out)).toEqual({ totalCents: 1250, notCounted: 0 });
  });

  test("a fee a source states wins over the typed one", () => {
    const out = rows({
      accounts: [acct("cur", { ...plain, annualFeeCents: 1250 })],
      criteria: [crit("cur", "Mijn pas", { annualFee: fee(1800) })],
    });
    expect(out[0]!.fee).toMatchObject({ value: 1800 });
    expect(out[0]!.fee?.byUser).toBeUndefined();
  });

  test("without a typed fee the row stays unknown and says which account stores a fee", () => {
    const out = rows({
      accounts: [acct("cur", plain)],
      criteria: [crit("cur", "Mijn pas")],
    });
    expect(out[0]!.fee).toBeNull();
    expect(out[0]!.feeAccountKey).toBe("cur");
    expect(ownFeeTotals(out)).toEqual({ totalCents: null, notCounted: 1 });
  });

  test("a stated card with no account has nowhere to store a fee", () => {
    expect(rows({ credit: ["ing-creditcard"] })[0]!.feeAccountKey).toBeNull();
  });

  test("an unknown fee on a connected card shows the field so it can be typed", () => {
    const out = rows({
      accounts: [acct("cur", plain)],
      criteria: [crit("cur", "Mijn pas")],
    });
    expect(shownFields(out).fee).toBe(true);
  });
});

describe("earnings on the card row", () => {
  const MR = "American Express Membership Rewards";
  const spendTx = (accountKey: string, month: string, amount = -400): Tx => ({
    id: `${accountKey}-${month}-${amount}`,
    accountKey,
    date: `${month}-10`,
    amount,
    currency: "EUR",
    counterparty: "x",
    description: "x",
    category: "Overig",
    manual: false,
  });
  const txs = ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].flatMap((m) => [
    spendTx("cc", m),
    spendTx("cur", m),
  ]);
  const withEarnings = {
    txs,
    asOf: "2026-12-11",
    redemptions: [],
    programOf: () => MR,
  };
  const measured = {
    accounts: [acct("cc", { type: "Creditcard" }), acct("cur", { type: "Betaalrekening" })],
    criteria: [
      crit("cc", "Amex", {
        annualFee: fee(27000),
        pointsPerEuro: {
          value: 1,
          tier: "measured",
          asOf: "2026-11-01",
          sourceUrl: "https://e.test",
        },
      }),
      crit("cur", "ING"),
    ],
  };
  const build = (earnings?: typeof withEarnings, o: Partial<Parameters<typeof rows>[0]> = {}) =>
    ownCardRows({
      criteria: measured.criteria,
      accounts: measured.accounts,
      entries: CATALOGUE_ENTRIES,
      statedCredit: [],
      statedDebit: [],
      packages: new Map(),
      labels: LABELS,
      ...(earnings === undefined ? {} : { earnings }),
      ...o,
    });

  test("a credit card account with measured spend gets earnings; a debit card gets none", () => {
    const [cc, cur] = build(withEarnings);
    expect(cc!.earnings).toMatchObject({
      kind: "measured",
      annualSpendCents: 480000,
      points: 4800,
      earnedCents: 1440,
      valueBasis: "reference",
      feeCents: 27000,
      verdict: "costs-more",
    });
    expect(cur!.earnings).toBeNull();
  });

  test("without the earnings input no row carries earnings", () => {
    expect(build().map((r) => r.earnings)).toEqual([null, null]);
  });

  test("a stated credit card without an account has no earnings", () => {
    const out = ownCardRows({
      criteria: [],
      accounts: [],
      entries: CATALOGUE_ENTRIES,
      statedCredit: ["ing-creditcard"],
      statedDebit: [],
      packages: new Map(),
      labels: LABELS,
      earnings: withEarnings,
    });
    expect(out[0]!.earnings).toBeNull();
  });

  test("an unknown fee gives a measured line without a verdict", () => {
    const out = build(withEarnings, {
      criteria: [
        crit("cc", "Amex", {
          pointsPerEuro: {
            value: 1,
            tier: "measured",
            asOf: "2026-11-01",
            sourceUrl: "https://e.test",
          },
        }),
      ],
    });
    expect(out[0]!.earnings).toMatchObject({ feeCents: null, verdict: null });
  });

  test("an assumed points rate is not measured into earnings", () => {
    const out = build(withEarnings, {
      criteria: [
        crit("cc", "Amex", {
          annualFee: fee(27000),
          pointsPerEuro: { value: 1, tier: "assumed", asOf: null, sourceUrl: null },
        }),
      ],
    });
    expect(out[0]!.earnings).toMatchObject({ kind: "measured", points: null, earnedCents: null });
  });
});
