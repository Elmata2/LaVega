import { expect, test } from "vitest";
import { computeCards } from "@lavega/core";
import { mkAccount, mkTx } from "../../../../packages/core/src/advisor/testkit";
import { planInput } from "../../../../packages/core/src/plan/testkit";
import { CATALOGUE_ENTRIES } from "../catalogue-rates";
import { buildHeldCards } from "./heldCards";

/* The committed catalogue, synthetic accounts and spend: the roles for the cases the
 * screens must agree on. */
const MONTHS = [
  "2025-10",
  "2025-11",
  "2025-12",
  "2026-01",
  "2026-02",
  "2026-03",
  "2026-04",
  "2026-05",
  "2026-06",
  "2026-07",
  "2026-08",
  "2026-09",
];
const acct = (key: string, o: Record<string, unknown> = {}) =>
  mkAccount(key, { balance: 0, balanceDate: "2026-10-20", entity: "Prive", ...o });
const spendOn = (key: string, perMonthCents: number) =>
  MONTHS.flatMap((m) => [
    mkTx("Start", `${m}-01`, 1, { accountKey: key, category: "Salaris" }),
    mkTx("Shop", `${m}-15`, -perMonthCents / 100, { accountKey: key, category: "Boodschappen" }),
  ]);
const foreign = (key: string, perYearEur: number) =>
  MONTHS.map((m) =>
    mkTx("Hotel", `${m}-16`, -perYearEur / 12, {
      accountKey: key,
      category: "Reizen",
      currency: "USD",
    }),
  );
const FX = { USD: Object.fromEntries(MONTHS.map((m) => [`${m}-16`, 1])) };
const computeCardsOf = (accounts: ReturnType<typeof acct>[], txs: ReturnType<typeof mkTx>[]) => {
  const heldCards = buildHeldCards({
    accounts,
    facts: [],
    entries: CATALOGUE_ENTRIES,
    rewards: [],
    assumptionOn: true,
  });
  return computeCards(
    planInput({
      accounts,
      txs,
      catalogue: CATALOGUE_ENTRIES,
      heldCards,
      mode: "convert",
      fxHistory: FX,
    }),
  ).figures;
};
const rolesOf = (accounts: ReturnType<typeof acct>[], txs: ReturnType<typeof mkTx>[]) =>
  computeCardsOf(accounts, txs).roles;
const ICS = { name: "ICS Mastercard Classic", bank: "ICS", type: "Creditcard" };

test("one ICS Mastercard Classic and no foreign spend: the keep rests on a point's value (referenceOnly): the card is named with a caveat, and no abroad role", () => {
  // EUR 31.200: Green 9.360 points value - 7.800 fee = 1.560, 5.455 ahead of ICS's -3.895.
  const f = computeCardsOf([acct("ICS", ICS)], spendOn("ICS", 260_000));
  expect(f.advice.verdict).toMatchObject({ kind: "keep", referenceOnly: true });
  expect(f.roles.pay).toMatchObject({
    kind: "product",
    mode: "keep",
    name: "ICS Mastercard Classic",
    pointsCaveat: true,
  });
  expect(f.roles.abroad).toEqual({ kind: "none" });
});

test("two cards: the best-held card by net is not the card in use, and its 0% surcharge has a limit", () => {
  const r = rolesOf(
    [acct("MAIN", ICS), acct("ING", { name: "ING Platinumcard", bank: "ING", type: "Creditcard" })],
    [...spendOn("MAIN", 90_000), ...spendOn("ING", 1_000), ...foreign("MAIN", 3000)],
  );
  expect(r.pay).toMatchObject({
    kind: "product",
    mode: "keep",
    name: "ING Platinumcard",
    inUse: false,
  });
  expect(r.abroad).toMatchObject({
    kind: "product",
    name: "ING Platinumcard",
    pct: 0,
    conditional: true,
  });
});

test("a debit card with a lower surcharge than the main credit card is the abroad answer", () => {
  const r = rolesOf(
    [acct("MAIN", ICS), acct("PAS", { name: "Betaalrekening", bank: "ING" })],
    [...spendOn("MAIN", 90_000), ...spendOn("PAS", 1_000), ...foreign("MAIN", 3000)],
  );
  expect(r.abroad).toEqual({
    kind: "product",
    name: "ING betaalpas",
    pct: 1.4,
    conditional: false,
    savingCents: 1800,
  });
});

test("a held card the catalogue does not know: the pay role is the identify flag", () => {
  const r = rolesOf(
    [acct("MAIN", ICS), acct("ODD", { name: "Pas", bank: "Onbekende Bank", type: "Creditcard" })],
    [...spendOn("MAIN", 90_000), ...spendOn("ODD", 1_000)],
  );
  expect(r.pay).toEqual({ kind: "unknown", reason: "card-unidentified" });
});
