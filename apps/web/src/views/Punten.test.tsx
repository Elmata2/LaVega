// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test } from "vitest";
import type { Account, RewardsBalance, Tx } from "@lavega/core";
import { makeRewardsBalance, withLinkedAt } from "@lavega/core";
import Punten, {
  ALL_PROGRAMS,
  PICK_PROGRAMS,
  programCategory,
  programFacts,
  programUnit,
  worthLine,
} from "./Punten";
import Rekeningen, {
  dayNL,
  groupAccountsByBank,
  latestTxDates,
  linkedMoment,
  linkedNote,
  linkedShort,
  saldoAge,
  saldoAgeNote,
  saldoAgeShort,
} from "./Rekeningen";
import { moneyCopy } from "../copy/money.js";

/* Drie gaten die de eigenaar noemde, en de invarianten die ze dichthouden.
 *
 * A. "Bijgewerkt op" in Rekeningen. Een bankkoppeling ververst niet — er is geen
 *    refresh-route en geen interval. Een stand van het koppelmoment las daardoor
 *    als een stand van nu. (mapEbAccount neemt inmiddels wél de reference_date
 *    van Enable Banking over, en App.tsx geeft hem door — maar alleen waar de
 *    bank hem meestuurt, dus de onbekende blijft bestaan.) Wat hier
 *    vastligt: een onbekende dag leest als ONBEKEND en niet als een datum, en de
 *    melding stelt niets voor wat op die pagina niet kan.
 *
 * B. ING Punten. Het programma bestaat, de koers niet: ING beloont drempels. Wat
 *    hier vastligt: geen verzonnen koers, geen euro-waarde van een punt, wél de
 *    echte verdienregels en de geen-geldwaarde-regel met bron en datum.
 *
 * C. Twee nieuwe vragen uit app review 4. "Waarom staan de ING-punten er niet?"
 *    (punt 29/30/31) en "wanneer is deze rekening gekoppeld?" (punt 18). Wat
 *    hier vastligt: een programma zonder saldo is ZICHTBAAR en kiesbaar, elk
 *    saldo draagt een datum, en het koppelmoment is een ander gegeven dan de dag
 *    waarop het saldo gold — met "onbekend" als er geen is, nooit vandaag.
 *
 * Alle drie in één bestand omdat deze lane alleen views/Punten.tsx,
 * views/Rekeningen.tsx en dit bestand bezit; rekeningen-ui.test.tsx is van een
 * andere lane en blijft ongemoeid. Hoort de A-helft later bij dat bestand, dan
 * kan ze er in één verplaatsing heen.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLElement | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
});

function mount(el: React.ReactElement): HTMLElement {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(el));
  return container;
}

function click(el: HTMLElement) {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

/** Typen zoals React het merkt (de waarde-setter op het prototype). */
function type(el: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const byText = (sel: string, text: string): HTMLElement =>
  [...container!.querySelectorAll<HTMLElement>(sel)].find((n) =>
    (n.textContent ?? "").includes(text),
  )!;

/** Elke zin met een jaartal erin. Waarvoor: bij een saldo zonder dag mág er wél
 *  een datum in de melding staan — die van de nieuwste transactie — maar dan
 *  alleen als een uitspraak over de TRANSACTIES. Zodra zo'n zin over het bedrag
 *  gaat, leest de onbekende dag alsnog als een dag, en dat is precies de fout. */
const datedSentences = (text: string): string[] =>
  text.split(/(?<=\.)\s+/).filter((sentence) => /\d{4}/.test(sentence));

/* ═══════════════════════════════════════════════════════════════════════════
 * A. Rekeningen — wanneer kwamen deze gegevens binnen?
 * ═════════════════════════════════════════════════════════════════════════ */

const acc = (p: Partial<Account> & { key: string }): Account => ({
  iban: "",
  name: p.key,
  bank: "",
  entity: "Prive",
  currency: "EUR",
  balance: null,
  ...p,
});

const tx = (id: string, accountKey: string, date: string): Tx => ({
  id,
  accountKey,
  date,
  amount: -12.5,
  currency: "EUR",
  counterparty: "X",
  description: "",
  category: "",
  manual: false,
});

/* ── de pure kant ──────────────────────────────────────────────────────── */

test("een saldo zonder balanceDate is 'datum onbekend' — en dat label bevat geen enkel cijfer", () => {
  // Precies de vorm die mapEbAccount aflevert: een bedrag, geen dag.
  const age = saldoAge(acc({ key: "NL01INGB", balance: 1200.5 }), null);
  expect(age.kind).toBe("undated");
  const short = saldoAgeShort(age, "nl");
  expect(short).toBe("datum onbekend");
  // De hele fout die dit dichtzet: iets dat als datum kan worden gelezen. Ook
  // geen jaartal, geen "vandaag", geen streepje op een datumplek.
  expect(short).not.toMatch(/\d/);
  expect(saldoAgeNote(age, "nl")).not.toMatch(/\d{4}/);
});

test("bij een onbekende dag hoort elke datum in de melding bij de transacties, niet bij het bedrag", () => {
  // De nieuwste transactie mag erbij: het is het enige harde gegeven dat we
  // hebben. Maar hij mag niet als de dag van het saldo kunnen worden gelezen —
  // bij een koppeling komen saldo en transacties uit dezelfde fetch, maar dat is
  // per rekening niet te bewijzen, dus wordt het niet geclaimd.
  const note = saldoAgeNote(saldoAge(acc({ key: "A", balance: 843.21 }), "2026-08-10"), "nl");
  const dated = datedSentences(note);
  expect(dated).toHaveLength(1);
  expect(dated[0]).toContain("Nieuwste transactie");
  expect(dated[0]).toContain("zegt niets over dit bedrag");
});

test("de melding bij een onbekende dag noemt de oorzaak: de koppeling vernieuwt zichzelf niet", () => {
  const note = saldoAgeNote(saldoAge(acc({ key: "A", balance: 10 }), null), "nl");
  expect(note).toContain("geen dag");
  expect(note).toContain("vernieuwt zichzelf niet");
  expect(note).toContain("het moment waarop je autoriseerde");
});

test("geen enkele melding stelt een handeling voor die op deze pagina niet bestaat", () => {
  // De knop "Koppel je bank" zit in het Importeren-blok in Profiel,
  // niet in Rekeningen. "Koppel opnieuw om bij te werken" zou hier dus een advies
  // zijn dat niet uit te voeren is — en er is ook geen verversroute om naar te
  // wijzen: de server heeft aspsps/auth/callback/accounts en niets anders.
  const notes = [
    saldoAgeNote(saldoAge(acc({ key: "A", balance: 10 }), null), "nl"),
    saldoAgeNote(
      saldoAge(acc({ key: "B", balance: 10, balanceDate: "2026-07-31" }), "2026-08-12"),
      "nl",
    ),
    saldoAgeNote(saldoAge(acc({ key: "C", balance: null }), null), "nl"),
  ];
  for (const note of notes) {
    expect(note).not.toMatch(/koppel (opnieuw|je bank)/i);
    expect(note).not.toMatch(/opnieuw (koppelen|autoriseren)/i);
    expect(note).not.toMatch(/ververs|vernieuw de koppeling|synchroniseer/i);
  }
});

test("een gedateerd saldo zegt van welke dag het is, en meldt latere transacties", () => {
  const age = saldoAge(acc({ key: "A", balance: 1000, balanceDate: "2026-07-31" }), "2026-08-12");
  expect(age).toEqual({ kind: "dated", date: "2026-07-31", laterTx: "2026-08-12" });
  expect(saldoAgeShort(age, "nl")).toBe("stand van 31 juli 2026");
  const note = saldoAgeNote(age, "nl");
  expect(note).toContain("stand van 31 juli 2026, niet van vandaag");
  expect(note).toContain("Nieuwste transactie: 12 augustus 2026");
});

test("een saldo van vandaag zegt niet dat het niet van vandaag is", () => {
  const age = saldoAge(acc({ key: "A", balance: 10, balanceDate: "2026-11-25" }), "2026-11-25");
  expect(saldoAgeNote(age, "nl", "2026-11-25")).toBe("Stand van vandaag.");
  expect(saldoAgeNote(age, "en", "2026-11-25")).toBe("Balance as of today.");
  expect(saldoAgeNote(age, "nl", "2026-11-26")).toContain("niet van vandaag");
});

test("alleen de gedateerde tak claimt iets over vandaag", () => {
  const today = "2026-11-25";
  const notes = [
    saldoAgeNote(saldoAge(acc({ key: "A", balance: 10 }), null), "nl", today),
    saldoAgeNote(saldoAge(acc({ key: "B", balance: 10, linkedAt: today }), today), "nl", today),
    saldoAgeNote(saldoAge(acc({ key: "C", balance: null }), today), "nl", today),
  ];
  for (const n of notes) expect(n).not.toMatch(/niet van vandaag/);
});

test("het paneel van een saldo van vandaag claimt niet het tegendeel", () => {
  const today: Account = acc({
    key: "NL09INGB",
    name: "Vandaag",
    bank: "ING",
    balance: 5,
    balanceDate: "2026-11-11",
  });
  mount(<Rekeningen {...rekProps()} accounts={[today]} txs={[]} />);
  click(byText("[data-testid=bank-group-head]", "ING"));
  const panel = container!.querySelector("[data-testid=bank-panel]")!;
  // Niets aan de hand: geen alinea, geen vlag, en zeker geen "niet van vandaag".
  expect(panel.querySelector("[data-testid=bank-panel-age]")).toBeNull();
  expect(panel.querySelector("[data-testid=issue-saldo]")).toBeNull();
  expect(panel.textContent).not.toContain("niet van vandaag");
});

test("een transactie op de saldodatum zelf is geen latere transactie", () => {
  const age = saldoAge(acc({ key: "A", balance: 1000, balanceDate: "2026-08-12" }), "2026-08-12");
  expect(age).toEqual({ kind: "dated", date: "2026-08-12", laterTx: null });
  expect(saldoAgeNote(age, "nl")).not.toContain("ná die dag");
});

test("geen saldo is geen nul en ook geen datum", () => {
  const age = saldoAge(acc({ key: "A", balance: null }), "2026-08-12");
  expect(age).toEqual({ kind: "none", latestTx: "2026-08-12" });
  expect(saldoAgeShort(age, "nl")).toBe("geen saldo");
  expect(saldoAgeNote(age, "nl")).toContain("geen bedrag, en dus ook geen nul");
});

test("latestTxDates neemt per rekening de nieuwste dag, in één doorloop", () => {
  const m = latestTxDates([
    tx("1", "A", "2026-01-05"),
    tx("2", "A", "2026-08-12"),
    tx("3", "A", "2026-03-01"),
    tx("4", "B", "2026-02-02"),
  ]);
  expect(m.get("A")).toBe("2026-08-12");
  expect(m.get("B")).toBe("2026-02-02");
  expect(m.get("C")).toBeUndefined();
});

test("dayNL geeft een onleesbare waarde ongewijzigd terug in plaats van een verzonnen dag", () => {
  expect(dayNL("2026-07-31")).toBe("31 juli 2026");
  expect(dayNL("")).toBe("");
  expect(dayNL("onbekend")).toBe("onbekend");
});

/* ── op het scherm ─────────────────────────────────────────────────────── */

type RekProps = ComponentProps<typeof Rekeningen>;
const noop = () => {};

/** Twee rekeningen bij één bank: één met een gedateerd afschriftsaldo, één zoals
 *  een bankkoppeling hem oplevert (bedrag, geen dag). */
const LINKED = acc({ key: "NL02INGB", name: "Gekoppelde rekening", bank: "ING", balance: 843.21 });
const IMPORTED = acc({
  key: "NL01INGB",
  name: "Afschrift",
  bank: "ING",
  balance: 1200.5,
  balanceDate: "2026-07-31",
});
const REK_TXS: Tx[] = [tx("t1", "NL01INGB", "2026-08-12"), tx("t2", "NL02INGB", "2026-08-10")];

function rekProps(): RekProps {
  return {
    accounts: [IMPORTED, LINKED],
    txs: REK_TXS,
    busy: false,
    onEntityChange: noop,
    onAccountCommit: noop,
    onAccountFieldChange: noop,
    onSaldoCommit: noop,
    onTypeCommit: noop,
    onSelectAccount: noop,
    onDeleteAccount: noop,
    duplicateGroups: [],
    onMergeDuplicates: noop,
    valuations: [],
    asOf: "2026-11-11",
    onOpeningCommit: noop,
    onValuationCommit: noop,
    onValuationRemove: noop,
  };
}

test("het paneel van een gekoppelde rekening zegt 'datum onbekend' en vult geen dag in", () => {
  mount(<Rekeningen {...rekProps()} />);
  click(byText("[data-testid=bank-group-head]", "ING"));
  click(byText('[role="tab"]', "Gekoppelde rekening"));
  const panel = container!.querySelector("[data-testid=bank-panel]")!;
  expect(panel.textContent).toContain("datum onbekend");
  // Er staat geen alinea meer: één vlag, de zin zit in zijn detail. Er staat
  // geen dag bij het bedrag. De enige datum in het detail is die van de
  // nieuwste transactie, en die zin gaat ook over de transacties.
  expect(panel.querySelector("[data-testid=bank-panel-age]")).toBeNull();
  const age = panel.querySelector<HTMLElement>("[data-testid=issue-saldo]")!;
  expect(age.textContent).toBe("Dag onbekend");
  // Het veld van het SALDO, opgezocht aan het invoerveld dat erin staat en niet
  // aan zijn plek in de rij: er staat nu ook een veld "Gekoppeld" met een datum
  // erin, en dat is een ander gegeven. Op volgorde selecteren zou deze test op
  // een dag stilletjes het verkeerde veld gaan keuren.
  const saldoField = [...panel.querySelectorAll<HTMLElement>("[data-testid=bank-field]")].find(
    (f) => f.querySelector('[data-testid="saldo-input"]'),
  )!;
  expect(saldoField.querySelector(".cell-sub")!.textContent).not.toMatch(/\d/);
  const detail = age.getAttribute("aria-label") ?? "";
  const dated = datedSentences(detail);
  expect(dated).toHaveLength(1);
  expect(dated[0]).toContain("Nieuwste transactie");
  expect(dated[0]).toContain("zegt niets over dit bedrag");
  expect(detail).toContain("vernieuwt zichzelf niet");
});

test("het advies in de melding wijst naar een veld dat op dezelfde pagina staat", () => {
  mount(<Rekeningen {...rekProps()} />);
  click(byText("[data-testid=bank-group-head]", "ING"));
  click(byText('[role="tab"]', "Gekoppelde rekening"));
  const panel = container!.querySelector<HTMLElement>("[data-testid=bank-panel]")!;
  const flag = panel.querySelector<HTMLElement>("[data-testid=issue-saldo]")!;
  expect(flag.getAttribute("aria-label")).toContain("in het veld hierboven");
  // De vlag brengt je naar dat veld.
  click(flag);
  expect(document.activeElement).toBe(
    panel.querySelector('[aria-label="Saldo Gekoppelde rekening"]'),
  );
  // En dat veld bestaat hier echt — dit is het hele punt van regel 3.
  expect(panel.querySelector('[aria-label="Saldo Gekoppelde rekening"]')).toBeTruthy();
  // Er staat geen knop op deze pagina die een koppeling verrast, dus er wordt
  // ook niet naar één verwezen.
  const buttons = [...panel.querySelectorAll("button")].map((b) => b.textContent ?? "");
  expect(buttons.some((t) => /koppel/i.test(t))).toBe(false);
});

test("een geïmporteerd saldo zegt van welke dag het is, en dat er nieuwere transacties zijn", () => {
  mount(<Rekeningen {...rekProps()} />);
  click(byText("[data-testid=bank-group-head]", "ING"));
  const panel = container!.querySelector("[data-testid=bank-panel]")!; // eerste tab = Afschrift
  expect(panel.textContent).toContain("stand van 31 juli 2026");
  const flag = panel.querySelector<HTMLElement>("[data-testid=issue-saldo]")!;
  expect(flag.textContent).toBe("Saldo oud");
  expect(flag.getAttribute("aria-label")).toContain("Nieuwste transactie: 12 augustus 2026");
});

test("de platte tabel zegt per rij hetzelfde, en vult ook daar geen dag in", () => {
  mount(<Rekeningen {...rekProps()} />);
  click(byText("[data-testid=bank-modes] button", "Alle rekeningen"));
  const cells = [...container!.querySelectorAll<HTMLElement>('td[data-label="Saldo"]')];
  const texts = cells.map((c) => c.querySelector(".cell-sub")!.textContent);
  expect(texts).toContain("stand van 31 juli 2026");
  expect(texts).toContain("datum onbekend");
});

test("de dichtgeklapte bankkop zegt 'Dag onbekend' zodra een opgeteld saldo geen dag heeft", () => {
  // Dichtgeklapt is de stand waarin hij de pagina opent: daar staat een
  // euro-totaal en niets anders, en dat leest als "nu".
  mount(<Rekeningen {...rekProps()} />);
  const head = byText("[data-testid=bank-group-head]", "ING");
  expect(head.textContent).toContain("Dag onbekend");
  // Het totaal blijft staan — het is wél de som van wat we hebben (843,21 +
  // 1.200,50), alleen niet de som van één dag.
  expect(head.textContent).toContain("2.043,71");
});

test("een bank waarvan elk saldo een dag heeft krijgt die melding niet", () => {
  mount(<Rekeningen {...rekProps()} accounts={[IMPORTED]} />);
  const head = byText("[data-testid=bank-group-head]", "ING");
  expect(head.textContent).not.toContain("Dag onbekend");
});

test("undatedCount telt alleen de saldi die worden opgeteld", () => {
  const groups = groupAccountsByBank([
    { account: IMPORTED, txCount: 0 },
    { account: LINKED, txCount: 0 },
    // Geen saldo: telt niet mee in het totaal, dus ook niet als ongedateerd —
    // anders zou "dag onbekend" over een bedrag gaan dat er niet is.
    { account: acc({ key: "C", name: "Leeg", bank: "ING" }), txCount: 0 },
  ]);
  expect(groups[0].knownCount).toBe(2);
  expect(groups[0].undatedCount).toBe(1);
  expect(groups[0].unknownCount).toBe(1);
});

test("de melding haalt niets op: geen afbeelding, geen link, geen remote adres", () => {
  const html = renderToStaticMarkup(<Rekeningen {...rekProps()} />);
  expect(html).not.toContain("<img");
  expect(html).not.toContain("https://");
  expect(html).not.toContain("url(");
});

/* ═══════════════════════════════════════════════════════════════════════════
 * B. Punten — ING in het platform, zonder verzonnen koers
 * ═════════════════════════════════════════════════════════════════════════ */

const ING = "ING Punten";
const ASOF = "2026-08-21";

const ingBalance = (points: number, updatedAt = "2026-08-01"): RewardsBalance =>
  makeRewardsBalance({ program: ING, points, updatedAt });

function puntenProps(balances: RewardsBalance[]): ComponentProps<typeof Punten> {
  return { balances, asOf: ASOF, busy: false, onSave: noop };
}

/* ── de pure kant ──────────────────────────────────────────────────────── */

test("ING Punten staat in de keuzelijst, als bankprogramma en in punten", () => {
  expect(ALL_PROGRAMS.some((p) => p.name === ING)).toBe(true);
  expect(programCategory(ING)).toBe("Bank");
  // Nooit "eur": een euroteken bij dit programma zou de fout zijn die de bron
  // juist uitsluit.
  expect(programUnit(ING)).toBe("points");
  // De bestaande programma's blijven staan zoals ze waren.
  expect(programUnit("bunq")).toBe("eur");
  expect(programUnit("Marriott Bonvoy")).toBe("points");
});

test("de verdienregels zijn drempels, en er is nergens een koers per euro", () => {
  const facts = programFacts(ING)!;
  expect(facts.earn.map((r) => `${r.what}: ${r.reward}`)).toEqual([
    "Elke maand minimaal € 700 bijschrijven op je Betaalrekening: 250 punten per maand",
    "10 transacties met je Betaalrekening: 100 punten per maand",
    "Meer dan € 100 uitgeven met je ING Creditcard Extra of Max: 250 punten per maand",
    "Meer dan € 100 uitgeven met je ING (studenten) Creditcard More: 100 punten per maand",
    "Rond af & Spaar actief gebruiken: 100 punten per maand",
    "Een hypotheek hebben: 250 punten per maand",
    "Je eerste Betaalrekening openen: 2.500 punten, eenmalig",
    "Je eerste Oranje Spaarrekening openen: 500 punten, eenmalig",
    "Je creditcard aan je wallet toevoegen: 100 punten, eenmalig",
  ]);
  // 250 / 100 = 2,5 punt per euro is precies het getal dat NIET bestaat.
  const all = JSON.stringify(facts);
  expect(all).not.toMatch(/per euro/);
  expect(all).not.toMatch(/2,5 punt|2\.5 punt/);
  expect(facts.noRate).toContain("drempel, geen tarief");
});

test("de geldkant is een uitgesproken nul, met bron en datum — niet 'onbekend'", () => {
  const facts = programFacts(ING)!;
  expect(facts.cash.kind).toBe("stated-none");
  expect(facts.cash.quote).toContain("hebben geen geldwaarde");
  expect(facts.cash.source).toBe("Voorwaarden ING Punten");
  expect(facts.cash.validFrom).toBe("1 oktober 2025");
});

test("wat niet is vastgesteld staat er als onbekend, uitdrukkelijk niet als nul", () => {
  const facts = programFacts(ING)!;
  const winkel = facts.unknowns.find((u) => u.includes("ING Winkel"))!;
  expect(winkel).toContain("onbekend — niet nul");
  const platinum = facts.unknowns.find((u) => u.includes("Platinumcard"))!;
  expect(platinum).toContain("niet vastgesteld");
  expect(platinum).toContain("ook geen nul");
});

test("een programma dat we niet kennen krijgt geen verzonnen regels", () => {
  expect(programFacts("Spaarzegels van de bakker")).toBeNull();
  // De losse core-regel "ING" kan een cashbackactie zijn; daar de puntenregels
  // bij zetten zou een claim zijn over het verkeerde ding.
  expect(programFacts("ING")).toBeNull();
  expect(worthLine("Marriott Bonvoy", "points")).toBe(
    "Waarde: niet vast te stellen zonder te weten waarvoor je ze inwisselt.",
  );
});

test("de waarderegel van ING noemt de reden waarom er geen bedrag staat", () => {
  const line = worthLine(ING, "points");
  expect(line).toContain("In geld: niets");
  expect(line).toContain("Voorwaarden ING Punten");
  expect(line).toContain("1 oktober 2025");
  expect(line).toContain("hebben geen geldwaarde");
  expect(line).toContain("niet gepubliceerd: dat is onbekend en niet nul");
  expect(line).not.toContain("€");
});

/* ── op het scherm ─────────────────────────────────────────────────────── */

test("op de ING-kaart staat geen euro-waarde, wel de reden waarom niet", () => {
  mount(<Punten {...puntenProps([ingBalance(12_500)])} />);
  const card = container!.querySelector<HTMLElement>("[data-testid=punt-card]")!;
  expect(card.querySelector("[data-testid=punt-value]")!.textContent).toBe("12.500");
  expect(card.querySelector("[data-testid=punt-unit]")!.textContent).toBe("punten");

  // Alles buiten het regelblok is LaVega's eigen tekst over dit saldo. Daar mag
  // geen euroteken staan: er is geen euro-waarde van een ING-punt.
  const rules = card.querySelector<HTMLElement>("[data-testid=punt-facts]")!;
  const own = card.cloneNode(true) as HTMLElement;
  own.querySelector("[data-testid=punt-facts]")!.remove();
  expect(own.textContent).not.toContain("€");

  // En binnen het regelblok is elk euroteken een DREMPEL van ING, nooit een
  // waarde per punt.
  expect(rules.textContent).toContain("minimaal € 700 bijschrijven");
  expect(rules.textContent).toContain("Meer dan € 100 uitgeven");
  expect(rules.textContent).not.toMatch(/per punt|punt is €|waarde per punt|€ ?0,0/);

  // De reden staat er, in ING's eigen woorden, met bron en datum.
  expect(card.textContent).toContain("In geld: niets");
  expect(card.textContent).toContain("hebben geen geldwaarde");
  expect(card.textContent).toContain("Voorwaarden ING Punten, geldig vanaf 1 oktober 2025");
  expect(card.textContent).toContain("onbekend — niet nul");
});

test("de kaart toont de negen verdienregels en de pakketopslag", () => {
  mount(<Punten {...puntenProps([ingBalance(12_500)])} />);
  const items = [...container!.querySelectorAll(".punt-facts-earn li")].map((li) => li.textContent);
  expect(items).toHaveLength(9);
  expect(items[0]).toContain("250 punten per maand");
  const rules = container!.querySelector("[data-testid=punt-facts]")!;
  expect(rules.textContent).toContain("ING Extra: 20% meer punten");
  expect(rules.textContent).toContain("kunnen wijzigen");
  expect(rules.textContent).toContain("opgehaald op 21 augustus 2026");
});

test("het regelblok haalt niets op: geen link, geen afbeelding, geen remote adres", () => {
  const html = renderToStaticMarkup(<Punten {...puntenProps([ingBalance(1000)])} />);
  expect(html).not.toContain("<a ");
  expect(html).not.toContain("<img");
  expect(html).not.toContain("https://");
  expect(html).not.toContain("http://");
});

test("de regels staan er al vóórdat hij opslaat, zodra het formulier op ING Punten staat", () => {
  mount(<Punten {...puntenProps([])} />);
  expect(container!.querySelector("[data-testid=punt-facts]")).toBeNull();
  const field = container!.querySelector<HTMLInputElement>(
    '[data-testid=punt-form] [aria-label="Programma"]',
  )!;
  type(field, ING);
  const rules = container!.querySelector("[data-testid=punt-facts]")!;
  expect(rules.textContent).toContain("drempel, geen tarief");
  expect(container!.querySelector('[aria-label="Punten"]')).toBeTruthy(); // punten, geen euro's
});

test("wie 'ING' kiest wordt naar ING Punten gewezen — een optie die in dezelfde lijst staat", () => {
  mount(<Punten {...puntenProps([])} />);
  const field = container!.querySelector<HTMLInputElement>(
    '[data-testid=punt-form] [aria-label="Programma"]',
  )!;
  type(field, "ING");
  const note = byText(
    "[data-testid=punt-form] [data-testid=punt-ing-hint]",
    "Spaar je ING Punten?",
  );
  expect(note).toBeTruthy();
  const options = [...container!.querySelectorAll("#reward-programs option")].map((o) =>
    o.getAttribute("value"),
  );
  expect(options).toContain(ING);
});

test("een ander programma blijft precies zoals het was", () => {
  mount(
    <Punten
      {...puntenProps([
        makeRewardsBalance({ program: "Marriott Bonvoy", points: 60_000, updatedAt: "2026-08-01" }),
      ])}
    />,
  );
  const card = container!.querySelector<HTMLElement>("[data-testid=punt-card]")!;
  expect(card.querySelector("[data-testid=punt-facts]")).toBeNull();
  expect(card.querySelector("[data-testid=punt-worth]")!.textContent).toContain(
    "niet vast te stellen",
  );
  expect(card.textContent).not.toContain("€");
});

/* ═══════════════════════════════════════════════════════════════════════════
 * C1. Punten — "waarom staan de ING-punten er niet?" (review 4, punt 29-31)
 *
 * DE METING DIE HIERAAN VOORAFGING, want zonder die meting is elke fix een gok.
 * Op 21 augustus, met een lege puntenlijst gerenderd: het woord ING kwam op dit
 * scherm NERGENS voor. Niet omdat het programma ontbrak — het stond zelfs twee
 * keer in de keuzelijst ("ING" uit core en "ING Punten" uit deze view) — maar
 * omdat die keuzelijst een <datalist> is die pas verschijnt als je typt, en het
 * scherm verder alleen kaarten toonde van saldi die hij al had ingevoerd. Een
 * programma zonder saldo bestond visueel niet. Zijn waarneming klopte dus.
 *
 * De twee oorzaken uit de opdracht waren allebei waar, en ze zijn allebei apart
 * dichtgezet: het programma viel weg zonder saldo (nu staat het in de lijst
 * hieronder) én er stonden twee ING's naast elkaar (nu nog één te kiezen).
 * ═════════════════════════════════════════════════════════════════════════ */

test("elk programma staat één keer in de keuzelijst — de dubbele ING is weg", () => {
  const pickable = PICK_PROGRAMS.map((p) => p.name).filter((n) => /^ING/i.test(n));
  expect(pickable).toEqual([ING]);
  // De opzoeklijst blijft wél compleet: een saldo dat ooit onder "ING" is
  // opgeslagen houdt zijn categorie in plaats van "eigen programma" te worden.
  expect(ALL_PROGRAMS.some((p) => p.name === "ING")).toBe(true);
  expect(programCategory("ING")).toBe("Bank");
});

/* DE ZEVEN TESTS DIE HIER STONDEN — "ING staat op het scherm zonder dat er één
 * saldo is ingevoerd", "Amex en alle andere programma's staan er ook", "de kop
 * telt saldi", "een saldo in de lijst draagt altijd zijn datum", "de knop
 * richt het formulier op dat programma", "de lijst zet geen euroteken" en
 * "busy zet ook de knoppen in de programmalijst uit" — waren de regressietest
 * voor review 4, punt 29: "waarom zie ik ING niet". Het "Alle programma's"-blok
 * dat ze testten is op zijn verzoek verwijderd (25 augustus), ook al blijft de
 * onderliggende oorzaak bestaan: de kieslijst in "Saldo toevoegen" is een
 * <input list> + <datalist>, onzichtbaar tot je begint te typen. Met het blok
 * is ook deze wacht weg — komt die klacht terug, dan is er nu geen test die
 * hem vóór hem vangt.
 *
 * De achtste test — voor `programRoster`/`rosterFigure`, de functies achter
 * dat verwijderde blok — bleef achter zonder aanroeper buiten zichzelf (Engelse
 * localisatiepas, sep 2026). Dode Nederlandse code is een valkuil: hij compileert,
 * hij test groen, en niemand merkt dat het scherm hem nooit rendert. Verwijderd
 * samen met `programRoster`, `rosterFigure` en `RosterRow` in Punten.tsx. */

test("er staat geen uitleg meer over waarom punten geen euro-waarde hebben", () => {
  /* HIJ HEEFT DIT BLOK LATEN VERWIJDEREN (22 augustus), samen met de inleidende
   * alinea. De test blijft staan en draait om: wat hier stond was een uitleg
   * over het SCHERM, en die hoort er niet meer te zijn.
   *
   * Wat deze test daarom óók bewaakt, en dat is het echte punt: er mag nergens
   * een euro-waarde bij een puntensaldo verschijnen. De uitleg is weg, de regel
   * niet — en zonder deze assertie zou "geen uitleg" op een dag stilzwijgend
   * "wel een euro-bedrag" kunnen worden. */
  mount(<Punten {...puntenProps([])} />);
  expect(container!.querySelector(".punt-waarom")).toBeNull();
  expect(container!.textContent).not.toContain("Geen euro-waarde bij punten");
});

test("de programmalijst haalt niets op: geen link, geen afbeelding, geen remote adres", () => {
  const html = renderToStaticMarkup(<Punten {...puntenProps([])} />);
  expect(html).not.toContain("<a ");
  expect(html).not.toContain("<img");
  expect(html).not.toContain("http://");
  expect(html).not.toContain("https://");
});

/* ═══════════════════════════════════════════════════════════════════════════
 * C2. Rekeningen — het koppelmoment (review 4, punt 18)
 *
 * Twee data die niet door elkaar mogen lopen: `balanceDate` zegt hoe oud het
 * BEDRAG is, `linkedAt` hoe oud de KOPPELING is. En een rekening die er al stond
 * heeft geen koppelmoment — dat is een eerlijk antwoord, en vandaag invullen zou
 * dat niet zijn.
 * ═════════════════════════════════════════════════════════════════════════ */

const IMPORT_DAY = "2026-08-21";

test("een nieuwe rekening krijgt het moment van importeren, een bestaande niet", () => {
  const bestaand = acc({ key: "A", balance: 10 });
  const stamped = withLinkedAt([bestaand], [bestaand, acc({ key: "B", balance: 20 })], IMPORT_DAY);
  // Nieuw: dit IS het koppelmoment, dus het staat er.
  expect(stamped.find((a) => a.key === "B")!.linkedAt).toBe(IMPORT_DAY);
  // Stond er al zonder koppelmoment: blijft leeg. Vandaag invullen zou van een
  // rekening van vorig jaar een verse koppeling maken.
  expect(stamped.find((a) => a.key === "A")!.linkedAt).toBeUndefined();
});

test("een her-import verschuift een bestaand koppelmoment niet en wist het niet", () => {
  const eerder = acc({ key: "A", balance: 10, linkedAt: "2026-03-04" });
  // Zoals mergeImportedAccounts het aanlevert: een VERSE rekening van de parser,
  // die geen koppelmoment kent. Zonder overname zou elke her-import het wissen.
  const vers = acc({ key: "A", balance: 99 });
  expect(withLinkedAt([eerder], [vers], IMPORT_DAY)[0].linkedAt).toBe("2026-03-04");
});

test("het koppelmoment en de saldodatum zijn twee verschillende gegevens", () => {
  const a = acc({ key: "A", balance: 1000, balanceDate: "2026-07-31", linkedAt: "2026-08-21" });
  expect(saldoAgeShort(saldoAge(a, null), "nl")).toBe("stand van 31 juli 2026");
  expect(linkedShort(linkedMoment(a), "nl")).toBe("gekoppeld op 21 augustus 2026");
  // De zin over de koppeling doet geen enkele uitspraak over het bedrag.
  const note = linkedNote(linkedMoment(a), "nl");
  expect(note).toContain("ouderdom van de koppeling");
  expect(note).toContain("niet van het saldo");
});

test("geen koppelmoment leest als onbekend — geen cijfer, geen vandaag", () => {
  const m = linkedMoment(acc({ key: "A", balance: 10 }));
  expect(m).toEqual({ kind: "unknown" });
  expect(linkedShort(m, "nl")).toBe("koppelmoment onbekend");
  expect(linkedShort(m, "nl")).not.toMatch(/\d/);
  const note = linkedNote(m, "nl");
  expect(note).toContain("niet vastgelegd");
  expect(note).not.toMatch(/\d{4}/);
});

test("de melding bij een onbekend koppelmoment stelt geen handeling voor die het niet oplost", () => {
  // Opnieuw importeren MAAKT geen koppelmoment voor een rekening die er al is —
  // withLinkedAt vult niet met terugwerkende kracht. Dat als advies geven zou
  // dus een advies zijn dat in deze toestand niet werkt.
  const note = linkedNote({ kind: "unknown" }, "nl");
  expect(note).not.toMatch(/opnieuw import|importeer opnieuw|koppel opnieuw|opnieuw koppelen/i);
  expect(note).not.toMatch(/ververs/i);
});

test("het paneel toont beide data, uit elkaar gehouden", () => {
  const gekoppeld = acc({
    key: "NL03INGB",
    name: "Nieuwe rekening",
    bank: "ING",
    balance: 500,
    linkedAt: "2026-08-21",
  });
  mount(<Rekeningen {...rekProps()} accounts={[IMPORTED, gekoppeld]} />);
  click(byText("[data-testid=bank-group-head]", "ING"));
  click(byText('[role="tab"]', "Nieuwe rekening"));
  const panel = container!.querySelector<HTMLElement>("[data-testid=bank-panel]")!;
  // Twee aparte velden, niet één zin met twee datums erin.
  const fields = [...panel.querySelectorAll<HTMLElement>("[data-testid=bank-field]")];
  const linkedField = fields.find((f) => f.textContent?.includes("gekoppeld op 21 augustus 2026"))!;
  expect(linkedField).toBeTruthy();
  expect(linkedField.textContent).not.toContain("stand van");
  const saldoField = fields.find((f) => f.querySelector('[data-testid="saldo-input"]'))!;
  expect(saldoField.textContent).not.toContain("gekoppeld op");
});

test("een rekening van vóór dit veld zegt het eerlijk in het paneel", () => {
  mount(<Rekeningen {...rekProps()} />);
  click(byText("[data-testid=bank-group-head]", "ING"));
  const panel = container!.querySelector<HTMLElement>("[data-testid=bank-panel]")!;
  // Onbekend krijgt geen veld en geen alinea: er valt niets aan te vullen, en
  // er wordt ook niets beweerd. De zin blijft in de tekstfunctie.
  expect(panel.querySelector("[data-testid=bank-panel-linked]")).toBeNull();
  expect(panel.textContent).not.toContain("koppelmoment onbekend");
  expect(panel.textContent).not.toContain("Gekoppeld");
});

/* "EEN GETAL ZONDER DATUM LEEST ALS EEN GETAL VAN NU." Zijn woorden, en de helft
 * van die klacht die nog openstond. Sinds `/api/eb/refresh` bestaat is het
 * KOPPELMOMENT niet langer het beste wat we over een bedrag weten: een rekening
 * van vorige maand kan een saldo van vanochtend dragen, en "gekoppeld op
 * 8 september" ernaast leest dan als een uitspraak over dát bedrag. */
test("a balance we fetched today says so, even when the bank sent no date", () => {
  const account = acc({ key: "EB1", balance: 2_400, linkedAt: "2026-08-08" });
  account.balanceFetchedAt = "2026-09-22";
  const age = saldoAge(account, null);
  if (age.kind !== "undated") throw new Error("onbereikbaar");
  expect(age.fetchedAt).toBe("2026-09-22");

  for (const locale of ["nl", "en"] as const) {
    const short = saldoAgeShort(age, locale);
    expect(short, locale).toMatch(/22/); // de dag waarop we het vroegen
    expect(short, locale).not.toMatch(/8 augustus|8 August/); // niet het koppelmoment
  }
  // En de uitleg zegt expliciet WELKE dag dit is, want de twee zijn niet gelijk.
  expect(saldoAgeNote(age, "en")).toContain("not when the amount held");
});

/* Zonder ophaalmoment verandert er niets: dan is het koppelmoment nog steeds
 * het beste wat er is, en blijft de oude zin staan. */
test("without a fetch moment the linked-on wording is unchanged", () => {
  const age = saldoAge(acc({ key: "EB2", balance: 900, linkedAt: "2026-08-08" }), null);
  if (age.kind !== "undated") throw new Error("onbereikbaar");
  expect(age.fetchedAt).toBeNull();
  expect(saldoAgeShort(age, "nl")).toBe(moneyCopy.nl.rekeningen.datumOnbekend);
});

/* ── Punten prefill uit de opgegeven programma's ───────────────────────── */

test("stated Flying Blue shows an empty row", () => {
  mount(<Punten {...puntenProps([])} statedPrograms={["Flying Blue"]} />);
  const cards = container!.querySelectorAll("[data-testid=punt-stated]");
  expect(cards).toHaveLength(1);
  expect(cards[0].textContent).toContain("Flying Blue");
  expect(cards[0].textContent).toContain("Vul je saldo in");
  expect(cards[0].querySelector<HTMLInputElement>("input")!.value).toBe("");
  // Nothing invented: no balance card, no zero.
  expect(container!.querySelectorAll("[data-testid=punt-card]")).toHaveLength(0);
});

test("stated programme with a balance is not duplicated", () => {
  const fb = makeRewardsBalance({ program: "Flying Blue", points: 5000, updatedAt: "2026-08-01" });
  mount(<Punten {...puntenProps([fb])} statedPrograms={["flying  blue"]} />);
  expect(container!.querySelectorAll("[data-testid=punt-stated]")).toHaveLength(0);
  expect(container!.querySelectorAll("[data-testid=punt-card]")).toHaveLength(1);
});

test("entering a balance saves through the normal path", () => {
  const saved: RewardsBalance[][] = [];
  mount(
    <Punten
      {...puntenProps([])}
      onSave={(next) => saved.push(next)}
      statedPrograms={["Flying Blue"]}
    />,
  );
  const card = container!.querySelector<HTMLElement>("[data-testid=punt-stated]")!;
  type(card.querySelector<HTMLInputElement>("input")!, "12500");
  click(card.querySelector<HTMLButtonElement>("button")!);
  expect(saved).toHaveLength(1);
  expect(saved[0]).toHaveLength(1);
  expect(saved[0][0]).toMatchObject({ program: "Flying Blue", points: 12500, updatedAt: ASOF });
});

test("saving an empty stated row shows the error and does not save", () => {
  const saved: RewardsBalance[][] = [];
  mount(
    <Punten
      {...puntenProps([])}
      onSave={(next) => saved.push(next)}
      statedPrograms={["Flying Blue"]}
    />,
  );
  const card = container!.querySelector<HTMLElement>("[data-testid=punt-stated]")!;
  const btn = card.querySelector<HTMLButtonElement>("button")!;
  expect(btn.getAttribute("aria-label")).toContain("Flying Blue");
  click(btn);
  expect(saved).toHaveLength(0);
  expect(card.querySelector("[data-testid=punt-error]")!.textContent).toBeTruthy();
});
