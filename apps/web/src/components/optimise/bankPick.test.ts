import { describe, expect, test } from "vitest";
import { accountCosts, type Account, type AccountFeeEntryLike } from "@lavega/core";
import { bankPickOf } from "./bankPick.js";
import type { PackagePick } from "./bestSetupModel.js";

const entry = (
  id: string,
  product: string,
  issuer: string,
  perMonth: number,
  conditions = "Prijs voor een betaalrekening op 1 naam.",
): AccountFeeEntryLike => ({
  id,
  product,
  issuer,
  kind: "betaalpakket",
  fields: {
    accountFee: {
      value: perMonth,
      period: "maand",
      route: "provider-pdf",
      sourceUrl: `https://example.test/${id}`,
      checkedAt: "2026-06-15",
      conditions,
      conditionsKnown: true,
    },
  },
});

const account = (over: Partial<Account> = {}): Account => ({
  key: "a1",
  iban: "NL01TEST0000000001",
  name: "Alfa Plus",
  bank: "Alfa",
  entity: "prive",
  currency: "EUR",
  balance: 1000,
  ...over,
});

const ALFA_PLUS = entry("alfa-plus", "Alfa Plus", "Alfa Bank N.V.", 10);
const ALFA_BASIS = entry("alfa-basis", "Alfa Basis", "Alfa Bank N.V.", 4);
const ALFA_PLUS_NEAR = entry("alfa-near", "Alfa Near", "Alfa Bank N.V.", 9);
const BETA_FREE = entry("beta-free", "Beta Free", "Beta B.V.", 0);
const none = () => undefined;

describe("bankPickOf", () => {
  test("no current account gives null", () => {
    const card = account({ type: "Creditcard", name: "Alfa Kaart" });
    expect(bankPickOf(accountCosts([card], [ALFA_PLUS]).rows, none)).toBeNull();
    expect(bankPickOf([], none)).toBeNull();
  });

  test("same-bank change", () => {
    const rows = accountCosts([account()], [ALFA_PLUS, ALFA_BASIS]).rows;
    expect(bankPickOf(rows, none)).toEqual({
      kind: "change",
      scope: "sameBank",
      fromName: "Alfa Plus",
      toProduct: "Alfa Basis",
      savingPerYearCents: 7200,
    });
  });

  test("other-bank change is preferred on the same row", () => {
    const rows = accountCosts([account()], [ALFA_PLUS, ALFA_PLUS_NEAR, BETA_FREE]).rows;
    expect(rows[0]!.cheaperAtProvider).not.toBeNull();
    expect(rows[0]!.cheaperElsewhere).not.toBeNull();
    const pick = bankPickOf(rows, none);
    expect(pick).toMatchObject({
      kind: "change",
      scope: "otherBank",
      toProduct: "Beta Free",
      savingPerYearCents: 12_000,
    });
  });

  test("picks the larger saving of two accounts", () => {
    const small = account({ key: "a1", name: "Alfa Plus", bank: "Alfa" });
    const large = account({ key: "a2", name: "Gamma Max", bank: "Gamma" });
    const entries = [
      ALFA_PLUS,
      ALFA_BASIS,
      entry("gamma-max", "Gamma Max", "Gamma N.V.", 20),
      entry("gamma-lite", "Gamma Lite", "Gamma N.V.", 5),
    ];
    const pick = bankPickOf(accountCosts([small, large], entries).rows, none);
    expect(pick).toMatchObject({
      kind: "change",
      fromName: "Gamma Max",
      savingPerYearCents: 18_000,
    });
  });

  test("unknown package gives the picker", () => {
    const acc = account({ name: "Betaalrekening" });
    const rows = accountCosts([acc], [ALFA_PLUS, ALFA_BASIS]).rows;
    expect(rows[0]!.cost).toMatchObject({ kind: "unknown", reason: "product-unknown" });
    const picker: PackagePick = {
      bank: "Alfa",
      options: [{ id: "alfa-plus", label: "Alfa Plus" }],
    };
    const seen: string[] = [];
    const pick = bankPickOf(rows, (bank) => {
      seen.push(bank);
      return picker;
    });
    expect(pick).toEqual({ kind: "unknown", bank: "Alfa", packagePick: picker });
    expect(seen).toEqual(["Alfa"]);
  });

  test("a no-bank account gives no line", () => {
    const rows = accountCosts([account({ name: "Betaalrekening", bank: "" })], [ALFA_PLUS]).rows;
    expect(rows[0]!.cost).toMatchObject({ kind: "unknown", reason: "no-bank" });
    expect(bankPickOf(rows, () => ({ bank: "x", options: [] }))).toBeNull();
  });

  test("a no-bank account is skipped next to a known one", () => {
    const nameless = account({ key: "a0", name: "Betaalrekening", bank: "" });
    const rows = accountCosts([nameless, account()], [ALFA_PLUS]).rows;
    expect(bankPickOf(rows, none)).toEqual({ kind: "keep", name: "Alfa Plus" });
  });

  test("keep when nothing is cheaper", () => {
    const rows = accountCosts([account()], [ALFA_PLUS]).rows;
    expect(bankPickOf(rows, none)).toEqual({ kind: "keep", name: "Alfa Plus" });
  });

  test("provider-unknown alone gives null", () => {
    const rows = accountCosts(
      [account({ name: "Betaalrekening", bank: "Omega" })],
      [ALFA_PLUS],
    ).rows;
    expect(rows[0]!.cost).toMatchObject({ kind: "unknown", reason: "provider-unknown" });
    expect(bankPickOf(rows, () => ({ bank: "x", options: [] }))).toBeNull();
  });

  test("provider-unknown before product-unknown gives the picker for the product-unknown bank", () => {
    const first = account({ key: "a0", name: "Betaalrekening", bank: "Omega" });
    const second = account({ key: "a1", name: "Betaalrekening", bank: "Alfa" });
    const rows = accountCosts([first, second], [ALFA_PLUS, ALFA_BASIS]).rows;
    const picker: PackagePick = {
      bank: "Alfa",
      options: [{ id: "alfa-plus", label: "Alfa Plus" }],
    };
    const pick = bankPickOf(rows, (bank) => (bank === "Alfa" ? picker : undefined));
    expect(pick).toEqual({ kind: "unknown", bank: "Alfa", packagePick: picker });
  });

  const CARD = {
    ...entry("gamma-card", "Gamma Visa World Card", "Gamma Card Services", 0),
    kind: "creditcard",
  };

  test("an untyped credit card beside a known account gives keep, not a question", () => {
    const untyped = account({ key: "a2", name: "Visa World Card", bank: "Gamma" });
    const rows = accountCosts([account(), untyped], [ALFA_PLUS, CARD]).rows;
    expect(rows[1]!.cost).toMatchObject({ kind: "unknown", reason: "product-unknown" });
    expect(rows[1]!.candidates).toHaveLength(0);
    expect(bankPickOf(rows, () => ({ bank: "Gamma", options: [{ id: "x", label: "x" }] }))).toEqual(
      {
        kind: "keep",
        name: "Alfa Plus",
      },
    );
  });

  test("an account the card column claims gives no Bank line", () => {
    const claimed = account({ key: "a2", name: "Betaalrekening", bank: "Alfa" });
    const rows = accountCosts([claimed], [ALFA_PLUS, ALFA_BASIS]).rows;
    const picker: PackagePick = {
      bank: "Alfa",
      options: [{ id: "alfa-plus", label: "Alfa Plus" }],
    };
    expect(bankPickOf(rows, () => picker, new Set(["a2"]))).toBeNull();
  });

  test("an unknown package with no picker gives no line", () => {
    const rows = accountCosts([account({ name: "Betaalrekening" })], [ALFA_PLUS, ALFA_BASIS]).rows;
    expect(rows[0]!.cost).toMatchObject({ kind: "unknown", reason: "product-unknown" });
    expect(bankPickOf(rows, none)).toBeNull();
  });

  const VV = entry("alfa-vv", "Alfa Vreemde Valuta Rekening", "Alfa Bank N.V.", 30);

  test("a held side account alone gives no line", () => {
    const vv = account({ name: "Alfa Vreemde Valuta Rekening" });
    expect(bankPickOf(accountCosts([vv], [VV, ALFA_BASIS]).rows, none)).toBeNull();
  });

  test("a held side account next to a main account gives keep from the main row", () => {
    const vv = account({ key: "a2", name: "Alfa Vreemde Valuta Rekening" });
    const main = account({ key: "a1", name: "Alfa Basis" });
    expect(bankPickOf(accountCosts([vv, main], [VV, ALFA_BASIS]).rows, none)).toEqual({
      kind: "keep",
      name: "Alfa Basis",
    });
  });
});
