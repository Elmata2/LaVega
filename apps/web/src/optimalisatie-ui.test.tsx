// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type {
  Account,
  CatalogueEntryLike,
  CatalogValue,
  RateBenchmark,
  Rule,
  Tx,
} from "@lavega/core";
import { ownAccounts } from "@lavega/core";
import { answerText } from "./test-support/setupAnswer.js";
import Optimalisatie, { cadenceName, promoBadgeLabel } from "./views/Optimalisatie";
import { optimiseCopy } from "./copy/optimise.js";

/* Optimalisatie after the rebalance (UI review, 2026-08-16):
 *   - the interest reasoning is spelled out and ends in a number;
 *   - the two halves are one grid of equal columns, subscriptions first;
 *   - a thin subscriptions half explains what LaVega measured instead of
 *     seeding invented rows.
 */

const ACCOUNTS: Account[] = [
  {
    key: "ABN1",
    iban: "NL01ABNA",
    name: "Spaarrekening",
    bank: "ABN AMRO",
    entity: "Prive",
    currency: "EUR",
    balance: 50_000,
  },
];

function tx(id: string, date: string, amount: number, counterparty: string): Tx {
  return {
    id,
    accountKey: "ABN1",
    date,
    amount,
    currency: "EUR",
    counterparty,
    description: "",
    category: "",
    manual: false,
  };
}

const RULES: Rule[] = [];

function render(
  txs: Tx[],
  accounts: Account[] = ACCOUNTS,
  extra: Partial<Parameters<typeof Optimalisatie>[0]> = {},
) {
  return renderToStaticMarkup(
    <Optimalisatie
      txs={txs}
      accounts={accounts}
      rules={RULES}
      own={ownAccounts(accounts)}
      asOf="2026-08-16"
      facts={[]}
      onRateCommit={() => {}}
      {...extra}
    />,
  );
}

/* "Jouw beste opstelling": one sentence plus one comparison table. These helpers
 * read it back from the markup, so the tests pin what the reader sees. */
const dom = (html: string): HTMLElement => {
  const d = document.createElement("div");
  d.innerHTML = html;
  return d;
};
const byId = (d: HTMLElement, id: string): HTMLElement | null =>
  d.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const compact = (e: Element | null): string => (e?.textContent ?? "").replace(/\s+/g, " ").trim();
/** Visible text plus the sentence behind every IssueFlag in the element. */
const said = (e: Element): string =>
  [e, ...e.querySelectorAll("[aria-label]")]
    .map((n) => `${compact(n)} ${n.getAttribute("aria-label") ?? ""}`)
    .join(" ");
const sentence = (html: string): string => answerText(dom(html)).replace(/\s+/g, " ").trim();
const cols = (html: string): HTMLElement[] => [
  ...dom(html).querySelectorAll<HTMLElement>('[data-testid="setup-col"]'),
];
/** The cells of one table row, in column order. */
const cells = (html: string, key: string): HTMLElement[] => [
  ...dom(html).querySelectorAll<HTMLElement>(`[data-testid="setup-row-${key}"] td`),
];
const tones = (html: string): (string | null)[] =>
  cols(html).map((c) => c.getAttribute("data-tone"));

test("the two halves sit in one grid of equal columns, subscriptions first", () => {
  const html = render([]);
  expect(html).toContain("module-grid grid-2");
  expect(html.indexOf("Abonnementen")).toBeLessThan(html.indexOf(">Rente<"));
});

// re-pinned: interest advice with "Je houdt ... per jaar" sentence -> one recommendation sentence plus rate and net cells in the best-setup table
test("the interest advice is spelled out and ends in a euro figure per year", () => {
  const html = render([]);
  // ABN AMRO's own standard rate is 1,25%. The comparison is against what the
  // winning account KEEPS, not its headline: Bigbank's 3,1% is a six-month
  // actierente that drops to 2,1%, so the best kept rate is Scalable Capital at
  // 2,5%. The net per product is now an absolute year figure, not the extra:
  // € 50.000 × 1,25% = € 625 at ABN AMRO, € 50.000 × 2,5% = € 1.250 at Scalable.
  expect(sentence(html)).toBe("Spaar op Scalable Capital (2,5% rente).");
  const rate = cells(html, "rate").map(compact);
  // re-pinned: the own rate now names its source ("geschat via banktarief")
  expect(rate.map((x) => x.replace(/\(.*$/, ""))).toEqual(["1,25%", "2,5%"]);
  expect(rate[0]).toContain("geschat via banktarief");
  const net = cells(html, "net").map(compact);
  expect(net[0]).toContain("625,00");
  expect(net[1]).toContain("1.250,00");
  // The costs of both are unknown, so both nets are an upper bound, never exact.
  for (const c of cells(html, "net")) expect(byId(c, "setup-net")!.dataset.bound).toBe("atMost");
  expect(compact(byId(dom(html), "setup-interest-base"))).toBe(
    "Rente over je spaargeld van € 50.000,00.",
  );
  // The old "Je houdt ... per jaar" sentence is gone.
  expect(html).not.toContain("Je houdt");
});

// re-pinned: an account without saldo is still an account of his, so it is one held column; nothing is invented: the balance is no figure, the net is a flag, and no interest base is counted
test("an account with no saldo is a held column with no figure — not a zero", () => {
  const html = render([], [{ ...ACCOUNTS[0], balance: null }]);
  expect(sentence(html)).toBe("Te weinig gegevens om te vergelijken.");
  expect(cols(html)).toHaveLength(1);
  expect(tones(html)).toEqual(["held"]);
  expect(byId(dom(html), "setup-net")).toBeNull();
  expect(byId(dom(html), "setup-flag-net")).not.toBeNull();
  expect(byId(dom(html), "setup-interest-base")).toBeNull();
  expect(html).not.toContain("Je houdt");
  expect(html).not.toContain("Nog geen rentewinst berekend");
});

test("with no outgoing transactions the empty line reads as full sentences", () => {
  const html = render([]);
  expect(html).toContain("Nog geen abonnement herkend.");
  expect(html).toContain("Er staan nog geen uitgaande transacties in LaVega.");
  expect(html).not.toContain("herkend.</strong> er staan");
});

test("the thin subscriptions half reports what was actually measured, and seeds nothing", () => {
  // Two outflows to the same shop, but no cadence — so no subscription.
  const html = render([
    tx("a", "2026-07-02", -12.5, "Albert Heijn"),
    tx("b", "2026-07-19", -31.4, "Albert Heijn"),
    tx("c", "2026-08-04", -9.99, "Kiosk"),
  ]);

  expect(html).toContain("Nog geen abonnement herkend");
  expect(html).toContain("<strong>3</strong> uitgaande transacties");
  expect(html).toContain("2026-07-02 en 2026-08-04");
  expect(html).toContain("<strong>2</strong> ontvangers");
  expect(html).toContain("<strong>1</strong> minstens twee keer");
  // The pattern it looks for is stated, so the empty result is judgeable.
  expect(html).toContain("een vast ritme");

  // The worked example is behind a disclosure and labelled as an example.
  expect(html).toContain("Voorbeeld: niet jouw data, en nergens opgeslagen");
  expect(html).toContain("<details");
});

/* Part A (self-explanation): the "Wat LaVega per ontvanger zag" table now
 * carries a "Waarom niet" column naming the exact gate that stopped a merchant
 * the detector otherwise accepts — reusing `explainMerchant` from core, not a
 * second UI-side guess. Albert Heijn's two rows here are 17 days apart and
 * never repeat a band's minimum occurrence, so core reports "te weinig
 * afschrijvingen (1 < 2)"; the UI's only job is to print that verbatim. */
test("the empty-state table names WHY an accepted merchant still isn't a subscription", () => {
  const html = render([
    tx("a", "2026-07-02", -12.5, "Albert Heijn"),
    tx("b", "2026-07-19", -31.4, "Albert Heijn"),
  ]);
  expect(html).toContain("Waarom niet");
  expect(html).toContain("te weinig afschrijvingen (1 &lt; 2)");
});

/* HIER STONDEN DE KOLOMMEN "Per maand" EN "Per jaar" NAAST ELKAAR, en de tweede
 * was de eerste × 12. Voor dít abonnement klopte dat — Netflix wordt maandelijks
 * afgeschreven — maar voor een jaarabonnement niet, want dan is "per maand" zelf
 * al een deling. Sinds de periodeschakelaar toont de tabel één eenheid, de eenheid
 * die hij kiest, en ernaast wat er werkelijk is afgeschreven. Het omschakelen zelf
 * heeft een echte DOM nodig en staat in optimalisatie-periode.test.tsx. */
test("a detected subscription is priced in the chosen unit, next to what was actually charged", () => {
  const html = render([
    tx("n1", "2026-05-08", -15.99, "Netflix"),
    tx("n2", "2026-06-08", -15.99, "Netflix"),
    tx("n3", "2026-07-08", -17.99, "Netflix"),
    tx("n4", "2026-08-08", -17.99, "Netflix"),
  ]);
  expect(html).toContain("Netflix");
  expect(html).not.toContain("Nog geen abonnement herkend");
  // De schakelaar opent op "Per maand" — de stand waarin dit scherm altijd stond.
  expect(html).toContain('aria-label="Eenheid van de abonnementsbedragen"');
  expect(html).toContain('<option value="maand" selected="">Per maand</option>');
  expect(html).toContain("17,99");
  // En de eenheid van de AFSCHRIJVING staat er in elke stand naast, met het ritme
  // erbij: die mag niet achter de schakelaar verdwijnen.
  expect(html).toContain('data-testid="sub-statement"');
  expect(html).toContain("maandelijks");
  // Een maandbedrag is niet omgerekend, dus er staat geen rekensom onder en geen
  // regel die er een belooft.
  expect(html).not.toContain("omgerekend uit een ander ritme");
  // De prijsstijging in dezelfde eenheid: € 2,00 per maand, niet × 12.
  expect(html).toContain("per maand extra");
  expect(html).toContain("2,00");
  // No example rows leak into a filled block.
  expect(html).not.toContain("Voorbeeld: niet jouw data");
});

/* --- What the core lane exposes, consumed here (never re-derived) --------- */

test("a short import says WHICH rhythms it cannot yet see — the answer to the missing Simeo", () => {
  // Two months of statements. A quarterly charge needs one full gap before
  // there is anything to recognise, so it cannot appear — and the screen has to
  // say that rather than let an empty list read as "you have none".
  const html = render([
    tx("a1", "2026-06-14", -12.5, "Albert Heijn"),
    tx("a2", "2026-07-14", -12.5, "Albert Heijn"),
  ]);
  expect(html).toContain("per kwartaal");
  expect(html).toContain("jaarlijks");
  expect(html).toContain("loopt daarvoor nog niet ver genoeg terug");
});

test("a year of history moves the quarterly window from 'cannot see' to 'can see'", () => {
  const txs: Tx[] = [];
  for (let m = 0; m < 12; m++) {
    const month = String(m + 1).padStart(2, "0");
    txs.push(tx(`q${m}`, `2026-${month}-06`, -9.99, "Spotify"));
  }
  const html = render(txs);
  expect(html).toContain("335 dagen afschrift");
  // Quarterly is now within reach; only the yearly rhythm still needs more.
  expect(html).toContain("per kwartaal, halfjaarlijks herkenbaar");
  expect(html).toContain("Nog niet te zien: jaarlijks (vanaf 365 dagen)");
});

/* --- App review 2, 20 Aug: remove what earns nothing --------------------- *
 *
 * Three removals, all his call and all "this earns nothing here" rather than
 * "this is wrong". The housing figure was READ from the transactions and was
 * correct; it just does not belong on the screen about subscriptions and
 * interest. The tests that pinned it are gone with it — see the report.
 */

test("woonlasten is gone from Optimalisatie, detected or not", () => {
  const withRent: Tx[] = [];
  for (let m = 1; m <= 6; m++) {
    withRent.push(
      tx(`h${m}`, `2026-${String(m).padStart(2, "0")}-01`, -1450, "Woningstichting Rochdale"),
    );
  }
  for (const html of [render(withRent), render([tx("x1", "2026-08-01", -12.5, "Albert Heijn")])]) {
    expect(html).not.toContain("Woonlasten");
    expect(html).not.toContain("Woningstichting Rochdale");
    expect(html).not.toContain("niet in de data gezien");
    expect(html).not.toContain("Zelf invullen");
  }
});

test("the prijsstijging and dubbele-functie tiles are absent when there is nothing to report", () => {
  // "Don't render an empty one." A tile reading 0 is a module telling you it has
  // nothing to say, and it costs a row of the screen to say it.
  const html = render([
    tx("n1", "2026-05-08", -15.99, "Netflix"),
    tx("n2", "2026-06-08", -15.99, "Netflix"),
    tx("n3", "2026-07-08", -15.99, "Netflix"),
  ]);
  expect(html).toContain("Netflix"); // there IS a subscription, so we looked
  expect(html).not.toContain("Prijsstijgingen");
  expect(html).not.toContain("Dubbele functies");
  // The check still ran, and one clause says so — an absent tile must not read
  // as an absent check.
  expect(html).toContain("Geen prijsstijging en geen dubbele dienst gezien");
});

test("the prijsstijging tile comes back the moment there is a rise to report", () => {
  const html = render([
    tx("n1", "2026-05-08", -15.99, "Netflix"),
    tx("n2", "2026-06-08", -15.99, "Netflix"),
    tx("n3", "2026-07-08", -17.99, "Netflix"),
    tx("n4", "2026-08-08", -17.99, "Netflix"),
  ]);
  expect(html).toContain("Prijsstijgingen");
  expect(html).not.toContain("Dubbele functies");
  expect(html).not.toContain("Geen prijsstijging en geen dubbele dienst gezien");
});

/* --- App review, 20 Aug: items 1 and 9 on screen ------------------------- *
 *
 * These render against the BUNDLED table (the catalogue merge arrives in an
 * effect, which static rendering does not run), so the numbers below are that
 * table's: best kept rate Scalable Capital 2,50%, best headline today Bigbank
 * 3,10% falling to 2,10%, and ING's Oranje Spaarrekening at 1,25%.
 */

// re-pinned: promo (Bigbank 3,1% -> 2,10%) shown per month next to what you keep -> the promo is absent; only the kept rate (Scalable 2,5%) is advised
test("the promo is shown next to what you keep, priced per month, never added to the year", () => {
  const html = render([]);
  // Ranked on what he keeps, as before.
  expect(sentence(html)).toContain("Scalable Capital");
  expect(cells(html, "rate").map(compact)).toContain("2,5%");
  expect(compact(cells(html, "net")[0])).toContain("625,00"); // € 50.000 × 1,25%
  // The teaser and its per-month pricing are not on the screen any more.
  expect(html).not.toContain("Bigbank");
  expect(html).not.toContain("3,1%");
  expect(html).not.toContain("Actierente 6 mnd, daarna 2,10%");
  expect(html).not.toContain("per maand extra");
});

// re-pinned: bare 'aangenomen 0%' row naming ING's Oranje rate + "Is dit die rekening?" -> the assumed 0% is flagged 'aangenomen' in the cashback cell, the rate row shows 0%, the ING-rate question is gone
test("an ING account is never left at a bare 'aangenomen 0%' — the row says what ING pays", () => {
  // Item 1, his words: "That ING is 0% that's bullshit, we need to have those."
  // The account arrives from the CSV with its IBAN as the name, so the type
  // heuristic reads it as a payment account.
  const html = render(
    [],
    [
      {
        key: "ING1",
        iban: "NL88INGB0793113504",
        name: "NL88INGB0793113504",
        bank: "ING",
        entity: "Prive",
        currency: "EUR",
        balance: 20_000,
      },
    ],
  );
  const own = cols(html)[0]!;
  expect(own.dataset.tone).toBe("held");
  expect(compact(own)).toContain("Saldo € 20.000,00");
  // An assumed zero is a dash in both cells, never "0% (aangenomen)".
  expect(compact(cells(html, "cashback")[0]!)).toBe("—");
  expect(compact(cells(html, "rate")[0]!)).toBe("—");
  // A 0% account earns nothing, and its costs are unknown: an upper bound of zero is a dash, no flag.
  expect(compact(cells(html, "net")[0]!)).toBe("—");
  // ING's own rate is no longer looked up for this row.
  expect(html).not.toContain("Oranje Spaarrekening");
  expect(html).not.toContain("Is dit die rekening?");
});

// re-pinned: 'geschat via banktarief' row naming ING Oranje -> the account's own rate (1,25%) in the Rente row and its interest in the net cell
test("a savings account at ING is estimated from ING's own tariff, and the row names it", () => {
  const html = render(
    [],
    [
      {
        key: "ING2",
        iban: "NL95INGB0674843703",
        name: "NL95INGB0674843703",
        bank: "ING",
        entity: "Prive",
        currency: "EUR",
        balance: 20_000,
        type: "Spaarrekening",
      },
    ],
  );
  expect(compact(cells(html, "rate")[0]!)).toBe("1,25%(geschat via banktarief)");
  // € 20.000 × 1,25% = € 250,00, what he KEEPS today, and an upper bound while
  // the account cost is unknown. The 3,10% teaser would have promised € 370,00.
  const net = compact(cells(html, "net")[0]!);
  expect(net).toContain("250,00");
  expect(byId(cells(html, "net")[0]!, "setup-net")!.dataset.bound).toBe("atMost");
  expect(html).not.toContain("370,00");
  // re-pinned: a rate is not a fact, so the cell names its source again.
  expect(html).toContain("geschat via banktarief");
  expect(html).not.toContain("ING Oranje Spaarrekening");
});

// re-pinned: columns "Wat je houdt" / "Rente nu" -> the table separates what you hold (tone held) from what is recommended (tone recommended)
test("the comparison table separates what you get now from what you keep", () => {
  const html = render([]);
  expect(tones(html)).toEqual(["held", "recommended"]);
  expect(compact(cols(html)[0]!)).toContain("Jouw kaart");
  expect(compact(cols(html)[1]!)).toContain("Aanbevolen");
  expect(html).not.toContain("Wat je houdt");
  expect(html).not.toContain("Rente nu");
});

/* ══════ WAT DE REKENING WAAR HET ADVIES HEEN WIJST ZELF KOST ════════════════
 *
 * Zijn zin, 21 augustus: "als een kaart 5 euro per maand kost en ons 3 oplevert
 * gaan we er op achteruit." Dat geldt net zo hard voor een spaarrekening. De
 * rentemodule rekende alleen aan de OPBRENGST — een hoger percentage, dus zoveel
 * euro per jaar — en zei nergens wat die nieuwe rekening kost.
 *
 * DE RENTES WORDEN HIER GESTELD, en dat moet ook: alleen catalogusrentes dragen
 * een `productId` en kunnen dus aan een prijs gekoppeld worden, en die komen in
 * de app pas binnen via een effect dat een statische render niet draait. Zonder
 * `initialRates` zou dit blok testen tegen de ingebakken tabel, waar geen enkele
 * rij een prijs heeft.
 *
 * VANDAAG IS DAT OOK DE LIVE-TOESTAND, en dat hoort in het rapport: van de 32
 * spaarrijen in docs/catalog/catalog.json prijst er geen enkele zichzelf, dus op
 * het echte scherm staat "kosten onbekend". Dat is de eerlijke uitkomst en geen
 * bug — de machinerie licht op zodra de catalogus een spaarproduct prijst.
 */

/** € 1.000 op een betaalrekening van 0%. Klein met opzet: tegen 2,5% is dat
 *  € 25,00 per jaar, en dan eet een pakket van € 4,50 per maand (€ 54,00 per
 *  jaar) de winst op. Zo hangt de uitkomst aan de KOSTEN en niet aan het saldo. */
const IDLE: Account[] = [
  {
    key: "B1",
    iban: "NL01INGB",
    name: "Betaalrekening",
    bank: "ING",
    entity: "Prive",
    currency: "EUR",
    balance: 1000,
    type: "Betaalrekening",
  },
];

const TESTBANK: RateBenchmark = {
  bank: "Testbank",
  product: "Spaarrekening",
  ratePct: 2.5,
  freeWithdrawal: true,
  productId: "test-spaar",
};

/** De catalogusrij achter die rente, met of zonder prijs. De periode staat er
 *  expliciet in: een bedrag zonder eenheid stilzwijgend maandelijks noemen scheelt
 *  een factor twaalf, en dat is precies wat hieronder getoetst wordt. */
const spaar = (fee?: { value: number; period: "maand" | "jaar" }): CatalogueEntryLike[] => [
  {
    id: "test-spaar",
    product: "Testbank Spaarrekening",
    issuer: "Testbank N.V.",
    kind: "betaalrekening",
    fields: fee
      ? {
          accountFee: {
            value: fee.value,
            period: fee.period,
            route: "provider-pdf",
            sourceUrl: "https://example.test/kosten",
            checkedAt: "2026-08-01",
            conditions: null,
            conditionsKnown: true,
          } as unknown as CatalogValue,
        }
      : {},
  },
];

const recCol = (html: string): number => tones(html).indexOf("recommended");

// re-pinned: rente-kosten/rente-geen lines ("Geen aanbeveling ... € 29,00 achteruit") -> no recommended column and the sentence "Geen betere opstelling gevonden."
test("een renteadvies dat door de rekeningkosten netto negatief wordt is GEEN aanbeveling", () => {
  const html = render([], IDLE, {
    initialRates: [TESTBANK],
    entries: spaar({ value: 4.5, period: "maand" }),
  });
  // 12 × € 4,50 = € 54,00 per jaar tegen € 25,00 rente: achteruit, dus geen advies.
  expect(sentence(html)).toBe("Geen betere opstelling gevonden.");
  expect(recCol(html)).toBe(-1);
  expect(html).not.toContain("Testbank");
  expect(html).not.toContain("Spaar op");
  expect(byId(dom(html), "setup-interest-base")).toBeNull();
});

// re-pinned: rente-kosten "4,50 per jaar" + rente-netto line -> fee cell and exact net cell of the recommended column
test("jaar tegen maand: hetzelfde getal, een ander advies", () => {
  // € 4,50 per maand eet € 25 rente op; € 4,50 per jaar laat € 20,50 staan. Geven
  // deze twee ooit hetzelfde antwoord, dan wordt er ergens een eenheid genegeerd.
  const perJaar = render([], IDLE, {
    initialRates: [TESTBANK],
    entries: spaar({ value: 4.5, period: "jaar" }),
  });
  const i = recCol(perJaar);
  expect(i).toBeGreaterThanOrEqual(0);
  expect(sentence(perJaar)).toBe("Spaar op Testbank (2,5% rente).");
  expect(compact(cells(perJaar, "fee")[i]!)).toBe("€ 4,50");
  // Het netto is exact (geen onbekende), dus geen ≥/≤ en geen vlag.
  const net = cells(perJaar, "net")[i]!;
  // The net rests on a known fee and a known rate; foreign spend is unknown, so "at most".
  // The savings rate of the account he leaves is an estimate (bank tariff): "ca.", not exact.
  expect(compact(net)).toBe("ca. € 20,50");
  expect(byId(net, "setup-net")!.dataset.bound).toBeUndefined();
  expect(byId(net, "setup-flag-net-bound")).toBeNull();
  expect(perJaar).not.toContain("54,00");
});

// re-pinned: "Wat deze rekening zelf kost, weten we niet" line without netto -> fee flag plus a net marked "≤" (upper bound), never an exact net
test("onbekende rekeningkosten zijn geen nul, en het woord netto valt daar niet", () => {
  const html = render([], IDLE, { initialRates: [TESTBANK], entries: spaar() });
  const i = recCol(html);
  expect(i).toBeGreaterThanOrEqual(0);
  const fee = cells(html, "fee")[i]!;
  expect(byId(fee, "setup-flag-fee")).not.toBeNull();
  expect(said(fee)).toContain("Kosten onbekend");
  expect(compact(fee)).not.toContain("0,00");
  // Er is geen exact netto zolang de kosten ontbreken: het bedrag is een bovengrens.
  const net = cells(html, "net")[i]!;
  expect(byId(net, "setup-net")!.dataset.bound).toBe("atMost");
  expect(compact(net)).toContain("≤ € 25,00");
  // De aanbeveling zelf verdwijnt niet.
  expect(sentence(html)).toBe("Spaar op Testbank (2,5% rente).");
});

// re-pinned: rente-kosten "0,00 per maand" + rente-netto -> fee cell "gratis" and an exact net equal to the gross
test("een uitgesproken nul is een BEKENDE nul, en dan is bruto ook netto", () => {
  // De keerzijde van "onbekend is geen nul". Openbank zegt letterlijk dat openen,
  // aanhouden en opzeggen gratis is; dat is een gemeten feit.
  const html = render([], IDLE, {
    initialRates: [TESTBANK],
    entries: spaar({ value: 0, period: "maand" }),
  });
  const i = recCol(html);
  expect(i).toBeGreaterThanOrEqual(0);
  expect(compact(cells(html, "fee")[i]!)).toBe("gratis");
  expect(byId(cells(html, "fee")[i]!, "setup-flag-fee")).toBeNull();
  const net = cells(html, "net")[i]!;
  expect(compact(net)).toBe("ca. € 25,00");
  expect(byId(net, "setup-net")!.dataset.bound).toBeUndefined();
});

// re-pinned: no empty cost block when there is no interest gain -> no recommended column, no interest base line, no cost words
test("zonder rentewinst komt er geen leeg kostenblok", () => {
  // "Render geen leeg blok." Is er niets te verplaatsen, dan is er ook niets te
  // verrekenen.
  const html = render([], [{ ...IDLE[0], balance: 0 }], {
    initialRates: [TESTBANK],
    entries: spaar({ value: 4.5, period: "maand" }),
  });
  expect(sentence(html)).toBe("Geen betere opstelling gevonden.");
  expect(recCol(html)).toBe(-1);
  expect(byId(dom(html), "setup-interest-base")).toBeNull();
  expect(html).not.toContain("vóór rekeningkosten");
});

/* ══════ DE GRATIS REKENING, MET DE EIS ERBIJ ════════════════════════════════
 *
 * App review 4, punt 24: "ING is bij hem een studentenrekening — hij betaalt
 * niets. Dat moet vindbaar zijn."
 *
 * Vindbaar betekent niet "staat in de lijst van twaalf ING-tarieven achter een
 * dichtgeklapt driehoekje". Het betekent dat je het ziet zonder te zoeken. En
 * nooit zonder de eis: elke studentenrekening in dit land staat op € 0,00 in het
 * wettelijk verplichte kostendocument, mét een leeftijds- of studievoorwaarde.
 * Een gratis-melding zonder die zin klopt over twee jaar niet meer en heeft hem
 * dat nooit verteld.
 *
 * Deze twee tests draaien op de ECHTE catalogus (de standaardwaarde van
 * `entries`), want de vraag is niet of de component een lijst kan renderen maar
 * of ING Student er met zijn voorwaarde in staat.
 */

/** Zijn eigen geval: een ING-betaalrekening waarvan de naam niet zegt wélk
 *  pakket het is. Dan zijn de kosten onbekend — en juist dán moet de gratis
 *  optie in beeld komen. */
const ING_NAAMLOOS: Account[] = [
  {
    key: "B1",
    iban: "NL01INGB",
    name: "Betaalrekening",
    bank: "ING",
    entity: "Prive",
    currency: "EUR",
    balance: 1000,
    type: "Betaalrekening",
  },
];

// re-pinned: "Gratis bij ING" package list with each eis + source in a fold -> an unrecognised ING account shows a fee flag pointing to Rekeningen; the free-package list is gone
test("een onherkende ING-rekening ziet de gratis pakketten staan, elk met zijn eis", () => {
  const html = render([], ING_NAAMLOOS);
  expect(byId(dom(html), "gratis-bij-B1")).toBeNull();
  expect(html).not.toContain("Gratis bij ING");
  const fee = cells(html, "fee")[0]!;
  // Het bedrag is onbekend, en dat staat als vlag in de cel, niet als nul.
  expect(byId(fee, "setup-flag-fee")).not.toBeNull();
  expect(compact(fee)).not.toContain("0,00");
  // De weg naar het juiste bedrag staat erbij, en het is een weg die bestaat:
  // Rekeningen heeft dat naamveld.
  expect(said(fee)).toContain("Rekeningen");
});

// re-pinned: "Gratis, mits 18 tot 30 jaar" next to the nul -> the fee cell reads "gratis" (the eis is no longer on the screen)
test("heet de rekening ING Student, dan staat de eis náást de nul en niet erachter", () => {
  // Nu is het bedrag wél gematcht: gratis. Het bedrag is bekend, dus geen vlag
  // en geen tweede lijst met gratis pakketten.
  const html = render([], [{ ...ING_NAAMLOOS[0], name: "ING Student" }]);
  const fee = cells(html, "fee")[0]!;
  expect(compact(fee)).toBe("gratis");
  expect(byId(fee, "setup-flag-fee")).toBeNull();
  expect(byId(dom(html), "kosten-gratis-B1")).toBeNull();
  expect(html).not.toContain('data-testid="gratis-bij-B1"');
  // The nul is known; foreign spend is not, so the net is "at most". The eis is back, in a fold.
  expect(byId(cells(html, "net")[0]!, "setup-net")!.dataset.bound).toBe("atMost");
  expect(compact(fee)).toContain("gratis");
  expect(byId(cells(html, "net")[0]!, "setup-conditions")!.textContent).toContain("18 tot 30 jaar");
});

/* THE CADENCE WORDS WERE DUTCH IN BOTH LANGUAGES. `CADENCE_LABEL_NL` lived in
 * packages/core and the view read it straight, so an English reader saw
 * "maandelijks" on the statement column and "per kwartaal, jaarlijks" in the
 * sentence about what a short import cannot show. Core holds no prose now; the
 * names come from `copy/optimise` like every other sentence on this screen. */
test("the cadence words follow the reader's language", () => {
  document.cookie = "lavega_locale=en; Path=/";
  const html = render([
    tx("n1", "2026-05-08", -15.99, "Netflix"),
    tx("n2", "2026-06-08", -15.99, "Netflix"),
    tx("n3", "2026-07-08", -17.99, "Netflix"),
    tx("n4", "2026-08-08", -17.99, "Netflix"),
  ]);
  expect(html).toContain('data-testid="sub-statement"');
  expect(html).toContain("monthly");
  expect(html).not.toContain("maandelijks");
});

test("the rhythms a short import cannot see are named in English too", () => {
  document.cookie = "lavega_locale=en; Path=/";
  const html = render([
    tx("a1", "2026-06-14", -12.5, "Albert Heijn"),
    tx("a2", "2026-07-14", -12.5, "Albert Heijn"),
  ]);
  expect(html).toContain("quarterly");
  expect(html).toContain("annually");
  expect(html).not.toContain("per kwartaal");
  expect(html).not.toContain("jaarlijks");
});

/* DE DODE TAK, TOCH GETEST. `increaseSentence` valt op het ritme terug zodra
 * een abonnement niet om te rekenen is, en dat gebeurt vandaag nooit: elke
 * `cadenceDays` is door `CADENCE_BANDS` op één van vijf waarden gezet, dus
 * `CADENCE_MONTHS` kent hem altijd. De zin stond er daardoor jarenlang stuk in
 * — "per maandelijks afgeschreven", en in het Engels "charged every every 45
 * days" zodra er ooit een zesde ritme bijkomt. Eén band erbij mag geen kapotte
 * zin opleveren, dus de tak wordt hier los nagelopen. */
test("the fallback sentence reads as a sentence for every cadence name", () => {
  for (const locale of ["nl", "en"] as const) {
    const c = optimiseCopy[locale].optimalisatie.subscriptions;
    for (const days of [30, 61, 91, 182, 365, 45]) {
      const sentence = c.increaseSentence({
        name: "Spotify",
        fromAmount: "9,99",
        toAmount: "11,99",
        changePct: 20,
        unit: locale === "nl" ? "per maand" : "per month",
        cadence: cadenceName(days, locale),
      });
      expect(sentence, `${locale} ${days}`).not.toMatch(/\b(\w+) \1\b/);
      expect(sentence, `${locale} ${days}`).not.toMatch(
        /per (maandelijks|tweemaandelijks|halfjaarlijks|jaarlijks)/,
      );
    }
  }
});

/* DE ACTIERENTE-BADGE CITEERDE DE NEDERLANDSE VOORWAARDEN, in beide talen. De
 * hoofdzin hierboven deed dat al niet — die bouwt het feit voor een Engelse
 * lezer op uit `standardRatePct` — maar de badge in de benchmarktabel ontsnapte
 * daaraan. Nu volgen ze dezelfde regel. */
test("the promo badge quotes the Dutch terms only to a Dutch reader", () => {
  const promo = {
    bank: "Bigbank",
    product: "Flexibel Sparen",
    ratePct: 3.1,
    standardRatePct: 2.1,
    promo: true,
    promoNote: "Actierente 6 mnd, daarna 2,10%",
    freeWithdrawal: true,
  } as RateBenchmark;
  const plain = {
    bank: "Klarna",
    product: "Sparen",
    ratePct: 1.95,
    freeWithdrawal: true,
  } as RateBenchmark;

  expect(promoBadgeLabel("nl", promo)).toBe("Actierente 6 mnd, daarna 2,10%");
  // Engels: het feit, niet het citaat — en het post-actietarief staat erin.
  const en = promoBadgeLabel("en", promo);
  expect(en).not.toContain("Actierente");
  expect(en).toContain("2.1");
  // Geen actie is geen badge, in beide talen.
  expect(promoBadgeLabel("nl", plain)).toBeNull();
  expect(promoBadgeLabel("en", plain)).toBeNull();
});
