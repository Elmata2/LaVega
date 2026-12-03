import type { Account, Tx } from "./model.js";
import type { LearnedFact, FactSource } from "./facts.js";
import { factNumber, factEntry } from "./facts.js";
import { AGENTS } from "./agentFacts.js";
import { analyzeInterest, type RateBenchmark, type InterestSuggestion } from "./interest.js";
import { accountType } from "./balance.js";
import type { CatalogValue } from "./catalog.js";
import { isCovered } from "./catalog.js";
import { issuerToBank, type CatalogueEntryLike } from "./catalogRates.js";
import { splitProductName, bankNameMatches } from "./bankNl.js";
import {
  closedToNewCustomers,
  productFeesById,
  type AccountFeeEntryLike,
  type FeePeriod,
} from "./accountCosts.js";
import { ratePlanOf } from "./plan/cardAdvice.js";
import {
  MIN_HORIZON_MONTHS,
  describeNetBenefit,
  holdingCostOfProduct,
  marginalHoldingCost,
  netBenefit,
  type HoldingCost,
  type HoldingCostUnknownReason,
  type NetBenefit,
  type NetBenefitDescription,
} from "./netBenefit.js";

/** Travel's slot in the agent namespace (see `agentFacts.ts` for what it may
 *  learn: fxFeePct / convertFeePct / cashbackPct / pointsPerEuro / topUpFree,
 *  keyed by product name). */
export const TRAVEL_AGENT = AGENTS.travel;

/** `topUpFree` replaced the Netherlands-only `transferFreeViaIdeal` (see
 *  `agentFacts.ts`), but this is a local-first vault: a fact written under the
 *  old key before the rename has no server to migrate it, so it has to keep
 *  reading. Only these two call sites care — `factNumber` itself stays generic
 *  for every other key. */
function topUpFreeFlag(facts: readonly LearnedFact[], subject: string): number | null {
  return (
    factNumber(facts, TRAVEL_AGENT, subject, "topUpFree") ??
    factNumber(facts, TRAVEL_AGENT, subject, "transferFreeViaIdeal")
  );
}

/** The reference spend the advice is priced against. A percentage is hard to
 *  act on; "€14 op €1.000" is not. */
export const TRAVEL_REFERENCE_SPEND = 1000;

/** What a card costs in euros on the reference spend — negative when it pays
 *  you (cashback above the surcharge). Null when the terms are unknown. */
export function costOnReferenceSpend(netCostPct: number | null): number | null {
  return netCostPct === null ? null : Math.round(netCostPct * TRAVEL_REFERENCE_SPEND) / 100;
}

/** HOELANG DE REIS DUURT ALS NIEMAND HET ZEGT: één maand, en dat is niet
 *  toevallig `MIN_HORIZON_MONTHS`.
 *
 *  Zonder een periode is een kaartprijs niet af te trekken van een reisvoordeel:
 *  € 14 winst op € 1.000 is eenmalig, € 2,55 per maand loopt door, en 14 − 2,55
 *  betekent pas iets als erbij staat over hoeveel maanden. Wie een kaart opent
 *  voor één reis betaalt minstens één hele maandnota — of één heel jaar, bij een
 *  jaarkaart. Wie langer weggaat geeft `tripMonths` mee en dan schuift de
 *  rekening mee. */
export const TRAVEL_TRIP_MONTHS = MIN_HORIZON_MONTHS;

/** Dezelfde euro's als `costOnReferenceSpend`, maar in CENTEN — de eenheid waarin
 *  een percentage en een maandprijs bij elkaar kunnen komen.
 *
 *  Dit is de enige noemer waarop de twee kanten van de rekening naast elkaar
 *  kunnen staan: een opslag is een percentage van een bedrag, een kaartprijs is
 *  een bedrag per periode. Zolang de besteding vastligt op € 1.000 en de periode
 *  op `tripMonths`, zijn beide gewoon euro's voor DEZE reis en mag je ze optellen.
 *  In centen omdat een halve cent verschil anders een willekeurige rangschikking
 *  oplevert. */
function surchargeCents(netCostPct: number): number {
  return Math.round((netCostPct / 100) * TRAVEL_REFERENCE_SPEND * 100);
}

/** Destination → the currency you will actually be charged in. Only the
 *  countries worth naming; an unknown country yields null and the plan says so
 *  rather than guessing a currency. Euro countries return EUR, which is what
 *  makes "no conversion needed" a real answer. */
const COUNTRY_CURRENCY: Record<string, string> = {
  US: "USD",
  GB: "GBP",
  CH: "CHF",
  JP: "JPY",
  SE: "SEK",
  NO: "NOK",
  DK: "DKK",
  PL: "PLN",
  CZ: "CZK",
  HU: "HUF",
  TR: "TRY",
  CA: "CAD",
  AU: "AUD",
  NZ: "NZD",
  TH: "THB",
  ID: "IDR",
  SG: "SGD",
  AE: "AED",
  MA: "MAD",
  ZA: "ZAR",
  BR: "BRL",
  MX: "MXN",
  IN: "INR",
  CN: "CNY",
  KR: "KRW",
  NL: "EUR",
  BE: "EUR",
  DE: "EUR",
  FR: "EUR",
  ES: "EUR",
  IT: "EUR",
  PT: "EUR",
  AT: "EUR",
  IE: "EUR",
  FI: "EUR",
  GR: "EUR",
  LU: "EUR",
  HR: "EUR",
  SK: "EUR",
  SI: "EUR",
};

/** Euro-using countries and territories the table above does not list. */
const EXTRA_EURO_COUNTRIES = [
  "EE",
  "LV",
  "LT",
  "MT",
  "CY",
  "BG",
  "AD",
  "MC",
  "SM",
  "VA",
  "ME",
  "XK",
  "GP",
  "MQ",
  "RE",
  "GF",
  "YT",
  "PM",
  "BL",
  "MF",
  "AX",
];
const EURO_COUNTRIES: ReadonlySet<string> = new Set([
  ...Object.entries(COUNTRY_CURRENCY)
    .filter(([, currency]) => currency === "EUR")
    .map(([code]) => code),
  ...EXTRA_EURO_COUNTRIES,
]);

/** True only for a country known to use the euro; any other code is not a euro
 *  home. The inverse of `countryCurrency(...) !== null`, which cannot tell an
 *  unmapped euro country from an unmapped foreign one. */
export function usesEuro(countryCode: string): boolean {
  return EURO_COUNTRIES.has(
    String(countryCode ?? "")
      .trim()
      .toUpperCase(),
  );
}

export function countryCurrency(code: string): string | null {
  return (
    COUNTRY_CURRENCY[
      String(code ?? "")
        .trim()
        .toUpperCase()
    ] ?? null
  );
}

/** Why a spend option's cost is what it is, as facts a copy module renders into
 *  a sentence — this used to be a Dutch sentence built in `rankSpendOptions`,
 *  which put prose (and a language) in the domain layer. Every field here is
 *  already carried by `SpendOption` itself; this is that same data, shaped for
 *  the one sentence that reads it. */
export type SpendWhy =
  | { kind: "known"; fxFeePct: number; cashbackPct: number | null; pointsPerEuro: number | null }
  | { kind: "unknown" };

/** One PRODUCT ranked for spending abroad — a provider, not an account: terms
 *  belong to the card product, so two accounts at one bank are one row (and one
 *  correction). `netCostPct` is what the trip actually costs you per euro spent:
 *  the conversion surcharge minus what you get back. Lower is better; negative
 *  means the card pays you to use it. */
export type SpendOption = {
  /** Identity `productOf` built ("{bank} betaalpas"/"{bank} creditcard") — the
   *  key `factNumber` and the grouping above match on, so it stays Dutch even
   *  on an English screen. `bank`/`productKind` below are the same fact, split
   *  so a view can build a translated label without parsing this string. */
  provider: string;
  /** The bank alone — a proper noun, never translated. */
  bank: string;
  productKind: "betaalpas" | "creditcard";
  accounts: Account[];
  fxFeePct: number | null;
  cashbackPct: number | null;
  /** Reward points per euro spent. Shown, never priced — see rankSpendOptions. */
  pointsPerEuro: number | null;
  netCostPct: number | null; // null when the fee is unknown — never assumed free
  known: boolean;
  why: SpendWhy;
  /** Where the fee figure came from and when, so the owner can judge it. */
  feeSource: FactSource | null;
  feeUpdatedAt: string | null;
  /** The provider's own caveat (weekend surcharge, monthly free limit, …). */
  note: TravelCaveat | null;
};

/** DE "eur"-VARIANT deelt ÉÉN copy-string met `PayHeadline`'s "eur" en
 *  `JourneyHeadline`'s "eur" — zie de opmerking bij `JourneyHeadline`.
 *  "move-funds" met `free: false` is het bestaande "geen methode bekend" pad;
 *  met `free: true` is het de gratis-overboeking-zin. Welke rail dat is (iDEAL,
 *  SEPA instant, …) beslist de UI aan de hand van het thuisland — core kent dat
 *  land niet en hoort het ook niet te kennen. */
/** Waar het geld het best staat, als feit. Was één Nederlandse zin die core
 *  opbouwde en het reisblok letterlijk afdrukte; `best` is null als er geen
 *  betere rente bekend is, en dat is iets anders dan nul. */
export type StoreNote =
  | { kind: "leaving-interest"; account: string; best: { bank: string; ratePct: number } | null }
  | { kind: "already-best" };

/** Waarom een tarief niet zomaar geldt.
 *
 *  Drie varianten omdat dit veld twee verschillende dingen droeg en dat niet
 *  liet zien: `capped`/`limited` zijn ONZE zin (stonden als Nederlandse string
 *  in core en haalden zo het Engelse scherm), `quoted` is de tekst van de
 *  aanbieder zelf uit de catalogus. Alleen de eerste twee worden vertaald; een
 *  citaat vertalen zou het geen citaat meer maken. `cap` draagt om dezelfde
 *  reden de grens zoals de catalogus hem spelt. */
export type TravelCaveat =
  | { kind: "capped"; cap: string }
  | { kind: "limited" }
  /** The rate holds without a yearly limit only on a plan whose price is not in
   *  this figure. No plan model here: the note only says so. `plan` is a name. */
  | { kind: "needs-plan"; plan: string }
  | { kind: "quoted"; text: string };

export type ConvertStepNote =
  | { kind: "eur" }
  | { kind: "no-terms" }
  | { kind: "pay-directly"; provider: string }
  | { kind: "move-funds"; fromProvider: string; toProvider: string; free: boolean };

export type ConvertStep = {
  fromProvider: string | null;
  toProvider: string | null;
  free: boolean; // which rail that is (iDEAL, SEPA instant, …) is the UI's call
  note: ConvertStepNote;
};

export type TravelPlan = {
  destination: string;
  currency: string | null;
  /** Where the money is best kept — reuses the interest analysis. */
  store: {
    suggestion: InterestSuggestion | null;
    best: RateBenchmark | null;
    note: StoreNote;
  };
  convert: ConvertStep;
  /** Every way of paying abroad, priced end to end and cheapest first. This is
   *  the comparison; `convert` and `spend` are the legs it is built from. */
  journeys: Journey[];
  /** The one sentence to lead with, in euros. The backlog's actual requirement
   *  was one recommendation instead of three sections to reconcile. */
  headline: PayHeadline;
  spend: SpendOption[];
  /** The points-vs-cash trade-off, when the cheapest card earns none and a
   *  dearer one does. Stated as a choice, not resolved — only the owner knows
   *  what his points are worth to him. */
  spendNote: string | null;
  /** Over hoeveel maanden de kaartkosten in dit plan zijn gerekend. Hoort in het
   *  plan omdat het scherm de periode moet kunnen noemen: zonder die periode is
   *  een nettobedrag niet na te rekenen. */
  tripMonths: number;
  /** Providers we have no terms for yet — what an agent refresh should look up. */
  unknownProviders: string[];
  /** Payment accounts we can't attribute to a bank, so they can't be ranked or
   *  looked up. Reported so the owner can fix them, never silently dropped. */
  unidentifiedCount: number;
  /** HIS cards, priced for taking out physical cash — a separate and usually
   *  much worse row in every tariff document we read (review item 6). */
  withdraw: WithdrawOption[];
  /** The small-withdrawal example the `withdraw` rows are priced on. */
  smallWithdrawal: { euros: number; local: number | null };
  /** The one sentence about cash, in euros on one € 200 withdrawal. */
  withdrawHeadline: WithdrawalHeadline;
  /** Cards from the CATALOGUE, cheapest surcharge first, each marked `held`.
   *  Answers "what could I switch to" — never "what can I pay with today".
   *  Empty when no catalogue was passed in; nothing is invented. */
  offers: CardOffer[];
  /** THE recommendation: the cheapest way to pay that we can prove, whether or
   *  not he holds it, with what it saves over the best he can already do. Null
   *  when neither side can be priced. */
  pay: PayAdvice | null;
  /** The same for cash: the cheapest PROVEN withdrawal, his own best beside it,
   *  and the cards whose withdrawal price no source states. */
  withdrawAdvice: WithdrawAdvice | null;
};

/** THE ANSWER TO "WHAT SHOULD I PAY WITH", and it is allowed to be a card he
 *  does not own yet.
 *
 *  App review 3, item 2, in his words: "I don't want 'pay today you're paying
 *  with what you have'. Say pay with Revolut, which would save you € 14 on a
 *  thousand compared to ING." So the recommendation is the cheapest thing the
 *  catalogue can PROVE — and because a card he does not carry cannot be tapped
 *  tomorrow morning, `held` and `ownProduct` both travel with it so the screen
 *  can show the difference instead of quietly advising an impossible payment. */
export type PayAdvice = {
  /** The product to pay with — a card of his, or one from the catalogue. */
  product: string;
  /** False means he has to open it first. The UI MUST mark this visibly. */
  held: boolean;
  costOnReference: number | null;
  /** The cheapest thing he can already do, and what that costs. Stays on screen
   *  because he still has to be able to pay for lunch today. */
  ownProduct: string | null;
  ownCostOnReference: number | null;
  /** BRUTO: euro's die de OPSLAG scheelt op de referentiebesteding. Wat de kaart
   *  zelf per maand kost zit hier NIET in — dat is `netSavingOnReference`, en het
   *  verschil is het hele punt van `benefit`. Null wanneer er niets eerlijks te
   *  claimen is: zijn eigen cijfer onbekend, of geen echt voordeel. */
  savingOnReference: number | null;
  /** NETTO: hetzelfde voordeel met de kaartkosten eraf, in euro's, en ALLEEN als
   *  die kosten bekend zijn. Null zodra ze dat niet zijn — dan is er geen netto en
   *  mag het woord ook niet vallen. */
  netSavingOnReference: number | null;
  /** Wat de aanbevolen kaart kost om aan te HOUDEN, in de drie toestanden die er
   *  echt zijn. Null bij zijn eigen kaart: die kosten betaalt hij al, dus voor
   *  deze keuze zijn ze nul (zie `marginalHoldingCost`). */
  holdingCost: HoldingCost | null;
  /** Het voordeel met de kosten erin verrekend, zodat het scherm een brutobedrag
   *  niet als netto kan presenteren. Null bij zijn eigen kaart — daar valt niets
   *  te winnen en dus ook niets te verrekenen. */
  benefit: NetBenefit | null;
  /** Over hoeveel maanden de kaartkosten zijn gerekend. Hoort erbij: zonder deze
   *  periode is het nettobedrag niet te controleren. */
  tripMonths: number;
  /** The recommendation's own caveat (a cap, a monthly free limit). */
  note: TravelCaveat | null;
  /** Where a catalogue recommendation was read, and when. Null for his own card,
   *  whose date the `spend` list already carries. */
  sourceUrl: string | null;
  asOf: string | null;
};

/** The cheapest way to pay, comparing HIS COMPLETE ROUTES against the market's
 *  cheapest card surcharge.
 *
 *  Two deliberate asymmetries, both leaning the same way — towards what he
 *  already has:
 *
 *  · his side is priced end to end (move it to Revolut, convert, pay), the
 *    market's side only at the card leg, because for a card he does not hold we
 *    have no idea what funding it would cost. So a market card has to be
 *    cheaper than his best FULL route to win, which is the conservative test.
 *  · a tie goes to the card he already carries. "Open this account to save
 *    nothing" is not advice, and a 0% card cannot beat a 0% route.
 *
 *  DE KAARTPRIJS ZIT NU IN DIE VERGELIJKING, en hij zit er maar aan één kant in.
 *  Zijn eigen route loopt over kaarten die hij al heeft: die maandprijs betaalt
 *  hij toch al, dus voor deze keuze is hij nul. Een kaart uit de catalogus moet
 *  hij openen, dus daar komt de prijs er wél bij (`CardOffer.tripCostCents`).
 *  Daarmee valt zijn beslissing eruit zonder dat er een extra regel voor nodig
 *  is: netto = zijn kosten − de kosten van de kaart, dus netto ≤ 0 betekent dat
 *  zijn eigen route wint en de kaart geen aanbeveling wordt. Een kaart van € 5 per
 *  maand die € 3 oplevert komt hier dus nooit uit als tip.
 *
 *  Zijn de kaartkosten ONBEKEND, dan blijft dit de oude vergelijking op de opslag
 *  alleen — en dat is bewust. Onbekend is geen nul, maar de kaart verzwijgen is
 *  ook geen antwoord: hij komt door met zijn BRUTObedrag en `benefit` zegt dat er
 *  geen netto is. `payHeadline` zet dat gat in dezelfde zin als het bedrag. */
export function bestPayAdvice(
  journeys: readonly Journey[],
  offers: readonly CardOffer[],
): PayAdvice | null {
  // `journeys` is already sorted cheapest-first with unknowns last, so the first
  // known one is the best he can do today.
  const own = journeys.find((j) => j.known && j.costOnReference !== null) ?? null;
  const market = offers.find((o) => !o.held) ?? null;
  const marketCost = market ? costOnReferenceSpend(market.netCostPct) : null;
  // De horizon komt van de kaart zelf en niet als parameter: de offers zijn met
  // één `tripMonths` doorgerekend en die twee mogen niet uit elkaar lopen. Een
  // tweede parameter hier zou precies dat toestaan.
  const tripMonths = market?.tripMonths ?? TRAVEL_TRIP_MONTHS;

  // In centen, langs één rekenpad, zodat de winnaar en het nettobedrag hieronder
  // niet op een halve cent van elkaar kunnen verschillen.
  const ownCents = own && own.totalCostPct !== null ? surchargeCents(own.totalCostPct) : null;
  if (own && (market === null || ownCents === null || ownCents <= market.tripCostCents)) {
    return {
      product: own.provider,
      held: true,
      costOnReference: own.costOnReference,
      ownProduct: own.provider,
      ownCostOnReference: own.costOnReference,
      // Nothing to switch to, so nothing to claim. The runner-up comparison for
      // his OWN options is journeyHeadline's job and it already does it.
      savingOnReference: null,
      netSavingOnReference: null,
      holdingCost: null,
      benefit: null,
      tripMonths,
      note: own.note,
      sourceUrl: null,
      asOf: null,
    };
  }
  if (!market) return null;
  // Measured against the best he can ALREADY do, route included — not against
  // the card he happens to tap. Pricing a switch against the dearer of his own
  // options inflates the gain and can crown a card he does not need.
  const gain = offerSwitchGain(own?.totalCostPct ?? null, offers);
  return {
    product: market.product,
    held: false,
    costOnReference: marketCost,
    ownProduct: own?.provider ?? null,
    ownCostOnReference: own?.costOnReference ?? null,
    savingOnReference: gain ? gain.savingCents / 100 : null,
    netSavingOnReference: gain && gain.net.kind === "net" ? gain.net.netCents / 100 : null,
    holdingCost: market.holdingCost,
    benefit: gain?.net ?? null,
    tripMonths,
    note: market.capNote,
    sourceUrl: market.sourceUrl,
    asOf: market.asOf,
  };
}

/** The one sentence the block leads with.
 *
 *  When the winner is one of his, this is `journeyHeadline` unchanged — that
 *  sentence already names the route and what it beats. When the winner is a card
 *  from the catalogue, the sentence says so in the same breath as the euros,
 *  because a recommendation he cannot act on today has to announce that. */
/** THE MAIN HEADLINE, classified rather than composed. The "catalogue-card"
 *  fields carry the SAME euro units `PayAdvice` already uses (not cents) — no
 *  conversion here, so there is nothing to get wrong by mixing units.
 *
 *  DE "eur"-VARIANT deelt ÉÉN copy-string met `JourneyHeadline`'s "eur" en
 *  `ConvertStepNote`'s "eur" — zie de opmerking bij `JourneyHeadline`. */
export type PayHeadline =
  | { kind: "eur" }
  | { kind: "journey"; headline: JourneyHeadline }
  | {
      kind: "catalogue-card";
      product: string;
      /** Euros on € 1.000; null = no route to compare, 0 = free. */
      costOnReference: number | null;
      /** Euros; only shown together with `ownProduct`. */
      savingOnReference: number | null;
      ownProduct: string | null;
      holdingCost: HoldingCostClause;
    };

export function payHeadline(
  advice: PayAdvice | null,
  journeys: readonly Journey[],
  currency: string | null,
): PayHeadline {
  if (currency === "EUR") return { kind: "eur" };
  if (!advice || advice.held)
    return { kind: "journey", headline: journeyHeadline(journeys, currency) };

  return {
    kind: "catalogue-card",
    product: advice.product,
    costOnReference: advice.costOnReference,
    savingOnReference: advice.savingOnReference,
    ownProduct: advice.ownProduct,
    holdingCost: holdingCostClause(advice.product, advice.benefit, advice.holdingCost),
  };
}

/** WAT DE KAART ZELF KOST, in dezelfde zin als wat ze oplevert.
 *
 *  Het bedrag in de zin hierboven is BRUTO: het verschil in opslag op € 1.000.
 *  Zonder deze staart is dat het enige getal dat op het scherm staat, en dan leest
 *  een kaart van € 42,95 per jaar als een winst van € 14 — terwijl je er over een
 *  reis van een maand € 28,95 op achteruit gaat. Vandaar dat de kosten niet in een
 *  voetnoot staan maar in de aanbeveling zelf.
 *
 *  Zijn de kosten onbekend, dan staat er dat er een gat is en dat het geen nul is.
 *  Het woord "netto" komt in die tak niet voor: er is geen netto.
 *
 *  IS ER GEEN VOORDEEL OM TEGEN AF TE ZETTEN, dan blijft de PRIJS staan. Dat
 *  klinkt als een randgeval maar het is de begintoestand van elke nieuwe
 *  gebruiker: zolang hij van geen enkele eigen kaart de opslag heeft ingevuld, is
 *  er geen route om het voordeel tegen te meten en levert `offerSwitchGain` niets
 *  op — en dan viel deze staart helemaal weg. De kop las: "Betaal met N26 Metal
 *  betaalpas: dat kost je niets op € 1.000. Die heb je nog niet." Over een kaart
 *  van € 16,90 per maand. Dat "niets" gaat over de OPSLAG, en zonder de prijs
 *  ernaast is het precies de misleiding die dit bestand moet voorkomen. */
/** WAT DE KAART ZELF KOST, geclassificeerd — elke variant komt 1-op-1 overeen
 *  met een zin die hier vroeger rechtstreeks werd samengesteld. De view bouwt
 *  hem terug via `holdingCostClauseFragment` (TravelBlock.tsx) en plakt hem —
 *  MET een voorafgaande spatie, zoals het sjabloon hieronder deed — achter de
 *  rest van de kop. "bare" met `clause: null` levert GEEN fragment (lege
 *  string, geen spatie).
 *
 *  `priceCents`/`netCents`/`grossCents` zijn CENTEN — `KnownHoldingCost.amount`
 *  en `NetBenefit`'s eigen eenheid — anders dan `PayHeadline`'s euro-velden. */
export type HoldingCostClause =
  | { kind: "bare"; clause: BareHoldingCostClause | null }
  | { kind: "gross-cost-unknown"; product: string; reason: HoldingCostUnknownReason }
  | { kind: "recurring-benefit"; description: NetBenefitDescription }
  | { kind: "free-to-hold"; product: string; grossCents: number }
  | {
      kind: "net-positive";
      product: string;
      priceCents: number;
      pricePeriod: FeePeriod;
      periodsCharged: number;
      costPeriod: FeePeriod;
      netCents: number;
    }
  | {
      kind: "net-negative";
      product: string;
      priceCents: number;
      pricePeriod: FeePeriod;
      periodsCharged: number;
      costPeriod: FeePeriod;
      netCents: number;
    };

function holdingCostClause(
  product: string,
  b: NetBenefit | null,
  cost: HoldingCost | null = null,
): HoldingCostClause {
  if (!b) return { kind: "bare", clause: bareHoldingCostClause(product, cost) };
  if (b.kind === "gross-cost-unknown") {
    return { kind: "gross-cost-unknown", product, reason: b.cost.reason };
  }
  // Een terugkerend voordeel komt op dit scherm niet voor (een reis is eenmalig),
  // maar als het er ooit komt hoort er een zin te staan en geen leegte.
  if (b.basis.kind !== "one-off") {
    return { kind: "recurring-benefit", description: describeNetBenefit(b) };
  }
  // EEN KAART DIE NIETS KOST KRIJGT GEEN REKENSOM. Er is niets om over een periode
  // uit te smeren, dus de ondergrens hoort er niet bij: "kost zelf € 0,00 per maand
  // en dat betaal je minstens één maand" is waar en onleesbaar, en op de echte
  // catalogus is dit de MEEST voorkomende zin — Trade Republic en 212 Card staan
  // allebei op nul. Het brutobedrag is hier ook het nettobedrag.
  if (b.cost.amount.cents === 0) {
    return { kind: "free-to-hold", product, grossCents: b.grossCents };
  }
  const shared = {
    product,
    priceCents: b.cost.amount.cents,
    pricePeriod: b.cost.amount.period,
    periodsCharged: b.basis.periodsCharged,
    costPeriod: b.basis.costPeriod,
  };
  // DE ONDERGRENS REIST MEE ALS `periodsCharged`/`costPeriod` IN PLAATS VAN ALS
  // TEKST. Zonder "minstens één maand" lijkt het nettobedrag uit de lucht te
  // komen, en de gebruiker moet kunnen zien over welke periode we rekenen —
  // anders kan hij ons niet nakijken. De view herbouwt exact dezelfde zin.
  return b.kind === "net"
    ? { kind: "net-positive", ...shared, netCents: b.netCents }
    : { kind: "net-negative", ...shared, netCents: b.netCents };
}

/** DE PRIJS ZONDER REKENSOM: wat de kaart kost, als er niets is om het van af te
 *  trekken. Nooit het woord "netto" — er valt hier per definitie niets netto te
 *  maken, en dat is juist waarom deze zin bestaat.
 *
 *  Een uitgesproken nul wordt ook genoemd. Dat is de keerzijde van "onbekend is
 *  geen nul": als een bron letterlijk zegt dat een kaart niets kost, is dat een
 *  gemeten feit en het scheelt hem de vraag of we het gewoon niet weten.
 *
 *  `null` is "geen fragment" (het bestaande "" pad); elke andere variant is een
 *  zin MET voorafgaande spatie, zie `HoldingCostClause`. */
export type BareHoldingCostClause =
  | { kind: "unknown"; product: string; reason: HoldingCostUnknownReason }
  | { kind: "free"; product: string }
  | { kind: "priced"; product: string; cents: number; period: FeePeriod };

function bareHoldingCostClause(
  product: string,
  cost: HoldingCost | null,
): BareHoldingCostClause | null {
  if (!cost) return null;
  if (cost.kind === "unknown") return { kind: "unknown", product, reason: cost.reason };
  // Zijn eigen kaart: die prijs loopt toch al door, dus er is niets bij te
  // vertellen. Hem hier noemen zou suggereren dat deze keuze hem geld kost.
  if (cost.why === "already-held") return null;
  return cost.amount.cents === 0
    ? { kind: "free", product }
    : { kind: "priced", product, cents: cost.amount.cents, period: cost.amount.period };
}

/** The product a card's terms belong to: the BANK, and only the bank.
 *
 *  Never falls back to the account name or key. Those are the owner's own
 *  labels, and for an account imported without a bank they are literally the
 *  account NUMBER ("A 286-41213") — useless to rank, and an identifier that
 *  would be handed to an agent as if it were a product name. An account we
 *  can't attribute to a bank is reported as unidentified instead. */
export function providerOf(a: Account): string {
  return String(a.bank ?? "").trim();
}

/** The PRODUCT whose terms we rank — the bank plus the kind of card, because
 *  those are different products with different tariffs. Measured on real data:
 *  ING's betaalpas charges 1.4% while ABN AMRO's creditcard charges 2%, and the
 *  agent's own note said ABN's betaalpas is nearer 1%. Ranking on the bank alone
 *  put a debit card against a credit card and crowned the wrong one — which
 *  would hand someone the wrong card abroad, the exact mistake this exists to
 *  prevent. Also reads better: "ING betaalpas", not "ING". */
export function productOf(a: Account): string {
  const bank = providerOf(a);
  if (!bank) return "";
  return `${bank} ${accountType(a) === "Creditcard" ? "creditcard" : "betaalpas"}`;
}

/** How to NAME an account in text shown to the owner. Unlike `providerOf` this
 *  may fall back to his own label (which can be the account number) — that is
 *  fine on his own screen, where Rekeningen already shows it, and it is never
 *  what gets sent to an agent. Keep the two apart: `providerOf` for anything
 *  leaving the device or keying a fact, `accountLabel` for display only. */
export function accountLabel(a: Account): string {
  return String(a.bank || a.name || a.key || "deze rekening").trim();
}

/** Can you actually pay with this? Cards and payment accounts at a known bank
 *  qualify; savings and investment accounts are not payment instruments, and an
 *  account with no bank can't be looked up (see `providerOf`).
 *
 *  Exported because `productOf` calls everything that is not a credit card a
 *  "betaalpas": without this predicate a Spaarrekening inherits its bank's card
 *  terms and can be crowned the thing to pay with, which is advice that cannot
 *  be followed in the state it appears in. Anything ranking products by
 *  `productOf` needs the same filter. */
export function isSpendable(a: Account): boolean {
  const t = accountType(a);
  return (t === "Creditcard" || t === "Betaalrekening") && providerOf(a) !== "";
}

/** Products you could actually pay with abroad. */
function spendableAccounts(accounts: Account[]): Account[] {
  return accounts.filter(isSpendable);
}

/** Rank what to pay with. Known terms sort by net cost (cheapest first); cards
 *  with unknown terms always sort last — an unknown fee is a risk, not a zero,
 *  and silently ranking it first is exactly how you get burned abroad. */
export function rankSpendOptions(
  accounts: Account[],
  facts: readonly LearnedFact[],
): SpendOption[] {
  // Collapse to one entry per provider: the terms are the product's, so several
  // accounts at one bank must not become several identical rows (correcting one
  // of them would silently move the others anyway).
  const byProvider = new Map<string, Account[]>();
  for (const a of spendableAccounts(accounts)) {
    const p = productOf(a);
    const list = byProvider.get(p);
    if (list) list.push(a);
    else byProvider.set(p, [a]);
  }

  const options = [...byProvider.entries()].map(([provider, group]): SpendOption => {
    const fxFeePct = factNumber(facts, TRAVEL_AGENT, provider, "fxFeePct");
    const cashbackPct = factNumber(facts, TRAVEL_AGENT, provider, "cashbackPct");
    const pointsPerEuro = factNumber(facts, TRAVEL_AGENT, provider, "pointsPerEuro");
    const entry = factEntry(facts, TRAVEL_AGENT, provider, "fxFeePct");
    const known = fxFeePct !== null;
    // Ranking is on HARD CASH only: fee minus cashback. Points are shown but
    // never folded in, because that needs a value per point that nobody can
    // state honestly (a Membership Rewards point is worth anything from ~0.5
    // to ~2 cent depending on how it's redeemed). Inventing one would be the
    // same fake precision the "indicatief" tables were dropped for.
    const netCostPct = known ? fxFeePct - (cashbackPct ?? 0) : null;
    return {
      provider,
      // Same account this provider's group was keyed on, so this always
      // matches what `productOf` folded into `provider` above.
      bank: providerOf(group[0]),
      productKind: accountType(group[0]) === "Creditcard" ? "creditcard" : "betaalpas",
      accounts: group,
      fxFeePct,
      cashbackPct,
      pointsPerEuro,
      netCostPct,
      known,
      why: known ? { kind: "known", fxFeePct, cashbackPct, pointsPerEuro } : { kind: "unknown" },
      feeSource: entry?.source ?? null,
      feeUpdatedAt: entry?.updatedAt ?? null,
      note: entry?.note ? { kind: "quoted", text: entry.note } : null,
    };
  });
  return options.sort((a, b) => {
    if (a.netCostPct === null && b.netCostPct === null) return a.provider.localeCompare(b.provider);
    if (a.netCostPct === null) return 1; // unknown always last
    if (b.netCostPct === null) return -1;
    return a.netCostPct - b.netCostPct || a.provider.localeCompare(b.provider);
  });
}

/** Which account to move spending money OUT of, and into which provider, to pay
 *  cheaply abroad. Deliberately conservative: it only ever proposes accounts he
 *  already has, and LaVega never moves anything itself (no PIS) — this is a
 *  step for him to take. */
function planConversion(
  accounts: Account[],
  best: SpendOption | null,
  facts: readonly LearnedFact[],
): ConvertStep {
  if (!best || !best.known) {
    return {
      fromProvider: null,
      toProvider: null,
      free: false,
      note: { kind: "no-terms" },
    };
  }
  // Fund the winning product from the payment account holding the most money —
  // at a DIFFERENT bank, else the advice is "move it to where it already is".
  // Compared on BANK, not product: moving from your ING betaalpas to your ING
  // creditcard is not a conversion route.
  const winningBank = best.accounts[0] ? providerOf(best.accounts[0]) : "";
  const funding =
    accounts
      .filter(
        (a) =>
          accountType(a) === "Betaalrekening" &&
          providerOf(a) !== "" &&
          providerOf(a) !== winningBank,
      )
      .sort((x, y) => (y.balance ?? 0) - (x.balance ?? 0))[0] ?? null;
  const free = topUpFreeFlag(facts, best.provider) === 1;
  if (!funding) {
    return {
      fromProvider: null,
      toProvider: best.provider,
      free,
      note: { kind: "pay-directly", provider: best.provider },
    };
  }
  return {
    fromProvider: providerOf(funding),
    toProvider: best.provider,
    free,
    note: {
      kind: "move-funds",
      fromProvider: providerOf(funding),
      toProvider: best.provider,
      free,
    },
  };
}

/** Why a journey's cost is what it is (or isn't known), as facts. Mirrors
 *  `SpendWhy` for the direct leg — a journey that pays directly IS that spend
 *  option, worded with "direct betalen" in front — and adds the via-route's
 *  own two facts (a free transfer, the exchange leg's markup). */
export type JourneyWhy =
  | { kind: "direct"; spend: SpendWhy }
  | { kind: "direct-unknown" }
  | { kind: "via"; free: boolean; convertPct: number; cashbackPct: number | null }
  | { kind: "via-unknown-convert" }
  | { kind: "via-unknown-transfer" };

/** One complete way to get €1.000 from where it sits now into a payment in the
 *  destination currency. Ranking JOURNEYS instead of cards is the whole point:
 *  ranking cards prices only the last leg, so "move it to Revolut first" always
 *  looked free and paying directly always looked expensive. That is not a
 *  comparison, it is two different questions answered side by side. */
export type Journey = {
  /** The product you finally pay with — the same identity string as
   *  `SpendOption.provider` (a business key, stays Dutch; see its doc). */
  provider: string;
  /** The card's bank and kind, split for display — see `SpendOption`. Always
   *  the card you finally PAY with, on both a direct and a via journey. */
  bank: string;
  productKind: "betaalpas" | "creditcard";
  /** Where the euros are converted; null means you pay directly and the card
   *  does the conversion for you. */
  via: string | null;
  /** The bank the money leaves, when a move is involved. */
  fundedFrom: string | null;
  free: boolean; // the transfer leg is free; which rail that is is the UI's call
  transferPct: number | null;
  convertPct: number | null;
  /** The card leg. Paying direct costs the card's FX surcharge minus cashback;
   *  on a via-route you already hold the currency, so only cashback is left. */
  spendPct: number | null;
  totalCostPct: number | null;
  costOnReference: number | null;
  known: boolean;
  why: JourneyWhy;
  /** The provider's own caveat about the card leg — a monthly free allowance, a
   *  weekend surcharge, a fair-usage cap.
   *
   *  Carried onto the journey because the recommendation is where it matters.
   *  Revolut is the case that proved it: its 0% holds only inside a €1.000
   *  monthly limit, after which it is 1%. LaVega ranked it first on an
   *  unconditional 0% and said "dat kost je niets" — a conditional rate stated
   *  as absolute, which is the most damaging way to be wrong. */
  note: TravelCaveat | null;
};

/** Rank every way of paying abroad, cheapest first, in hard cash only.
 *
 *  Rules carried over from `rankSpendOptions`, because they are why it can be
 *  trusted: an unknown leg makes the WHOLE journey unknown and sorts it last —
 *  never assume a missing fee is zero, that is how someone ends up abroad with
 *  the wrong card. Points stay out of the total for the reason documented
 *  there. And only providers he already holds appear; LaVega proposes no
 *  account he does not have and moves nothing itself. */
export function rankJourneys(
  accounts: Account[],
  facts: readonly LearnedFact[],
  spendOptions?: SpendOption[],
): Journey[] {
  const spend = spendOptions ?? rankSpendOptions(accounts, facts);
  const journeys: Journey[] = [];

  for (const s of spend) {
    // Paying straight from the card: one leg, the one already priced today.
    journeys.push({
      provider: s.provider,
      bank: s.bank,
      productKind: s.productKind,
      via: null,
      fundedFrom: null,
      free: false,
      transferPct: null,
      convertPct: null,
      spendPct: s.netCostPct,
      totalCostPct: s.netCostPct,
      costOnReference: costOnReferenceSpend(s.netCostPct),
      known: s.known,
      why: s.known ? { kind: "direct", spend: s.why } : { kind: "direct-unknown" },
      note: s.note,
    });

    // Moving first only exists as a choice when there is somewhere to move FROM
    // — another bank holding money. Funding a product from its own bank is not
    // a conversion route, it is the same money standing still.
    const bank = s.accounts[0] ? providerOf(s.accounts[0]) : "";
    const funding = accounts
      .filter(
        (a) =>
          accountType(a) === "Betaalrekening" && providerOf(a) !== "" && providerOf(a) !== bank,
      )
      .sort((x, y) => (y.balance ?? 0) - (x.balance ?? 0))[0];
    if (!funding) continue;

    const free = topUpFreeFlag(facts, s.provider) === 1;
    const transferPct = free ? 0 : null; // unknown until an agent or the owner says so
    const convertPct = factNumber(facts, TRAVEL_AGENT, s.provider, "convertFeePct");
    // You already hold the currency by the time you pay, so the card's FX
    // surcharge does not apply a second time — only its cashback still does.
    const spendPct = -(s.cashbackPct ?? 0);
    const known = transferPct !== null && convertPct !== null;
    const totalCostPct = known ? transferPct + convertPct + spendPct : null;

    journeys.push({
      provider: s.provider,
      bank: s.bank,
      productKind: s.productKind,
      via: s.provider,
      fundedFrom: providerOf(funding),
      free,
      transferPct,
      convertPct,
      spendPct,
      totalCostPct,
      costOnReference: costOnReferenceSpend(totalCostPct),
      known,
      why: known
        ? { kind: "via", free, convertPct, cashbackPct: s.cashbackPct }
        : convertPct === null
          ? { kind: "via-unknown-convert" }
          : { kind: "via-unknown-transfer" },
      note: s.note,
    });
  }

  return journeys.sort((a, b) => {
    if (a.totalCostPct === null && b.totalCostPct === null)
      return a.provider.localeCompare(b.provider);
    if (a.totalCostPct === null) return 1;
    if (b.totalCostPct === null) return -1;
    return a.totalCostPct - b.totalCostPct || a.provider.localeCompare(b.provider);
  });
}

/** " …€14 goedkoper dan direct met ING." Only when there is a real difference
 *  to name; a saving of zero is not worth a clause. `savingEuros` is euros, the
 *  same unit `Journey.costOnReference` already carries — no cents here. */
export type VersusNote =
  | { kind: "none" }
  | {
      kind: "cheaper";
      savingEuros: number;
      alt: { kind: "direct"; provider: string } | { kind: "via"; via: string };
    };

function versusNote(saving: number | null, runnerUp: Journey | undefined): VersusNote {
  if (saving === null || !runnerUp || saving <= 0) return { kind: "none" };
  return {
    kind: "cheaper",
    savingEuros: saving,
    alt:
      runnerUp.via === null
        ? { kind: "direct", provider: runnerUp.provider }
        : { kind: "via", via: runnerUp.via },
  };
}

/** The one sentence the block leads with, classified rather than composed —
 *  see `describeNetBenefit` in netBenefit.ts for the same move. The view
 *  builds the sentence from `journeyHeadlineSentence` in TravelBlock.tsx.
 *
 *  DE "eur"-VARIANT IS BYTE-VOOR-BYTE DEZELFDE ZIN als `PayHeadline`'s "eur" en
 *  `ConvertStepNote`'s "eur" — alle drie lezen uit ÉÉN copy-string
 *  (`c.common.euroNoExchangeNeeded` o.i.d.), niet drie losse teksten. */
export type JourneyHeadline =
  | { kind: "eur" }
  | { kind: "no-route" }
  | {
      kind: "route";
      head:
        | { kind: "direct"; provider: string }
        | { kind: "via"; fundedFrom: string | null; via: string; free: boolean };
      /** Euros on € 1.000, matching `Journey.costOnReference`'s own unit. */
      costOnReference: number | null;
      versus: VersusNote;
    };

export function journeyHeadline(
  journeys: readonly Journey[],
  currency: string | null,
): JourneyHeadline {
  if (currency === "EUR") return { kind: "eur" };
  const best = journeys.find((j) => j.known);
  if (!best) return { kind: "no-route" };

  const runnerUp = journeys.find(
    (j) => j.known && j !== best && j.totalCostPct !== best.totalCostPct,
  );
  const saving =
    runnerUp && runnerUp.costOnReference !== null && best.costOnReference !== null
      ? runnerUp.costOnReference - best.costOnReference
      : null;

  return {
    kind: "route",
    head:
      best.via === null
        ? { kind: "direct", provider: best.provider }
        : { kind: "via", fundedFrom: best.fundedFrom, via: best.via, free: best.free },
    costOnReference: best.costOnReference,
    versus: versusNote(saving, runnerUp),
  };
}

/** The single combined answer: where to keep it, where to convert it, what to
 *  pay with. Pure — every input is passed in, nothing is fetched or clocked. */
export function planTravel(input: {
  accounts: Account[];
  txs: Tx[];
  rates: readonly RateBenchmark[];
  facts: readonly LearnedFact[];
  destination: string;
  asOf: string;
  /** The product catalogue, passed in because core does no I/O. Optional: with
   *  no catalogue there are no market offers and no withdrawal prices, and the
   *  plan says so rather than inventing either. */
  catalogue?: readonly CatalogueEntryLike[];
  /** HOELANG DE REIS DUURT, in maanden, en dus over hoeveel maanden de prijs van
   *  een kaart die hij zou openen meetelt. Optioneel omdat een reis zonder opgave
   *  op de ondergrens valt (`TRAVEL_TRIP_MONTHS`): minder dan één maandnota kun je
   *  niet afnemen. Niet weglaten uit de rekensom — een kaartprijs die nul wordt
   *  omdat niemand een periode noemde is precies de fout die dit veld voorkomt. */
  tripMonths?: number;
  /** Units of the destination currency per euro, when the amounts are shown in
   *  that currency. Makes the small-withdrawal example a round local amount. */
  smallWithdrawalRate?: number | null;
}): TravelPlan {
  const { accounts, txs, rates, facts, destination, asOf } = input;
  const catalogue = input.catalogue ?? [];
  const tripMonths = input.tripMonths ?? TRAVEL_TRIP_MONTHS;
  const currency = countryCurrency(destination);

  const interest = analyzeInterest(accounts, txs, rates, asOf);
  const topSuggestion = interest.suggestions[0] ?? null;
  const store = {
    suggestion: topSuggestion,
    best: interest.best,
    note: topSuggestion
      ? {
          kind: "leaving-interest" as const,
          account: accountLabel(topSuggestion.account),
          best: interest.best ? { bank: interest.best.bank, ratePct: interest.best.ratePct } : null,
        }
      : { kind: "already-best" as const },
  };

  const spend = rankSpendOptions(accounts, facts);
  const bestSpend = spend.find((s) => s.known) ?? null;

  // Cash is ranked; points are a judgement call. If the cheapest card earns
  // none and a pricier one does, name the difference and let him decide.
  const pointsCard = spend.find((s) => s.known && (s.pointsPerEuro ?? 0) > 0);
  const spendNote =
    bestSpend &&
    pointsCard &&
    pointsCard.provider !== bestSpend.provider &&
    bestSpend.netCostPct !== null &&
    pointsCard.netCostPct !== null
      ? `${pointsCard.provider} kost ${(pointsCard.netCostPct - bestSpend.netCostPct).toFixed(2)}% meer, maar levert ${pointsCard.pointsPerEuro} punt${pointsCard.pointsPerEuro === 1 ? "" : "en"} per euro. Of dat loont hangt af van wat jij met die punten doet.`
      : null;
  const convert: ConvertStep =
    currency === "EUR"
      ? {
          fromProvider: null,
          toProvider: null,
          free: false,
          note: { kind: "eur" },
        }
      : planConversion(accounts, bestSpend, facts);

  // Payment accounts with no bank: countable, but never rankable or lookupable.
  const unidentifiedCount = accounts.filter((a) => {
    const t = accountType(a);
    return (t === "Creditcard" || t === "Betaalrekening") && providerOf(a) === "";
  }).length;

  const journeys = currency === "EUR" ? [] : rankJourneys(accounts, facts, spend);

  // Cash, and the rest of the market. Both read the catalogue that was passed
  // in; with none, both come back empty rather than guessed.
  const smallExample = smallWithdrawal(input.smallWithdrawalRate);
  const withdraw =
    currency === "EUR" ? [] : rankWithdrawOptions(spend, catalogue, smallExample.euros);
  // The whole market, priced for cash. His ING betaalpas is 4,9% on € 100 and he
  // is right that it is not the answer; the answer is a proven zero he does not
  // hold yet, and the cards we have NO withdrawal figure for get named rather
  // than dropped (review 3, item 3).
  const cashOffers = currency === "EUR" ? [] : marketWithdrawOptions(catalogue, spend, tripMonths);
  // Only cards he does NOT hold. `marketCardOffers` marks the held ones so this
  // filter is possible at all; dropping them here means the block physically
  // cannot present a card he already carries as something to go and open, nor
  // one he does not carry as something to pay with today.
  const offers =
    currency === "EUR"
      ? []
      : cheapestPerIssuer(marketCardOffers(catalogue, spend, tripMonths).filter((o) => !o.held));
  const pay = currency === "EUR" ? null : bestPayAdvice(journeys, offers);

  return {
    destination,
    currency,
    store,
    convert,
    journeys,
    headline: payHeadline(pay, journeys, currency),
    spend,
    spendNote,
    tripMonths,
    unknownProviders: [
      ...new Set(
        spend
          .filter((s) => !s.known)
          .map((s) => s.provider)
          .filter(Boolean),
      ),
    ],
    unidentifiedCount,
    withdraw,
    smallWithdrawal: smallExample,
    withdrawHeadline: withdrawalHeadline(withdraw, currency, cashOffers),
    offers,
    pay,
    withdrawAdvice: currency === "EUR" ? null : bestWithdrawAdvice(withdraw, cashOffers),
  };
}

/* ═══════════════════════════════════════════ CASH, AND THE WHOLE MARKET
 *
 * App review, 20 August, items 6/7/8. Three complaints with one cause: the
 * travel agent only ever asked half the question. It priced card PAYMENTS from
 * cards the owner HOLDS, and the catalogue already holds the other halves —
 * every tariff document prices a withdrawal as its own, usually much worse row,
 * and 73 covered surcharges say what the rest of the market charges.
 *
 * Nothing below fetches anything. The catalogue is passed in, as `asOf` is.
 */

/** One ATM visit, as the withdrawal advice is priced. Percentages hide the
 *  thing that actually bites — a flat € 3,50 is 1,75% on € 200 and 7% on € 50 —
 *  so the euros are quoted on a realistic single withdrawal, and the small one
 *  is quoted beside it precisely to show the difference. */
export const TRAVEL_REFERENCE_WITHDRAWAL = 200;
export const TRAVEL_SMALL_WITHDRAWAL = 50;

/** The small withdrawal as a cash machine abroad would offer it. In euro it is
 *  € 50. Converted, € 50 is "NZ$ 97,50", which no machine pays out, so the
 *  example becomes the nearest round note value on a 1-2-5 ladder (NZ$ 100,
 *  ¥ 10.000, Rp 1.000.000; US$ 50 for a rate near 1). `euros` is what that
 *  local amount is worth, so the fee is priced on the amount that is shown. */
export function smallWithdrawal(rate: number | null | undefined): {
  euros: number;
  local: number | null;
} {
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0)
    return { euros: TRAVEL_SMALL_WITHDRAWAL, local: null };
  const target = TRAVEL_SMALL_WITHDRAWAL * rate;
  const magnitude = 10 ** Math.floor(Math.log10(target));
  let local = magnitude;
  for (const step of [1, 2, 5, 10]) {
    const candidate = step * magnitude;
    if (Math.abs(Math.log(candidate / target)) < Math.abs(Math.log(local / target)))
      local = candidate;
  }
  return { euros: local / rate, local };
}

/** A withdrawal price has TWO SHAPES and a single percentage cannot express it.
 *  ING's betaalpas is "€ 3,50 + 1,40%"; its creditcard is "4,00% van het
 *  opgenomen bedrag met minimum € 4,50 + 2,00% koersopslag" — a percentage with
 *  its own floor, stacked on a second percentage. Collapsing either to one
 *  number understates small withdrawals, which is the case that hurts. So the
 *  price is kept as the components the document states, and the euros are
 *  computed per amount. */
export type WithdrawalComponent =
  | { kind: "pct"; pct: number; minEur: number | null }
  | { kind: "fixed"; eur: number };

/** Why there is no price. Each kind names the real cause — "a separate tariff
 *  table we cannot see" and "the document is silent" are different problems
 *  with different fixes — and the view renders one via
 *  `withdrawalFeeUnknownReasonSentence` in TravelBlock.tsx.
 *
 *  The last two kinds come from `rankWithdrawOptions`, not `parseWithdrawalFee`
 *  — a card matched to more than one catalogue row, or matched to none — so
 *  `candidates` carries the raw product names for `nameSome` to join in the
 *  reader's language, not pre-joined Dutch. */
export type WithdrawalFeeUnknownReason =
  | { kind: "silent" }
  | { kind: "cross-reference" }
  | { kind: "conditional" }
  | { kind: "mentioned-no-rate" }
  | { kind: "ambiguous-catalogue-match"; provider: string; candidates: readonly string[] }
  | { kind: "not-in-catalogue" };

export type WithdrawalFee = {
  /** Empty when the price could not be established. Never a zero. */
  components: WithdrawalComponent[];
  known: boolean;
  /** The sentence we read it out of, so he can check us and correct us. Null
   *  when the document said nothing about cash at all. */
  quoted: string | null;
  /** Why there is no price. Null when known. */
  why: WithdrawalFeeUnknownReason | null;
  /** The document prices withdrawal MORE THAN ONCE and the other row carries a
   *  limit or a region. Crypto.com is the case: 0,2% inside the EU, and free up
   *  to € 400 a month then 2% outside it — and a traveller is by definition
   *  outside it. The figure is still the one the document states first, but it
   *  cannot be shown bare, so the caveat travels with it. */
  caveat: string | null;
};

const NOT_KNOWN = (why: WithdrawalFeeUnknownReason, quoted: string | null): WithdrawalFee => ({
  components: [],
  known: false,
  quoted,
  why,
  caveat: null,
});

/** Sentences that price CASH rather than a card payment. Deliberately literal:
 *  these are the phrasings the Dutch tariff documents actually use, and the
 *  catalogue's own conditions text is the corpus. */
const WITHDRAWAL_TERM =
  /geldopname|geldopnem|geld opnemen|geldopnames|opname van contant|contant geld opnem|contante opname|opgenomen bedrag|opname van geld|geldautomaat|cash withdraw|withdrawal|\bATM\b/i;

/** A row whose price depends on something the document does not resolve into
 *  one figure: a free allowance, a tier, a cap, or a branch ("uit positief
 *  saldo, anders 4%"). Refused rather than flattened — a rate that holds only
 *  inside a monthly limit, served as absolute, is the most damaging way to be
 *  wrong, and the Revolut 0% incident is the proof. */
const WITHDRAWAL_CONDITIONAL =
  /gratis|\bfree\b|vrijstelling|staffel|tariefklassen|\banders\b|positief saldo|maximum|maximaal|max\.|per maand|per kalendermaand|per calendar month|monthly|per week|weekly|\bboven\b|\bonder\b|\babove\b|\bbelow\b|eerste \d|first \d|fair.?us|limiet|\blimit\b|afhankelijk van|in plaats van/i;

/** The document points at a rule it does not quote — "artikel 13.3", "een
 *  aparte regel met eigen tariefklassen". There is a price; we simply do not
 *  have it, and saying so is the only honest answer. */
/** A withdrawal priced at nothing, said in words. Dutch and English, because the
 *  catalogue holds both. */
const WITHDRAWAL_FREE =
  /\b(?:gratis|kosteloos|geen kosten|zonder kosten|free of charge|free|no fee|fee-free)\b/i;

/** ...and the allowance that makes "free" conditional. Five withdrawals a month,
 *  EUR 200 a month, the first EUR 100 — every one of these means the price
 *  depends on how much he takes out, so the row cannot be read as simply free. */
const WITHDRAWAL_ALLOWANCE =
  /\b(?:tot|boven|daarna|thereafter|after the first|up to|per maand|per month|per kalenderjaar|per calendar|first \d|\d+\s*(?:free\s*)?(?:withdrawals?|opnames?))\b/i;

const WITHDRAWAL_CROSSREF = /artikel\s*\d|aparte regel|aparte post|aparte kosten in rekening/i;

const PCT_RE = /(\d+(?:[.,]\d+)?)\s*%/g;
const EUR_RE = /€\s*(\d+(?:[.,]\d+)?)/g;

/** These documents mix Dutch and English number formats in the same field —
 *  "€ 1.000" is a thousand and "1.7%" is one and seven tenths. Stripping every
 *  period read N26's 1.7% as 17% and priced a € 200 withdrawal at € 68, which
 *  is the kind of wrong that discredits the whole screen. So a period is a
 *  thousands separator only where it is followed by exactly three digits; a
 *  comma is always the decimal. */
const num = (s: string): number => Number(s.replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(",", "."));

/** Split conditions into the sentences a human would read them as. Sentence
 *  ends and semicolons both separate rows in these documents; "artikel 12.3"
 *  and "€ 1.000" survive because neither has whitespace after the dot. */
function sentences(text: string): string[] {
  return text
    .split(/(?:\.\s+|;\s*|\n+)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** What ONE tariff row says a cash withdrawal costs.
 *
 *  Walks the withdrawal sentences in document order and stops at the first one
 *  that contains a figure — that sentence is the row being priced, and any
 *  later mention is commentary. A sentence with a figure it cannot reduce is a
 *  refusal, not a reason to keep looking for a friendlier one: choosing the
 *  sentence that happens to parse is how you end up quoting an allowance as a
 *  price. */
export function parseWithdrawalFee(conditions: string | null | undefined): WithdrawalFee {
  const text = String(conditions ?? "").trim();
  if (!text) return NOT_KNOWN({ kind: "silent" }, null);

  const all = sentences(text);
  const rows = all.filter((s) => WITHDRAWAL_TERM.test(s));
  if (rows.length === 0) return NOT_KNOWN({ kind: "silent" }, null);

  for (const row of rows) {
    const hasFigure = /\d/.test(row) && (row.includes("%") || row.includes("€"));
    if (!hasFigure) continue;
    if (WITHDRAWAL_CROSSREF.test(row)) {
      return NOT_KNOWN({ kind: "cross-reference" }, row);
    }
    // "Cash withdrawal in a foreign currency is NOT free on this plan" states a
    // price; the bare word would have refused it. Only the negation is removed
    // — everything else the sentence says still has to pass.
    const claim = row.replace(/\b(?:not|niet)\s+(?:free|gratis)\b/gi, "");
    if (WITHDRAWAL_CONDITIONAL.test(claim)) {
      return NOT_KNOWN({ kind: "conditional" }, row);
    }
    const components = componentsOf(row);
    if (components.length === 0) continue;
    // Does the same document price withdrawal differently somewhere else? Keep
    // the figure, but never let it be shown as the only price there is. Every
    // OTHER priced sentence counts, not only the ones that name cash:
    // Crypto.com's withdrawal row reads "purchases and ATM transactions within
    // the EU & UK 0.2%" and the clause that tiers it — "outside the EU & UK no
    // fee up to EUR 400 per calendar month, 2.0% thereafter" — never says "ATM"
    // again, so a cash-only scan misses the one limit a traveller is guaranteed
    // to hit.
    const others = all.filter(
      (r) => r !== row && /\d/.test(r) && (r.includes("%") || r.includes("€")),
    );
    const conflicting = others.some((r) => WITHDRAWAL_CONDITIONAL.test(r));
    return {
      components,
      known: true,
      quoted: row,
      why: null,
      caveat: conflicting
        ? "Dit document prijst opnemen ook nog anders — met een vrije ruimte, een limiet of per regio. Lees de voorwaarden voordat je erop rekent."
        : null,
    };
  }

  // A STATED FREE WITHDRAWAL IS A KNOWN PRICE, NOT A MISSING ONE. N26 Go and
  // Metal say foreign-currency ATM withdrawals are free, in words, and the search
  // above looks for a numeral — so both fell through to "the source mentions
  // withdrawing but names no rate" and dropped out of a ranking they would have
  // won. Same mistake as reading a cashback of "No fee" as unknown: a percentage
  // test is the wrong instrument for a stated absence.
  //
  // GUARDED, because free-with-a-cap is the common shape and is NOT free: Zeal
  // allows five withdrawals or EUR 200 a month and charges after, Crypto.com has a
  // monthly free limit, Bybit's first EUR 100 is free. If the same row carries an
  // allowance, the price depends on how much he takes out and this stays unknown
  // rather than becoming a zero he would rely on.
  const freeRow = rows.find((r) => WITHDRAWAL_FREE.test(r) && !WITHDRAWAL_ALLOWANCE.test(r));
  if (freeRow) {
    return { components: [], known: true, quoted: freeRow, why: null, caveat: null };
  }

  // Cash IS mentioned, but never with a price on it.
  const named = rows.find((r) => WITHDRAWAL_CROSSREF.test(r));
  return named
    ? NOT_KNOWN({ kind: "cross-reference" }, named)
    : NOT_KNOWN({ kind: "mentioned-no-rate" }, rows[0]);
}

/** Read the row's figures in the order they are written. A euro amount counts
 *  as a per-withdrawal fee UNLESS the words just before it make it a floor on
 *  the percentage it follows ("4,00% ... met minimum € 4,50"), which is a
 *  different price at every amount. */
function componentsOf(row: string): WithdrawalComponent[] {
  type Hit = { at: number; comp: WithdrawalComponent; minimumFor?: true };
  const hits: Hit[] = [];

  PCT_RE.lastIndex = 0;
  for (let m = PCT_RE.exec(row); m; m = PCT_RE.exec(row)) {
    hits.push({ at: m.index, comp: { kind: "pct", pct: num(m[1]), minEur: null } });
  }
  EUR_RE.lastIndex = 0;
  for (let m = EUR_RE.exec(row); m; m = EUR_RE.exec(row)) {
    const before = row.slice(Math.max(0, m.index - 24), m.index);
    const isFloor = /minimum|minimaal|ten minste|\bmin\.\s*$/i.test(before);
    hits.push({
      at: m.index,
      comp: { kind: "fixed", eur: num(m[1]) },
      ...(isFloor ? { minimumFor: true as const } : {}),
    });
  }
  hits.sort((a, b) => a.at - b.at);

  const out: WithdrawalComponent[] = [];
  /** The same figure written twice in one sentence is ONE price quoted twice,
   *  not two charges. The catalogue's conditions are written as notes that name
   *  a figure and then quote the table row it came from — N26 does exactly that
   *  ("withdrawals cost 1.7% ... 'N26 Smart 1.7% of amount drawn'"), and adding
   *  them made a 1,7% withdrawal read as 3,4%. Genuinely stacked charges differ
   *  from each other (ING's "4% ... + 2% koersopslag"), so they survive this. */
  const seen = new Set<string>();
  for (const h of hits) {
    if (h.minimumFor) {
      // Attach to the percentage it qualifies. With no percentage before it the
      // word "minimum" has nothing to floor, so it is a flat fee after all.
      const last = out[out.length - 1];
      if (last && last.kind === "pct" && last.minEur === null && h.comp.kind === "fixed") {
        last.minEur = h.comp.eur;
        continue;
      }
    }
    const fingerprint = h.comp.kind === "fixed" ? `f${h.comp.eur}` : `p${h.comp.pct}`;
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    out.push(h.comp);
  }
  return out;
}

/** Euros for one withdrawal of `amount`. Null is UNKNOWN and must never be
 *  rendered as free. */
export function withdrawalCost(fee: WithdrawalFee, amount: number): number | null {
  if (!fee.known) return null;
  // KNOWN WITH NO COMPONENTS IS FREE, not unknown. `known` used to imply at least
  // one priced component, so the two conditions were interchangeable; since a
  // stated "gratis"/"free" now sets known with nothing to add up, they are not.
  // Reading it as unknown kept N26 Go and Metal out of a withdrawal ranking they
  // win outright.
  if (fee.components.length === 0) return 0;
  let total = 0;
  for (const c of fee.components) {
    total += c.kind === "fixed" ? c.eur : Math.max((c.pct * amount) / 100, c.minEur ?? 0);
  }
  return Math.round(total * 100) / 100;
}

/** What that costs as a percentage of the withdrawal — the number that shows a
 *  flat fee for what it is. */
export function withdrawalEffectivePct(fee: WithdrawalFee, amount: number): number | null {
  const cost = withdrawalCost(fee, amount);
  if (cost === null || amount <= 0) return null;
  return Math.round((cost / amount) * 10_000) / 100;
}

/* ---------- matching a card he holds to the product in the catalogue ---------- */

/** Covered only. An uncovered figure is one whose conditions were never
 *  settled, and the catalogue exists so those never reach a comparison. */
function coveredField(e: CatalogueEntryLike, field: string): CatalogValue | null {
  const v = e.fields?.[field];
  return isCovered(v) && v ? v : null;
}

/** Does this catalogue row belong to the bank he typed?
 *
 *  TWO ways in, and the second one is not a nicety. The catalogue keys a row by
 *  its LEGAL ISSUER while he types the brand, and for cards those differ more
 *  often than not: ING's own creditcard is issued by "International Card
 *  Services (ICS)", so an issuer-only match found ING's debit card and missed
 *  both of its credit cards — the identical mismatch the review reports for the
 *  savings table (items 1 and 5). The product NAME is the way through, because
 *  the catalogue writes it the way he would say it: "ING Platinumcard". */
function entryIsFromBank(e: CatalogueEntryLike, bank: string): boolean {
  if (e.issuer && bankNameMatches(issuerToBank(e.issuer), bank)) return true;
  return bankNameMatches(e.product, bank);
}

/** Catalogue products that could be the card he holds: same kind of card, same
 *  bank. `bankNameMatches` does the work because `account.bank` is free text he
 *  types himself — "ABN" and "ABN AMRO Bank N.V." are the same bank. */
export function catalogueCandidates(
  entries: readonly CatalogueEntryLike[],
  product: string,
): CatalogueEntryLike[] {
  const want = splitProductName(product);
  if (!want) return [];
  return entries.filter((e) => e.kind === want.card && entryIsFromBank(e, want.bank));
}

/** The ONE catalogue product behind a card he holds, or the reason we cannot
 *  tell. ING sells a creditcard and a PlatinumCard; both are "ING creditcard"
 *  to LaVega, and they charge differently. The surcharge we ALREADY know for
 *  his card is what separates them — which is the whole theme of this review:
 *  the data is here, it was simply never wired together. Where it still cannot
 *  be narrowed the answer is to ask, not to average. */
export function catalogueProductFor(
  entries: readonly CatalogueEntryLike[],
  product: string,
  fxFeePct: number | null,
): { entry: CatalogueEntryLike | null; ambiguous: CatalogueEntryLike[] } {
  const all = catalogueCandidates(entries, product);
  if (all.length <= 1) return { entry: all[0] ?? null, ambiguous: [] };
  if (fxFeePct !== null) {
    const narrowed = all.filter((e) => {
      const v = coveredField(e, "fxFeePct");
      return v !== null && Math.abs(v.value - fxFeePct) < 0.005;
    });
    if (narrowed.length === 1) return { entry: narrowed[0], ambiguous: [] };
    if (narrowed.length > 1) return { entry: null, ambiguous: narrowed };
  }
  return { entry: null, ambiguous: all };
}

/** Name a few and count the rest, in Dutch. American Express alone has
 *  thirteen cards in the catalogue; printing all thirteen inside a sentence is
 *  a wall, not an answer, and the sentence is asking him a question.
 *
 *  EXPORTED, NOT MOVED: this is the exact join `ambiguous-catalogue-match` and
 *  `MissingCashNote` used to build inline. The Dutch copy renderer in
 *  TravelBlock.tsx calls it verbatim so the Dutch output cannot drift; English
 *  gets its own join, since "en" isn't a word-for-word swap to "and" here (the
 *  "N andere" tail reads differently in each language). */
export function nameSome(names: readonly string[], limit = 3): string {
  if (names.length > limit)
    return `${names.slice(0, limit).join(", ")} en ${names.length - limit} andere`;
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} en ${names[names.length - 1]}`;
}

/** One of HIS cards, priced for cash. */
export type WithdrawOption = {
  /** The product name as the rest of the block names it — "ING betaalpas".
   *  Identity, stays Dutch; see `SpendOption.provider`. */
  provider: string;
  bank: string;
  productKind: "betaalpas" | "creditcard";
  fee: WithdrawalFee;
  /** Euros on one € 200 withdrawal, and what that is as a percentage. */
  costOnReference: number | null;
  effectivePct: number | null;
  /** The same on € 50, because that is where a flat fee shows its teeth. */
  costOnSmall: number | null;
  smallEffectivePct: number | null;
  /** True when a flat fee or a floor makes small withdrawals disproportionately
   *  expensive — the one piece of advice this whole section exists to give. */
  penalisesSmall: boolean;
  /** The catalogue product it was read from, so the figure is checkable. */
  catalogueProduct: string | null;
  sourceUrl: string | null;
  asOf: string | null;
};

/** Rank HIS cards for taking out cash. Same rules as every other ranking here:
 *  cheapest first on the reference withdrawal, unknown always last, and an
 *  unknown is never a zero. */
export function rankWithdrawOptions(
  spend: readonly SpendOption[],
  entries: readonly CatalogueEntryLike[],
  smallEuros: number = TRAVEL_SMALL_WITHDRAWAL,
): WithdrawOption[] {
  const options = spend.map((s): WithdrawOption => {
    const { entry, ambiguous } = catalogueProductFor(entries, s.provider, s.fxFeePct);
    const value = entry ? coveredField(entry, "fxFeePct") : null;
    const fee: WithdrawalFee =
      ambiguous.length > 1
        ? NOT_KNOWN(
            {
              kind: "ambiguous-catalogue-match",
              provider: s.provider,
              candidates: ambiguous.map((e) => e.product),
            },
            null,
          )
        : entry === null
          ? NOT_KNOWN({ kind: "not-in-catalogue" }, null)
          : parseWithdrawalFee(value?.conditions ?? null);
    return {
      provider: s.provider,
      bank: s.bank,
      productKind: s.productKind,
      fee,
      costOnReference: withdrawalCost(fee, TRAVEL_REFERENCE_WITHDRAWAL),
      effectivePct: withdrawalEffectivePct(fee, TRAVEL_REFERENCE_WITHDRAWAL),
      costOnSmall: withdrawalCost(fee, smallEuros),
      smallEffectivePct: withdrawalEffectivePct(fee, smallEuros),
      penalisesSmall:
        fee.known && fee.components.some((c) => c.kind === "fixed" || c.minEur !== null),
      catalogueProduct: entry?.product ?? null,
      sourceUrl: value?.sourceUrl ?? null,
      asOf: value?.checkedAt ?? null,
    };
  });
  return options.sort((a, b) => {
    if (a.costOnReference === null && b.costOnReference === null)
      return a.provider.localeCompare(b.provider);
    if (a.costOnReference === null) return 1;
    if (b.costOnReference === null) return -1;
    return a.costOnReference - b.costOnReference || a.provider.localeCompare(b.provider);
  });
}

/* ---------- what the rest of the market charges ---------- */

/** A card from the catalogue, whether or not he holds it. `held` is the field
 *  that keeps the two questions apart on screen: "what should I pay with today"
 *  may only ever be answered with a card he has. */
export type CardOffer = {
  productId: string;
  product: string;
  bank: string;
  kind: string;
  fxFeePct: number;
  /** The ranking, and it is the surcharge ALONE — see `cashbackNote`. */
  netCostPct: number;
  cashbackPct: number | null;
  /** Why the cashback is shown and not subtracted. Every cashback figure in the
   *  catalogue today is paid in a token (CRO, GNO, WXT) and gated behind a
   *  stake or a subscription, so folding it into euros would be the same fake
   *  precision that keeps reward points out of the ranking. Null when the
   *  figure carries no such gate. */
  cashbackNote: string | null;
  /** What one € 200 withdrawal costs on this card, when its document says. */
  withdrawal: WithdrawalFee;
  withdrawalOnReference: number | null;
  /** The surcharge holds only inside a cap, a tier or a monthly allowance. Such
   *  a figure NEVER outranks an unconditional one at the same value — ING's
   *  PlatinumCard is 0% up to € 1.000 a month and 2% above it, and putting that
   *  above a card that is simply 0% would repeat the Revolut mistake: a
   *  conditional rate presented as absolute. */
  conditional: boolean;
  /** That condition in one Dutch line, from the source's own words. */
  capNote: TravelCaveat | null;
  conditions: string | null;
  sourceUrl: string;
  asOf: string;
  held: boolean;
  /** WAT DEZE KAART KOST OM TE HEBBEN, marginaal: nul als hij hem al heeft, want
   *  die maandprijs loopt toch door. Zie `marginalHoldingCost` — dat is de val
   *  waar dit veld voor bestaat. */
  holdingCost: HoldingCost;
  /** Wat deze kaart DEZE REIS kost in centen: de opslag op € 1.000 plus de
   *  kaartkosten over `tripMonths`. Dit is waarop gerangschikt wordt, want het is
   *  de enige noemer waarop een percentage en een maandprijs samen kunnen komen. */
  tripCostCents: number;
  /** false als de kaartkosten onbekend zijn. Dan is `tripCostCents` alleen de
   *  opslag en dus een ONDERGRENS van wat de reis kost — geen volledig bedrag, en
   *  zeker geen bewijs dat de kaart gratis is. */
  tripCostKnown: boolean;
  tripMonths: number;
};

/** Wat de rangschikking van kaarten nodig heeft, en niets meer. Los type zodat een
 *  test de ECHTE vergelijking kan aanroepen in plaats van hem na te bouwen — de
 *  vorige versie van deze test had de sorteerregel gekopieerd, en dan test je je
 *  eigen kopie. */
export type CardOfferRanking = {
  tripCostCents: number;
  tripCostKnown: boolean;
  conditional: boolean;
  held: boolean;
};

/** DE VOLGORDE, en elke regel is een beslissing die eerder een keer fout viel:
 *
 *  1. HET GOEDKOOPST OVER DE HELE REIS. Opslag plus kaartkosten, in centen. Een
 *     kaart met 0% opslag die € 16,99 per maand kost is voor één reis duurder dan
 *     een kaart met 1% die niets kost, en op de opslag alleen was hij de winnaar.
 *  2. HET GOEDKOOPSTE ZONDER VOORWAARDEN. Een 0% die op € 1.000 per maand afloopt
 *     is geen 0% voor wie meer besteedt.
 *  3. WAT WE KUNNEN AANTONEN, boven wat we niet weten. Bij hetzelfde bedrag wint
 *     de kaart waarvan de prijs vaststaat: van de ander weten we alleen dat er nog
 *     iets af kan gaan. Dezelfde regel als 2, een laag lager.
 *  4. EEN KAART DIE HIJ AL HEEFT. Zijn beslissing van 20 augustus: op de echte
 *     catalogus staan Trade Republic, 212 Card, N26 Standard en ING Platinum
 *     allemaal op 0%, en iemand naar een nieuwe kaart sturen voor exact hetzelfde
 *     tarief is advies dat niets oplevert en werk kost.
 *  5. Daarna de catalogusvolgorde, zodat de lijst niet herschikt tussen renders.
 *
 *  Regel 3 en regel 4 kunnen niet met elkaar vechten, en dat is geen toeval: een
 *  kaart die hij heeft kost hem marginaal niets, en die nul is BEKEND. Zijn eigen
 *  kaart heeft dus altijd `tripCostKnown === true` en kan door regel 3 nooit
 *  gezakt worden. Zou de kaartprijs ook bij zijn eigen kaarten meegeteld worden,
 *  dan zouden die twee regels elkaar wél in de weg zitten — en dan zou de app hem
 *  aanraden een kaart te openen om kosten te ontlopen die hij toch al maakt. */
export function compareCardOffers(a: CardOfferRanking, b: CardOfferRanking): number {
  return (
    a.tripCostCents - b.tripCostCents ||
    Number(a.conditional) - Number(b.conditional) ||
    Number(!a.tripCostKnown) - Number(!b.tripCostKnown) ||
    Number(b.held) - Number(a.held)
  );
}

/** The catalogue's own words, reduced to the caveats that decide whether a
 *  cashback figure is money. Each clause is only claimed when the source text
 *  says it — this reads the conditions, it does not guess at them. */
export function cashbackCaveat(conditions: string | null | undefined): string | null {
  const c = String(conditions ?? "");
  if (!c) return null;
  const parts: string[] = [];
  if (
    /paid in cro|paid in gno|paid in crypto|in CRO\b|in GNO\b|Cryptoback|not euro|niet in euro/i.test(
      c,
    )
  ) {
    parts.push("wordt in crypto uitbetaald, niet in euro's");
  }
  if (/staking|stake|WXT locked|GNO in|tier gate|subscription|abonnement/i.test(c)) {
    parts.push("vereist een abonnement of vastgezette tokens");
  }
  if (
    /\bcap\b|cap:|cap of|spending cap|weekly spend|per month|per calendar month|maandlimiet/i.test(
      c,
    )
  ) {
    parts.push("geldt tot een maand- of weeklimiet");
  }
  if (/active until|until \d|temporary|tijdelijk|promo/i.test(c)) {
    parts.push("is een tijdelijke actie");
  }
  return parts.length === 0 ? null : `Deze cashback ${parts.join(", ")}.`;
}

/** The card kinds you can actually pay with. Savings and investment accounts
 *  carry a rate, not a surcharge, and have no business in this comparison. */
const SPENDABLE_KINDS = new Set(["betaalpas", "creditcard", "prepaid", "crypto"]);

/** Every covered card surcharge in the catalogue, cheapest first, each marked
 *  with whether he already holds it.
 *
 *  This is the answer to "it shows Revolut for the US, but Trading 212 is
 *  cheaper" (review item 8). The travel agent was right about his own cards and
 *  blind to everything else: `rankSpendOptions` iterates his accounts, so a
 *  card he does not hold could not appear however cheap. Both questions matter
 *  and they are not the same question, so both are answered — separately. */
/** His products, WITH the surcharge we already know for each. The fee is what
 *  tells his ING creditcard from an ING PlatinumCard: without it every ING
 *  credit card counts as possibly-his and the PlatinumCard's 0% — a real
 *  recommendation for an ING customer — is hidden by caution. */
export type HeldProduct = { provider: string; fxFeePct: number | null };

/** Catalogue rows that might be one of his. Shared by every market ranking, so
 *  "what could I open" means the same thing for a payment and for cash. */
function heldCatalogueIds(
  entries: readonly CatalogueEntryLike[],
  heldProducts: readonly HeldProduct[],
): Set<string> {
  const held = new Set<string>();
  for (const p of heldProducts) {
    const { entry, ambiguous } = catalogueProductFor(entries, p.provider, p.fxFeePct);
    if (entry) {
      held.add(entry.id);
      continue;
    }
    // Nothing to narrow with: every candidate might be his, and the
    // conservative reading is the right one — never offer a card he may already
    // carry as something to go and open.
    for (const e of ambiguous) held.add(e.id);
  }
  return held;
}

/* DE KAARTPRIJZEN KOMEN UIT accountCosts.ts.
 *
 * `productFeesById` stond hier, privé, en dat was het probleem: Optimalisatie
 * moest dezelfde vraag beantwoorden ("wat kost dit catalogusproduct om te
 * hebben") en kon er niet bij, dus matchte dat scherm op GELIJK id en miste
 * precies de twaalf kaart/pakket-paren die deze matcher koppelt — waaronder de
 * € 16,90 per maand van N26 Metal. Twee schermen die hetzelfde beweren over
 * dezelfde catalogus en het niet eens zijn. Hij hoort bij de rest van de
 * kostenkennis (eenheid, bron, `pricedOnItsOwn`), dus daar staat hij nu, met de
 * hele redenering achter de strikte match erbij.
 */

const NEEDS_PLAN_COST = { kind: "unknown", reason: "needs-another-product" } as const;

export function marketCardOffers(
  entries: readonly CatalogueEntryLike[],
  heldProducts: readonly HeldProduct[],
  /** Over hoeveel maanden de kaartkosten meetellen. Zie `TRAVEL_TRIP_MONTHS`. */
  tripMonths: number = TRAVEL_TRIP_MONTHS,
): CardOffer[] {
  const held = heldCatalogueIds(entries, heldProducts);
  const fees = productFeesById(entries);

  const offers: CardOffer[] = [];
  for (const e of entries) {
    if (!SPENDABLE_KINDS.has(String(e.kind ?? ""))) continue;
    const fx = coveredField(e, "fxFeePct");
    if (!fx) continue;
    const cashback = coveredField(e, "cashbackPct");
    const withdrawal = parseWithdrawalFee(fx.conditions);
    const isHeld = held.has(e.id);
    // Een product dat de uitgever niet meer verkoopt is een optie voor wie het heeft.
    if (!isHeld && closedToNewCustomers(e as AccountFeeEntryLike)) continue;
    // Geen abonnementsmodel hier: een tarief dat een abonnement nodig heeft, waarvan de
    // prijs niet in deze som zit, is een ondergrens en zegt dat erbij.
    const ratePlan = ratePlanOf(e.id);
    // His own card costs him nothing more (marginalHoldingCost). Not his: holding it
    // includes the plan its rate needs, whose price is not in the catalogue row, so the
    // cost is unknown, never the card's own zero.
    const holdingCost = marginalHoldingCost(
      ratePlan ? NEEDS_PLAN_COST : holdingCostOfProduct(fees.get(e.id)),
      isHeld,
    );
    const over = netBenefit({
      // Nul voordeel: hier wordt niets vergeleken, alleen de KOSTEN van deze kaart
      // over de horizon uitgerekend. Via `netBenefit` en niet met de hand, zodat
      // de horizonregel (naar boven afronden, ondergrens één periode) op één plek
      // staat en niet in elke rangschikking opnieuw.
      benefit: { kind: "one-off", cents: 0 },
      cost: holdingCost,
      horizonMonths: tripMonths,
    });
    // Onbekende kosten tellen als NIETS IN DIT GETAL — niet omdat ze nul zijn,
    // maar omdat er niets is om op te tellen. Daarom reist `tripCostKnown` mee:
    // dit bedrag is dan een ondergrens en mag nooit als de prijs van de reis
    // gepresenteerd worden. Ze op oneindig zetten zou de andere fout maken en de
    // halve catalogus onderaan gooien, inclusief de 0%-kaarten die de vergelijking
    // interessant maken.
    const holdingCents = over.kind === "gross-cost-unknown" ? 0 : over.costCents;
    offers.push({
      holdingCost,
      tripCostCents: surchargeCents(fx.value) + holdingCents,
      tripCostKnown: holdingCost.kind === "known",
      tripMonths,
      productId: e.id,
      product: e.product,
      bank: e.issuer ? issuerToBank(e.issuer) : "",
      kind: String(e.kind ?? ""),
      fxFeePct: fx.value,
      netCostPct: fx.value,
      cashbackPct: cashback?.value ?? null,
      cashbackNote: cashback ? cashbackCaveat(cashback.conditions) : null,
      withdrawal,
      withdrawalOnReference: withdrawalCost(withdrawal, TRAVEL_REFERENCE_WITHDRAWAL),
      conditional: FX_CONDITIONAL.test(fx.conditions ?? ""),
      capNote: ratePlan ? { kind: "needs-plan", plan: ratePlan.name } : fxCaveat(fx.conditions),
      conditions: fx.conditions,
      sourceUrl: fx.sourceUrl,
      asOf: fx.checkedAt,
      held: isHeld,
    });
  }
  // De volgorde staat in `compareCardOffers`, met de reden per regel. Hij staat
  // apart zodat de test de echte vergelijking kan aanroepen; sort is stabiel, dus
  // gelijke rijen houden hun catalogusvolgorde.
  return offers.sort(compareCardOffers);
}

/** A surcharge that only holds inside a limit. The vocabulary is the
 *  catalogue's own: "tot € 1.000 per maandelijkse incassoperiode", "buiten de
 *  maandelijkse vrije ruimte", "fair usage", "above the monthly free limit". */
const FX_CONDITIONAL =
  /tot\s*€|boven\s*€|daarna|per maand|per kalender|maandelijk|vrije ruimte|fair.?us|limiet|limit|cap|above|allowance|monthly|per calendar/i;

/** The condition in one line, so a capped rate can never be shown bare. */
export function fxCaveat(conditions: string | null | undefined): TravelCaveat | null {
  const c = String(conditions ?? "");
  if (!c || !FX_CONDITIONAL.test(c)) return null;
  const cap = c.match(
    /tot\s*€\s*[\d.,]+[^.;]*|above the monthly[^.;]*|buiten de maandelijkse[^.;]*/i,
  );
  return cap ? { kind: "capped", cap: cap[0].trim() } : { kind: "limited" };
}

/** What a switch would actually save on the reference spend, or null when there
 *  is nothing honest to claim: his own figure unknown, or the market's best no
 *  better than what he already carries. A zero-euro "saving" is noise.
 *
 *  `savingCents` IS EN BLIJFT BRUTO: het verschil in OPSLAG, want dat is wat een
 *  percentage zegt. Wat de kaart zelf kost staat in `net`, in de drie toestanden
 *  die er echt zijn — en dat veld is de enige plek waar het woord netto vandaan
 *  mag komen. De twee naast elkaar in plaats van één samengevoegd getal, omdat een
 *  kaart met onbekende kosten geen netto HEEFT en een bruto bedrag dat "netto"
 *  heet de fout is die netBenefit.ts bestaat om te voorkomen. */
export function offerSwitchGain(
  heldPct: number | null,
  offers: readonly CardOffer[],
): { best: CardOffer; savingCents: number; net: NetBenefit } | null {
  if (heldPct === null) return null;
  const best = offers.find((o) => !o.held);
  if (!best) return null;
  // Langs `surchargeCents`, hetzelfde rekenpad als `bestPayAdvice` gebruikt om de
  // winnaar te kiezen. Twee paden naar hetzelfde bedrag verschillen op de cent, en
  // dan kan de winnaar een "voordeel" van −1 cent krijgen.
  const savingCents = surchargeCents(heldPct) - surchargeCents(best.netCostPct);
  if (savingCents <= 0) return null;
  return {
    best,
    savingCents,
    net: netBenefit({
      benefit: { kind: "one-off", cents: savingCents },
      cost: best.holdingCost,
      horizonMonths: best.tripMonths,
    }),
  };
}

/* ---------- cash, across the whole market ---------- */

/** One catalogue product priced for CASH, whether or not he holds it.
 *
 *  Only rows whose withdrawal price the source actually STATES get in. An
 *  unproven price is not an offer — and the ones left out are reported by name
 *  through `WithdrawAdvice.unpricedOwn`, because a figure nobody mentions reads
 *  as "there is no charge". */
export type CashOffer = {
  productId: string;
  product: string;
  bank: string;
  fee: WithdrawalFee;
  costOnReference: number | null;
  effectivePct: number | null;
  sourceUrl: string;
  asOf: string;
  held: boolean;
  /** Wat de kaart kost om te hebben; nul als hij hem al heeft. Zelfde reden als
   *  bij `CardOffer` — zie `marginalHoldingCost`. */
  holdingCost: HoldingCost;
  /** Eén opname van € 200 PLUS de kaartkosten over `tripMonths`, in centen. Hier
   *  bijt de horizonregel het hardst: een kaart van € 4,45 per maand die één
   *  opname van € 6,30 gratis maakt, kost je € 4,45 om € 6,30 te besparen. Zonder
   *  de kaartprijs erbij zou dat een aanbeveling van € 6,30 heten. */
  tripCostCents: number;
  /** false als de kaartkosten onbekend zijn; `tripCostCents` is dan een ondergrens. */
  tripCostKnown: boolean;
  tripMonths: number;
};

/** Rank the catalogue on what one € 200 withdrawal costs, cheapest first.
 *
 *  This is review 3 item 3, and he is half right in a way worth keeping on
 *  screen: his ING betaalpas costs 4,9% on € 100 (€ 3,50 flat is most of it), so
 *  ING is indeed not the answer — but the answer we can PROVE is N26 Go or N26
 *  Metal at 0%, not Revolut, whose fee page prices no withdrawal at all. */
export function marketWithdrawOptions(
  entries: readonly CatalogueEntryLike[],
  heldProducts: readonly HeldProduct[],
  /** Over hoeveel maanden de kaartkosten meetellen. Zie `TRAVEL_TRIP_MONTHS`. */
  tripMonths: number = TRAVEL_TRIP_MONTHS,
): CashOffer[] {
  const held = heldCatalogueIds(entries, heldProducts);
  const fees = productFeesById(entries);
  const out: CashOffer[] = [];
  for (const e of entries) {
    if (!SPENDABLE_KINDS.has(String(e.kind ?? ""))) continue;
    // The withdrawal price lives inside the surcharge row's conditions, so an
    // uncovered surcharge means an unread document — same gate as the payment
    // ranking, for the same reason.
    const fx = coveredField(e, "fxFeePct");
    if (!fx) continue;
    const fee = parseWithdrawalFee(fx.conditions);
    const costOnReference = withdrawalCost(fee, TRAVEL_REFERENCE_WITHDRAWAL);
    if (!fee.known || costOnReference === null) continue;
    const isHeld = held.has(e.id);
    if (!isHeld && closedToNewCustomers(e as AccountFeeEntryLike)) continue;
    const holdingCost = marginalHoldingCost(holdingCostOfProduct(fees.get(e.id)), isHeld);
    const over = netBenefit({
      benefit: { kind: "one-off", cents: 0 },
      cost: holdingCost,
      horizonMonths: tripMonths,
    });
    out.push({
      productId: e.id,
      product: e.product,
      bank: e.issuer ? issuerToBank(e.issuer) : "",
      fee,
      costOnReference,
      effectivePct: withdrawalEffectivePct(fee, TRAVEL_REFERENCE_WITHDRAWAL),
      sourceUrl: fx.sourceUrl,
      asOf: fx.checkedAt,
      held: isHeld,
      holdingCost,
      // Zie de opmerking bij `marketCardOffers`: onbekende kosten tellen hier als
      // niets omdat er niets is om op te tellen, en `tripCostKnown` zegt dat.
      tripCostCents:
        Math.round(costOnReference * 100) +
        (over.kind === "gross-cost-unknown" ? 0 : over.costCents),
      tripCostKnown: holdingCost.kind === "known",
      tripMonths,
    });
  }
  // Goedkoopst over de hele reis eerst — de opname PLUS wat de kaart kost om te
  // hebben, want een kaart openen om één keer € 6,30 te besparen is geen advies als
  // die kaart € 4,45 per maand kost. Daarna dezelfde twee regels als bij het
  // betalen: geen tweede, voorwaardelijke opnameregel gaat voor, en bij gelijke
  // stand wint de prijs die we kunnen aantonen. Ties daarna houden catalogusvolgorde.
  return out.sort(
    (a, b) =>
      a.tripCostCents - b.tripCostCents ||
      Number(a.fee.caveat !== null) - Number(b.fee.caveat !== null) ||
      Number(!a.tripCostKnown) - Number(!b.tripCostKnown),
  );
}

/** THE ANSWER TO "WHICH CARD DO I PULL CASH OUT WITH". Same shape and the same
 *  rules as `PayAdvice`: a tie goes to the card he already carries, and the
 *  cards we cannot price are named rather than left out. */
export type WithdrawAdvice = {
  product: string;
  held: boolean;
  costOnReference: number | null;
  effectivePct: number | null;
  /** His own cheapest PROVEN card, for the comparison. */
  ownProduct: string | null;
  ownCostOnReference: number | null;
  /** BRUTO: wat één opname van € 200 goedkoper is. De kaartprijs zit hier niet in
   *  — zie `netSavingOnReference` en `benefit`. */
  savingOnReference: number | null;
  /** NETTO, en alleen als de kaartkosten bekend zijn. Null zodra dat niet zo is. */
  netSavingOnReference: number | null;
  holdingCost: HoldingCost | null;
  benefit: NetBenefit | null;
  tripMonths: number;
  /** HIS cards whose withdrawal price no source states. He believes Revolut wins
   *  here; we cannot prove it either way, and silence would read as agreement. */
  unpricedOwn: string[];
  caveat: string | null;
  sourceUrl: string | null;
  asOf: string | null;
};

export function bestWithdrawAdvice(
  own: readonly WithdrawOption[],
  market: readonly CashOffer[],
): WithdrawAdvice | null {
  const ownBest = own.find((o) => o.fee.known && o.costOnReference !== null) ?? null;
  const marketBest = market.find((o) => !o.held) ?? null;
  const unpricedOwn = own.filter((o) => !o.fee.known).map((o) => o.provider);
  if (!ownBest && !marketBest) return null;
  const tripMonths = marketBest?.tripMonths ?? TRAVEL_TRIP_MONTHS;

  // Zijn eigen kaart tegen de kaart die hij zou moeten OPENEN, en dus tegen de
  // opname PLUS de kaartprijs. Zijn eigen kaartprijs loopt toch al door, dus die
  // hoort hier niet bij — hetzelfde onderscheid als bij `bestPayAdvice`, en om
  // dezelfde reden: anders raadt de app hem aan een kaart te openen om kosten te
  // ontlopen die hij toch al maakt.
  const ownCents = ownBest ? Math.round(ownBest.costOnReference! * 100) : null;
  if (ownBest && (!marketBest || ownCents! <= marketBest.tripCostCents)) {
    return {
      product: ownBest.provider,
      held: true,
      costOnReference: ownBest.costOnReference,
      effectivePct: ownBest.effectivePct,
      ownProduct: ownBest.provider,
      ownCostOnReference: ownBest.costOnReference,
      savingOnReference: null,
      netSavingOnReference: null,
      holdingCost: null,
      benefit: null,
      tripMonths,
      unpricedOwn,
      caveat: ownBest.fee.caveat,
      sourceUrl: ownBest.sourceUrl,
      asOf: ownBest.asOf,
    };
  }
  const best = marketBest!;
  const savingCents = ownCents !== null ? ownCents - Math.round(best.costOnReference! * 100) : null;
  const saving = savingCents !== null && savingCents > 0 ? savingCents / 100 : null;
  const benefit =
    savingCents !== null && savingCents > 0
      ? netBenefit({
          benefit: { kind: "one-off", cents: savingCents },
          cost: best.holdingCost,
          horizonMonths: best.tripMonths,
        })
      : null;
  return {
    product: best.product,
    held: false,
    costOnReference: best.costOnReference,
    effectivePct: best.effectivePct,
    ownProduct: ownBest?.provider ?? null,
    ownCostOnReference: ownBest?.costOnReference ?? null,
    savingOnReference: saving,
    netSavingOnReference: benefit && benefit.kind === "net" ? benefit.netCents / 100 : null,
    holdingCost: best.holdingCost,
    benefit,
    tripMonths,
    unpricedOwn,
    caveat: best.fee.caveat,
    sourceUrl: best.sourceUrl,
    asOf: best.asOf,
  };
}

/** The cards whose withdrawal price no source states, named.
 *
 *  He thinks Revolut is the cheapest way to pin abroad. Revolut's fee page
 *  prices no withdrawal at all, and neither does Amex's — so we can neither
 *  confirm nor deny it. Leaving them out of the ranking without a word would
 *  read as "they charge nothing", which is the one reading that is certainly
 *  wrong. Deliberately avoids the word "gratis": nothing here is free.
 *
 *  `missing` carries the raw provider names — `nameSome` (Dutch) or its
 *  English equivalent joins them in the reader's language, and the
 *  singular/plural verb ("zegt"/"zeggen") is a render-layer decision on
 *  `missing.length`, same as every other pluralisation in this app. */
export type MissingCashNote = { kind: "none" } | { kind: "some"; missing: readonly string[] };

function missingCashNote(options: readonly WithdrawOption[]): MissingCashNote {
  const missing = options.filter((o) => !o.fee.known).map((o) => o.provider);
  return missing.length === 0 ? { kind: "none" } : { kind: "some", missing };
}

export type SmallWithdrawalPenalty =
  | { kind: "none" }
  | { kind: "penalised"; provider: string; smallEffectivePct: number };

/** `costOnReference`/`ownCostOnReference` are euros, matching `WithdrawAdvice`'s
 *  own unit — not cents. `extraCostVsWinner` is null exactly when the original
 *  "X duurder" clause was suppressed (no saving to name, or the winner is
 *  free), so the view only has to check it for null, not re-derive the
 *  suppression rule. */
export type OwnWithdrawalComparison =
  | { kind: "unknown" }
  | {
      kind: "known";
      ownProduct: string;
      ownCostOnReference: number;
      extraCostVsWinner: number | null;
    };

/** THE ONE SENTENCE ABOUT CASH, classified. Leads with the card and the euros,
 *  and names the small-withdrawal penalty when there is one — that penalty IS
 *  the advice: a flat € 3,50 is 1,75% on € 200 and 7% on € 50, so "pin minder
 *  vaak, meer per keer" is worth more than any card choice on this screen.
 *
 *  DE "eur"-ZIN IS EEN ANDERE DAN `PayHeadline`/`JourneyHeadline`/
 *  `ConvertStepNote`'s "eur" — dit scherm gaat over PINNEN, niet betalen, en de
 *  tekst zegt dat met zoveel woorden. Niet dezelfde copy-string hergebruiken. */
export type WithdrawalHeadline =
  | { kind: "eur" }
  | { kind: "no-accounts" }
  | { kind: "no-known-price"; missingCashNote: MissingCashNote }
  | {
      kind: "held";
      product: string;
      costOnReference: number;
      effectivePct: number | null;
      small: SmallWithdrawalPenalty;
      missingCashNote: MissingCashNote;
    }
  | {
      kind: "not-held";
      product: string;
      costOnReference: number;
      effectivePct: number | null;
      own: OwnWithdrawalComparison;
      holdingCost: HoldingCostClause;
      small: SmallWithdrawalPenalty;
      missingCashNote: MissingCashNote;
    };

export function withdrawalHeadline(
  options: readonly WithdrawOption[],
  currency: string | null,
  /** The rest of the market, priced for cash. With none, this is the same
   *  sentence about his own cards it always was. */
  market: readonly CashOffer[] = [],
): WithdrawalHeadline {
  // Every figure these tariffs state is a FOREIGN-currency withdrawal charge.
  // In euroland they simply do not apply, and quoting € 6,30 for a € 200
  // withdrawal in Spain would be advice that cannot be right where it appears.
  if (currency === "EUR") return { kind: "eur" };
  if (options.length === 0 && market.length === 0) return { kind: "no-accounts" };

  const advice = bestWithdrawAdvice(options, market);
  if (!advice) return { kind: "no-known-price", missingCashNote: missingCashNote(options) };

  // The flat-fee warning is about HIS card and stays on screen whoever wins the
  // ranking: "pin less often, more per time" is worth more than any card choice
  // here, and it would be lost if it only ever hung off the winner.
  const ownBest = options.find((o) => o.fee.known && o.costOnReference !== null) ?? null;
  const small: SmallWithdrawalPenalty =
    ownBest && ownBest.penalisesSmall && ownBest.smallEffectivePct !== null
      ? {
          kind: "penalised",
          provider: ownBest.provider,
          smallEffectivePct: ownBest.smallEffectivePct,
        }
      : { kind: "none" };

  if (advice.held) {
    return {
      kind: "held",
      product: advice.product,
      costOnReference: advice.costOnReference!,
      effectivePct: advice.effectivePct,
      small,
      missingCashNote: missingCashNote(options),
    };
  }
  // The cheapest PROVEN withdrawal is a card he does not carry. Say that in the
  // same breath as the euros, and keep what he CAN pin with on screen — the
  // point of the sentence is the difference between the two.
  const own: OwnWithdrawalComparison =
    advice.ownProduct === null
      ? { kind: "unknown" }
      : {
          kind: "known",
          ownProduct: advice.ownProduct,
          ownCostOnReference: advice.ownCostOnReference!,
          // The "X duurder" clause only earns its place when it is a DIFFERENT
          // number from the one just quoted; against a proven zero it repeats
          // itself.
          extraCostVsWinner:
            advice.savingOnReference === null || advice.costOnReference === 0
              ? null
              : advice.savingOnReference,
        };
  return {
    kind: "not-held",
    product: advice.product,
    costOnReference: advice.costOnReference!,
    effectivePct: advice.effectivePct,
    own,
    holdingCost: holdingCostClause(advice.product, advice.benefit, advice.holdingCost),
    small,
    missingCashNote: missingCashNote(options),
  };
}

/** One row per issuer, the cheapest it offers.
 *
 *  Four N26 plans and thirteen Amex cards would otherwise fill the list with
 *  near-identical rows, which is the same complaint as the duplicate bank rows
 *  in Valuta (review item 5): "just show one ING". The input is already sorted
 *  cheapest-first with unconditional figures ahead of capped ones, so keeping
 *  the first per issuer keeps the best one — and keeps it stable between
 *  renders. Rows with no issuer keep their own identity rather than piling into
 *  one nameless group. */
export function cheapestPerIssuer(offers: readonly CardOffer[]): CardOffer[] {
  const seen = new Set<string>();
  const out: CardOffer[] = [];
  for (const o of offers) {
    const key = o.bank || o.productId;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(o);
  }
  return out;
}
