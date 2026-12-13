// @vitest-environment jsdom
import { answerText } from "./test-support/setupAnswer.js";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Account, CatalogueEntryLike, CatalogValue, Tx } from "@lavega/core";
import { makeFact, ownAccounts, TRAVEL_AGENT } from "@lavega/core";
import Optimalisatie from "./views/Optimalisatie";
import { optimiseCopy } from "./copy/optimise";
import { percentOf } from "./components/optimise/bestSetupModel";
import { offerTurnAdvice } from "./optimalisatie-offer-advice.testkit";

/* The cashback figures on the Optimalisatie screen. The separate Cashback
 * module (cashback-nu/-beste/-verschil/-basis/-vorige-maand/-antwoord/-open) is
 * gone: its figures live in "Jouw beste opstelling", one column per product in
 * a comparison table, one sentence on top. These tests pin that the engine
 * numbers still reach the screen there, and that what was removed stays removed.
 *
 * Assertions read the table by its testids (setup-col, setup-row-*, setup-net,
 * setup-flag-*) rather than bare substrings: the interest rate and the
 * cashback of one product are neighbours in the same table.
 */

const acc = (over: Partial<Account>): Account => ({
  key: "k",
  iban: "",
  name: "Rekening",
  bank: "ING",
  entity: "BV1",
  currency: "EUR",
  balance: 1000,
  ...over,
});

const spend = (key: string, month: number): Tx => ({
  id: key + month,
  accountKey: key,
  date: `2025-${String(month).padStart(2, "0")}-15`,
  amount: -2500,
  currency: "EUR",
  counterparty: "Albert Heijn",
  description: "",
  category: "",
  manual: false,
});

const ACCOUNTS = [
  acc({ key: "ing", bank: "ING", balance: 20_000, interestRate: 1.5 }),
  acc({ key: "t212", bank: "Trading 212", balance: 0, interestRate: 3.5 }),
];

/** A stated market, so the euro figures below are arithmetic on numbers this
 *  file can show rather than on whatever the catalogue happened to hold today.
 *  The real catalogue is still the default, and one test below renders against
 *  it deliberately. */
const offer = (
  over: Partial<CatalogueEntryLike> & { pct: number; kind?: string; conditions?: string },
): CatalogueEntryLike => ({
  id: over.id ?? "test-card",
  product: over.product ?? "Testkaart",
  issuer: over.issuer ?? "Testbank N.V.",
  kind: over.kind,
  fields: {
    cashbackPct: {
      value: over.pct,
      route: "provider-page",
      sourceUrl: "https://example.test/tarieven",
      checkedAt: "2026-08-01",
      conditions: over.conditions ?? null,
      conditionsKnown: true,
    },
  },
});

/* A plain bank card, not a credit card: credit cards are no longer ranked on this
 * screen (the plan's card verdict covers them), so these fixtures are bank cards. */
const MARKET: CatalogueEntryLike[] = [offer({ pct: 2, kind: "betaalrekening" })];

const render = (props: Partial<Parameters<typeof Optimalisatie>[0]> = {}) =>
  renderToStaticMarkup(
    <Optimalisatie
      txs={Array.from({ length: 12 }, (_, i) => spend("ing", i + 1))}
      accounts={ACCOUNTS}
      rules={[]}
      own={ownAccounts(ACCOUNTS)}
      asOf="2026-01-15"
      entries={MARKET}
      facts={[
        makeFact({
          agent: TRAVEL_AGENT,
          subject: "Trading 212 betaalpas",
          key: "cashbackPct",
          value: "1.5",
          source: "agent",
          updatedAt: "2026-08-18",
        }),
        makeFact({
          agent: TRAVEL_AGENT,
          subject: "ING betaalpas",
          key: "cashbackPct",
          value: "0",
          source: "agent",
          updatedAt: "2026-08-18",
        }),
      ]}
      onRateCommit={() => {}}
      // The offer is priced on the plan's measured card spend (C1): the same annual figure
      // the screen priced on before, now handed in as the plan's advice.
      cardAdvice={offerTurnAdvice(SPEND_YEAR_CENTS)}
      {...props}
    />,
  );

/** The screen as a DOM, so the table is read by column and row. */
const norm = (t: string | null | undefined): string => (t ?? "").replace(/\u00a0/g, " ");
const screen = (html: string) => {
  const d = new DOMParser().parseFromString(html, "text/html");
  const byId = (id: string) => d.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const heads = [...d.querySelectorAll<HTMLElement>('[data-testid="setup-col"]')];
  const colIndex = (name: string): number => {
    const i = heads.findIndex((h) => (h.textContent ?? "").includes(name));
    if (i < 0) throw new Error(`geen kolom voor ${name}`);
    return i;
  };
  return {
    d,
    byId,
    recommendation: norm(answerText(d)),
    names: heads.map((h) => norm(h.textContent)),
    has: (name: string) => heads.some((h) => (h.textContent ?? "").includes(name)),
    tone: (name: string) => heads[colIndex(name)]!.dataset.tone,
    cell: (name: string, row: string): HTMLElement =>
      d.querySelector(`[data-testid="setup-row-${row}"]`)!.querySelectorAll<HTMLElement>("td")[
        colIndex(name)
      ]!,
    text: norm(d.body.textContent),
  };
};
/** € 32.784,43 of spend per year: 2% of it is € 655,69 (€ 491,77 at 1,5% plus the
 *  € 163,92 the engine counts as gain), and that is what the card column shows. */
const SPEND_YEAR_CENTS = 3_278_443;
const TWO_PCT = percentOf(SPEND_YEAR_CENTS, 2);

/* --- What was already right, and stays --------------------------------- */

// re-pinned: cashback module with both cards, both rates and the euro figure -> sentence plus cashback row of the setup table
test("the setup names both cards and both rates, and the sentence says who to pay with", () => {
  const s = screen(render());
  expect(s.recommendation).toContain("Betaal met Testbank Testkaart (2% cashback)");
  expect(s.cell("Trading 212", "cashback").textContent).toBe("1,5%");
  expect(s.cell("ING", "cashback").textContent).toBe("0%");
  expect(s.cell("Testkaart", "cashback").textContent).toBe("2%");
  // The old comparison sentence is gone with the module.
  expect(s.text).not.toContain("Betaal met Trading 212 in plaats van ING");
  expect(s.text).not.toContain("1,5% tegen 0%");
});

// re-pinned: "tot € 491,77 per jaar" upper-bound line -> the card's net is marked at most ("≤ € 655,69")
test("a card's net says 'at most', because its cost is not known", () => {
  // € 30.000 over 334 observed days annualises to € 32.784,43. 2% of that is
  // € 655,69 (€ 491,77 at the 1,5% own rate + € 163,92 extra). The catalogue holds
  // no price for the card, so the figure is a ceiling, and the cell says so.
  expect(TWO_PCT).toBe(49_177 + 16_392);
  const s = screen(render());
  const net = s.cell("Testkaart", "net").querySelector<HTMLElement>('[data-testid="setup-net"]')!;
  expect(net.dataset.bound).toBe("atMost");
  expect(norm(net.textContent)).toBe("≤ € 655,69");
  expect(s.text).not.toContain("tot € 491,77 per jaar");
});

// re-pinned: "Nog geen betaalrekening of creditcard" line -> no pay sentence and no card column
test("with no card in the vault there is no pay advice, not 'you already pay with the best one'", () => {
  // "Je betaalt al met de kaart die het meeste teruggeeft" is advice that
  // cannot be true in a vault holding one savings account and no card.
  const s = screen(
    render({
      accounts: [acc({ key: "abn", bank: "ABN AMRO", name: "Spaarrekening", balance: 50_000 })],
      txs: [],
      facts: [],
    }),
  );
  expect(s.recommendation).not.toContain("Betaal met");
  expect(s.has("Testkaart")).toBe(false);
  expect(s.text).not.toContain("Je betaalt al met de kaart");
});

// re-pinned: open question row (cashback-open) -> a cashback flag in the column of the card that has no figure
test("an unknown cashback is a flag only for the cards where nothing may be assumed", () => {
  // Was: beide kaarten stonden hier, want beide misten een cijfer. Sinds review 4
  // is de ING-betaalpas geen open vraag meer (het antwoord is nul, "aangenomen") en
  // Trading 212 valt buiten de aanname en blijft dus wél een vlag.
  const s = screen(render({ facts: [] }));
  const t212 = s.cell("Trading 212", "cashback");
  const flag = t212.querySelector<HTMLElement>('[data-testid="setup-flag-cashback"]')!;
  expect(flag).not.toBeNull();
  expect(norm(flag.getAttribute("aria-label"))).toContain("Trading 212 betaalpas");
  expect(norm(flag.getAttribute("aria-label"))).not.toContain("ING betaalpas");
  const ing = s.cell("ING", "cashback");
  expect(ing.querySelector('[data-testid="setup-flag-cashback"]')).toBeNull();
  expect(norm(ing.textContent)).toContain("0%");
  expect(norm(ing.textContent)).toContain("aangenomen");
  // The old open-question row is gone.
  expect(s.byId("cashback-open")).toBeNull();
});

/* --- The reshape: the best card, and what it is worth ------------------- */

// re-pinned: now / best card / difference per month beats -> best card in its own column with its yearly net; the yearly difference is the pay row figure
test("the best card the catalogue can prove has its own column and its yearly figure", () => {
  const s = screen(render());
  // His best proven own rate is Trading 212 at 1,5%; the best card the catalogue
  // can prove is the Testkaart at 2%.
  expect(s.cell("Trading 212", "cashback").textContent).toBe("1,5%");
  expect(s.has("Testbank")).toBe(true);
  expect(s.tone("Testkaart")).toBe("recommended");
  expect(norm(s.cell("Testkaart", "net").textContent)).toContain("655,69");
  // The per-month difference and its base are not on the screen any more.
  for (const gone of ["2.732,04", "13,66", "Op je beste eigen kaart"]) {
    expect(s.text).not.toContain(gone);
  }
  // The yearly difference is the pay row's figure, not a separate difference block.
  expect(norm(s.byId("setup-line-pay-figure")?.textContent)).toContain("163,92");
  expect(s.byId("cashback-verschil")).toBeNull();
});

// re-pinned: "difference is a minimum" explanation in both languages -> the cashback copy group is gone in both languages
test("the cashback explanation (the difference is a minimum) no longer exists, in both languages", () => {
  for (const l of ["nl", "en"] as const) {
    const group = optimiseCopy[l].optimalisatie.cashback as Record<string, unknown>;
    const onderbouwing = (group["onderbouwing"] ?? {}) as Record<string, unknown>;
    expect(onderbouwing["explanation"]).toBeUndefined();
  }
});

// re-pinned: "gemiddeld per maand / 334 dagen afschrift" base line -> the base is only in the yearly figure (annualised spend)
test("the spend base reaches the screen only through the yearly figure", () => {
  const s = screen(render());
  // 2% of the annualised spend (€ 32.784,43 over 334 days of afschrift).
  expect(TWO_PCT).toBe(65_569);
  expect(norm(s.cell("Testkaart", "net").textContent)).toContain("655,69");
  for (const gone of ["gemiddeld per maand", "334 dagen afschrift", "cashback-basis"]) {
    expect(s.text).not.toContain(gone);
  }
  expect(s.byId("cashback-basis")).toBeNull();
});

// re-pinned: "Vorige volle maand" check line -> absent (a month is not a base for any figure on the screen)
test("last month is no longer shown next to the average", () => {
  const s = screen(render());
  expect(s.text).not.toContain("Vorige volle maand");
  expect(s.text).not.toContain("nov 2025");
  expect(s.byId("cashback-vorige-maand")).toBeNull();
});

/* --- Never a euro figure when either half is unknown -------------------- */

// re-pinned: "de cashback van deze kaarten is onbekend" line -> cashback flag and 'Netto onbekend' flag, no net figure
test("no euro figure when his own cashback is unknown, and the flags say which half is missing", () => {
  // Alleen kaarten waar niets mag worden aangenomen: één Trading 212-pas, geen
  // feiten. Dan is er geen eigen percentage en dus geen verschil.
  const s = screen(
    render({ accounts: [acc({ key: "t212", bank: "Trading 212", balance: 0 })], facts: [] }),
  );
  // re-pinned: the net is unknown, so "nothing better" would be untrue
  expect(s.recommendation).toBe("Te weinig gegevens om te vergelijken.");
  expect(
    s.cell("Trading 212", "cashback").querySelector('[data-testid="setup-flag-cashback"]'),
  ).not.toBeNull();
  expect(
    s.cell("Trading 212", "net").querySelector('[data-testid="setup-flag-net"]'),
  ).not.toBeNull();
  expect(s.byId("setup-net")).toBeNull();
  expect(s.text).not.toContain("Op je beste eigen kaart");
  expect(s.byId("cashback-verschil")).toBeNull();
});

// re-pinned: "te weinig afschrift voor je uitgaven" line -> no card to pay with is recommended, the net of the card with an unknown base is a flag
test("no card recommendation when the spend base cannot be measured", () => {
  // Two rates, no afschrift: there is no base to multiply, so no card is
  // recommended and Trading 212's net is a flag, not a figure.
  // re-pinned: no transactions -> no plan advice with a measured spend (the offer is priced on that advice)
  const s = screen(render({ txs: [], cardAdvice: null }));
  expect(s.recommendation).not.toContain("Betaal met");
  expect(s.has("Testkaart")).toBe(false);
  expect(
    s.cell("Trading 212", "net").querySelector('[data-testid="setup-flag-net"]'),
  ).not.toBeNull();
  expect(s.text).not.toContain("te weinig afschrift voor je uitgaven");
  expect(s.byId("cashback-verschil")).toBeNull();
});

// re-pinned: "even goed of beter" line -> the card gets no column and the sentence keeps his own best card
test("a card that does not beat his own gets no column", () => {
  const s = screen(render({ entries: [offer({ pct: 1, kind: "betaalrekening" })] }));
  expect(s.has("Testkaart")).toBe(false);
  expect(s.recommendation).toContain("Betaal met Trading 212 (1,5% cashback)");
  expect(s.text).not.toContain("even goed of beter");
  expect(s.byId("cashback-verschil")).toBeNull();
});

// re-pinned: "Geen kaart in de catalogus" line -> no market card column at all
test("no proven cashback anywhere in the market is no column, not an empty one", () => {
  const s = screen(render({ entries: [] }));
  expect(s.has("Testkaart")).toBe(false);
  // re-pinned: 3 -> 4 columns, the plan advice here names one unidentified card, which is a placeholder column
  expect(s.names).toHaveLength(4); // ING, Trading 212, the savings pick, the unidentified card
  expect(s.text).not.toContain("Geen kaart in de catalogus");
  expect(s.byId("cashback-verschil")).toBeNull();
});

/* --- What the card IS, not only what it pays ----------------------------- */

// re-pinned: prepaid label, printed condition and caveat -> the prepaid card is a recommended column with its figure; conditions now in a 'Voorwaarden' fold in the column
test("a prepaid or crypto card is a recommended column with its cashback and an at-most net", () => {
  const s = screen(
    render({
      entries: [
        offer({
          id: "cc",
          product: "Obsidian",
          issuer: "Crypto.com",
          kind: "prepaid",
          pct: 5,
          conditions: "TIER GATE: staking van CRO vereist.",
        }),
      ],
    }),
  );
  // re-pinned: "Betaal met ... (5% cashback)" -> a rate under a condition is a ceiling: "Tot 5% cashback met ..."
  expect(s.recommendation).toContain("Tot 5% cashback met Crypto.com Obsidian");
  expect(s.recommendation).not.toContain("Betaal met Crypto.com");
  expect(s.tone("Obsidian")).toBe("recommended");
  expect(s.cell("Obsidian", "cashback").textContent).toBe("5%");
  const net = s.cell("Obsidian", "net").querySelector<HTMLElement>('[data-testid="setup-net"]')!;
  expect(net.dataset.bound).toBe("atMost");
  // The tier gate stays visible: in the column, behind a fold labelled "Voorwaarden".
  expect(s.text).toContain("TIER GATE");
  expect(s.text).toContain("Voorwaarden");
});

// re-pinned: "Geen gewone bankkaart" caveat absent for a bank card -> absent everywhere
test("an ordinary bank card in the market does NOT trigger the prepaid caveat", () => {
  expect(screen(render()).text).not.toContain("Geen gewone bankkaart");
});

test("the 212 Card is absent from the cashback ranking — proven 0% FX, no proven cashback", () => {
  // Item 8, and it comes back every review: he says 3,5%, which is the SAVINGS
  // rate of Trading 212's cash, not a cashback figure. The catalogue holds a
  // covered fxFeePct of 0% for the 212 Card and no cashbackPct field at all, so
  // it cannot be ranked here however often it is asked for. The honest fix is
  // data, not code — and this test fails the day someone invents the figure.
  const html = render({ entries: undefined }); // the real catalogue
  expect(html).not.toContain("212 Card");
});

/* ══════════════════ wat de kaart zelf kost, ook hier ════════════════════════
 *
 * De kaartprijs telt mee in de netto van de kaart-kolom van "Jouw beste
 * opstelling": een bekende prijs wordt jaarbedrag in de rij Kosten en gaat van de
 * cashback af in de rij Netto; een onbekende prijs is een vlag in de rij Kosten
 * en maakt de netto een bovengrens ("≤ € x"), nooit een nul. Een kaart die meer
 * kost dan hij oplevert krijgt geen kolom: de engine beveelt hem niet aan.
 *
 * De basis van alle bedragen hieronder: € 32.784,43 aan uitgaven per jaar. 2% is
 * € 655,69 per jaar: € 491,77 (1,5%, de eigen beste kaart) + € 163,92 (het
 * verschil dat de engine als winst telt).
 */

/** Hetzelfde aanbod, nu met een PRIJS op de kaart. De periode staat er expliciet
 *  in; een bedrag zonder eenheid stilzwijgend maandelijks noemen scheelt een
 *  factor twaalf. `CatalogValue` kent die periode niet — de kostenlane leest het
 *  veld als `unknown` en valideert de eenheid zelf (`readPeriod`), en het echte
 *  artefact draagt hem er net zo in. Vandaar de cast en niet een opgerekt type. */
const withFee = (
  entry: CatalogueEntryLike,
  value: number,
  period: "maand" | "jaar",
): CatalogueEntryLike => ({
  ...entry,
  fields: {
    ...entry.fields,
    accountFee: {
      value,
      period,
      route: "provider-pdf",
      sourceUrl: "https://example.test/kosten",
      checkedAt: "2026-08-01",
      conditions: null,
      conditionsKnown: true,
    } as unknown as CatalogValue,
  },
});

const CARD = offer({ pct: 2, kind: "betaalrekening" });

// re-pinned: "vóór kaartkosten" gross label -> no gross figure and no cost line on the screen
test("there is no gross difference any more, so no 'vóór kaartkosten' label", () => {
  const s = screen(render());
  expect(s.text).not.toContain("vóór kaartkosten");
  for (const id of ["cashback-kosten", "cashback-netto", "cashback-geen"]) {
    expect(s.byId(id)).toBeNull();
  }
});

// re-pinned: cashback-kosten / cashback-netto lines -> fee row and net row of the card's column
test("een bekende maandprijs wordt verrekend: jaarbedrag in de rij Kosten, netto in de rij Netto", () => {
  const s = screen(
    render({
      entries: [withFee(CARD, 5, "maand")],
      cardAdvice: offerTurnAdvice(SPEND_YEAR_CENTS, 1),
    }),
  );
  // 12 × € 5,00 = € 60,00 per jaar; € 655,69 min € 60,00 = € 595,69 per jaar.
  expect(norm(s.cell("Testkaart", "fee").textContent)).toBe("€ 60,00");
  const net = s.cell("Testkaart", "net").querySelector<HTMLElement>('[data-testid="setup-net"]')!;
  // re-pinned: exact -> at most: foreign spend is unknown, so its cost is an unknown cost.
  expect(net.dataset.bound).toBe("atMost");
  expect(norm(net.textContent)).toBe("≤ € 595,69");
  // The cashback it is based on stays visible as the rate.
  expect(s.cell("Testkaart", "cashback").textContent).toBe("2%");
});

// re-pinned: cashback-kosten "120,00 per jaar" line -> fee row shows the year price
test("een jaarprijs blijft een jaarprijs — er wordt niet met twaalf vermenigvuldigd", () => {
  const s = screen(
    render({
      entries: [withFee(CARD, 120, "jaar")],
      cardAdvice: offerTurnAdvice(SPEND_YEAR_CENTS, 1),
    }),
  );
  expect(norm(s.cell("Testkaart", "fee").textContent)).toBe("€ 120,00");
  // 12 × € 120,00 = € 1.440,00 — het bedrag dat eruit komt als de eenheid wordt
  // genegeerd, en dat hier nergens mag staan.
  expect(s.text).not.toContain("1.440,00");
  // € 655,69 min € 120,00.
  expect(norm(s.cell("Testkaart", "net").textContent)).toContain("≤ € 535,69");
});

// re-pinned: "Geen aanbeveling, achteruit" line (cashback-geen) -> the card gets no column and is not in the sentence
test("een kaart die meer kost dan hij oplevert is GEEN aanbeveling: hij heeft geen kolom", () => {
  const s = screen(render({ entries: [withFee(CARD, 16.9, "maand")] }));
  // € 163,92 extra per year tegen 12 × € 16,90 = € 202,80 kaartkosten.
  expect(s.has("Testkaart")).toBe(false);
  expect(s.recommendation).not.toContain("Testkaart");
  for (const gone of ["Geen aanbeveling", "202,80", "38,88", "achteruit"]) {
    expect(s.text).not.toContain(gone);
  }
  expect(s.byId("cashback-geen")).toBeNull();
  expect(s.byId("cashback-netto")).toBeNull();
});

// re-pinned: "Wat deze kaart zelf kost, weten we niet" line -> fee flag, and the net is marked at most
test("een onbekende kaartprijs is geen nul: een vlag, en de netto is een bovengrens", () => {
  // De echte catalogus is dit geval: van geen enkele kaart met een aantoonbare
  // cashback noemt een bron een maand- of jaarprijs (augustus 2026).
  const s = screen(render());
  const fee = s.cell("Testkaart", "fee");
  const flag = fee.querySelector('[data-testid="setup-flag-fee"]');
  expect(flag).not.toBeNull();
  expect(norm(fee.textContent)).not.toMatch(/€\s0,00/);
  const net = s.cell("Testkaart", "net").querySelector<HTMLElement>('[data-testid="setup-net"]')!;
  expect(net.dataset.bound).toBe("atMost");
  expect(norm(net.textContent)).toContain("≤");
  expect(s.byId("cashback-kosten")).toBeNull();
});

// re-pinned: "0,00 per maand" known zero, bruto is netto -> fee row says gratis, net is exact
test("een uitgesproken nul is een BEKENDE nul, en dan is de netto geen bovengrens meer", () => {
  // De keerzijde van "onbekend is geen nul": zegt de bron letterlijk € 0,00, dan
  // is dat een gemeten feit.
  const s = screen(
    render({
      entries: [withFee(CARD, 0, "maand")],
      cardAdvice: offerTurnAdvice(SPEND_YEAR_CENTS, 1),
    }),
  );
  const fee = s.cell("Testkaart", "fee");
  expect(norm(fee.textContent)).toBe("gratis");
  expect(fee.querySelector('[data-testid="setup-flag-fee"]')).toBeNull();
  const net = s.cell("Testkaart", "net").querySelector<HTMLElement>('[data-testid="setup-net"]')!;
  // re-pinned: exact -> at most: the fee is a known zero, but the FX cost is unknown.
  expect(net.dataset.bound).toBe("atMost");
  expect(norm(net.textContent)).toBe("≤ € 655,69");
});

/* ═══ DE PRIJS STAAT VAAK OP EEN ANDERE CATALOGUSRIJ DAN DE KAART ════════════
 *
 * Hier zat het echte gat, en het was stil. De catalogus splitst een KAART (kind
 * `betaalpas`, die de cashback en de opslag draagt) van het PAKKET waarin ze zit
 * (kind `betaalrekening`, dat de `accountFee` draagt): n26-metal-betaalpas heeft
 * de 0% opslag, n26-metal heeft de € 16,90 per maand. Deze module matchte op
 * GELIJK id en vond die prijs dus nooit — dan stond er "kosten onbekend" over een
 * bedrag dat één rij verderop in dezelfde catalogus staat, terwijl het reisblok
 * hem wél las. Twee schermen, dezelfde catalogus, twee antwoorden.
 *
 * De matcher stond privé in travel.ts en is nu `productFeesById` in
 * accountCosts.ts, gedeeld door beide schermen. De rijen hieronder staan
 * letterlijk zo in docs/catalog/catalog.json: een verzonnen catalogus met de
 * prijs netjes op de kaartrij zou bewijzen dat de code werkt op een bestand dat
 * niet bestaat.
 */

const N26_METAL_CARD: CatalogueEntryLike = {
  id: "n26-metal-betaalpas",
  product: "N26 Metal betaalpas",
  issuer: "N26 Bank AG; metal Mastercard Debit",
  kind: "betaalpas",
  fields: {
    cashbackPct: {
      value: 2,
      route: "provider-pdf",
      sourceUrl: "https://docs.n26.com/legal/13account-pricelist-en.pdf",
      checkedAt: "2026-06-26",
      conditions: null,
      conditionsKnown: true,
    },
  },
};

const N26_METAL_PLAN: CatalogueEntryLike = {
  id: "n26-metal",
  product: "N26 Metal",
  issuer: "N26 Bank AG",
  kind: "betaalrekening",
  fields: {
    accountFee: {
      value: 16.9,
      period: "maand",
      route: "provider-pdf",
      sourceUrl: "https://docs.n26.com/legal/13account-pricelist-en.pdf",
      checkedAt: "2026-06-26",
      conditions: "Membership fee.",
      conditionsKnown: true,
    } as unknown as CatalogValue,
  },
};

// re-pinned: cashback-kosten of the pakket row -> the same outcome in the table as with the price on the card row (no column: the card does not pay)
test("de kaartprijs van de PAKKETRIJ wordt gevonden — anders is € 16,90 per maand een nul", () => {
  const viaPakket = screen(render({ entries: [N26_METAL_CARD, N26_METAL_PLAN] }));
  // Dezelfde uitkomst als wanneer het bedrag op de kaartrij zelf had gestaan:
  // € 163,92 per jaar tegen 12 × € 16,90 = € 202,80, dus geen aanbeveling. Was
  // de prijs gemist, dan stond de kaart er als "≤ € 655,69" met een kostenvlag.
  const viaKaart = screen(render({ entries: [withFee(N26_METAL_CARD, 16.9, "maand")] }));
  expect(viaPakket.has("N26 Metal")).toBe(false);
  expect(viaPakket.recommendation).not.toContain("N26");
  expect(viaPakket.recommendation).toBe(viaKaart.recommendation);
  expect(viaPakket.names).toEqual(viaKaart.names);
  expect(viaPakket.text).not.toContain("202,80");
  expect(viaPakket.byId("cashback-geen")).toBeNull();
  expect(viaPakket.byId("cashback-netto")).toBeNull();
});

// re-pinned: "weten we niet" on the card line -> the card has a column with a fee flag and an at-most net
test("de pakketmatcher blijft strikt: een pakketnaam die alleen de BANK noemt telt niet", () => {
  // "ING betaalpas" ontdaan van zijn soortwoord is "ING", en dat is een bank en
  // geen pakket. Zou dat matchen, dan kreeg de generieke ING-betaalpas de prijs
  // van één van de zeven pakketten waarin ING hem verkoopt. Onbekend is dan het
  // eerlijke antwoord, ook al voelt het als een gemiste kans.
  const ingPas: CatalogueEntryLike = {
    ...N26_METAL_CARD,
    id: "ing-betaalpas",
    product: "ING betaalpas",
    issuer: "ING Bank N.V.",
  };
  const ingPakket: CatalogueEntryLike = {
    ...N26_METAL_PLAN,
    id: "ing-betaalpakket",
    product: "ING BetaalPakket",
    issuer: "ING Bank N.V.",
  };
  const s = screen(render({ entries: [ingPas, ingPakket] }));
  // His own ING pas is the first column of that name; the market card is the
  // recommended one, so it is found by its tone.
  const heads = [...s.d.querySelectorAll<HTMLElement>('[data-testid="setup-col"]')];
  const column = heads.findIndex(
    (h) => h.dataset.tone === "recommended" && (h.textContent ?? "").includes("ING betaalpas"),
  );
  expect(column).toBeGreaterThanOrEqual(0);
  const fee = s.d.querySelector('[data-testid="setup-row-fee"]')!.querySelectorAll("td")[column]!;
  expect(fee.querySelector('[data-testid="setup-flag-fee"]')).not.toBeNull();
  const net = s.d
    .querySelector('[data-testid="setup-row-net"]')!
    .querySelectorAll("td")
    [column]!.querySelector<HTMLElement>('[data-testid="setup-net"]')!;
  expect(net.dataset.bound).toBe("atMost");
  expect(s.text).not.toContain("16,90");
  expect(s.byId("cashback-geen")).toBeNull();
  expect(s.byId("cashback-netto")).toBeNull();
});

// With no foreign spend in the plan's measured spend the foreign-currency cost is a known zero, so a card with a known fee has an exact net.
test("a known fee and no foreign spend: the net is exact", () => {
  const s = screen(render({ entries: [withFee(CARD, 5, "maand")] }));
  const net = s.cell("Testkaart", "net").querySelector<HTMLElement>('[data-testid="setup-net"]')!;
  expect(net.dataset.bound).toBeUndefined();
  expect(norm(net.textContent)).toBe("€ 595,69");
});
