// @vitest-environment jsdom
import { answerEl } from "./test-support/setupAnswer.js";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import type { Account, CatalogueEntryLike, CatalogValue, Tx } from "@lavega/core";
import {
  computeCardAdvice,
  emptyPlanPreferences,
  makeFact,
  marketCashbackOptions,
  ownAccounts,
  TRAVEL_AGENT,
} from "@lavega/core";
import catalogueFile from "../../../docs/catalog/catalog.json";
import { offerTurnAdvice } from "./optimalisatie-offer-advice.testkit";

/** The offer is priced on the plan's measured card spend (C1). These tests hand the screen the
 *  figure it priced on before as the plan's advice; foreign spend stays unknown, as it was. */
const withOfferSpend = { cardAdvice: offerTurnAdvice(3_278_443, 1) };
import Optimalisatie from "./views/Optimalisatie";

/* "MEER TOP DOWN" — Cashback en Kosten, 22 augustus.
 *
 * Zijn opdracht in vier woorden, en het patroon lag er al: bij Statistieken en
 * het reisblok staat vooraan het ANTWOORD en gaat alle onderbouwing achter het
 * gedeelde <ToonMeer>. Dit bestand bewaakt dat die verplaatsing bij deze twee
 * modules geen informatie heeft gekost.
 *
 * DRIE EISEN, en de derde is de gevaarlijke:
 *   1. het antwoord staat vooraan — in ELKE toestand, ook als het antwoord
 *      "dat weten we niet" is;
 *   2. de onderbouwing is nog te openen: dicht is niet weg;
 *   3. een WEIGERING is nooit opgevouwen. Dat is geen uitleg maar de uitkomst
 *      zelf. "Van deze kaart weten we de prijs niet" wegvouwen laat de module
 *      leeg lijken terwijl er iets te zeggen valt — en dan lijkt hij stuk.
 *
 * WAAROM DIT BESTAND EEN ECHTE DOM GEBRUIKT en niet renderToStaticMarkup zoals
 * de twee buurbestanden: de vraag is hier niet óf een zin in de HTML staat maar
 * of de regel eromheen DICHT staat en van een klik opengaat. Bij <details>
 * blijven de kinderen gewoon in de DOM staan, dus een assertie op de HTML-string
 * kan het verschil tussen "opgevouwen" en "weg" per definitie niet zien. jsdom
 * opent een <details> wél op een klik (niet op Enter — zie ToonMeer.tsx), en dat
 * is precies wat hier nodig is.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* De rentetabel wordt bij het opstarten opgehaald. In de test hoort daar geen
 * netwerk aan te pas te komen: een test die stilletjes localhost:8787 probeert
 * is een test die anders uitvalt zodra iemand `bun --filter @lavega/server dev` heeft draaien.
 * De provider vangt een mislukte fetch zelf op en valt terug op de ingebakken
 * momentopname, dus dit is genoeg — en het is dezelfde weg als op een telefoon
 * zonder bereik. */
const echteFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = (() => Promise.resolve({ ok: false } as Response)) as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = echteFetch;
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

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

/** Een gestelde markt, zodat de bedragen rekenwerk zijn op getallen die in dit
 *  bestand staan. Dezelfde vorm als in optimalisatie-cashback.test.tsx: één
 *  kaart van 2%, tegen zijn beste eigen 1,5%. */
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

/** Dezelfde kaart, nu met een PRIJS. De periode staat er expliciet in: een bedrag
 *  zonder eenheid stilzwijgend maandelijks noemen scheelt een factor twaalf. */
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

/* A plain bank card: credit cards are not ranked here any more (the plan's verdict). */
const CARD = offer({ pct: 2, kind: "betaalrekening" });

const FACTS = [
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
];

/** Monteren én de rentetabel laten landen. Dat tweede `act` is niet
 *  ceremonieel: het effect dat de rentes ophaalt zet ná de eerste render nog
 *  eenmaal state, en zonder deze macrotask valt die update buiten de test —
 *  React waarschuwt daar terecht voor, en de waarschuwing zou elke echte
 *  act-fout onder zich begraven. */
async function mount(
  props: Partial<Parameters<typeof Optimalisatie>[0]> = {},
): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.appendChild(host);
  const el = host;
  await act(async () => {
    root = createRoot(el);
    root.render(
      <Optimalisatie
        txs={Array.from({ length: 12 }, (_, i) => spend("ing", i + 1))}
        accounts={ACCOUNTS}
        rules={[]}
        own={ownAccounts(ACCOUNTS)}
        asOf="2026-01-15"
        entries={[CARD]}
        facts={FACTS}
        onRateCommit={() => {}}
        {...props}
      />,
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return el;
}

/* ── De drie eisen, als drie hulpjes ───────────────────────────────────────── */

/** Wat een lezer kan krijgen van een element: de zichtbare tekst plus de hele
 *  zin achter een IssueFlag (aria-label). Sinds de opschoning staat de zin van
 *  een weigering achter het teken en niet meer als alinea op het scherm. */
const said = (e: Element): string => `${e.textContent ?? ""} ${e.getAttribute("aria-label") ?? ""}`;

function byTestId(el: HTMLElement, id: string): HTMLElement {
  const n = el.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (!n) throw new Error(`niet op het scherm: [data-testid="${id}"]`);
  return n;
}

/** Een cel of regel van de opstellingstabel, op rij en kolomnaam. */
const setupCols = (el: HTMLElement): HTMLElement[] => [
  ...el.querySelectorAll<HTMLElement>('[data-testid="setup-col"]'),
];
function cell(el: HTMLElement, row: string, colName: string): HTMLElement {
  const i = setupCols(el).findIndex((c) => c.textContent?.includes(colName));
  if (i < 0) throw new Error(`geen kolom voor "${colName}"`);
  const td = el
    .querySelector<HTMLElement>(`[data-testid="setup-row-${row}"]`)
    ?.querySelectorAll<HTMLElement>("td")[i];
  if (!td) throw new Error(`geen cel ${row} voor "${colName}"`);
  return td;
}
const compact = (e: Element): string => (e.textContent ?? "").replace(/\s+/g, " ").trim();
const sentence = (el: HTMLElement): string => compact(answerEl(el)!);

/** Staat dit op de voorgrond — dus in geen enkele <details>? */
function staatVooraan(target: HTMLElement, wat: string) {
  expect(target.closest("details"), `"${wat}" is opgevouwen en dat mag niet`).toBeNull();
}

/* ══════════════ CASHBACK — het antwoord vooraan ═══════════════════════════ */

// re-pinned: cashback-antwoord/-kosten/-netto lines with the card price in -> the card's column in the best-setup table: price cell and exact net cell, both in front
test("cashback: de nettoregel is het antwoord en staat vooraan, mét de kaartprijs erin", async () => {
  // 2% op € 32.784,45 gemeten jaaruitgave is € 655,69 cashback, min 12 × € 5,00 =
  // € 60,00, dus € 595,69 netto.
  const el = await mount({ ...withOfferSpend, entries: [withFee(CARD, 5, "maand")] });

  const antwoord = answerEl(el)!;
  staatVooraan(antwoord, "de antwoordzin");
  expect(sentence(el)).toContain("Betaal met Testbank Testkaart (2% cashback)");

  // De aftrek zelf, in dezelfde volgorde als hij hem leest: cashback, kosten, netto.
  const cashback = cell(el, "cashback", "Testkaart");
  const kosten = cell(el, "fee", "Testkaart");
  const netto = cell(el, "net", "Testkaart");
  for (const [c, wat] of [
    [cashback, "de cashback"],
    [kosten, "wat de kaart kost"],
    [netto, "de nettoregel"],
  ] as const) {
    staatVooraan(c, wat);
  }
  expect(compact(cashback)).toBe("2%");
  expect(compact(kosten)).toBe("€ 60,00");
  // De buitenlandse uitgaven zijn onbekend: de kosten zijn dat dus ook, het netto is "hooguit".
  expect(compact(netto)).toContain("≤ € 595,69");
  expect(byTestId(netto, "setup-net").dataset.bound).toBe("atMost");
});

// re-pinned: cashback-kosten "Kosten onbekend" line, no netto -> fee flag in the card's column and a net marked "≤" (never an exact net)
test("cashback: een onbekende kaartprijs is de UITKOMST en staat vooraan, niet in de plooi", async () => {
  // De echte toestand van vandaag: geen enkele kaart met een aantoonbare cashback
  // wordt door een bron beprijsd. Dat is geen bug en geen voetnoot — het is wat
  // de module te zeggen heeft, en het hoort dus op de voorgrond.
  const el = await mount(withOfferSpend);
  const kosten = cell(el, "fee", "Testkaart");
  staatVooraan(kosten, "kaartprijs onbekend");
  const vlag = byTestId(kosten, "setup-flag-fee");
  expect(vlag.textContent).toContain("Kosten onbekend");
  expect(said(vlag)).toContain("De jaarkosten van Testbank Testkaart zijn niet bekend");
  expect(compact(kosten)).not.toContain("0,00");
  // Er is geen exact netto zolang de ene helft ontbreekt: het bedrag is een bovengrens.
  const netto = cell(el, "net", "Testkaart");
  const bedrag = byTestId(netto, "setup-net");
  expect(bedrag.dataset.bound).toBe("atMost");
  expect(compact(bedrag)).toBe("≤ € 655,69");
});

// re-pinned: cashback-geen "Geen aanbeveling ... € 38,88 achteruit" line -> the card that loses money has no column and is not in the sentence
test("cashback: 'geen aanbeveling' is een uitkomst en staat vooraan", async () => {
  // € 16,90 per maand is € 202,80 per jaar tegen € 163,92 meer opbrengst dan zijn
  // eigen beste kaart: achteruit. Dat afvallen is het antwoord, niet de onderbouwing.
  const el = await mount({ entries: [withFee(CARD, 16.9, "maand")] });
  staatVooraan(answerEl(el)!, "de antwoordzin");
  expect(sentence(el)).not.toContain("Testkaart");
  expect(sentence(el)).toContain("Betaal met Trading 212");
  expect(setupCols(el).some((c) => c.textContent?.includes("Testkaart"))).toBe(false);
  expect(el.textContent).not.toContain("Geen aanbeveling");
});

// re-pinned: "Geen kaart in de catalogus" reason up front -> with an empty catalogue no catalogue card is advised; the answer stays in front, as sentence and table
test("cashback: is er niets te vergelijken, dan staat de reden vooraan en niet in de plooi", async () => {
  const el = await mount({ entries: [] });
  staatVooraan(answerEl(el)!, "de antwoordzin");
  staatVooraan(byTestId(el, "best-setup-table"), "de tabel");
  expect(sentence(el)).not.toContain("Testbank");
  expect(el.textContent).not.toContain("Geen kaart in de catalogus");
});

// re-pinned: cashback-open "Cashback onbekend voor ..." refusal line -> cashback flag in the Trading 212 column, plus an unknown net, both in front
test("cashback: de openstaande vraag is een weigering en staat vooraan", async () => {
  // Zonder feiten valt de ING-pas onder de aanname (nul), maar de Trading
  // 212-pas niet — over die kaart mag niets worden ingevuld.
  const el = await mount({ facts: [] });
  const open = byTestId(cell(el, "cashback", "Trading 212 betaalpas"), "setup-flag-cashback");
  staatVooraan(open, "de openstaande vraag");
  expect(said(open)).toContain("Cashback onbekend");
  expect(said(open)).toContain("Trading 212 betaalpas");
  // Geen verzonnen nul: de cel noemt geen percentage, en het netto is onbekend.
  expect(compact(cell(el, "cashback", "Trading 212 betaalpas"))).not.toMatch(/\d%/);
  const netto = byTestId(cell(el, "net", "Trading 212 betaalpas"), "setup-flag-net");
  staatVooraan(netto, "het onbekende netto");
  expect(netto.textContent).toContain("Netto onbekend");
  // De ING-pas valt wél onder de aanname: een aangenomen nul is een streepje, geen "0% (aangenomen)".
  expect(compact(cell(el, "cashback", "ING betaalpas"))).toBe("—");
});

/* ══════════════ CASHBACK — de onderbouwing is weg, het antwoord niet ═════ */

// re-pinned: three beats + basis + peildatum inside a ToonMeer fold -> the same figures are table cells, no <details> and no fold label on the screen
test("cashback: de drie beats, de basis en de peildatum zitten in de plooi en gaan open", async () => {
  const el = await mount({ ...withOfferSpend, entries: [withFee(CARD, 5, "maand")] });

  // De cijfers per kaart staan in de tabel zelf, dicht noch open.
  const tabel = byTestId(el, "best-setup-table");
  staatVooraan(tabel, "de vergelijkingstabel");
  const cashbackRij = [...byTestId(el, "setup-row-cashback").querySelectorAll("td")].map(compact);
  // re-pinned: 4 -> 5 columns, the plan advice names one unidentified card (a placeholder column with unknown facts)
  expect(cashbackRij).toEqual(["0%", "1,5%", "Cashback onbekend", "2%", "—"]);
  const renteRij = [...byTestId(el, "setup-row-rate").querySelectorAll("td")].map(compact);
  // De bron van elk eigen tarief staat erbij; vergelijk de waarden zelf.
  expect(renteRij.map((x) => x.replace(/\(.*$/, ""))).toEqual(["1,5%", "3,5%", "—", "—", "4%"]);
  // Er is geen plooi meer die om een klik vraagt, en geen label dat er een belooft.
  expect(byTestId(el, "best-setup-table").closest(".toonmeer-panel")).toBeNull();
  // Alleen de voorwaarden zitten achter een plooi; de cijfers zelf niet.
  for (const d of byTestId(el, "best-setup-table").querySelectorAll("details")) {
    expect(d.querySelector("summary")!.textContent).toBe("Voorwaarden");
  }
  for (const id of ["cashback-nu", "cashback-beste", "cashback-basis", "cashback-kaarten"]) {
    expect(el.querySelector(`[data-testid="${id}"]`), id).toBeNull();
  }
});

// re-pinned: cashback-vorige-maand line in the fold -> absent: the best-setup module shows year figures only
test("cashback: de vorige volle maand zit in de plooi, zonder tweede driehoekje eronder", async () => {
  const el = await mount({ entries: [withFee(CARD, 5, "maand")] });
  expect(el.querySelector('[data-testid="cashback-vorige-maand"]')).toBeNull();
  expect(el.textContent).not.toContain("Vorige volle maand");
  // Een driehoekje ín een driehoekje bestaat dus ook niet.
  for (const d of byTestId(el, "best-setup-table").querySelectorAll("details")) {
    expect(d.querySelector("details")).toBeNull();
  }
});

// re-pinned: tariff conditions in their own fold with a warning label + prepaid marker -> a 'Voorwaarden' fold in the column (prepaid marker not kept)
test("cashback: de voorwaarden bij het tarief zitten in een eigen plooi, en het LABEL waarschuwt", async () => {
  // Een 5%-kaart achter een stakingdrempel is voor hem geen 5%-kaart. Het scherm
  // toont die voorwaarde niet meer; dit pint wat er nu wél staat.
  const el = await mount({
    ...withOfferSpend,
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
  });
  // The condition is in the column, behind a fold whose LABEL says it exists.
  const fold = byTestId(el, "setup-conditions");
  expect(fold.tagName).toBe("DETAILS");
  expect(fold.querySelector("summary")!.textContent).toBe("Voorwaarden");
  expect(fold.textContent).toContain("TIER GATE");
  staatVooraan(answerEl(el)!, "de antwoordzin");
  // re-pinned: "Betaal met ... (5% cashback)" -> a rate under a condition is a ceiling: "Tot 5% cashback met ..."
  expect(sentence(el)).toContain("Tot 5% cashback met Crypto.com Obsidian");
  expect(sentence(el)).not.toContain("Betaal met Crypto.com");
  expect(compact(cell(el, "cashback", "Obsidian"))).toBe("5%");
});

/* ══════════════ CASHBACK — de ECHTE catalogus van vandaag ════════════════ */

// re-pinned: cashback-antwoord + cashback-kosten "Kosten onbekend" on the real catalogue -> Obsidian in the sentence, fee flag and "≤" net in its column
test("cashback: op de echte catalogus is de onbekende kaartprijs het antwoord, en die staat vooraan", async () => {
  /* GEEN GESTELDE MARKT, maar de catalogus die vandaag meegaat in de app. Dit is
     de toestand waar deze ronde expliciet voor gewaarschuwd is, en ze is echt
     nagemeten in plaats van aangenomen: `marketCashbackOptions` geeft er acht
     kaarten uit, van Crypto.com Obsidian op 5% tot Wirex op 0,5%, en van geen
     ENKELE daarvan noemt een bron een maand- of jaarprijs — `productFeesById`
     geeft voor alle acht null.

     Deze test staat er om te zien wanneer dat verandert. Gaat één zo'n kaart
     zichzelf beprijzen, dan valt hij om en hoort hij ook om te vallen: dan is er
     een nettobedrag te noemen en is de weigering hieronder niet meer waar. */
  const el = await mount({ ...withOfferSpend, entries: undefined });
  // The best offer today, read from the catalogue so a weekly rate refresh does not break this.
  const top = marketCashbackOptions(
    (catalogueFile as unknown as { entries: CatalogueEntryLike[] }).entries,
  )[0]!.product;

  staatVooraan(answerEl(el)!, "de antwoordzin");
  expect(sentence(el)).toContain(top);

  const kosten = cell(el, "fee", top);
  staatVooraan(kosten, "kaartprijs onbekend op de echte catalogus");
  const vlag = byTestId(kosten, "setup-flag-fee");
  expect(vlag.textContent).toContain("Kosten onbekend");
  expect(said(vlag)).toContain("De jaarkosten van Crypto.com");
  // Zolang die helft ontbreekt is het netto een bovengrens, geen bedrag, en de
  // kaart wordt niet afgewezen: allebei zouden een conclusie zijn op een afwezigheid.
  const netto = byTestId(cell(el, "net", top), "setup-net");
  expect(netto.dataset.bound).toBe("atMost");
  expect(el.textContent).not.toContain("Geen aanbeveling");
});

// re-pinned: no fold promising a basis when there is nothing to base -> only the reason (setup-empty) is shown, no fold label
test("cashback: is er niets te onderbouwen, dan is er ook geen plooi die dat belooft", async () => {
  /* Een plooi die op een leeg paneel uitkomt is erger dan geen plooi. Zonder
     rekeningen is er geen enkele kaart om iets over te zeggen, dus hoort de
     module alleen de reden te tonen. */
  const el = await mount({ accounts: [], own: ownAccounts([]), txs: [], entries: [] });
  const leeg = byTestId(el, "setup-empty");
  staatVooraan(leeg, "om te vergelijken");
  expect(leeg.textContent).toBe("Nog geen rekeningen of kaarten om te vergelijken.");
  expect(el.querySelector('[data-testid="best-setup-table"]')).toBeNull();

  const labels = [...el.querySelectorAll(".toonmeer-label")].map((n) => n.textContent ?? "");
  expect(labels.some((l) => l.includes("Waar deze cijfers vandaan komen"))).toBe(false);
});

/* ══════════════ KOSTEN — het antwoord vooraan ═════════════════════════════ */

/** Zijn eigen geval, op de ECHTE catalogus: een ING-betaalrekening. Met de naam
 *  van het pakket erin herkent LaVega het tarief; zonder die naam niet, en juist
 *  dan moet zichtbaar zijn wat er wél bekend is. */
const ING = (name: string): Account[] => [
  {
    key: "B1",
    iban: "NL01INGB",
    name,
    bank: "ING",
    entity: "Prive",
    currency: "EUR",
    balance: 1000,
    type: "Betaalrekening",
  },
];

// re-pinned: kosten-totaal "per jaar om deze ..." line -> the account's fee cell and its exact net (a known nul) in the table, in front
test("kosten: wat het je per jaar kost om te houden wat je hebt, staat vooraan", async () => {
  const el = await mount({ accounts: ING("ING Student"), entries: undefined, txs: [] });
  const kosten = cell(el, "fee", "ING betaalpas");
  staatVooraan(kosten, "de jaarkosten");
  expect(compact(kosten)).toBe("gratis");
  const netto = cell(el, "net", "ING betaalpas");
  staatVooraan(netto, "het netto");
  // re-pinned: exact -> at most (FX unknown); an upper bound of zero with nothing earned is a dash.
  expect(compact(byTestId(netto, "setup-net"))).toBe("—");
  expect(byTestId(netto, "setup-net").dataset.bound).toBe("atMost");
  expect(byTestId(netto, "setup-conditions").textContent).toContain("18 tot 30 jaar");
});

// re-pinned: kosten-totaal absent for a bank without documents -> the refusal is a fee flag and a net flag in the table, never a zero
test("kosten: staat er van geen enkele rekening een tarief vast, dan is die weigering het antwoord", async () => {
  // Een bank die de catalogus niet kent. Dan is er geen totaal, en dat is de
  // uitkomst — geen nul, en niets om weg te vouwen.
  const el = await mount({
    accounts: [
      {
        key: "X1",
        iban: "",
        name: "Rekening",
        bank: "Bank Zonder Documenten",
        entity: "Prive",
        currency: "EUR",
        balance: 100,
        type: "Betaalrekening",
      },
    ],
    entries: undefined,
    txs: [],
  });
  expect(el.querySelector('[data-testid="kosten-totaal"]')).toBeNull();
  const kosten = cell(el, "fee", "Bank Zonder Documenten");
  staatVooraan(kosten, "de weigering");
  expect(byTestId(kosten, "setup-flag-fee").textContent).toContain("Kosten onbekend");
  expect(compact(kosten)).not.toContain("0,00");
  const netto = cell(el, "net", "Bank Zonder Documenten");
  expect(byTestId(netto, "setup-flag-net").textContent).toContain("Netto onbekend");
  expect(netto.querySelector('[data-testid="setup-net"]')).toBeNull();
});

// re-pinned: kosten-gratis "Gratis, mits ... 18 tot 30 jaar" next to the nul -> the nul is "gratis" in the fee cell; the eis is no longer on the screen (see report)
test("kosten: een uitgesproken nul is een bekende nul — die staat vooraan, mét zijn eis", async () => {
  // Review 4, punt 24: "ING is bij hem een studentenrekening — hij betaalt
  // niets. Dat moet vindbaar zijn." Vindbaar betekent niet: achter een
  // dichtgeklapt driehoekje.
  const el = await mount({ accounts: ING("ING Student"), entries: undefined, txs: [] });
  expect(el.querySelector('[data-testid="kosten-gratis-B1"]')).toBeNull();
  const gratis = cell(el, "fee", "ING betaalpas");
  staatVooraan(gratis, "de gratis rekening");
  expect(compact(gratis)).toBe("gratis");
  expect(gratis.querySelector('[data-testid="setup-flag-fee"]')).toBeNull();
  expect(el.textContent).not.toContain("Gratis, mits");
});

// re-pinned: kosten-onbekend line + gratis-bij package list with eis -> fee flag with its cause and the way to Rekeningen; the free-package list is gone
test("kosten: 'we weten niet wat deze rekening kost' staat vooraan, met de echte oorzaak erbij", async () => {
  const el = await mount({ accounts: ING("Betaalrekening"), entries: undefined, txs: [] });
  const onbekend = byTestId(cell(el, "fee", "ING betaalpas"), "setup-flag-fee");
  staatVooraan(onbekend, "de onbekende rekening");
  // The card is included in the bank's package, so the flag names the package price, not a card fee.
  expect(said(onbekend)).toContain("Pas inbegrepen · pakketprijs onbekend");
  expect(said(onbekend)).toContain("Kies welk pakket je hebt");

  expect(el.querySelector('[data-testid="gratis-bij-B1"]')).toBeNull();
  expect(el.textContent).not.toContain("ING Student");
  expect(el.textContent).not.toContain("18 tot 30 jaar");
});

test("kosten: de pas-in-pakket-vlag biedt de pakketten van de bank; kiezen bewaart er één", async () => {
  const saved: [string, string][] = [];
  const el = await mount({
    accounts: ING("Betaalrekening"),
    entries: undefined,
    txs: [],
    onPickPackage: async (bank, id) => {
      saved.push([bank, id]);
    },
  });
  const kosten = cell(el, "fee", "ING betaalpas");
  expect(said(byTestId(kosten, "setup-flag-fee"))).toContain("pakketprijs onbekend");
  const pick = byTestId(kosten, "setup-package-pick") as HTMLSelectElement;
  const student = [...pick.options].find((o) => o.value === "ing-student")!;
  expect(student.textContent?.replace(/\s/g, " ")).toBe("ING Student · € 0,00 per maand");
  await act(async () => {
    pick.value = "ing-student";
    pick.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(saved).toEqual([["ING", "ing-student"]]);
});

test("kosten: met het genoemde pakket toont de pas de pakketprijs en geen vlag", async () => {
  const saved: [string, string][] = [];
  const el = await mount({
    onPickPackage: async (bank, id) => {
      saved.push([bank, id]);
    },
    accounts: ING("Betaalrekening"),
    entries: undefined,
    txs: [],
    stated: {
      credit: [],
      debit: [],
      packages: ["ing-student"],
      repayment: null,
      balances: [],
      noCards: false,
      statedAt: null,
    },
  });
  const kosten = cell(el, "fee", "ING betaalpas");
  expect(kosten.querySelector('[data-testid="setup-flag-fee"]')).toBeNull();
  expect(compact(kosten)).toContain("gratis");
  const pick = byTestId(kosten, "setup-package-pick") as HTMLSelectElement;
  expect(pick.value).toBe("ing-student");
  expect(pick.getAttribute("aria-label")).toBe("Pakket van ING");
  await act(async () => {
    pick.value = "ing-go";
    pick.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(saved).toEqual([["ING", "ing-go"]]);
});

/* ══════════════ KOSTEN — de onderbouwing is weg, het antwoord niet ════════ */

// re-pinned: tariff/source/peildatum table inside a fold -> absent: the fee figure sits in the best-setup table, no fold, no source columns
test("kosten: de tabel met tarieven, bronnen en peildata zit in de plooi en gaat open", async () => {
  const el = await mount({ accounts: ING("ING Student"), entries: undefined, txs: [] });
  expect(el.querySelector(".toonmeer-panel table")).toBeNull();
  staatVooraan(byTestId(el, "best-setup-table"), "de vergelijkingstabel");
  expect(compact(cell(el, "fee", "ING betaalpas"))).toBe("gratis");
});

// re-pinned: package list of an unrecognised account in a fold, cause in front -> no package list at all; the cause (fee flag) stays in front
test("kosten: de pakketlijst van een onherkende rekening zit in de plooi, de oorzaak niet", async () => {
  const el = await mount({ accounts: ING("Betaalrekening"), entries: undefined, txs: [] });
  // De catalogusopsomming is weg...
  expect(el.textContent).not.toContain("tarieven bij ING");
  expect(answerEl(el)!.closest(".toonmeer-panel")).toBeNull();
  expect(byTestId(el, "best-setup-table").closest(".toonmeer-panel")).toBeNull();
  // ...maar de reden dat we het niet weten staat vooraan.
  staatVooraan(byTestId(cell(el, "fee", "ING betaalpas"), "setup-flag-fee"), "de oorzaak");
});

/* ══════════════ KOSTEN — een door de gebruiker benoemd kaart ══════════════ */

/* Een creditcard staat in de opstelling als de kaart van het planadvies, niet
 * meer als eigen rekening: het advies krijgt dus de catalogus en de kaarten die
 * hij houdt (of niet kan thuisbrengen). */
const amexEntry = (id: string, product: string, value: number): CatalogueEntryLike => ({
  ...withFee(
    offer({ id, product, issuer: "American Express", kind: "creditcard", pct: 0 }),
    value,
    "jaar",
  ),
});
const AMEX_ENTRIES = [
  amexEntry("american-express-blue-card", "American Express Blue Card", 36),
  amexEntry("american-express-gold-card", "American Express Gold Card", 240),
  amexEntry("cheap-card", "Cheap Card", 0),
];
const amexAdvice = (over: Partial<Parameters<typeof computeCardAdvice>[0]> = {}) =>
  computeCardAdvice({
    spend: { windowCents: 600_000, months: 6, foreignCents: 0, excludedForeignCount: 0 },
    catalogue: AMEX_ENTRIES,
    heldIds: [],
    hasOtherCard: false,
    cardBalances: [],
    cardRepayment: null,
    rewards: [],
    preferences: emptyPlanPreferences(),
    rates: [],
    buffer: { liquidSavingsCents: 1_000_000, fixedCostsMonthlyCents: 200_000, targetMonths: 3 },
    asOf: "2026-10-27",
    ...over,
  });
const amexAccount = (statedCardId?: string): Account[] => [
  acc({
    key: "AMEX-33333",
    name: "AMEX-33333",
    bank: "American Express",
    type: "Creditcard",
    balance: 0,
    ...(statedCardId === undefined ? {} : { statedCardId }),
  }),
];
const amexCosts = (
  statedCardId?: string,
  advice: Partial<Parameters<typeof computeCardAdvice>[0]> = {},
) =>
  mount({
    accounts: amexAccount(statedCardId),
    entries: AMEX_ENTRIES,
    txs: [],
    cardAdvice: amexAdvice(advice),
  });

// re-pinned: kosten-totaal + cost table naming the stated card -> the stated card is a column with its own fee (36) in the table, and no identify flag
test("kosten: een kaart die de gebruiker heeft benoemd toont de kosten van die kaart, niet 'welk product dit is'", async () => {
  const el = await amexCosts("american-express-blue-card", {
    heldIds: ["american-express-blue-card"],
  });
  expect(el.querySelector('[data-testid="setup-flag-card"]')).toBeNull();
  expect(el.querySelector('[data-testid="kosten-onbekend-AMEX-33333"]')).toBeNull();
  const kosten = cell(el, "fee", "American Express Blue Card");
  expect(compact(kosten)).toBe("€ 36,00");
});

// re-pinned: kosten-onbekend "niet welk van deze producten dit is" -> setup-flag-card "Kaart onbekend" in the card's column
test("kosten: een onbenoemde kaart van dezelfde bank stelt de vraag nog", async () => {
  const el = await amexCosts(undefined, {
    unidentifiedCards: [{ accountKey: "AMEX-33333", label: "AMEX-33333" }],
  });
  const vraag = byTestId(cell(el, "net", "AMEX-33333"), "setup-flag-card");
  expect(vraag.textContent).toContain("Kaart onbekend");
  expect(said(vraag)).toContain("LaVega weet niet welke kaart AMEX-33333 is");
  // Geen verzonnen prijs: de kostencel is een vlag.
  expect(byTestId(cell(el, "fee", "AMEX-33333"), "setup-flag-fee")).toBeTruthy();
});

test("kosten: 'geen creditcard' staat niet als kaart met onbekende kosten in de lijst", async () => {
  const el = await amexCosts("not-credit");
  expect(el.querySelector('[data-testid="kosten-onbekend-AMEX-33333"]')).toBeNull();
  expect(el.querySelector('[data-testid="setup-flag-card"]')).toBeNull();
  expect(el.textContent).not.toContain("not-credit");
});

// re-pinned: kosten-onbekend for "een andere kaart" never shows 'other' -> no column and no flag carry the word 'other' or a catalogue id
test("kosten: 'een andere kaart' wordt nooit als kaartnaam of catalogus-id getoond", async () => {
  const el = await amexCosts("other", { hasOtherCard: true });
  expect(el.querySelector('[data-testid="kosten-onbekend-AMEX-33333"]')).toBeNull();
  const tekst = [...el.querySelectorAll("*")].map(said).join(" ");
  expect(tekst).not.toMatch(/\bother\b/);
});

// re-pinned: "kosten van de kaart die je hebt gekozen niet" line -> absent: a stated card without a price gets no column, and no 'welk product dit is' question (see report)
test("kosten: een benoemde kaart zonder prijs zegt dat die kaart onbekend is, niet 'welk product dit is'", async () => {
  const el = await amexCosts("american-express-green-card", {
    heldIds: ["american-express-green-card"],
  });
  const tekst = [...el.querySelectorAll("*")].map(said).join(" ");
  expect(tekst).not.toContain("niet welk van deze producten dit is");
  expect(el.querySelector('[data-testid="setup-flag-card"]')).toBeNull();
  expect(el.querySelector('[data-testid="kosten-onbekend-AMEX-33333"]')).toBeNull();
});
