import { describe, expect, test } from "vitest";
import type { Account, Tx } from "../model.js";
import { CREDIT_CARD_PAYMENT_CATEGORY } from "../categories.js";
import { cardPaymentStatus, dueDateIn } from "./cardPayment.js";

const card = (o: Partial<Account> = {}): Account => ({
  key: "CARD1",
  iban: "CARD1",
  name: "Amex Gold creditcard",
  bank: "American Express",
  entity: "Prive",
  currency: "EUR",
  balance: -500,
  type: "Creditcard",
  paymentDueDay: 15,
  ...o,
});
const tx = (o: Partial<Tx>): Tx => ({
  id: "t",
  accountKey: "ING1",
  date: "2026-12-10",
  amount: -300,
  currency: "EUR",
  counterparty: "Amex",
  description: "",
  category: CREDIT_CARD_PAYMENT_CATEGORY,
  manual: false,
  ...o,
});
const settlement = (o: Partial<Tx> = {}): Tx => tx({ id: "s", ...o });
const leg = (o: Partial<Tx> = {}): Tx =>
  tx({ id: "l", accountKey: "CARD1", amount: 300, category: "", ...o });
const status = (account: Account, asOf: string, txs: Tx[] = [], creditCardCount = 1) =>
  cardPaymentStatus({ account, creditCardCount, txs, asOf });

describe("dueDateIn", () => {
  test("a day past the month end is the last day of that month", () => {
    expect(dueDateIn("2027-02", 31)).toBe("2027-02-28");
    expect(dueDateIn("2028-02", 31)).toBe("2028-02-29");
    expect(dueDateIn("2026-11", 31)).toBe("2026-11-30");
    expect(dueDateIn("2026-12", 15)).toBe("2026-12-15");
  });
});

describe("cardPaymentStatus", () => {
  test("no day set", () => {
    expect(status(card({ paymentDueDay: undefined }), "2026-12-15")).toEqual({ kind: "no-day" });
    expect(status(card({ paymentDueDay: 0 }), "2026-12-15")).toEqual({ kind: "no-day" });
    expect(status(card({ paymentDueDay: 32 }), "2026-12-15")).toEqual({ kind: "no-day" });
  });

  test("due on the payment day", () => {
    expect(status(card(), "2026-12-15")).toEqual({
      kind: "due",
      month: "2026-12",
      dueOn: "2026-12-15",
    });
  });

  test("before this month's day the previous cycle is still the current one", () => {
    const a = card({ paymentAnswers: { "2026-11": { paidOn: "2026-11-14" } } });
    expect(status(a, "2026-12-14")).toEqual({
      kind: "paid",
      month: "2026-11",
      paidOn: "2026-11-14",
      source: "answer",
    });
    expect(status(card(), "2026-12-14")).toMatchObject({ kind: "due", month: "2026-11" });
  });

  test("a paidOn answer closes the month", () => {
    const a = card({ paymentAnswers: { "2026-12": { paidOn: "2026-12-15" } } });
    expect(status(a, "2026-12-20")).toEqual({
      kind: "paid",
      month: "2026-12",
      paidOn: "2026-12-15",
      source: "answer",
    });
  });

  test("snooze hides until the snooze date, then asks again", () => {
    const a = card({ paymentAnswers: { "2026-12": { snoozedUntil: "2026-12-17" } } });
    expect(status(a, "2026-12-16")).toEqual({
      kind: "snoozed",
      month: "2026-12",
      until: "2026-12-17",
    });
    expect(status(a, "2026-12-17")).toMatchObject({ kind: "due", month: "2026-12" });
  });

  test("only an exact zero owes nothing", () => {
    expect(status(card({ balance: 0 }), "2026-12-15")).toEqual({
      kind: "nothing-owed",
      month: "2026-12",
    });
    expect(status(card({ balance: 2500 }), "2026-12-15")).toMatchObject({ kind: "due" });
    expect(status(card({ balance: null }), "2026-12-15")).toMatchObject({ kind: "due" });
  });

  test("a paired settlement from 7 days before the day counts as paid by the bank", () => {
    const inWindow = [settlement({ date: "2026-12-10" }), leg({ date: "2026-12-11" })];
    expect(status(card(), "2026-12-15", inWindow, 2)).toEqual({
      kind: "paid",
      month: "2026-12",
      paidOn: "2026-12-10",
      source: "bank",
    });
    const early = [settlement({ date: "2026-12-07" }), leg({ date: "2026-12-07" })];
    expect(status(card(), "2026-12-15", early, 2)).toMatchObject({ kind: "due" });
  });

  test("two credit cards: an unpaired settlement closes neither; one card: it does", () => {
    const lone = [settlement({ date: "2026-12-10" })];
    expect(status(card(), "2026-12-15", lone, 2)).toMatchObject({ kind: "due" });
    expect(status(card(), "2026-12-15", lone, 1)).toMatchObject({ kind: "paid", source: "bank" });
  });

  test("a settlement paired with another card's leg does not close this card", () => {
    const other = [
      settlement({ date: "2026-12-10" }),
      leg({ accountKey: "CARD2", date: "2026-12-10" }),
    ];
    expect(status(card(), "2026-12-15", other, 2)).toMatchObject({ kind: "due" });
  });

  test("a new month replaces the old cycle", () => {
    const a = card({ paymentAnswers: { "2026-12": { paidOn: "2026-12-15" } } });
    expect(status(a, "2027-01-15")).toMatchObject({ kind: "due", month: "2027-01" });
  });

  test("day 31 fires on the last day of a short month, once", () => {
    const a = card({ paymentDueDay: 31 });
    expect(status(a, "2027-02-27")).toMatchObject({ kind: "due", month: "2027-01" });
    expect(status(a, "2027-02-28")).toEqual({ kind: "due", month: "2027-02", dueOn: "2027-02-28" });
  });

  test("a card first seen after the previous cycle's day waits for the next one", () => {
    const a = card({ linkedAt: "2026-12-05" });
    expect(status(a, "2026-12-10")).toEqual({ kind: "not-due", dueOn: "2026-12-15" });
    expect(status(a, "2026-12-15")).toMatchObject({ kind: "due", month: "2026-12" });
  });
});
