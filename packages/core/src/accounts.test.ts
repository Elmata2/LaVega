import { expect, test } from "vitest";
import type { Account, Tx } from "./model.js";
import { canonicalAccountId, findDuplicateAccounts, mergeAccounts } from "./accounts.js";
import { assignTxIds } from "./hash.js";
import { accountGaps } from "./accounts.js";

function acc(over: Partial<Account>): Account {
  return {
    key: "NL01",
    iban: "",
    name: "Rekening",
    bank: "ING",
    entity: "Prive",
    currency: "EUR",
    balance: null,
    ...over,
  };
}

function tx(over: Partial<Omit<Tx, "id">>): Omit<Tx, "id"> {
  return {
    accountKey: "NL01",
    date: "2026-08-01",
    amount: -10,
    currency: "EUR",
    counterparty: "Shop",
    description: "x",
    category: "",
    manual: false,
    ...over,
  };
}

// --- canonicalAccountId ----------------------------------------------------

test("canonicalAccountId reduces IBAN and raw BBAN to the same domestic number", () => {
  expect(canonicalAccountId(acc({ iban: "NL12ABNA0123456789", key: "NL12ABNA0123456789" }))).toBe(
    "123456789",
  );
  expect(canonicalAccountId(acc({ iban: "", key: "0123456789" }))).toBe("123456789");
  // old-style ABN account number vs its padded IBAN form
  expect(canonicalAccountId(acc({ iban: "NL01ABNA0155430750" }))).toBe("155430750");
  expect(canonicalAccountId(acc({ iban: "", key: "155430750" }))).toBe("155430750");
});

test("canonicalAccountId returns null when there's nothing safe to match", () => {
  expect(canonicalAccountId(acc({ iban: "", key: "Betaalrekening" }))).toBeNull(); // product name
  expect(canonicalAccountId(acc({ iban: "", key: "12" }))).toBeNull(); // too short
});

// --- findDuplicateAccounts -------------------------------------------------

test("findDuplicateAccounts groups an IBAN row with its BBAN twin (same bank) and keeps the IBAN survivor", () => {
  const ibanRow = acc({
    key: "NL12INGB0123456789",
    iban: "NL12INGB0123456789",
    bank: "ING",
    balance: 100,
  });
  const bbanRow = acc({ key: "0123456789", iban: "", bank: "ING" });
  const groups = findDuplicateAccounts([ibanRow, bbanRow]);
  expect(groups).toHaveLength(1);
  expect(groups[0].canonicalId).toBe("123456789");
  expect(groups[0].survivor.key).toBe("NL12INGB0123456789");
});

test("findDuplicateAccounts ignores product-name-only rows and single accounts", () => {
  const revolut = acc({ key: "Betaalrekening", iban: "", bank: "Revolut" });
  const solo = acc({ key: "NL99RABO0000000001", iban: "NL99RABO0000000001", bank: "Rabobank" });
  expect(findDuplicateAccounts([revolut, solo])).toEqual([]);
});

test("findDuplicateAccounts does NOT flag the same number across two different banks", () => {
  const a = acc({ key: "0123456789", iban: "", bank: "ING" });
  const b = acc({ key: "NL12ABNA0123456789", iban: "NL12ABNA0123456789", bank: "ABN AMRO" });
  expect(findDuplicateAccounts([a, b])).toEqual([]);
});

// --- mergeAccounts ---------------------------------------------------------

test("mergeAccounts re-keys the duplicate's txs, collapses the overlap, appends distinct dates", () => {
  const survivor = acc({
    key: "NL12INGB0123456789",
    iban: "NL12INGB0123456789",
    bank: "ING",
    balance: 50,
  });
  const duplicate = acc({ key: "0123456789", iban: "", bank: "ING" });
  // Overlap: same movement on 08-01 in both accounts (should collapse to 1).
  // Distinct: the duplicate also has a 07-15 movement the survivor lacks.
  const sTxs = assignTxIds([
    tx({ accountKey: survivor.key, date: "2026-08-01", amount: -10, description: "Albert Heijn" }),
  ]);
  const dTxs = assignTxIds([
    tx({ accountKey: duplicate.key, date: "2026-08-01", amount: -10, description: "Albert Heijn" }),
    tx({ accountKey: duplicate.key, date: "2026-07-15", amount: -20, description: "Shell" }),
  ]);
  const { accounts, txs } = mergeAccounts(
    [survivor, duplicate],
    [...sTxs, ...dTxs],
    survivor.key,
    duplicate.key,
  );

  // Duplicate account dropped; survivor kept.
  expect(accounts.map((a) => a.key)).toEqual([survivor.key]);
  // Overlap collapsed (1 AH, not 2) + the distinct Shell appended = 2 txs.
  expect(txs).toHaveLength(2);
  expect(txs.every((t) => t.accountKey === survivor.key)).toBe(true);
  expect(txs.filter((t) => t.description === "Albert Heijn")).toHaveLength(1);
  expect(txs.filter((t) => t.description === "Shell")).toHaveLength(1);
  // No id collisions.
  expect(new Set(txs.map((t) => t.id)).size).toBe(2);
});

test("mergeAccounts enriches an IBAN-less survivor with the duplicate's IBAN, keeps other fields", () => {
  const survivor = acc({ key: "0123456789", iban: "", bank: "ING", entity: "Zaak", balance: 99 });
  const duplicate = acc({
    key: "NL12INGB0123456789",
    iban: "NL12INGB0123456789",
    bank: "ING",
    entity: "Prive",
  });
  const { accounts } = mergeAccounts([survivor, duplicate], [], survivor.key, duplicate.key);
  const kept = accounts.find((a) => a.key === survivor.key)!;
  expect(kept.iban).toBe("NL12INGB0123456789"); // inherited
  expect(kept.entity).toBe("Zaak"); // survivor's own field kept
  expect(kept.balance).toBe(99);
});

test("mergeAccounts reports every re-keyed or absorbed duplicate tx in txIdRemap", () => {
  const survivor = acc({
    key: "NL12INGB0123456789",
    iban: "NL12INGB0123456789",
    bank: "ING",
  });
  const duplicate = acc({ key: "0123456789", iban: "", bank: "ING" });
  const sTxs = assignTxIds([
    tx({ accountKey: survivor.key, date: "2026-08-01", amount: -10, description: "Albert Heijn" }),
  ]);
  const dTxs = assignTxIds([
    tx({ accountKey: duplicate.key, date: "2026-08-01", amount: -10, description: "Albert Heijn" }),
    tx({ accountKey: duplicate.key, date: "2026-07-15", amount: -20, description: "Shell" }),
  ]);
  const merged = mergeAccounts(
    [survivor, duplicate],
    [...sTxs, ...dTxs],
    survivor.key,
    duplicate.key,
  );

  // The overlapping copy is absorbed: its old id maps to null.
  expect(merged.txIdRemap.get(dTxs[0].id)).toBeNull();
  // The distinct copy is re-keyed: old id -> the id it now has on the survivor.
  const rekeyedId = merged.txIdRemap.get(dTxs[1].id);
  expect(rekeyedId).toBeTruthy();
  const rekeyed = merged.txs.find((t) => t.id === rekeyedId)!;
  expect(rekeyed.accountKey).toBe(survivor.key);
  expect(rekeyed.description).toBe("Shell");
  // The survivor's own rows were not touched, so they are absent: absence means
  // "keep the id", which is what a stored transfer pair needs to know.
  expect(merged.txIdRemap.has(sTxs[0].id)).toBe(false);
  expect(merged.txIdRemap.size).toBe(2); // only the duplicate's two rows
});

test("mergeAccounts is a no-op when keys are equal or an account is missing", () => {
  const a = acc({ key: "A" });
  expect(mergeAccounts([a], [], "A", "A").accounts).toHaveLength(1);
  expect(mergeAccounts([a], [], "A", "ghost").accounts).toHaveLength(1);
});

/* --- Filename-keyed accounts (Amex/Revolut/Trading 212 exports carry no
 * account column, so the key comes from the filename). Downloading the same
 * statement twice gives "activity.csv" + "activity (1).csv" — one real card,
 * two accounts, and neither key has the 4 digits canonicalAccountId needs. --- */

test("canonicalAccountId ignores a browser download suffix, so a suffixed IBAN still matches", () => {
  const plain = acc({ key: "NL12INGB0123456789", iban: "NL12INGB0123456789" });
  const dupe = acc({ key: "NL12INGB0123456789 (1)", iban: "" });
  expect(canonicalAccountId(dupe)).toBe(canonicalAccountId(plain));
  // A digits-bearing name must not be polluted by the "(1)" either.
  expect(canonicalAccountId(acc({ key: "Rabo-2026 (1)" }))).toBe(
    canonicalAccountId(acc({ key: "Rabo-2026" })),
  );
});

test("findDuplicateAccounts groups digit-less keys that differ only by a download suffix", () => {
  const first = acc({
    key: "activity",
    name: "activity",
    bank: "American Express",
    type: "Creditcard",
    balance: -2000,
  });
  const second = acc({
    key: "activity (1)",
    name: "activity (1)",
    bank: "American Express",
    type: "Creditcard",
  });
  const groups = findDuplicateAccounts([first, second]);
  expect(groups).toHaveLength(1);
  expect(groups[0].accounts.map((a) => a.key).sort()).toEqual(["activity", "activity (1)"]);
  // The row carrying the typed saldo survives, so the manual balance isn't lost.
  expect(groups[0].survivor.key).toBe("activity");
});

test("findDuplicateAccounts does not group different names, or the same name at different banks", () => {
  const revolutPay = acc({ key: "Betaalrekening", bank: "Revolut" });
  const revolutSave = acc({ key: "Spaarrekening", bank: "Revolut" });
  expect(findDuplicateAccounts([revolutPay, revolutSave])).toEqual([]);

  const amex = acc({ key: "activity", bank: "American Express" });
  const other = acc({ key: "activity (1)", bank: "Revolut" });
  expect(findDuplicateAccounts([amex, other])).toEqual([]);
});

test("a merged filename-keyed pair keeps every distinct tx and double-counts none", () => {
  const survivor = acc({ key: "activity", bank: "American Express" });
  const duplicate = acc({ key: "activity (1)", bank: "American Express" });
  // The short export overlaps the long one on Uber; Airbnb is only in the long one.
  const txs = assignTxIds([
    {
      accountKey: "activity",
      date: "2026-07-31",
      amount: -22.28,
      currency: "EUR",
      counterparty: "UBER TRIP",
      description: "",
      category: "",
      manual: false,
    },
    {
      accountKey: "activity (1)",
      date: "2026-07-31",
      amount: -22.28,
      currency: "EUR",
      counterparty: "UBER TRIP",
      description: "",
      category: "",
      manual: false,
    },
    {
      accountKey: "activity (1)",
      date: "2026-07-29",
      amount: -585.57,
      currency: "EUR",
      counterparty: "AIRBNB LONDEN",
      description: "",
      category: "",
      manual: false,
    },
  ]);
  const merged = mergeAccounts([survivor, duplicate], txs, "activity", "activity (1)");
  expect(merged.accounts).toHaveLength(1);
  expect(merged.txs).toHaveLength(2); // Uber collapsed, Airbnb carried over
  expect(merged.txs.filter((t) => t.counterparty === "UBER TRIP")).toHaveLength(1);
  expect(merged.txs.every((t) => t.accountKey === "activity")).toBe(true);
});

/* WAT EEN REKENING NOG NIET HEEFT VERTELD. Zijn vraag bij de UI-ronde van
 * 21 september: vraag het de gebruiker als er onbekenden zijn, in plaats van
 * stilletijgend minder te kunnen. Saldo staat er met opzet NIET bij — de
 * totaalkaart noemt dat al, want het is de reden dat zijn totaal deels is. */
test("accountGaps names what is missing, worst first, and stays silent when nothing is", () => {
  const a = (over: Partial<Account>): Account =>
    ({
      key: "k",
      iban: "",
      name: "n",
      bank: "",
      entity: "Privé",
      currency: "EUR",
      balance: null,
      ...over,
    }) as Account;

  const compleet = a({
    key: "vol",
    iban: "NL02ABNA0123456789",
    type: "Betaalrekening",
    bank: "ABN",
  });
  const geenType = a({ key: "b", iban: "NL02ABNA0123456789", bank: "ING" });
  const geenIban = a({ key: "a", type: "Spaarrekening", bank: "Knab" });
  const niets = a({ key: "c", bank: "Revolut" });

  expect(accountGaps([compleet])).toEqual([]);
  // Een saldo dat ontbreekt is géén gat hier: dat zegt de totaalkaart al.
  expect(accountGaps([{ ...compleet, balance: null }])).toEqual([]);

  const gaps = accountGaps([compleet, geenType, geenIban, niets]);
  // Twee gaten voor de rest, en bij gelijk aantal op sleutel.
  expect(gaps.map((g) => g.key)).toEqual(["c", "a", "b"]);
  expect(gaps[0].gaps).toEqual(["iban", "type"]);
  expect(gaps.find((g) => g.key === "a")?.gaps).toEqual(["iban"]);
  expect(gaps.find((g) => g.key === "b")?.gaps).toEqual(["type"]);
  // De naam die de vraag draagt is er een die hij herkent, niet de sleutel.
  expect(gaps.find((g) => g.key === "a")?.name).toBe("Knab");
});

/* Een half ingevulde IBAN is geen IBAN. `findIban` beslist dat, niet een
 * lengtecheck hier — anders zou deze functie een tweede mening krijgen over
 * wat een IBAN is en die twee lopen uit elkaar. */
test("a scrap of text in the IBAN field still counts as missing", () => {
  const acc = {
    key: "k",
    iban: "NL02",
    name: "n",
    bank: "ING",
    entity: "Privé",
    currency: "EUR",
    balance: 1,
    type: "Betaalrekening",
  } as Account;
  expect(accountGaps([acc])[0].gaps).toEqual(["iban"]);
});

test("accountGaps asks a card and a broker for neither an IBAN nor a kind, but a bank account for both", () => {
  const a = (over: Partial<Account>): Account =>
    ({
      key: "k",
      iban: "",
      name: "n",
      bank: "",
      entity: "Privé",
      currency: "EUR",
      balance: null,
      ...over,
    }) as Account;

  // An Amex has no IBAN and reads as a credit card, so its kind is inferred.
  const amex = a({ key: "amex", bank: "American Express", name: "American Express" });
  // A broker account (explicit investment type) has no IBAN either.
  const broker = a({ key: "t212", bank: "Trading 212", type: "Beleggingsrekening" });
  // A broker with no type set yet still has no IBAN to give.
  const brokerUntyped = a({ key: "t212b", bank: "Trading 212", name: "Trading 212" });
  const bank = a({ key: "bank", bank: "Knab", name: "Betaal" });

  expect(accountGaps([amex, broker])).toEqual([]);
  expect(accountGaps([bank]).map((g) => g.gaps)).toEqual([["iban", "type"]]);
  // A broker recognised by name is not a bank account either: no IBAN, no kind to ask.
  expect(accountGaps([brokerUntyped])).toEqual([]);
});

test("a broker name does not excuse an account that has a type: a Saxo savings account still needs its IBAN", () => {
  const spaar = {
    key: "s",
    iban: "",
    name: "Saxo spaar",
    bank: "Saxo",
    entity: "Privé",
    currency: "EUR",
    balance: null,
    type: "Spaarrekening",
  } as Account;
  expect(accountGaps([spaar])[0].gaps).toEqual(["iban"]);
});
