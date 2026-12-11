import { describe, expect, test } from "vitest";
import type { Account, Tx } from "../model.js";
import { CREDIT_CARD_PAYMENT_CATEGORY } from "../categories.js";
import { cardEarnings, type CardEarningsInput } from "./cardEarnings.js";

const account: Account = {
  key: "amex",
  iban: "",
  name: "Amex",
  bank: "American Express",
  entity: "Prive",
  currency: "EUR",
  balance: null,
};
let n = 0;
const tx = (date: string, amount: number, o: Partial<Tx> = {}): Tx => ({
  id: `t${n++}`,
  accountKey: "amex",
  date,
  amount,
  currency: "EUR",
  counterparty: "x",
  description: "x",
  category: "Overig",
  manual: false,
  ...o,
});
const months = (ms: string[], euros = 400) => ms.map((m) => tx(`${m}-10`, -euros));
// Jul is the partial first month; Aug-Nov are four full months.
const FOUR = months(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
const MR = "American Express Membership Rewards";
const base = (o: Partial<CardEarningsInput> = {}): CardEarningsInput => ({
  account,
  txs: FOUR,
  asOf: "2026-12-11",
  pointsPerEuro: 1,
  cashbackPct: null,
  programId: MR,
  redemptions: [],
  feeCents: 27000,
  ...o,
});

describe("cardEarnings", () => {
  test("too few months", () => {
    expect(cardEarnings(base({ txs: months(["2026-10", "2026-11", "2026-12"]) }))).toEqual({
      kind: "too-few-months",
      months: 1,
    });
  });

  test("measured, reference value", () => {
    expect(cardEarnings(base())).toEqual({
      kind: "measured",
      months: 4,
      annualSpendCents: 480000,
      points: 4800,
      earnedCents: 1440,
      valueBasis: "reference",
      centsPerPoint: 0.3,
      feeCents: 27000,
      verdict: "costs-more",
    });
  });

  test("own examples win", () => {
    const r = cardEarnings(
      base({
        redemptions: [{ programId: MR, pointsSpent: 1000, cashPriceSavedCents: 800 }],
      }),
    );
    expect(r).toMatchObject({ earnedCents: 3840, valueBasis: "own", centsPerPoint: 0.8 });
  });

  test("cashback card", () => {
    const r = cardEarnings(base({ cashbackPct: 1, pointsPerEuro: null, programId: null }));
    expect(r).toMatchObject({ earnedCents: 4800, valueBasis: "cashback", points: null });
  });

  test("unknown fee gives no verdict", () => {
    expect(cardEarnings(base({ feeCents: null }))).toMatchObject({ verdict: null, feeCents: null });
  });

  test("points without a value give no euro figure and no verdict", () => {
    expect(cardEarnings(base({ programId: "Other" }))).toMatchObject({
      points: 4800,
      earnedCents: null,
      valueBasis: null,
      verdict: null,
    });
  });

  test("pointsGoal cashback values points at 0", () => {
    expect(cardEarnings(base({ pointsGoal: "cashback" }))).toMatchObject({
      points: 4800,
      earnedCents: 0,
      valueBasis: "cashback-goal",
    });
  });

  test("earned equal to the fee counts as earns-more", () => {
    expect(cardEarnings(base({ feeCents: 1440 }))).toMatchObject({ verdict: "earns-more" });
  });

  test("a credit as large as the month's purchases is a payment, not a refund", () => {
    const txs = [
      ...months(["2026-07", "2026-08", "2026-10", "2026-11"]),
      tx("2026-09-05", -50),
      tx("2026-09-20", 200),
    ];
    // Aug 400 + Sep 50 (the 200 credit is treated as a payment) + Oct 400 + Nov 400 = 1250 over 4 months.
    expect(cardEarnings(base({ txs }))).toMatchObject({ annualSpendCents: 375000, points: 3750 });
  });

  test("an unpaired Amex-like 'BETALING ONTVANGEN' leg of 1200 does not wipe out a 400 month", () => {
    const txs = [
      ...FOUR,
      tx("2026-10-20", 1200, { description: "BETALING ONTVANGEN - BEDANKT", counterparty: "" }),
    ];
    expect(cardEarnings(base({ txs }))).toMatchObject({ annualSpendCents: 480000 });
  });

  test("a payment leg without payment text but as large as the month is still a payment", () => {
    const txs = [...FOUR, tx("2026-10-20", 1200)];
    expect(cardEarnings(base({ txs }))).toMatchObject({ annualSpendCents: 480000 });
  });

  test("a genuine 30 refund in a 400 month leaves 370", () => {
    const txs = [...FOUR, tx("2026-10-20", 30)];
    // Aug 400, Sep 400, Oct 370, Nov 400 = 1570 over 4 months.
    expect(cardEarnings(base({ txs }))).toMatchObject({ annualSpendCents: 471000 });
  });

  test("own transfers on the card account are left out", () => {
    const txs = [...FOUR, tx("2026-10-20", -999, { category: "Eigen overboeking" })];
    expect(cardEarnings(base({ txs }))).toMatchObject({ annualSpendCents: 480000 });
  });

  test("rows in another currency are skipped", () => {
    const txs = [...FOUR, tx("2026-10-20", -999, { currency: "USD" })];
    expect(cardEarnings(base({ txs }))).toMatchObject({ annualSpendCents: 480000 });
  });

  test("a card mostly in another currency is unsupported", () => {
    const txs = FOUR.map((t) => ({ ...t, currency: "USD" }));
    expect(cardEarnings(base({ txs }))).toEqual({ kind: "unsupported-currency" });
  });

  test("an account with only payment rows has no earnings and no crash", () => {
    const txs = [
      tx("2026-06-10", 500, { category: CREDIT_CARD_PAYMENT_CATEGORY }),
      tx("2026-08-10", 500, { category: CREDIT_CARD_PAYMENT_CATEGORY }),
    ];
    expect(cardEarnings(base({ txs }))).toEqual({ kind: "too-few-months", months: 0 });
  });

  test("a payment received leg paired with a settlement is not a refund", () => {
    const txs = [
      ...FOUR,
      tx("2026-10-20", 900),
      tx("2026-10-19", -900, { accountKey: "ing", category: CREDIT_CARD_PAYMENT_CATEGORY }),
    ];
    expect(cardEarnings(base({ txs }))).toMatchObject({ annualSpendCents: 480000 });
  });

  test("another card's leg is claimed first when cardKeys names both", () => {
    const txs = [
      ...FOUR,
      tx("2026-10-20", 100, { accountKey: "other" }),
      tx("2026-10-19", -100, { accountKey: "ing", category: CREDIT_CARD_PAYMENT_CATEGORY }),
      tx("2026-10-21", 100),
    ];
    // The settlement pairs with "other"'s leg, so this card's 100 stays a refund:
    // Oct 300, three other months 400, annual 1500/4*12 = 4500 euro.
    expect(cardEarnings(base({ txs, cardKeys: new Set(["amex", "other"]) }))).toMatchObject({
      annualSpendCents: 450000,
    });
  });
});
