/* Het optiescherm: welke kaarten heb je, en welke winkels mogen gelezen worden.
 *
 * ── DE TOESTEMMINGSDANS, en waarom de volgorde er echt toe doet ───────────
 *
 * `chrome.permissions.request` mag ALLEEN tijdens een gebruikersgebaar. Een
 * `await` ervóór — bijvoorbeeld om eerst even de opslag te lezen — beëindigt dat
 * gebaar, en dan mislukt de aanroep met "This function must be called during a
 * user gesture". Dat is een fout die je in ontwikkeling niet ziet als je de
 * opslag toevallig al in het geheugen hebt, en in productie altijd. Daarom staat
 * `request` in de klikafhandelaar op de eerste regel en gebeurt al het andere
 * daarna.
 *
 * DE VOLGORDE BIJ AANZETTEN: eerst toestemming vragen, dan pas het vinkje
 * bewaren. Andersom zou het vinkje aan blijven staan als hij in het dialoogje
 * op "weigeren" klikt, en dan belooft dit scherm iets wat Chrome niet toestaat.
 *
 * DE VOLGORDE BIJ UITZETTEN: eerst het vinkje weg, dan pas de toestemming
 * intrekken. Andersom kan de service worker in het gaatje daartussen nog denken
 * dat de site aanstaat terwijl de toestemming al weg is, en dan mislukt de
 * injectie met een fout in plaats van dat het paneel netjes wegblijft.
 *
 * ── WAAROM DE KAARTENLIJST TOONT WAT WE WETEN ──────────────────────────────
 *
 * Onder elke kaart staat welke cijfers we van dat product hebben. Niet als
 * versiering: bij 77 producten heeft lang niet alles een cashbackcijfer, en een
 * kaart aanvinken die daarna nergens in de ranglijst opduikt, ziet eruit als een
 * kapotte extensie. Nu staat er van tevoren "koersopslag bekend, cashback niet"
 * en klopt het gedrag met wat er beloofd is. */

import {
  getHeldIds,
  setHeldIds,
  getEnabledSiteIds,
  setEnabledSiteIds,
  getPointsBalances,
  setPointsBalances,
  getBronAan,
  setBronAan,
  getBronAanbiedingen,
  getBronLezing,
  wisBron,
} from "./store.js";
import { SITES, type Site } from "./sites.js";
import type { AanbodToestand, Bron } from "./aanbod-kern.js";
import { BRONNEN } from "./bronnen.js";
import { aanbodLijst } from "./panel.js";
import { CHECKOUT_CARDS, CATALOG_GENERATED_AT } from "./generated/catalog.generated.js";
import { POINTS_RATES } from "./generated/points-rates.generated.js";
import { pct, dateNL, euro, eurosToCents, getal } from "./money.js";
import { leesVoorwaarden } from "@lavega/core";
import {
  normaliseerProgramma,
  zoekKoers,
  VEROUDERD_NA_DAGEN,
  type PointsBalance,
} from "./points.js";
import { citaat, aanbodGrensRegel } from "./lines.js";
import type { CheckoutCard } from "@lavega/core";

function el(tag: string, klasse: string, tekst?: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = klasse;
  if (tekst !== undefined) e.textContent = tekst;
  return e;
}
function leeg(node: HTMLElement): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/* ───────────────────────────── de kaarten ────────────────────────────────── */

const lijst = document.getElementById("kaartenlijst") as HTMLDivElement;
const zoek = document.getElementById("zoek") as HTMLInputElement;
const telling = document.getElementById("kaarten-telling") as HTMLParagraphElement;

let aangevinkteKaarten = new Set<string>();

/** Of er bij een cijfer een voorwaarde hoort, en of het een voorwaardelijke NUL
 *  is. Dat laatste apart, want dat is het geval waarin het cijfer op het scherm
 *  precies het tegenovergestelde suggereert van wat er geldt: The Blue Card
 *  staat in de catalogus op € 0 per jaar, met in de voorwaarde "de nul geldt
 *  alleen bij een minimale besteding van € 3.000 per jaar; anders € 35". "Kosten
 *  € 0,00 per jaar" zou daar een uitgesproken nul van maken, en dat is hij niet.
 *
 *  De peildatum is hier de datum van de catalogus zelf. Dit scherm gebruikt
 *  alleen of er een voorwaarde IS, nooit of een einddatum verlopen is — dat
 *  laatste hoort bij een aankoop en niet bij een lijst met producten. */
function voorwaardeNoot(bron: { value: number; conditions: string | null } | null): string {
  if (!bron) return "";
  const vw = leesVoorwaarden(bron.conditions, "kaartkosten", bron.value, CATALOG_GENERATED_AT);
  if (vw.length === 0) return "";
  if (vw.some((v) => v.soort === "voorwaardelijke-nul"))
    return " (deze nul geldt alleen onder voorwaarden)";
  /* Bewust zwak geformuleerd. Bij twintig van de zevenentwintig kaarten met een
   * prijs is de voorwaardentekst een herkomstnotitie ("de datum is het
   * versiestempel …") en geen beperking. "Er staat een voorwaarde bij" is dan
   * nog steeds waar; "deze prijs geldt onder voorwaarden" zou dat niet zijn. Het
   * paneel spelt de voorwaarde uit; dit scherm meldt alleen dat ze er is. */
  return " (er staat een voorwaarde bij)";
}

/** Wat we van deze kaart weten, in gewone taal. Ontbrekende cijfers worden
 *  GENOEMD en niet weggelaten: een kaart waarvan we de cashback niet kennen, is
 *  iets anders dan een kaart met 0% cashback, en het verschil hoort te zien te
 *  zijn vóór hij hem aanvinkt.
 *
 *  De bedragen lopen door money.ts. Hier stond eerst `€ ${c.fee.value}`, en dat
 *  gaf op een Nederlands scherm "kosten € 37.5 per jaar" — met een Engelse punt,
 *  en niet te onderscheiden van € 37,05. */
function watWeWeten(c: CheckoutCard): string {
  const bits: string[] = [];
  bits.push(
    c.fxFeePct
      ? `koersopslag ${pct(c.fxFeePct.value)}${voorwaardeNoot(c.fxFeePct)}`
      : "koersopslag onbekend",
  );
  bits.push(
    c.cashbackPct
      ? `cashback ${pct(c.cashbackPct.value)}${voorwaardeNoot(c.cashbackPct)}`
      : "cashback onbekend",
  );
  /* Door money.ts, net als de bedragen ernaast. Hier stond
   * `${c.pointsPerEuro.value}` en dat gaf op een Nederlands scherm "0.5 punt(en)
   * per euro" — een Engelse punt, en bij vier van de eenenvijftig kaarten met
   * een puntencijfer viel dat op. Dit is precies dezelfde bevinding als
   * "€ 37.5 per jaar" één veld verderop; die is toen gerepareerd en deze bleef
   * staan omdat er per veld werd gekeken in plaats van per regel. */
  if (c.pointsPerEuro) bits.push(`${getal(c.pointsPerEuro.value)} punt(en) per euro`);
  bits.push(
    c.fee
      ? `kosten ${euro(eurosToCents(c.fee.value))} per ${c.fee.period}${voorwaardeNoot(c.fee)}`
      : "kaartkosten onbekend",
  );
  return bits.join(" · ");
}

const GESORTEERD = [...CHECKOUT_CARDS].sort((a, b) => a.product.localeCompare(b.product, "nl"));

function tekenKaarten(): void {
  const term = zoek.value.trim().toLowerCase();
  const zichtbaar = term
    ? GESORTEERD.filter(
        (c) => c.product.toLowerCase().includes(term) || c.issuer.toLowerCase().includes(term),
      )
    : GESORTEERD;

  leeg(lijst);
  for (const c of zichtbaar) {
    const rij = el("div", "vinkrij");
    const vink = document.createElement("input");
    vink.type = "checkbox";
    vink.id = `kaart-${c.id}`;
    vink.checked = aangevinkteKaarten.has(c.id);
    vink.addEventListener("change", () => {
      if (vink.checked) aangevinkteKaarten.add(c.id);
      else aangevinkteKaarten.delete(c.id);
      void setHeldIds([...aangevinkteKaarten]);
      toonTelling();
    });

    const tekst = document.createElement("label");
    tekst.htmlFor = vink.id;
    tekst.appendChild(el("div", "titel", c.product));
    tekst.appendChild(el("div", "noot", c.issuer));
    tekst.appendChild(el("div", "noot", watWeWeten(c)));

    rij.appendChild(vink);
    rij.appendChild(tekst);
    lijst.appendChild(rij);
  }

  if (zichtbaar.length === 0) {
    lijst.appendChild(el("p", "noot", `Geen kaart gevonden voor "${zoek.value.trim()}".`));
  }
}

function toonTelling(): void {
  const n = aangevinkteKaarten.size;
  telling.textContent =
    n === 0
      ? `${CHECKOUT_CARDS.length} producten in de bundel. Je hebt er nog geen aangevinkt — zonder aangevinkte kaart kan LaVega niet zeggen wat je nu het beste kunt doen, alleen wat er te halen valt.`
      : `${CHECKOUT_CARDS.length} producten in de bundel, ${n} aangevinkt.`;
}

zoek.addEventListener("input", tekenKaarten);

/* ────────────────────────────── de punten ────────────────────────────────── */

/* WAAROM DE SALDI HIER WORDEN INGETYPT EN NIET UIT DE KLUIS KOMEN, staat voluit
 * in de kop van store.ts. Kort: een brug naar de LaVega-tab is een nieuw kanaal
 * met een tweede redactiegrens en hij werkt niet met de tab dicht; twee keer
 * invoeren levert saldi op die uit elkaar lopen. Dat tweede is niet te
 * voorkomen, alleen zichtbaar te maken — en dat gebeurt hier, met de datum bij
 * elk saldo en een waarschuwing zodra hij ouder is dan negentig dagen.
 *
 * WAT ER GEBEURT ALS HET VELD LEEG WORDT GEMAAKT: de regel verdwijnt uit de
 * opslag. Niet "op nul zetten": nul punten en geen saldo zijn twee verschillende
 * uitspraken, en de eerste zou aan een kassa een regel opleveren over een
 * programma waar niets ligt. */

const puntenLijst = document.getElementById("puntenlijst") as HTMLDivElement;
const puntenMelding = document.getElementById("punten-melding") as HTMLParagraphElement;
const puntenFormulier = document.getElementById("punten-toevoegen") as HTMLFormElement;
const puntenNaam = document.getElementById("punten-naam") as HTMLInputElement;
const puntenAantal = document.getElementById("punten-aantal") as HTMLInputElement;

let saldi: PointsBalance[] = [];

/** De peildatum van dit scherm. De enige klokaflezing hier, en hij staat bewust
 *  in één functie: een saldo dat hij vandaag bevestigt, draagt de datum van
 *  vandaag, en points.ts rekent daar later mee zonder zelf een klok te kennen. */
function vandaag(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Alleen hele, niet-negatieve getallen. Een punt of komma erin is bijna altijd
 *  een duizendteken ("42.000") en nooit een decimaal: een halve mijl bestaat
 *  niet. We halen ze dus weg in plaats van te weigeren — maar alleen als er
 *  daarna niets anders dan cijfers overblijft. */
function leesAantal(ruw: string): number | null {
  const t = ruw.trim();
  if (t === "") return null;
  const kaal = t.replace(/[.\s ]/g, "");
  if (!/^\d+$/.test(kaal)) return null;
  const n = Number(kaal);
  if (!Number.isSafeInteger(n) || n < 0 || n > 1_000_000_000) return null;
  return n;
}

/** Horen deze twee namen bij hetzelfde programma?
 *
 *  NIET ALLEEN OP DE LETTERLIJKE NAAM VERGELIJKEN, en dat is gemeten. Wie zijn
 *  saldo onder "Amex" opschrijft, kreeg in dit scherm TWEE rijen: "Membership
 *  Rewards" met de koers en een leeg veld, en daaronder "Amex" met de mededeling
 *  "we kennen geen koers voor dit programma" — wat onwaar is, want die koers
 *  staat één rij hoger. Dezelfde aliaslijst die het paneel gebruikt om de koers
 *  te vinden, hoort dus ook hier te bepalen of twee namen hetzelfde programma
 *  zijn. */
function zelfdeProgramma(a: string, b: string): boolean {
  if (normaliseerProgramma(a) === normaliseerProgramma(b)) return true;
  const ka = zoekKoers(a, POINTS_RATES);
  const kb = zoekKoers(b, POINTS_RATES);
  return ka !== null && kb !== null && ka.program === kb.program;
}

function saldoVan(programma: string): PointsBalance | undefined {
  return saldi.find((b) => zelfdeProgramma(b.program, programma));
}

async function zetSaldo(programma: string, punten: number | null): Promise<void> {
  /* Alles wat bij hetzelfde programma hoort eruit, ook als hij het onder een
   * andere naam had staan. Anders levert een invoer op de rij "Membership
   * Rewards" een tweede saldo naast het bestaande "Amex" op, en dan telt het
   * paneel twee keer punten die hij één keer heeft. */
  saldi = saldi.filter((b) => !zelfdeProgramma(b.program, programma));
  if (punten !== null) saldi.push({ program: programma, points: punten, updatedAt: vandaag() });
  await setPointsBalances(saldi);
  tekenPunten();
}

/** Wat we over de koers van dit programma weten, in één regel onder het veld.
 *  Vier soorten, vier zinnen — zie de kop van points.ts voor waarom "geen koers"
 *  niet één ding is. */
function koersNoot(programma: string): string {
  const rate = POINTS_RATES.find((r) => r.program === programma);
  if (!rate)
    return "We kennen geen koers voor dit programma. LaVega toont dan alleen dát je punten hebt.";
  switch (rate.soort) {
    case "koers":
      return `Koers bekend: ${citaat(rate.quote)} Geldt voor ${rate.scope}, gelezen ${dateNL(rate.gelezenOp)}.`;
    /* "De uitgever" en niet de programmanaam: "ING Punten zegt zelf" laat een
     * programma spreken, en dat doet het niet. */
    case "uitgesproken-nul":
      return `De uitgever zegt zelf: ${citaat(rate.quote)} Aan een kassa dekken ze dus niets; LaVega zet er geen percentage bij.`;
    case "geen-vaste-waarde":
      return `De uitgever zegt zelf: ${citaat(rate.quote)} Er is dus geen koers om mee te rekenen — en dat is iets anders dan nul.`;
    case "niet-gepubliceerd":
      return "Wij hebben voor dit programma geen koers kunnen lezen. Dat is een gat in onze meting, geen uitspraak van de uitgever.";
  }
}

function dagenSinds(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const toen = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const nuM = /^(\d{4})-(\d{2})-(\d{2})$/.exec(vandaag())!;
  const nu = Date.UTC(Number(nuM[1]), Number(nuM[2]) - 1, Number(nuM[3]));
  return Math.round((nu - toen) / 86_400_000);
}

function tekenPunten(): void {
  leeg(puntenLijst);

  /* Eerst de programma's waarvan we iets weten, in de volgorde van het
   * gegenereerde bestand. Daarna alles wat hij zelf heeft toegevoegd. */
  const bekend = POINTS_RATES.map((r) => r.program);
  const eigen = saldi
    .map((b) => b.program)
    .filter((naam) => zoekKoers(naam, POINTS_RATES) === null);
  const namen = [...bekend, ...eigen];

  for (const naam of namen) {
    const saldo = saldoVan(naam);
    const rij = el("div", "puntrij");

    const veld = el("div", "veld");
    const invoer = document.createElement("input");
    invoer.type = "text";
    invoer.inputMode = "numeric";
    invoer.id = `punten-${normaliseerProgramma(naam).replace(/ /g, "-")}`;
    invoer.placeholder = "leeg";
    invoer.autocomplete = "off";
    invoer.value = saldo ? getal(saldo.points, 0) : "";
    /* `change` en niet `input`: anders schrijft elke toetsaanslag een nieuwe
     * datum weg, en dan betekent "ingevoerd op" niet meer dat hij het toen heeft
     * bevestigd maar dat hij toen aan het typen was. */
    invoer.addEventListener("change", () => {
      const ruw = invoer.value.trim();
      if (ruw === "") {
        void zetSaldo(naam, null);
        puntenMelding.textContent = `${naam} staat niet meer in de lijst.`;
        puntenMelding.className = "hint";
        return;
      }
      const n = leesAantal(ruw);
      if (n === null) {
        puntenMelding.textContent = `"${ruw}" is geen aantal punten. Alleen hele getallen; een duizendpunt mag ("42.000").`;
        puntenMelding.className = "hint fout";
        return;
      }
      puntenMelding.textContent = `${naam}: ${getal(n, 0)} punten, met de datum van vandaag erbij.`;
      puntenMelding.className = "hint";
      void zetSaldo(naam, n);
    });
    veld.appendChild(invoer);

    const tekst = el("div", "tekst");
    const label = document.createElement("label");
    label.htmlFor = invoer.id;
    label.className = "titel";
    label.textContent = naam;
    tekst.appendChild(label);
    tekst.appendChild(el("div", "noot", koersNoot(naam)));
    if (saldo) {
      const dagen = saldo.updatedAt === "" ? null : dagenSinds(saldo.updatedAt);
      const wanneer =
        saldo.updatedAt === ""
          ? "Bij dit saldo staat geen datum, dus we weten niet hoe oud het is."
          : `Ingevoerd op ${dateNL(saldo.updatedAt)}.`;
      const oud =
        dagen !== null && dagen > VEROUDERD_NA_DAGEN
          ? ` Dat is ${dagen} dagen geleden — LaVega zegt er aan de kassa bij dat dit saldo oud is.`
          : "";
      tekst.appendChild(el("div", "noot", wanneer + oud));
    }

    rij.appendChild(veld);
    rij.appendChild(tekst);

    /* Alleen bij zelf toegevoegde programma's een knop, want de vier bekende
     * rijen verdwijnen niet: die horen in de lijst te blijven staan zodat hij
     * ziet dat de extensie ze kent. Leegmaken van het veld is daar het
     * weghalen. */
    if (saldo && zoekKoers(naam, POINTS_RATES) === null) {
      const weg = document.createElement("button");
      weg.type = "button";
      weg.className = "weg";
      weg.textContent = "Weghalen";
      weg.addEventListener("click", () => {
        void zetSaldo(naam, null);
        puntenMelding.textContent = `${naam} is weggehaald.`;
        puntenMelding.className = "hint";
      });
      rij.appendChild(weg);
    }

    puntenLijst.appendChild(rij);
  }
}

puntenFormulier.addEventListener("submit", (e) => {
  e.preventDefault();
  const naam = puntenNaam.value.trim();
  const n = leesAantal(puntenAantal.value);
  if (naam === "") {
    puntenMelding.textContent =
      "Vul een naam in, anders weet LaVega niet waar dit saldo bij hoort.";
    puntenMelding.className = "hint fout";
    return;
  }
  if (n === null) {
    puntenMelding.textContent = "Vul een aantal punten in — alleen hele getallen.";
    puntenMelding.className = "hint fout";
    return;
  }
  puntenNaam.value = "";
  puntenAantal.value = "";
  puntenMelding.textContent = `${naam}: ${getal(n, 0)} punten toegevoegd, met de datum van vandaag.`;
  puntenMelding.className = "hint";
  void zetSaldo(naam, n);
});

/* ───────────────────────────── de winkels ────────────────────────────────── */

const sitesLijst = document.getElementById("siteslijst") as HTMLDivElement;
const sitesMelding = document.getElementById("sites-melding") as HTMLParagraphElement;
const siteVinken = new Map<string, HTMLInputElement>();
const siteBezig = new Set<string>();

function meld(tekst: string, fout = false): void {
  sitesMelding.textContent = tekst;
  sitesMelding.className = fout ? "hint fout" : "hint";
}

async function zetSite(site: Site, aan: boolean, vink: HTMLInputElement): Promise<void> {
  const ids = new Set(await getEnabledSiteIds());
  if (aan) {
    ids.add(site.id);
    await setEnabledSiteIds([...ids]);
    meld(`${site.label} staat aan. Herlaad een openstaande winkelpagina om het paneel te zien.`);
  } else {
    ids.delete(site.id);
    await setEnabledSiteIds([...ids]);
    await chrome.permissions.remove({ origins: [site.match] });
    meld(`${site.label} staat uit. De leestoestemming is ingetrokken.`);
  }
  vink.checked = aan;
}

function tekenSites(aangevinkt: Set<string>, toegestaan: Set<string>): void {
  leeg(sitesLijst);
  siteVinken.clear();
  for (const site of SITES) {
    const rij = el("div", "vinkrij");
    const vink = document.createElement("input");
    vink.type = "checkbox";
    vink.id = `site-${site.id}`;
    vink.checked = aangevinkt.has(site.id) && toegestaan.has(site.id);
    vink.disabled = siteBezig.has(site.id);
    siteVinken.set(site.id, vink);

    vink.addEventListener("change", () => {
      if (siteBezig.has(site.id)) return;
      const wil = vink.checked;
      siteBezig.add(site.id);
      vink.disabled = true;
      const klaar = () => {
        siteBezig.delete(site.id);
        vink.disabled = false;
      };
      if (!wil) {
        void zetSite(site, false, vink)
          .catch(() => {
            vink.checked = true;
          })
          .finally(klaar);
        return;
      }
      chrome.permissions
        .request({ origins: [site.match] })
        .then((gegeven) => {
          if (!gegeven) {
            vink.checked = false;
            meld(
              `Zonder toestemming voor ${site.match} kan het paneel daar niet verschijnen. Het handmatige veld in het werkbalkvenster werkt wel gewoon.`,
              true,
            );
            return;
          }
          return zetSite(site, true, vink);
        })
        .catch(() => {
          vink.checked = false;
          meld("Chrome heeft het toestemmingsverzoek afgebroken. Probeer het opnieuw.", true);
        })
        .finally(klaar);
    });

    const tekst = document.createElement("label");
    tekst.htmlFor = vink.id;
    tekst.appendChild(el("div", "titel", site.label));
    tekst.appendChild(el("div", "noot", `${site.match} — ${site.scope}`));
    tekst.appendChild(el("div", "noot", site.evidence));

    rij.appendChild(vink);
    rij.appendChild(tekst);
    sitesLijst.appendChild(rij);
  }
}

/* ─────────────────── de aanbiedingenbronnen, één blok per bron ────────────── */

/* ── WAAROM DIT APARTE VRAGEN ZIJN EN GEEN VINKJES IN DE EERSTE LIJST ───────
 *
 * De lijst hierboven gaat over winkels: "mag LaVega de prijs op deze pagina
 * lezen". Dit gaat over zijn ACCOUNT bij een bank. Dat is een ander soort ja, en
 * het hoort ook een ander soort vraag te zijn — met een eigen kop, een eigen
 * uitleg van wat er wel en niet gelezen wordt, en een eigen schakelaar die niets
 * aanzet wat hij ergens anders heeft aangevinkt.
 *
 * EN HET ZIJN ER TWEE, MET TWEE ANTWOORDEN. Amex en de ING Winkel staan hier
 * allebei, en de een zet de ander niet aan. Dat is niet alleen een belofte in de
 * tekst: elke bron heeft zijn eigen opslagsleutels (`bron.sleutels`) en zijn
 * eigen hostrecht, dus het uitzetten van de ene kan de gegevens van de andere
 * niet meenemen, ook niet per ongeluk.
 *
 * Wat de schakelaar bij UITZETTEN doet, is de helft van het ontwerp. De volgorde:
 *
 *   1. de schakelaar in de opslag uit. Vanaf dat moment zwijgt het paneel over
 *      deze bron en weigert de service worker een nieuwe lezing, ook al staat de
 *      host-toestemming er nog. Dat is de "onmiddellijke" in "onmiddellijk
 *      effect";
 *   2. het opgeslagene weg — `wisBron` haalt de sleutels ECHT weg en zet ze niet
 *      op leeg;
 *   3. pas dan de host-toestemming intrekken.
 *
 * Die volgorde is niet willekeurig. Andersom zou de toestemming al weg zijn
 * terwijl de schakelaar nog aanstaat, en dan mislukt een lezing met een fout in
 * plaats van dat er netjes niets gebeurt — precies de omgekeerde volgorde van
 * het AANZETTEN, waar de toestemming juist eerst moet komen omdat het vinkje
 * anders iets belooft wat Chrome niet toestaat. */

const bronnenVlak = document.getElementById("bronnen") as HTMLDivElement;

/** De vier vlakken die één bron in dit scherm heeft. Bewaard per bron-id, zodat
 *  het hertekenen na een schakelaarwissel alleen dat ene blok raakt. */
type BronVlakken = {
  melding: HTMLParagraphElement;
  status: HTMLParagraphElement;
  lijst: HTMLDivElement;
  vink: HTMLInputElement;
};
const vlakken = new Map<string, BronVlakken>();
const bronBezig = new Set<string>();

function lijstje(items: readonly string[]): HTMLUListElement {
  const ul = document.createElement("ul");
  ul.className = "grens";
  for (const t of items) {
    const li = document.createElement("li");
    li.textContent = t;
    ul.appendChild(li);
  }
  return ul;
}

function meldBron(bron: Bron, tekst: string, fout = false): void {
  const v = vlakken.get(bron.id);
  if (!v) return;
  v.melding.textContent = tekst;
  v.melding.className = fout ? "hint fout" : "hint";
}

async function tekenBronLijst(bron: Bron): Promise<void> {
  const v = vlakken.get(bron.id);
  if (!v) return;

  const toestand: AanbodToestand = {
    aan: await getBronAan(bron),
    lezing: await getBronLezing(bron),
    aanbiedingen: await getBronAanbiedingen(bron),
  };
  leeg(v.lijst);

  if (!toestand.aan) {
    /* Uit is uit. Er staat hier geen laatst bekende lijst meer, want die is bij
     * het uitzetten weggegooid — en als er niets is weggegooid omdat hij nooit
     * aan heeft gestaan, is "er is nog niets gelezen" ook waar. */
    v.status.textContent =
      "De schakelaar staat uit. Er is niets gelezen en er staat niets opgeslagen.";
    v.status.className = "hint";
    return;
  }

  const blok = aanbodLijst(toestand, vandaag(), bron);
  const wat = bron.prijsSoort === "punten" ? "artikel(en)" : "aanbieding(en)";
  v.status.textContent =
    blok.regels.length === 0
      ? blok.toestand
      : `${blok.regels.length} ${wat} opgeslagen. Bij elke staat de dag waarop LaVega hem las; ` +
        `wat er daarna bij ${bron.merk} veranderd is, zien we niet.`;
  v.status.className = "hint";

  for (const r of blok.regels) {
    const rij = el("div", "rij");
    rij.appendChild(el("div", "titel", r.titel));
    rij.appendChild(el("div", "noot", r.regel));
    if (r.bron) rij.appendChild(el("div", "noot", r.bron));
    v.lijst.appendChild(rij);
  }
}

async function zetBronUit(bron: Bron): Promise<void> {
  const v = vlakken.get(bron.id);
  await setBronAan(bron, false);
  await wisBron(bron);
  await chrome.permissions.remove({ origins: [bron.match] });
  if (v) v.vink.checked = false;
  meldBron(
    bron,
    "Uit. De leestoestemming is ingetrokken en wat er gelezen was, is weggehaald. " +
      "Je andere schakelaars zijn niet aangeraakt.",
  );
  await tekenBronLijst(bron);
}

function tekenBronBlok(bron: Bron, aan: boolean, toegestaan: boolean): void {
  const kop = document.createElement("h3");
  kop.textContent = bron.label;
  bronnenVlak.appendChild(kop);

  bronnenVlak.appendChild(el("p", "hint", "Wat er van die pagina meekomt:"));
  bronnenVlak.appendChild(lijstje(bron.watWel));
  bronnenVlak.appendChild(el("p", "hint", "En wat niet:"));
  bronnenVlak.appendChild(lijstje(bron.watNiet));

  const schakelaar = el("div", "");
  const rij = el("div", "vinkrij");
  const vink = document.createElement("input");
  vink.type = "checkbox";
  vink.id = `bron-aan-${bron.id}`;
  /* Aan is aan ALS beide waar zijn — zijn schakelaar én Chrome's toestemming.
   * Dezelfde regel als bij de winkels, en om dezelfde reden: een vinkje dat
   * aanstaat terwijl er niets gebeurt, laat hem zoeken naar een fout die er niet
   * is. */
  vink.checked = aan && toegestaan;
  vink.disabled = bronBezig.has(bron.id);

  vink.addEventListener("change", () => {
    if (bronBezig.has(bron.id)) return;
    const wil = vink.checked;
    bronBezig.add(bron.id);
    vink.disabled = true;
    const klaar = () => {
      bronBezig.delete(bron.id);
      vink.disabled = false;
    };
    if (!wil) {
      void zetBronUit(bron)
        .catch(() => {
          vink.checked = true;
        })
        .finally(klaar);
      return;
    }
    chrome.permissions
      .request({ origins: [bron.match] })
      .then(async (gegeven) => {
        if (!gegeven) {
          vink.checked = false;
          meldBron(
            bron,
            `Zonder toestemming voor ${bron.match} kan LaVega hier niets lezen. Er verandert verder niets.`,
            true,
          );
          return;
        }
        await setBronAan(bron, true);
        meldBron(
          bron,
          `Aan. Open ${bron.paginaNaam} bij ${bron.merk}; LaVega leest hem dan en zet onderin een ` +
            `regel neer met wat er gelezen is.`,
        );
        await tekenBronLijst(bron);
      })
      .catch(() => {
        vink.checked = false;
        meldBron(
          bron,
          "Chrome heeft het toestemmingsverzoek afgebroken. Probeer het opnieuw.",
          true,
        );
      })
      .finally(klaar);
  });

  const tekst = document.createElement("label");
  tekst.htmlFor = vink.id;
  tekst.appendChild(el("div", "titel", bron.label));
  tekst.appendChild(
    el(
      "div",
      "noot",
      `${bron.match} — alleen dit ene adres. Je rekeningoverzicht, je transacties en je saldo staan ` +
        `op andere paden en vallen erbuiten.`,
    ),
  );

  rij.appendChild(vink);
  rij.appendChild(tekst);
  schakelaar.appendChild(rij);
  bronnenVlak.appendChild(schakelaar);

  /* De ene grensregel die blijft staan: dit is het moment waarop hij
   * toestemming geeft, en de schakelaar mag niet onbeschreven staan. Zie
   * `aanbodGrensRegel` in lines.ts. */
  bronnenVlak.appendChild(el("p", "hint", aanbodGrensRegel(bron)));

  const melding = el("p", "hint") as HTMLParagraphElement;
  bronnenVlak.appendChild(melding);

  const wat = document.createElement("h4");
  wat.textContent = "Wat er is gelezen";
  bronnenVlak.appendChild(wat);
  const status = el("p", "hint") as HTMLParagraphElement;
  bronnenVlak.appendChild(status);
  const lijst = el("div", "") as HTMLDivElement;
  bronnenVlak.appendChild(lijst);

  vlakken.set(bron.id, { melding, status, lijst, vink });
}

/* ────────────────────────────── opstarten ────────────────────────────────── */

async function start(): Promise<void> {
  aangevinkteKaarten = new Set(await getHeldIds());
  tekenKaarten();
  toonTelling();

  saldi = await getPointsBalances();
  tekenPunten();

  leeg(bronnenVlak);
  vlakken.clear();
  for (const bron of BRONNEN) {
    tekenBronBlok(
      bron,
      await getBronAan(bron),
      await chrome.permissions.contains({ origins: [bron.match] }),
    );
    await tekenBronLijst(bron);
  }

  const aangevinkteSites = new Set<string>(await getEnabledSiteIds());
  const toegestaan = new Set<string>();
  for (const site of SITES) {
    if (await chrome.permissions.contains({ origins: [site.match] })) toegestaan.add(site.id);
  }
  tekenSites(aangevinkteSites, toegestaan);
}

let verversRij: Promise<void> = Promise.resolve();

function planVervers(taak: () => Promise<void>): void {
  verversRij = verversRij.then(taak, taak);
}

async function verversSites(): Promise<void> {
  const aangevinkt = new Set<string>(await getEnabledSiteIds());
  for (const site of SITES) {
    const vink = siteVinken.get(site.id);
    if (!vink || siteBezig.has(site.id)) continue;
    const toegestaan = await chrome.permissions.contains({ origins: [site.match] });
    if (siteBezig.has(site.id)) continue;
    vink.checked = aangevinkt.has(site.id) && toegestaan;
  }
}

async function verversBronnen(): Promise<void> {
  for (const bron of BRONNEN) {
    const v = vlakken.get(bron.id);
    if (!v || bronBezig.has(bron.id)) continue;
    const aan = await getBronAan(bron);
    const toegestaan = await chrome.permissions.contains({ origins: [bron.match] });
    if (bronBezig.has(bron.id)) continue;
    v.vink.checked = aan && toegestaan;
    await tekenBronLijst(bron);
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if ("enabledSiteIds" in changes) planVervers(verversSites);
  const raaktBron = BRONNEN.some(
    (b) =>
      b.sleutels.aan in changes || b.sleutels.aanbod in changes || b.sleutels.lezing in changes,
  );
  if (raaktBron) planVervers(verversBronnen);
});

const verversAlles = () => {
  planVervers(async () => {
    await verversSites();
    await verversBronnen();
  });
};
chrome.permissions.onRemoved.addListener(verversAlles);
chrome.permissions.onAdded.addListener(verversAlles);

void start();
