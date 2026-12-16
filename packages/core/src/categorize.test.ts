import { describe, expect, test } from "vitest";
import { categorize } from "./views.js";
import type { Tx, Rule } from "./model.js";
import { ruleCategoryValue, ruleTextValue } from "./rules/parse.js";
import {
  uncategorizedTxs,
  applyCategorizations,
  applyCategoryChoice,
  recategorize,
  uncategorizedByMonth,
  redactForAi,
  scrubPersonalValues,
  scrubPersonalValuesDeep,
  scrubIdentifiers,
  aiCategorizeItems,
  stripStandaloneNumbers,
  foreignCode,
  unknownReason,
  unknownBreakdown,
} from "./categorize.js";

const tx = (id: string, cp: string, amount: number, category = ""): Tx => ({
  id,
  accountKey: "A1",
  date: "2026-08-01",
  amount,
  currency: "EUR",
  counterparty: cp,
  description: "",
  category,
  manual: false,
});
const dated = (id: string, cp: string, date: string): Tx => ({ ...tx(id, cp, -10), date });

test("uncategorizedTxs returns only txs that resolve to 'onbekend'", () => {
  const txs = [tx("t1", "Jan Jansen priv", -10), tx("t2", "Albert Heijn", -20)];
  const rules: Rule[] = [];
  // "Albert Heijn" hits a built-in NL default; "Jan Jansen priv" does not.
  const un = uncategorizedTxs(txs, rules);
  expect(un.map((t) => t.id)).toEqual(["t1"]);
});

test("applyCategorizations sets manual category on decided txs + builds deduped rules", () => {
  const txs = [
    tx("t1", "Jan Jansen priv", -10),
    tx("t2", "Jan Jansen priv", -12),
    tx("t3", "Mystery BV", -5),
  ];
  const rules: Rule[] = [];
  const out = applyCategorizations(txs, rules, [
    { id: "t1", category: "Overboekingen" },
    { id: "t2", category: "Overboekingen" },
    { id: "t3", category: "NietBestaand" }, // invalid -> skipped
  ]);
  const byId = Object.fromEntries(out.txs.map((t) => [t.id, t]));
  expect(byId.t1).toMatchObject({ category: "Overboekingen", manual: true });
  expect(byId.t2).toMatchObject({ category: "Overboekingen", manual: true });
  expect(byId.t3.category).toBe(""); // invalid category ignored, tx untouched
  // One deduped rule for "Jan Jansen priv" -> Overboekingen (not two). Read the
  // shape through the helpers: generated rules are v2 (no .match/.category).
  const janRules = out.rules.filter((r) =>
    (ruleTextValue(r) ?? "").toLowerCase().includes("jan jansen"),
  );
  expect(janRules).toHaveLength(1);
  expect(ruleCategoryValue(janRules[0]!)).toBe("Overboekingen");
});

test("applyCategorizations does not duplicate an existing rule and skips empty counterparty", () => {
  const txs = [tx("t1", "Albert Heijn", -10), tx("t2", "", -5)];
  const existing: Rule[] = [{ id: "r0", match: "Albert Heijn", category: "Boodschappen" }];
  const out = applyCategorizations(txs, existing, [
    { id: "t1", category: "Boodschappen" },
    { id: "t2", category: "Overboekingen" },
  ]);
  expect(
    out.rules.filter((r) => (ruleTextValue(r) ?? "").toLowerCase() === "albert heijn"),
  ).toHaveLength(1); // no dup
  expect(out.rules.some((r) => (ruleTextValue(r) ?? "") === "")).toBe(false); // empty counterparty -> no rule
  expect(out.txs.find((t) => t.id === "t2")).toMatchObject({
    category: "Overboekingen",
    manual: true,
  });
});

/* --- recategorize: the pass over transactions that are ALREADY stored ----- */

test("recategorize categorizes a STORED, previously-uncategorised transaction on a re-run", () => {
  // Exactly the vault situation: the tx was imported before the rule existed,
  // so it sits in storage with an empty category.
  const stored: Tx[] = [tx("t1", "Albert Heijn 1234", -20), tx("t2", "Nationale-Nederlanden", -95)];
  expect(stored.every((t) => t.category === "")).toBe(true);

  const out = recategorize(stored, []);
  expect(out.changed).toBe(2);
  expect(out.txs.map((t) => t.category)).toEqual(["Boodschappen", "Verzekeringen"]);
  // Pure: the stored array is untouched.
  expect(stored.map((t) => t.category)).toEqual(["", ""]);
});

test("recategorize never stores 'onbekend' and is idempotent", () => {
  const stored: Tx[] = [tx("t1", "Albert Heijn", -20), tx("t2", "Stichting Derdengelden", -500)];
  const first = recategorize(stored, []);
  expect(first.txs[1].category).toBe(""); // unplaceable stays EMPTY, not "onbekend"
  expect(first.txs.some((t) => t.category === "onbekend")).toBe(false);

  const second = recategorize(first.txs, []);
  expect(second.changed).toBe(0);
  expect(second.txs.map((t) => t.category)).toEqual(first.txs.map((t) => t.category));
});

test("recategorize leaves a manual/AI-confirmed category alone, but re-derives the rest", () => {
  const confirmed: Tx = { ...tx("t1", "Albert Heijn", -20, "Mijn eigen bucket"), manual: true };
  const auto: Tx = tx("t2", "Jan Jansen priv", -30, "Boodschappen"); // written by an earlier run
  const rules: Rule[] = [{ id: "r1", match: "Jan Jansen", category: "Overboekingen" }];

  const out = recategorize([confirmed, auto], rules);
  expect(out.txs[0]).toMatchObject({ category: "Mijn eigen bucket", manual: true }); // untouched
  // A better rule set overwrites what an earlier run wrote — that is what makes
  // the pass re-runnable instead of freezing the first answer.
  expect(out.txs[1].category).toBe("Overboekingen");
  expect(out.changed).toBe(1);
});

test("recategorize picks up a rule the AI review just appended", () => {
  const stored: Tx[] = [tx("t1", "Mystery Holding BV", -75), tx("t2", "Mystery Holding BV", -75)];
  expect(recategorize(stored, []).changed).toBe(0); // nothing matches yet

  // The AI review confirms t1; applyCategorizations appends a rule for it...
  const applied = applyCategorizations(stored, [], [{ id: "t1", category: "Abonnementen" }]);
  // ...and a re-run over storage now also places t2, which was never reviewed.
  const out = recategorize(applied.txs, applied.rules);
  expect(out.txs.find((t) => t.id === "t2")).toMatchObject({
    category: "Abonnementen",
    manual: false,
  });
  expect(out.txs.find((t) => t.id === "t1")).toMatchObject({
    category: "Abonnementen",
    manual: true,
  });
});

/* --- uncategorizedByMonth: point the AI pass at the newest month first ---- */

test("uncategorizedByMonth groups the remainder newest month first", () => {
  // Stored in import order = oldest first, which is why a capped slice of
  // uncategorizedTxs used to hand the AI the oldest rows.
  const stored: Tx[] = [
    dated("a", "Stichting Derdengelden", "2026-06-04"),
    dated("b", "Albert Heijn", "2026-07-11"), // placed by a default -> excluded
    dated("c", "Mystery Holding BV", "2026-07-20"),
    dated("d", "Onbekende Winkel XYZ", "2026-08-02"),
    dated("e", "Andere Onbekende BV", "2026-08-14"),
  ];
  expect(uncategorizedTxs(stored, [])[0].id).toBe("a"); // oldest first, as stored

  const months = uncategorizedByMonth(stored, []);
  expect(months.map((m) => m.month)).toEqual(["2026-08", "2026-07", "2026-06"]);
  expect(months[0].txs.map((t) => t.id)).toEqual(["e", "d"]); // newest first within the month
  expect(months[1].txs.map((t) => t.id)).toEqual(["c"]); // "b" was categorized, so not offered
});

test("uncategorizedByMonth shrinks as rules improve", () => {
  const stored: Tx[] = [
    dated("a", "Mystery Holding BV", "2026-08-02"),
    dated("b", "Andere BV", "2026-08-03"),
  ];
  expect(uncategorizedByMonth(stored, [])[0].txs).toHaveLength(2);
  const rules: Rule[] = [{ id: "r1", match: "Mystery Holding", category: "Abonnementen" }];
  expect(uncategorizedByMonth(stored, rules)[0].txs.map((t) => t.id)).toEqual(["b"]);
});

/* ---------------------------------------------------------------------------
 * The "onbekend" problem (app review 20-08-2026, item 2).
 *
 * These tests were written against MEASUREMENTS of the owner's real exports
 * (1.394 onbekend rows over 7 files: ING NL + ING EN + ING creditcard, Revolut,
 * Amex, MT940). The numbers quoted in the comments are from that run — they are
 * why each case below is here rather than a guess about what might happen.
 * ------------------------------------------------------------------------ */

const abroad = (id: string, cp: string, desc: string): Tx => ({
  id,
  accountKey: "A1",
  date: "2026-07-14",
  amount: -24.5,
  currency: "EUR",
  counterparty: cp,
  description: desc,
  category: "",
  manual: false,
});

test("redactForAi keeps the merchant name that follows an IBAN", () => {
  // THE BUG this whole block exists for: 747 of 1.394 (53,6%) onbekend rows
  // reached the model as an EMPTY string, because the IBAN pattern was allowed
  // to hop across spaces and ate every word after the IBAN.
  expect(redactForAi("NL17INGB0539576085 Albert Heijn 1234 Rotterdam")).toBe(
    "Albert Heijn Rotterdam",
  );
  expect(redactForAi("DE77100110012424146089 Wise Europe SA")).toBe("Wise Europe SA");
  expect(redactForAi("PT50002300004565716939794 Continente Lisboa PRT")).toBe(
    "Continente Lisboa PRT",
  );
});

test("redactForAi still removes IBANs, amounts and dates", () => {
  const out = redactForAi("IBAN NL91ABNA0417164300 op 2026-07-14 bedrag EUR 45,00 naar Netflix");
  expect(out).not.toMatch(/NL91ABNA0417164300/);
  expect(out).not.toMatch(/2026-07-14/);
  expect(out).not.toMatch(/45,00/);
  expect(out).toMatch(/Netflix/);
});

test("redactForAi now also catches the space-grouped IBAN form (L7)", () => {
  // Verbatim from the privacy/security review's L7 finding — this form used
  // to survive redactForAi untouched.
  expect(redactForAi("Naar NL91 ABNA 0417 1643 00 voor Jan")).toBe("Naar voor Jan");
});

/* --- scrubPersonalValues: the server-side value-scrub (M5 + L7) ---------- */

test.each([
  ["compact IBAN, any country", "Betaling NL91ABNA0417164300 Netflix", "Betaling [IBAN] Netflix"],
  [
    "space-grouped IBAN (L7, verbatim)",
    "Naar NL91 ABNA 0417 1643 00 voor Jan",
    "Naar [IBAN] voor Jan",
  ],
  ["space-grouped IBAN, another country", "DE77 1001 1001 2424 1460 89 SEPA", "[IBAN] SEPA"],
  ["email address", "Vraag: iets@voorbeeld.nl graag reageren", "Vraag: [EMAIL] graag reageren"],
  ["NL mobile phone, 06 form", "bel 06 12345678 terug", "bel [TEL] terug"],
  ["NL phone, +31 form", "bel +31 6 12345678 terug", "bel [TEL] terug"],
  ["valid BSN (passes elfproef)", "BSN 123456782 bij aanvraag", "BSN [BSN] bij aanvraag"],
  ["amount with € marker", "betaald € 45,00 aan Netflix", "betaald [BEDRAG] aan Netflix"],
  ["amount with EUR marker", "betaald EUR 45,00 aan Netflix", "betaald [BEDRAG] aan Netflix"],
])("scrubPersonalValues replaces %s with a stable token", (_label, input, expected) => {
  expect(scrubPersonalValues(input)).toBe(expected);
});

test("scrubPersonalValues does not over-scrub: an 8-digit invoice number and a date stay", () => {
  expect(scrubPersonalValues("Factuur 12345678 vervalt op 2026-07-14")).toBe(
    "Factuur 12345678 vervalt op 2026-07-14",
  );
});

test("scrubPersonalValues leaves a nine-digit run alone when it fails the elfproef", () => {
  // A plausible reference/order number, not a real BSN.
  expect(scrubPersonalValues("Referentie 123456789 ontvangen")).toBe(
    "Referentie 123456789 ontvangen",
  );
});

test("scrubPersonalValues keeps merchant names and free text intact", () => {
  expect(scrubPersonalValues("Albert Heijn 1234 Rotterdam")).toBe("Albert Heijn 1234 Rotterdam");
  expect(scrubPersonalValues("Jorien Bastiaans Kaartnr: 5238 53** **** 1748 Term: 11223344")).toBe(
    "Jorien Bastiaans Kaartnr: 5238 53** **** 1748 Term: 11223344",
  );
});

test("scrubPersonalValues preserves whitespace and newlines (a chat message, not a tx description)", () => {
  expect(scrubPersonalValues("regel1\nmijn iban is NL91 ABNA 0417 1643 00\nregel3")).toBe(
    "regel1\nmijn iban is [IBAN]\nregel3",
  );
});

test("aiCategorizeItems' payload text is scrubbed of a space-grouped IBAN before it would leave the browser (L7)", () => {
  const items = aiCategorizeItems([
    abroad("t1", "NL91 ABNA 0417 1643 00", "Albert Heijn Rotterdam"),
  ]);
  // aiCategorizeItems builds `text` from counterparty + description, which is
  // exactly the `text` field categorizeTxs (apps/web/src/api.ts) sends as-is —
  // so a clean payload here is what actually leaves the browser.
  expect(items[0].text).not.toContain("NL91");
  expect(items[0].text).toContain("Albert Heijn Rotterdam");
});

test("aiCategorizeItems sends only {id,text,sign} and drops rows with no readable text", () => {
  const txs = [
    abroad("t1", "NL17INGB0539576085", "Mercadona Valencia ESP"),
    // Nothing but identifiers/numbers: after redaction there is no text to read,
    // so this must not consume a slot in the 200-item batch.
    abroad("t2", "NL17INGB0539576085", "0539576085 20260714"),
  ];
  const items = aiCategorizeItems(txs);
  expect(items).toEqual([{ id: "t1", text: "Mercadona Valencia ESP", sign: "out" }]);
});

test("foreignCode finds the ISO country code Dutch card exports print, and ignores NLD", () => {
  // Measured in his own exports: PRT=48, ESP=35, FRA=16, BGR=1.
  expect(foreignCode(abroad("t1", "MERCADONA", "VALENCIA ESP"))).toBe("ESP");
  expect(foreignCode(abroad("t2", "PINGO DOCE", "LISBOA PRT"))).toBe("PRT");
  expect(foreignCode(abroad("t3", "ALBERT HEIJN", "ROTTERDAM NLD"))).toBe(null);
  expect(foreignCode(abroad("t4", "Albert Heijn", "Rotterdam"))).toBe(null);
});

test("foreignCode does not fire on three-letter words that are also country codes", () => {
  // CAN/PER/MAR/CHE/IND/COL are real ISO codes and also ordinary words; a
  // probe over every row of his exports found 0 legitimate uses, so they are
  // excluded rather than risked.
  for (const w of ["CAN", "PER", "MAR", "CHE", "IND", "COL", "ARE", "SEN"]) {
    expect(foreignCode(abroad("t", "MERCHANT", `SOMETHING ${w}`))).toBe(null);
  }
  // lowercase is not a country code either — exports print them in caps
  expect(foreignCode(abroad("t", "merchant", "esp"))).toBe(null);
});

test("unknownReason names the real cause instead of just 'onbekend'", () => {
  expect(unknownReason(abroad("t1", "MERCADONA", "VALENCIA ESP"))).toBe("buitenland");
  expect(unknownReason(abroad("t2", "", ""))).toBe("geen-tekst");
  expect(unknownReason(abroad("t3", "NL17INGB0539576085", "0539576085"))).toBe("alleen-nummers");
  expect(unknownReason(abroad("t4", "Jan Jansen", "priveopname"))).toBe("onbekende-tegenpartij");
});

test("unknownBreakdown totals the onbekend rows per reason, with the countries found", () => {
  const txs = [
    // Foreign merchants no rule knows — "MERCADONA" would be a bad fixture here
    // precisely because the Zuid-Europese block now places it as Boodschappen.
    abroad("t1", "TIENDA J LOPEZ", "VALENCIA ESP"),
    abroad("t2", "LOJA DO SR SILVA", "LISBOA PRT"),
    // NOT a person's name any more: "Jan Jansen" used to stand here as an
    // unplaceable counterparty, and the person rule now places it as "Tussen
    // personen" — correctly. A row that is genuinely unplaceable is one with no
    // rule, no country and no name shape: a bare terminal code.
    abroad("t3", "QUIOSC 4412", "priveopname"),
    abroad("t4", "Albert Heijn", "Rotterdam"), // categorized -> excluded
  ];
  const b = unknownBreakdown(txs, []);
  expect(b.count).toBe(3);
  expect(b.amount).toBeCloseTo(-73.5, 2);
  const byReason = Object.fromEntries(b.byReason.map((r) => [r.reason, r]));
  expect(byReason.buitenland.count).toBe(2);
  expect(byReason.buitenland.countries).toEqual(["ESP", "PRT"]);
  expect(byReason["onbekende-tegenpartij"].count).toBe(1);
  // Reasons with no rows are not listed — an empty bucket is not a finding.
  expect(byReason["geen-tekst"]).toBeUndefined();
  // Sorted biggest bucket first so the UI leads with what actually matters.
  expect(b.byReason[0].reason).toBe("buitenland");
});

test("scrubPersonalValuesDeep reaches a string at any depth and leaves numbers alone", () => {
  const out = scrubPersonalValuesDeep({
    summary: {
      openingCents: 500_000,
      drivers: [{ label: "NL17INGB0539576085 SPOTIFY AB", sign: -1, perWeekCents: -276 }],
    },
  });
  expect(out.summary.drivers[0].label).toBe("[IBAN] SPOTIFY AB");
  expect(out.summary.drivers[0].perWeekCents).toBe(-276);
  expect(out.summary.openingCents).toBe(500_000);
});

test("scrubPersonalValuesDeep is idempotent, so the browser pass and the server pass compose", () => {
  const once = scrubPersonalValuesDeep({ a: ["mail a@b.com", { b: "NL91 ABNA 0417 1643 00" }] });
  expect(scrubPersonalValuesDeep(once)).toEqual(once);
});

test("scrubPersonalValuesDeep passes null and undefined through untouched", () => {
  expect(scrubPersonalValuesDeep({ a: null, b: undefined, c: 0, d: false })).toEqual({
    a: null,
    b: undefined,
    c: 0,
    d: false,
  });
});

/* --- applyCategoryChoice: one decision from the per-row picker ------------- */

describe("applyCategoryChoice", () => {
  const rows = (): Tx[] => [
    tx("t1", "Zorgeloos Qwx", -10),
    tx("t2", "Zorgeloos Qwx", -12),
    tx("t3", "Zorgeloos Qwx", -9, "Boodschappen"), // already has a stored category
    tx("t4", "Other Shop", -5),
  ];

  test("sets the row manual and teaches the counterparty; same-counterparty rows follow", () => {
    const out = applyCategoryChoice(rows(), [], "t1", "Eten & drinken");
    expect(out.txs.find((t) => t.id === "t1")).toMatchObject({
      category: "Eten & drinken",
      manual: true,
    });
    expect(out.rulesAdded).toBe(1);
    expect(out.rules).toHaveLength(1);
    // t2 now derives the category via the new rule; t3 keeps its stored one; t4 untouched.
    expect(
      categorize(
        out.txs.find((t) => t.id === "t2")!,
        out.rules,
      ),
    ).toBe("Eten & drinken");
    expect(
      categorize(
        out.txs.find((t) => t.id === "t3")!,
        out.rules,
      ),
    ).toBe("Boodschappen");
    expect(
      categorize(
        out.txs.find((t) => t.id === "t4")!,
        out.rules,
      ),
    ).toBe("onbekend");
    expect(out.followers).toBe(1); // only t2 actually changed
  });

  test("changing an already-set row works the same way", () => {
    const out = applyCategoryChoice(rows(), [], "t3", "Eten & drinken");
    expect(out.txs.find((t) => t.id === "t3")).toMatchObject({
      category: "Eten & drinken",
      manual: true,
    });
    expect(out.followers).toBe(2); // t1 and t2 were onbekend, now follow
  });

  test("an existing identical rule is not duplicated and counts no new rule", () => {
    const first = applyCategoryChoice(rows(), [], "t1", "Eten & drinken");
    const again = applyCategoryChoice(first.txs, first.rules, "t2", "Eten & drinken");
    expect(again.rules).toHaveLength(1);
    expect(again.rulesAdded).toBe(0);
    expect(again.followers).toBe(0);
  });

  test("a category outside the canonical list changes nothing", () => {
    const input = rows();
    const out = applyCategoryChoice(input, [], "t1", "Nonsense");
    expect(out.txs).toEqual(input);
    expect(out.rules).toEqual([]);
    expect(out.rulesAdded).toBe(0);
    expect(out.followers).toBe(0);
  });

  test("an empty or IBAN-only counterparty sets the row but creates no rule", () => {
    const input = [
      tx("e1", "", -5),
      tx("i1", "NL17INGB0539576085", -5),
      tx("i2", "NL17 INGB 0539 5760 85", -5),
    ];
    for (const id of ["e1", "i1", "i2"]) {
      const out = applyCategoryChoice(input, [], id, "Overboekingen");
      expect(out.txs.find((t) => t.id === id)).toMatchObject({
        category: "Overboekingen",
        manual: true,
      });
      expect(out.rules).toEqual([]);
      expect(out.rulesAdded).toBe(0);
      expect(out.followers).toBe(0);
    }
  });

  test("applyCategorizations itself no longer writes an IBAN-only rule", () => {
    const out = applyCategorizations(
      [tx("i1", "NL17INGB0539576085", -5)],
      [],
      [{ id: "i1", category: "Overboekingen" }],
    );
    expect(out.rules).toEqual([]);
  });

  test("a short counterparty sets only its own row: no substring rule that swallows others", () => {
    const input = [
      tx("n1", "NS", -5),
      tx("n2", "Transavia", -5),
      tx("n3", "Jansen Bakkerij", -5),
      tx("n4", "Insurance Co", -5),
      tx("n5", "Hans Meijer", -5),
      tx("n6", "Ab", -5),
    ];
    const out = applyCategoryChoice(input, [], "n1", "Eigen overboeking");
    expect(out.txs.find((t) => t.id === "n1")).toMatchObject({
      category: "Eigen overboeking",
      manual: true,
    });
    for (const id of ["n2", "n3", "n4", "n5", "n6"])
      expect(out.txs.find((t) => t.id === id)!.category).toBe("");
    expect(out.rules).toEqual([]);
    expect(out.rulesAdded).toBe(0);
    expect(out.followers).toBe(0);
    for (const id of ["n2", "n3", "n4", "n5"])
      expect(
        categorize(
          out.txs.find((t) => t.id === id)!,
          out.rules,
        ),
      ).not.toBe("Eigen overboeking");
  });

  test("a 4-letter name still creates a rule", () => {
    const out = applyCategoryChoice(
      [tx("h1", "Hema", -5), tx("h2", "Hema", -7)],
      [],
      "h1",
      "Boodschappen",
    );
    expect(out.rulesAdded).toBe(1);
    expect(out.rules).toHaveLength(1);
  });
});

/* --- scrubIdentifiers: identifiers out, amounts stay (assistant chat) ------- */

describe("scrubIdentifiers", () => {
  test("removes an IBAN, an e-mail address, a Dutch phone number and a BSN", () => {
    const out = scrubIdentifiers(
      "Van NL91 ABNA 0417 1643 00 en NL91ABNA0417164300, mail a.b@example.nl, bel 06 12345678 of +31 6 12345678, bsn 111222333",
    );
    expect(out).not.toMatch(/NL91|ABNA|@|0612|06 1234|\+31|111222333/);
    expect(out).toContain("[IBAN]");
    expect(out).toContain("[EMAIL]");
    expect(out).toContain("[TEL]");
    expect(out).toContain("[BSN]");
  });

  test("removes an e-mail address with non-ASCII letters", () => {
    expect(scrubIdentifiers("mail jörg@exämple.de graag")).toBe("mail [EMAIL] graag");
  });

  test("keeps amounts, so a question about a figure still works", () => {
    expect(scrubIdentifiers("Kan ik deze maand EUR 12,50 of € 500 sparen?")).toBe(
      "Kan ik deze maand EUR 12,50 of € 500 sparen?",
    );
    expect(scrubPersonalValues("Kan ik EUR 12,50 sparen?")).toBe("Kan ik [BEDRAG] sparen?");
  });

  test("leaves a nine-digit number that fails the elfproef, and ordinary words", () => {
    expect(scrubIdentifiers("factuur 123456789 van Albert Heijn")).toBe(
      "factuur 123456789 van Albert Heijn",
    );
  });
});

test("Annex 3: standalone numbers and amounts never reach the AI payload", () => {
  const items = aiCategorizeItems([
    abroad("t1", "Albert Heijn 45", "pinbetaling € 12 en 7,5 EUR 3"),
    abroad("t2", "Spotify", "H2O A4 7"),
  ]);
  expect(items[0].text).toBe("Albert Heijn pinbetaling en");
  expect(items[1].text).toBe("Spotify H2O A4");
  expect(stripStandaloneNumbers("Jumbo 45 € 12 EUR 3,50")).toBe("Jumbo");
});

test("stripStandaloneNumbers removes amounts glued to a currency code or sign, both orders", () => {
  for (const amount of [
    "12eur",
    "1234.56EUR",
    "12,50EUR",
    "EUR12",
    "usd45",
    "45€",
    "€45",
    "12 EUR",
  ]) {
    expect(stripStandaloneNumbers(`Shop ${amount} thanks`), amount).toBe("Shop thanks");
  }
  expect(stripStandaloneNumbers("Shop H2O A4 thanks")).toBe("Shop H2O A4 thanks");
});
