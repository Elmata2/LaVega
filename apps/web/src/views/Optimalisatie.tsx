import { Fragment, useEffect, useMemo, useState } from "react";
import type {
  BusinessSavingsOffer,
  CardAdvice,
  CardRoles,
  EntityScope,
  Account,
  Tx,
  CatalogueEntryLike,
  LearnedFact,
  OwnAccounts,
  RateBenchmark,
  Rule,
  Subscription,
} from "@lavega/core";
import {
  activePromo,
  deriveCardRoles,
  BUSINESS_SAVINGS_OFFERS,
  businessSavingsOffersFor,
  planRateRange,
  merchantTallies,
  accountCosts,
  accountGroup,
  hasStatedCatalogueCard,
  accountLabel,
  accountNamesProduct,
  accountReturns,
  cashbackPctOf,
  CATALOGUE_KINDS_FOR,
  factEntry,
  heldCashbackOf,
  isSpendable,
  lastTermsCheckedForIssuer,
  optimiseReturns,
  productOf,
  TRAVEL_AGENT,
  detectSubscriptions,
  subscriptionPriceIncreases,
  subscriptionOverlaps,
  subscriptionCoverage,
  analyzeInterest,
  keptRate,
  accountType,
  STATED_CARD_NOT_CREDIT,
  STATED_CARD_OTHER,
  NL_SAVINGS_RATES,
  RATES_AS_OF,
  bookableAirlines,
  MR_NL_BUSINESS_GOLD,
  MR_NL_TERMS,
  cardSpendBasis,
  cashbackSwitchGain,
  marketCashbackOptions,
  holdingCostOfProduct,
  netBenefit,
  productFeesById,
} from "@lavega/core";
import { createRatesProvider, type RatesResult } from "@lavega/adapters";
import { CATALOGUE_RATES, CATALOGUE_ENTRIES } from "../catalogue-rates";
import { getCashbackAssumptionEnabled } from "../settings";
import { formatEuroIn, localeTag } from "../format.js";
import { useAppLocale } from "../appLocale.js";
import {
  optimiseCopy,
  formatPercentIn,
  formatPercentRangeIn,
  formatEuroWholeIn,
  formatIsoDateIn,
  type OptimalisatieCopy,
  type Segment,
} from "../copy/optimise.js";
import type { Locale } from "../locale.js";
import Module, { ModulePeriod } from "../components/Module";
import ModuleGrid from "../components/ModuleGrid";
import ToonMeer from "../components/ToonMeer";
import Badge from "../components/ui/Badge.js";
import { abroadFlagFor, cardAdviceCopy } from "../copy/cardAdvice.js";
import { planFmt } from "../copy/plan/shared.js";
import { planShellCopy } from "../copy/plan/index.js";
import {
  buildHeldCards,
  catalogueIdByAccount,
  ownCardFacts,
  packagesOfBank,
  statedPackageOf,
} from "../plan/heldCards";
import { yearlyFee } from "../plan/statedCards";
import { linkedDebitCards, withLinkedDebitCards } from "../plan/ownCards";
import { statedHeldRows, type StatedAnswers } from "../plan/optimalisatieStated";
import Button from "../components/ui/Button.js";
import CardLink from "../components/ui/CardLink.js";
import OptimalisatieCardVerdict from "../plan/OptimalisatieCardVerdict.js";
import IssueFlag from "../components/ui/IssueFlag.js";
import BestSetupTable from "../components/optimise/BestSetup.js";
import {
  buildBestSetup,
  comparisonRole,
  percentOf,
  tipSpendBaseCents,
  type CardAccountRef,
  type OfferPick,
  type OwnProduct,
  type PackagePick,
  type SavingsPick,
  type SetupMiles,
} from "../components/optimise/bestSetupModel.js";
import { bankPickOf } from "../components/optimise/bankPick.js";
import type { TileFormat } from "../components/optimise/cardTileModel.js";
import { nextChargeDate } from "../components/optimise/subscriptionRows.js";

import { Table, TableWrap, Th, Td } from "../components/ui/Table.js";
import "../styles/views.css";

/* Optimalisatie — rebalanced (UI review, 2026-08-16).
 *
 * Two changes, both his words:
 *   1. "the reasoning must be explicit and end in a number" — every interest
 *      suggestion is now one sentence that names the account, its rate, the
 *      bank that pays more, and the euros per year that follow from it.
 *   2. subscriptions much larger, the savings-rate part smaller and the two
 *      roughly equal in weight — hence the two-column grid instead of a short
 *      subscriptions card above a rate card with three tables.
 *
 * The thin/empty subscriptions state is INFORMATIVE, not seeded: it counts what
 * LaVega actually saw in his own transactions and explains the pattern it looks
 * for. The worked example is behind a disclosure and labelled as an example; it
 * is never written to the vault.
 *
 * APP REVIEW 2 (20 August) — three removals and one reshape, all his call:
 *   - woonlasten is GONE. The derivation was right; the tile was not acted on,
 *     and this screen is about subscriptions and rates.
 *   - the prijsstijging and dubbele-functie tiles render only when they have a
 *     number to report. "Don't render an empty one." The check is still stated,
 *     in one clause in the Abonnementen footer, so an absent tile cannot read as
 *     an absent check.
 *   - Cashback now has the Rente module's three beats: what your own best card
 *     would return, what the best card we can PROVE returns, and the difference
 *     in euros on a base he recognises. The base is the plan's card-payable spend
 *     (`cardSpendBasis`), the same figure "Jouw plan" prices its cards on. */

// Where to fetch the public rate benchmark. Set VITE_RATES_URL to your rates
// service; in dev it defaults to the local Hono server (run `bun --filter @lavega/server dev`).
// Unset in prod => no fetch, offline snapshot. Only public data is requested.
const RATES_URL: string | undefined =
  import.meta.env.VITE_RATES_URL ??
  (import.meta.env.DEV ? "http://localhost:8787/api/rates" : undefined);

type OptimalisatieProps = {
  txs: Tx[];
  accounts: Account[];
  /** Categorisation inputs. The cashback base counts SPENDING, so it has to
   *  exclude his own transfers — a sweep to savings is not consumption — and
   *  that needs the same rules and own-account set every other categorised view
   *  uses. Core's `accountReturns` takes them for the same reason. */
  rules: Rule[];
  own: OwnAccounts;
  asOf: string;
  /** Which half the shell is in. Business-only content (curated business savings) shows in "business". */
  entityScope?: EntityScope;
  /** Injectable for tests; the bundled curated list is the default. */
  businessOffers?: readonly BusinessSavingsOffer[];
  /** What the agents have learned, for the cashback figures. Keyed by
   *  productOf(), the same key the travel agent uses. */
  facts: readonly LearnedFact[];
  /** The product catalogue, for the market-wide cashback ranking. Injectable so
   *  a test can state its own market instead of asserting against whatever the
   *  catalogue happened to hold that morning; the bundled one is the default and
   *  App.tsx passes nothing. */
  entries?: readonly CatalogueEntryLike[];
  /** De vergelijkingsrentes waar het scherm mee BEGINT, injecteerbaar om dezelfde
   *  reden als `entries`: een test moet zijn eigen markt kunnen stellen in plaats
   *  van te beweren tegen wat de ingebakken tabel die ochtend toevallig bevatte.
   *  Hier is er nog een reden bij, en die is bindend: alleen catalogusrentes
   *  dragen een `productId`, en dus alleen zij kunnen aan een PRIJS gekoppeld
   *  worden — en die komen in de app pas binnen via het effect hieronder, dat een
   *  statische render niet draait. Zonder dit haakje was de nettoberekening van de
   *  rentemodule op dit scherm niet te testen. App.tsx geeft niets mee. */
  initialRates?: readonly RateBenchmark[];
  /** What the intake wizard was told about cards. Optional: without it the
   *  screen reads connected accounts only, exactly as before. Connected data
   *  always beats these answers; they only mark and explain cards the screen
   *  cannot see. */
  stated?: StatedAnswers;
  /** Opens Rekeningen, where a card that is not connected is connected. */
  onOpenAccounts?: () => void;
  /** The plan's own card advice (`plan.sections.cards.figures.advice`), the one
   *  "Jouw plan" shows. The credit-card block prints it and computes nothing.
   *  Null or absent while the plan loads: the block shows nothing yet. */
  cardAdvice?: CardAdvice | null;
  /** Who pays and who pays abroad, from the same plan figures as `cardAdvice`. */
  cardRoles?: CardRoles | null;
  /** Stores the card the user names for a connected card account (the plan's
   *  writer). Absent: the "Welke kaart is dit?" question is not asked. */
  onSaveStatedCard?: (accountKey: string, cardId: string) => Promise<void>;
  /** Stores the yearly fee the user types for a card account (the plan's writer). */
  onSaveCardFee?: (accountKey: string, cents: number | undefined) => Promise<void>;
  /** Saves which package of a bank the person has (`statedPackages`). */
  onPickPackage?: (bank: string, id: string) => Promise<void>;
  /** The intake wizard is not started (`wizardFirst`): the card advice waits and
   *  an invitation to the questions stands in its place, as on "Jouw plan". */
  wizardFirst?: boolean;
  /** Opens the intake wizard. */
  onStartIntake?: () => void;
  onRateCommit?: (key: string, value: string) => void;
};

const euro = (locale: Locale, cents: number) => formatEuroIn(locale, cents / 100);
const pct = (locale: Locale, p: number) => formatPercentIn(locale, p);

function MilesBlock({
  miles,
  c,
  locale,
  testId,
}: {
  miles: SetupMiles;
  c: OptimalisatieCopy["setup"];
  locale: Locale;
  testId: string;
}) {
  const m = c.miles;
  const nf = new Intl.NumberFormat(localeTag(locale));
  const n = (v: number) => nf.format(v);
  return (
    <dd className="col-span-2 m-0">
      <details data-testid={testId}>
        <summary className="cursor-pointer text-muted">
          {m.summary(n(miles.points), miles.cardName)}
        </summary>
        <p className="cell-sub">{m.asIf}</p>
        <ul className="m-0 mb-[var(--sp-2)] list-none p-0">
          {miles.results.map((r) => {
            const p = r.partner;
            const figure =
              r.kind === "units" ? m.units(n(r.units), p.unit) : m.belowMin(n(r.minPoints));
            const airlines = bookableAirlines(p);
            if (airlines.kind === "hotel")
              return (
                <li
                  key={p.id}
                  className="flex justify-between gap-[var(--sp-4)] py-1"
                  data-testid={`setup-miles-${p.id}`}
                >
                  <span>{p.name}</span>
                  <span className="tabular-nums">{figure}</span>
                </li>
              );
            return (
              <li key={p.id} className="py-1" data-testid={`setup-miles-${p.id}`}>
                <details>
                  <summary className="cursor-pointer">
                    <span className="inline-flex w-[calc(100%-1.25rem)] justify-between gap-[var(--sp-4)] align-top">
                      <span>{p.name}</span>
                      <span className="tabular-nums">{figure}</span>
                    </span>
                  </summary>
                  <div className="cell-sub" data-testid={`setup-miles-${p.id}-airlines`}>
                    <p className="m-0">{airlines.airlines.join(", ")}</p>
                    <p className="m-0">
                      <a href={airlines.sourceUrl} target="_blank" rel="noreferrer">
                        {m.alliance(
                          airlines.alliance,
                          new URL(airlines.sourceUrl).host.replace(/^www\./, ""),
                          airlines.asOf,
                        )}
                      </a>
                    </p>
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
        <p className="cell-sub" data-testid="setup-miles-fee">
          {m.fee}
          <br />
          {m.source(MR_NL_TERMS.sourceUrl, MR_NL_TERMS.asOf)}
        </p>
        {miles.cardId === "american-express-business-gold-card" && (
          <p className="cell-sub" data-testid="setup-miles-business">
            {m.business}
            <br />
            {m.source(MR_NL_BUSINESS_GOLD.sourceUrl, MR_NL_BUSINESS_GOLD.asOf)}
          </p>
        )}
        <p className="cell-sub">{m.source(miles.sourceUrl, miles.asOf)}</p>
      </details>
    </dd>
  );
}

const renderSegments = (segments: Segment[]) =>
  segments.map((s, i) => (
    <Fragment key={i}>{typeof s === "string" ? s : <strong>{s.bold}</strong>}</Fragment>
  ));

/** The promo badge in the benchmark table.
 *
 *  `promoNote` is a clause QUOTED from the bank's own Dutch terms, so it is
 *  shown only to a Dutch reader — the same rule the headline sentence already
 *  applies a few hundred lines up, and for the same reason. An English reader
 *  gets the fact rebuilt from the structured rate, which is what the quote was
 *  evidence for in the first place. `null` means there is no promo at all. */
export const promoBadgeLabel = (locale: Locale, r: RateBenchmark): string | null => {
  const bd = optimiseCopy[locale].optimalisatie.interest.benchmarkDetails;
  const quoted = r.promoNote?.trim();
  if (locale === "nl") return quoted ? quoted : r.promo ? bd.promoPlain : null;
  if (!quoted && !r.promo) return null;
  return r.standardRatePct === undefined
    ? bd.promoPlain
    : bd.promoThen(pct(locale, r.standardRatePct));
};

/** A worked example of the subscriptions table. Explicitly NOT his data: it is
 *  rendered behind a disclosure, labelled, and never saved anywhere. Seeding
 *  rows into the vault to make the block look full would put numbers he cannot
 *  trust next to numbers he can. */
const EXAMPLE_SUBS = [
  { name: "Netflix", monthly: 1599, last: 1599, change: 0.14 },
  { name: "Spotify", monthly: 1199, last: 1199, change: 0.09 },
  { name: "Adobe Creative Cloud", monthly: 6899, last: 6899, change: 0 },
  { name: "Odido", monthly: 3500, last: 3500, change: -0.05 },
] as const;

/* ── DE PERIODESCHAKELAAR OP ABONNEMENTEN ─────────────────────────────────
 *
 * Hier stond overal "per maand" als vaste eenheid, en die vaste eenheid verborg
 * TWEE STILLE OMREKENINGEN die allebei fout waren. Gemeten, niet beredeneerd:
 *
 *  1. DE JAARKOLOM WAS `monthlyCents * 12`, en `monthlyCents` is bij een
 *     jaarabonnement zelf al een deling: core rekent `bedrag × 30 / ritme`. Een
 *     abonnement van € 120,00 per jaar kwam daardoor uit op € 9,86 per maand en
 *     op € 118,32 per jaar — terwijl het bedrag dat op zijn afschrift staat
 *     € 120,00 is. Een kolom die "per jaar" heet en het jaarbedrag mist met
 *     € 1,68, terwijl het jaarbedrag het énige is dat werkelijk is afgeschreven.
 *  2. DE PRIJSSTIJGINGSZIN REKENDE ELK VERSCHIL × 12. `fromCents`/`toCents` zijn
 *     de afgeschreven bedragen in hun eigen ritme, dus een verhoging van € 10,00
 *     op een JAARabonnement werd gemeld als "€ 120,00 per jaar extra". Twaalf
 *     keer te veel, op de regel die hem juist moet laten opzeggen.
 *
 * Allebei dezelfde fout: rekenen met een getal dat al een omrekening wás. Dus
 * geldt hier de regel die `accountCosts` in packages/core al aanhoudt met
 * `period` en `perYearDerived` — ER WORDT NERGENS STIL OMGEREKEND:
 *
 *   - er wordt altijd gerekend vanaf `lastAmountCents`, het bedrag dat ÍS
 *     afgeschreven, en nooit vanaf een afgeleide;
 *   - is de getoonde eenheid niet die van de afschrijving, dan draagt de cel de
 *     som zichtbaar mee ("12 × € 9,99", "€ 120,00 ÷ 12") — precies zoals de
 *     kostentabel verderop `perYearDerived` toont;
 *   - en de eenheid van de afschrijving verdwijnt NOOIT achter de schakelaar:
 *     de kolom "Op je afschrift" staat er in elke stand, met het ritme erbij.
 *
 * DE DRIE STANDEN, en waarom er geen vierde is. "Per kwartaal" is overwogen en
 * afgewezen: maand en jaar zijn de eenheden die de rest van deze app draagt
 * (`FeePeriod` in accountCosts is letterlijk `"maand" | "jaar"`), en een vierde
 * eenheid toevoegen die nergens anders bestaat maakt van elke vergelijking met
 * de kosten- en rentemodules weer een omrekening. */

export type SubPeriod = "eigen" | "maand" | "jaar";

// Labels used to live here as Dutch strings; `copy/optimise.ts`'s
// `subscriptions.periods` owns them now, so this is just the order.
export const SUB_PERIODS: SubPeriod[] = ["eigen", "maand", "jaar"];

/** Hoeveel MAANDEN één afschrijving beslaat, per ritme dat de detector kent
 *  (CADENCE_BANDS in core). Kalendermaanden, geen dagen: een maandabonnement
 *  wordt twaalf keer per jaar afgeschreven en niet 365/30 = 12,17 keer. Op die
 *  dagbenadering ging het mis — zie de kop hierboven.
 *
 *  Het spiegelt `FEE_PERIOD_MONTHS` in accountCosts, en om dezelfde reden: "een
 *  jaar is twaalf maanden" hoort op één plek te staan, zodat een zesde ritme er
 *  hier bijkomt en niet in elke aanroeper. */
export const CADENCE_MONTHS: Readonly<Record<number, number>> = {
  30: 1,
  61: 2,
  91: 3,
  182: 6,
  365: 12,
};

/** Het ritme in woorden, met een terugval die het ritme noemt in plaats van het
 *  te verzwijgen. Op moduleniveau zodat de tabel, de zinnen en de tests hem
 *  delen.
 *
 *  De namen komen uit `copy/optimise` en niet uit core: een ritme is een getal
 *  in dagen, hoe het heet is een zin en die hoort aan deze kant van de grens. */
export const cadenceName = (days: number, locale: Locale): string => {
  const c = optimiseCopy[locale].optimalisatie.subscriptions.cadence;
  if (days === 30) return c.maandelijks;
  if (days === 61) return c.tweemaandelijks;
  if (days === 91) return c.perKwartaal;
  if (days === 182) return c.halfjaarlijks;
  if (days === 365) return c.jaarlijks;
  return c.elkeNDagen(days);
};

/** Een bedrag in de gevraagde eenheid — of de mededeling dat het niet kan.
 *
 *  Een unie en geen `cents: number | null`, om dezelfde reden als
 *  `AccountCostTotal` in packages/core: dat laatste nodigt uit tot `?? 0`, en
 *  een abonnement waarvan we het ritme niet kennen mag nooit als € 0,00 in een
 *  som of in een kolom belanden. */
export type SubAmount =
  | {
      kind: "bedrag";
      /** In centen, in de gevraagde eenheid. */
      cents: number;
      /** true als `cents` ONZE rekensom is en niet het bedrag dat is afgeschreven. */
      derived: boolean;
      /** Die rekensom in woorden ("12 × € 9,99"), of null als er niets is
       *  omgerekend. Hier gemaakt en niet in de JSX, zodat beide takken zonder
       *  render te controleren zijn. */
      sum: string | null;
    }
  | {
      /** Het ritme zit niet in CADENCE_MONTHS, dus omrekenen zou raden zijn. */
      kind: "onbekend-ritme";
      cadenceDays: number;
    };

/** Reken `cents`, afgeschreven op ritme `cadenceDays`, om naar `period`.
 *
 *  Naar JAAR wordt alleen VERMENIGVULDIGD (12/1, 12/2, 12/3, 12/6, 12/12 zijn
 *  allemaal hele getallen), dus dat bedrag is exact. Naar MAAND wordt gedeeld en
 *  dus afgerond, en precies daarom draagt die cel `derived` en de som: € 120,00
 *  per jaar is € 10,00 per maand, maar dat tientje staat op geen enkel
 *  afschrift. */
export function amountInPeriod(
  cents: number,
  cadenceDays: number,
  period: SubPeriod,
  locale: Locale = "nl",
): SubAmount {
  if (period === "eigen") return { kind: "bedrag", cents, derived: false, sum: null };
  const months = CADENCE_MONTHS[cadenceDays];
  if (months === undefined) return { kind: "onbekend-ritme", cadenceDays };
  if (period === "jaar") {
    const times = 12 / months;
    return {
      kind: "bedrag",
      cents: cents * times,
      derived: times !== 1,
      sum: times === 1 ? null : `${times} × ${euro(locale, cents)}`,
    };
  }
  return {
    kind: "bedrag",
    cents: Math.round(cents / months),
    derived: months !== 1,
    sum: months === 1 ? null : `${euro(locale, cents)} ÷ ${months}`,
  };
}

/** Wat één abonnement in de gekozen eenheid kost. Altijd vanaf het AFGESCHREVEN
 *  bedrag (`lastAmountCents`) en nooit vanaf `monthlyCents` — dat laatste is
 *  zelf al een omrekening, en rekenen met een omrekening is hoe de jaarkolom
 *  € 1,68 kwijtraakte. */
export function subAmountIn(
  sub: Subscription,
  period: SubPeriod,
  locale: Locale = "nl",
): SubAmount {
  return amountInPeriod(sub.lastAmountCents, sub.cadenceDays, period, locale);
}

export type SubTotal = {
  cents: number;
  /** De eenheid waarin het totaal staat, en die de zin eromheen moet noemen. */
  unit: "maand" | "jaar";
  /** Abonnementen die NIET in dit totaal zitten omdat hun ritme niet om te
   *  rekenen was. Geteld en niet stil als nul meegeteld — een totaal met een gat
   *  erin hoort te zeggen dat het een gat heeft. */
  onbekend: number;
};

/** Het totaal van een lijst, in één eenheid.
 *
 *  "Zoals afgeschreven" valt hier terug op het JAARBEDRAG, en dat is geen
 *  slordigheid maar de enige mogelijkheid: een totaal heeft een gedeelde noemer
 *  nodig, en een maandbedrag bij een jaarbedrag optellen levert een getal op dat
 *  niets betekent. Dezelfde afweging die `accountFees` maakt als het op het
 *  jaarbedrag sorteert. De zin eromheen noemt `unit`, dus de lezer ziet welke
 *  noemer het geworden is. */
export function subsTotalIn(subs: readonly Subscription[], period: SubPeriod): SubTotal {
  const unit = period === "maand" ? "maand" : "jaar";
  let cents = 0;
  let onbekend = 0;
  for (const s of subs) {
    const a = subAmountIn(s, unit);
    if (a.kind !== "bedrag") {
      onbekend++;
      continue;
    }
    cents += a.cents;
  }
  return { cents, unit, onbekend };
}

/** "kaart" of "rekening" (het ding), en welke opbrengst tegenover de kosten
 *  staat — een KIND per product/module in plaats van vrije tekst, zodat een
 *  nieuwe aanroeper geen Nederlands woord meer kan doorgeven waar de andere
 *  taal een vertaalde zin verwacht. Dit verving `noun`/`gainWord`/`costWord`
 *  als losse string-props, die letterlijk waren gespleten in een al-vertaalde
 *  template (`productCost.costLine.heading`, `.noRecommendation.body`). */

/** What LaVega actually saw in the outflows, so an empty subscriptions list is
 *  a measurement rather than a shrug. Nothing here is stored; it is counted off
 *  the transactions already on screen. */
function outflowFacts(txs: Tx[]) {
  const byMerchant = new Map<string, number>();
  let outflows = 0;
  let first = "";
  let last = "";
  for (const t of txs) {
    if (t.date && (first === "" || t.date < first)) first = t.date;
    if (t.date && t.date > last) last = t.date;
    if (t.amount >= 0) continue;
    outflows++;
    const key = t.counterparty.trim().toLowerCase();
    byMerchant.set(key, (byMerchant.get(key) ?? 0) + 1);
  }
  let repeated = 0;
  for (const n of byMerchant.values()) if (n >= 2) repeated++;
  return { outflows, merchants: byMerchant.size, repeated, first, last };
}

export default function Optimalisatie({
  txs,
  accounts,
  rules,
  own,
  asOf,
  entityScope = "personal",
  businessOffers = BUSINESS_SAVINGS_OFFERS,
  facts,
  entries = CATALOGUE_ENTRIES,
  initialRates,
  stated,
  onOpenAccounts,
  cardAdvice,
  cardRoles,
  onSaveStatedCard,
  onSaveCardFee,
  onPickPackage,
  wizardFirst = false,
  onStartIntake,
  onRateCommit,
}: OptimalisatieProps) {
  const [locale] = useAppLocale();
  const c = optimiseCopy[locale].optimalisatie;
  const shownBusinessOffers = businessSavingsOffersFor(entityScope, businessOffers);
  const subs = useMemo(() => detectSubscriptions(txs), [txs]);
  const increases = useMemo(() => subscriptionPriceIncreases(subs), [subs]);
  const overlaps = useMemo(() => subscriptionOverlaps(subs), [subs]);

  /* De eenheid waarin de abonnementen worden getoond. "Per maand" is de stand
     waarin dit scherm altijd stond, dus dat blijft de opening — de schakelaar
     voegt keuze toe en verplaatst niemand. Zie de kop bij SUB_PERIODS voor wat
     er wel en niet mag verschuiven als hij wisselt. */
  const [subPeriod, setSubPeriod] = useState<SubPeriod>("maand");

  /* Gesorteerd op het MAANDBEDRAG, in élke stand. Twee redenen om dat vast te
     zetten in plaats van op de getoonde eenheid te sorteren: per maand en per
     jaar geven exact dezelfde volgorde (het jaarbedrag is twaalf keer het
     maandbedrag, voor elke rij), en op "zoals afgeschreven" sorteren zou de
     lijst herschikken zodra hij wisselt — dat leest als ruis waar hij een
     eenheid verwachtte te zien veranderen.
     Kern's eigen volgorde staat op `monthlyCents`, en dat is de dagbenadering
     die hierboven is afgeschaft; op de duurdere-per-jaar-maar-lagere-monthlyCents
     rij zou de lijst dus niet meer aflopend lezen in de cijfers die ernaast
     staan. `key` breekt gelijke bedragen, net als in core, zodat er niets
     verspringt tussen twee renders. */
  const subRows = useMemo(() => {
    const perMaand = (x: Subscription) => {
      const a = subAmountIn(x, "maand");
      // -1 is een sorteerplek en geen bedrag: een onbekend ritme zakt naar
      // onderen in plaats van als nul tussen de echte bedragen te gaan staan.
      return a.kind === "bedrag" ? a.cents : -1;
    };
    return [...subs].sort((a, b) => perMaand(b) - perMaand(a) || a.key.localeCompare(b.key));
  }, [subs]);

  const subTotal = useMemo(() => subsTotalIn(subs, subPeriod), [subs, subPeriod]);
  /* Hoeveel rijen er in DEZE stand een rekensom onder zich hebben staan. Dat
     getal hoort in het label van de opgevouwen regel: wie hem dichtlaat moet
     nog steeds weten dat er is omgerekend. */
  const omgerekend = useMemo(
    () =>
      subRows.filter((x) => {
        const a = subAmountIn(x, subPeriod);
        return a.kind === "bedrag" && a.derived;
      }).length,
    [subRows, subPeriod],
  );
  /* De eenheid waarin die rekensommen staan, of null in de stand waarin er per
     definitie niets is omgerekend. Expliciet null en geen terugval op "maand":
     een stand als "maand" lezen omdat het toevallig niet uitmaakt is precies het
     soort stille aanname dat hier verderop al een keer € 1,68 heeft gekost. */
  const omgerekendUnit: "maand" | "jaar" | null = subPeriod === "eigen" ? null : subPeriod;
  const seen = useMemo(() => outflowFacts(txs), [txs]);

  // Why a subscription can be MISSING. His Simeo is the case: a charge that
  // repeats every three months cannot be recognised in two months of statements,
  // no matter how the detector is tuned. Core measures which cadences the data
  // can carry at all (`subscriptionCoverage`) — this view only says it out loud,
  // so an empty list is a stated limit rather than a shrug.
  const coverage = useMemo(() => subscriptionCoverage(txs), [txs]);

  /* De chips per abonnement: een prijsstijging of een dubbele dienst, kort op het
     scherm en met de hele zin als `detail`. De zinnen volgen de eenheid van het
     TOTAAL en niet de stand "zoals afgeschreven": ze tellen op en vergelijken, en
     daar heb je een gedeelde noemer voor nodig. Het verschil wordt NIET × 12
     gerekend: een stijging op een jaarabonnement is een jaarbedrag. */
  const rowChips = useMemo(() => {
    const map = new Map<string, { kind: "price" | "duplicate"; label: string; detail: string }[]>();
    const push = (
      key: string,
      chip: { kind: "price" | "duplicate"; label: string; detail: string },
    ) => map.set(key, [...(map.get(key) ?? []), chip]);
    const unit = subTotal.unit;
    const perUnit = c.common.perUnit(unit);
    for (const p of increases) {
      const extra = amountInPeriod(p.toCents - p.fromCents, p.sub.cadenceDays, unit, locale);
      const base = {
        name: p.sub.name,
        fromAmount: euro(locale, p.fromCents),
        toAmount: euro(locale, p.toCents),
        changePct: Math.round(p.changePct * 100),
        unit: perUnit,
      };
      push(p.sub.key, {
        kind: "price",
        label: c.lean.subs.priceUp(Math.round(p.changePct * 100)),
        detail: c.subscriptions.increaseSentence(
          extra.kind === "bedrag"
            ? { ...base, extra: { amount: euro(locale, extra.cents), sum: extra.sum ?? undefined } }
            : { ...base, cadence: cadenceName(p.sub.cadenceDays, locale) },
        ),
      });
    }
    for (const o of overlaps) {
      const samen = subsTotalIn(o.subs, unit);
      const grootste = o.subs.reduce((best, x) => {
        const a = subAmountIn(x, unit);
        const b = subAmountIn(best, unit);
        return (a.kind === "bedrag" ? a.cents : -1) > (b.kind === "bedrag" ? b.cents : -1)
          ? x
          : best;
      }, o.subs[0]!);
      const opzegbaar = subAmountIn(grootste, unit, locale);
      const detail = c.subscriptions.overlapSentence({
        count: o.subs.length,
        functionName: o.function,
        names: o.subs.map((x) => x.name).join(" + "),
        total: euro(locale, samen.cents),
        unit: c.common.perUnit(samen.unit),
        cancelAmount: opzegbaar.kind === "bedrag" ? euro(locale, opzegbaar.cents) : undefined,
      });
      for (const x of o.subs)
        push(x.key, { kind: "duplicate", label: c.lean.subs.duplicate, detail });
    }
    return map;
  }, [increases, overlaps, subTotal.unit, c, locale]);

  /* Wat de afschriften wel en niet kunnen laten zien, als één teken. De volledige
     zin staat erachter; zonder geschiedenis of met een ritme dat nog niet te zien
     is, is "niets gevonden" iets anders dan "kon niets vinden". */
  const coverageFlag = (() => {
    const cc = c.subscriptions.coverage;
    if (coverage.historyDays > 0 && coverage.hiddenCadences.length === 0) return null;
    const detail =
      coverage.historyDays === 0
        ? cc.noHistory
        : cc
            .withHistory({
              days: coverage.historyDays,
              first: coverage.firstDate,
              last: coverage.lastDate,
              cadences:
                coverage.visibleCadences.map((d) => cadenceName(d, locale)).join(", ") ||
                cc.cadencesFallback,
            })
            .map((x) => (typeof x === "string" ? x : x.bold))
            .join("") +
          cc.hiddenSuffix(
            coverage.hiddenCadences
              .map((h) => cc.hiddenCadenceItem(cadenceName(h.cadenceDays, locale), h.needsDays))
              .join(", "),
          );
    return (
      <div className="mb-[var(--sp-2)]">
        <IssueFlag
          data-testid="subscription-coverage"
          label={c.lean.subs.limited}
          detail={detail}
        />
      </div>
    );
  })();

  // WOONLASTEN REMOVED 20 Aug (app review 2). The derivation was right — core's
  // `resolveHousingCost` read the rent off his own transactions — and it still
  // belongs somewhere; it does not belong on the screen about subscriptions and
  // interest, where it was a fifth tile he never acted on. `resolveHousingCost`
  // stays in core, unused here on purpose.

  // Fetch the public rate benchmark (live -> cache -> bundled). Starts from the
  // bundled snapshot so the tab renders instantly, then upgrades to live/cache.
  const provider = useMemo(
    () => createRatesProvider({ url: RATES_URL, catalogueRates: CATALOGUE_RATES }),
    [],
  );
  const [rates, setRates] = useState<RatesResult>({
    rates: [...(initialRates ?? NL_SAVINGS_RATES)],
    asOf: RATES_AS_OF,
    source: "bundled",
  });
  useEffect(() => {
    let alive = true;
    provider.getRates().then((r) => alive && setRates(r));
    return () => {
      alive = false;
    };
  }, [provider]);

  /* DE GEPRIJSDE CATALOGUS, één keer opgebouwd en door alle drie de modules
     gedeeld. `productFeesById` is dezelfde matcher die het reisblok gebruikt: hij
     koppelt de KAARTrij aan de PAKKETrij waar de prijs op staat (n26-metal-betaalpas
     draagt de 0% opslag, n26-metal de € 16,90 per maand). Op gelijk id matchen —
     wat dit scherm deed — miste precies die veertien paren, en dan zei het scherm
     "kosten onbekend" over een bedrag dat één rij verderop in de catalogus staat.
     Eén matcher en geen tweede kopie: twee kopieën lopen op een dag uit elkaar. */
  const fees = useMemo(() => productFeesById(entries), [entries]);

  // `fees` gaat mee naar core: de rente-aanbeveling wijst naar een REKENING, en
  // die kan zelf geld kosten. Zonder deze kaart komt `interest.net` terug als
  // "kosten onbekend" — zichtbaar, en niet als een stille nul.
  const interest = useMemo(
    () => analyzeInterest(accounts, txs, rates.rates, asOf, undefined, fees),
    [accounts, txs, rates, asOf, fees],
  );
  // The rate the winner still pays once its action ends: what every euro figure on
  // this screen is measured against. Never null while `best` exists — bestRate only
  // ranks rows whose kept rate is known.
  const keptBest = interest.best === null ? null : keptRate(interest.best);

  // Two rates on two bases, from the accounts he already holds. Core owns the
  // whole derivation. Credit cards are not in this ranking: which credit card is
  // better is the plan's verdict (`cardAdvice`).
  const allReturns = useMemo(
    () => accountReturns(accounts, txs, rules, own, facts, rates.rates, asOf),
    [accounts, txs, rules, own, facts, rates, asOf],
  );
  const returns = useMemo(
    () => allReturns.filter((r) => accountType(r.account) !== "Creditcard"),
    [allReturns],
  );
  const { actions } = useMemo(() => optimiseReturns(returns), [returns]);
  const routing = actions.filter((a) => a.kind === "route-spending");
  const spendable = returns.filter((r) => isSpendable(r.account));

  /* ── DE AANNAME, ÉÉN KEER GELEZEN ──────────────────────────────────────────
     Een voorkeur, dus localStorage en geen kluisgegeven; met lege deps zodat één
     render niet halverwege van antwoord verandert. De schakelaar staat in Profiel
     en dit scherm wordt bij tabwissel opnieuw opgebouwd, dus een omzetting is
     meteen te zien. */
  const assumptionOn = useMemo(() => getCashbackAssumptionEnabled(), []);

  /* WAT WE VAN ELKE EIGEN KAART WETEN, met de hardheid erbij (review 4, punt 22).
     Dit vervangt de oude `r.cashbackPct !== null`-filter, en dat is precies de
     wijziging: een gewone ING-betaalpas kwam daar niet doorheen, terwijl het
     antwoord op de vraag "hoeveel cashback?" bij die kaart gewoon nul is. Wat er
     NIET verandert: de nul draagt overal zijn label mee — zie `HeldCashback`. */
  const heldCashback = useMemo(
    () =>
      spendable.map((r) => {
        const product = productOf(r.account);
        const fact = factEntry(facts, TRAVEL_AGENT, product, "cashbackPct");
        // Een gesteld cijfer wint altijd van een aanname, of het nu van hem komt
        // of van de reisagent. Dat is dezelfde rangorde als `upsertFacts`, en het
        // is ook de reden dat de feedbackmodule in Profiel werkt: één correctie
        // daar zet deze regel om.
        const kind = accountType(r.account) === "Creditcard" ? "creditcard" : "betaalpas";
        const k = heldCashbackOf({
          issuer: r.account.bank ?? "",
          kind,
          productName: product,
          fact:
            r.cashbackPct !== null && fact
              ? { pct: r.cashbackPct, source: fact.source, updatedAt: fact.updatedAt }
              : null,
          assumptionOn,
          // De peildatum komt van de catalogusrijen van DEZE bank in DIT soort
          // product. Zijn eigen kaart heeft geen rij, dus zonder deze omweg heet
          // elke aanname over zijn eigen kaarten voor altijd "nog nooit
          // nagekeken" en zegt de jaarlijkse herzieningsmelding niets meer.
          lastCheckedAt: lastTermsCheckedForIssuer(
            entries,
            r.account.bank ?? "",
            CATALOGUE_KINDS_FOR[kind],
          ),
        });
        return { account: r.account, product, spend: r.spend, k };
      }),
    [spendable, facts, assumptionOn, entries],
  );

  const alleTallies = useMemo(() => merchantTallies(txs).filter((t) => t.charges > 1), [txs]);
  const tallies = useMemo(
    () => alleTallies.filter((t) => t.excluded !== "woonlast"),
    [alleTallies],
  );
  /* WOONLASTEN BLIJVEN VAN DIT SCHERM AF, en dat is niet mijn keuze maar de
     zijne: het Woonlasten-blok is op zijn verzoek uit Optimalisatie verdwenen
     (review 2), en er staat een test op dat de huur hier niet meer opduikt. Die
     test ving mijn eerste versie, waarin de tabel zijn woningstichting weer
     terugbracht — en waarin de reden bovendien naar dat verwijderde blok wees,
     een plek die niet meer bestaat.

     Ze worden geteld en niet verzwegen: een diagnose die stil rijen weglaat is
     precies het soort halve waarheid dat dit scherm moet bestrijden. */
  const woonlastenWeggelaten = useMemo(
    () => alleTallies.filter((t) => t.excluded === "woonlast").length,
    [alleTallies],
  );

  /* WHAT HE TOLD THE WIZARD, AFTER WHAT IS CONNECTED. A stated card that no
     connected account stands in for is a held row with unknown cashback: never a
     figure, never a zero, and never the baseline of a "you gain" claim. The
     stated answers are personal, so the business half does not read them. */
  // A debit account the catalogue cannot name is the stated debit card of its bank when the
  // plan's card list says so (`linkedDebitCards`): that card is then its catalogue row here too.
  const linked = useMemo(
    () =>
      linkedDebitCards({
        accounts: accounts.filter(isSpendable),
        entries,
        statedDebit: entityScope === "business" ? [] : (stated?.debit ?? []),
      }),
    [accounts, entries, stated, entityScope],
  );
  const statedRows = useMemo(
    () =>
      stated === undefined || entityScope === "business"
        ? []
        : statedHeldRows(stated, accounts, entries).filter(
            (r) => ![...linked.values()].includes(r.id),
          ),
    [stated, accounts, entries, entityScope, linked],
  );
  /* CARD DEBT IS THE PLAN'S WORD, not a second reading of the wizard answers:
     `advice.ignoresInterest`. Offers are no longer hidden by it; only the
     "route your spending to another card" lines still step aside, because
     moving spending onto a card is the wrong nudge while a balance is carried. */
  const cardsInScope = entityScope !== "business";
  const waitsForWizard = cardsInScope && wizardFirst;
  const showCardAdvice = cardsInScope && !waitsForWizard && cardAdvice != null;
  const carriesDebt = showCardAdvice && cardAdvice.ignoresInterest;

  /* WHAT HE COULD OPEN, not only what he holds. Valuta ranks every bank and the
     travel agent already offers alternatives; this module was the last one asking
     "which of YOUR accounts is best", which is a fair question and not the one
     that finds the four percent he described — Trading 212 at 1,5% cashback and
     3,5% savings against an ING at 0% and 1,5%. */
  /* CREDIT CARDS ARE NOT RANKED HERE. Which credit card is better, and by how
     much, is `advice.verdict` of the plan, printed by the card block below. This
     ranking is for the debit, prepaid and crypto cards the plan does not judge. */
  const cashbackOffers = useMemo(() => {
    const creditIds = new Set(entries.filter((e) => e.kind === "creditcard").map((e) => e.id));
    return marketCashbackOptions(entries).filter((o) => !creditIds.has(o.productId));
  }, [entries]);
  /* DE BESTE EIGEN KAART, MET ZIJN HARDHEID ERAAN VAST. Niet los een getal, want
     dan is de nul op het scherm niet meer van een gemeten nul te onderscheiden en
     is de hele voorzorg weg.

     GELIJKSPEL GAAT NAAR HET GEMETEN CIJFER. Twee kaarten op 0% waarvan er één
     een bron heeft en één een aanname: dan hoort de bron op het scherm. Het
     bedrag is hetzelfde; het verhaal erachter niet. */
  const bestHeld = useMemo(() => {
    let best: (typeof heldCashback)[number] | null = null;
    let bestPct = -1;
    for (const h of heldCashback) {
      const p = cashbackPctOf(h.k);
      if (p === null) continue;
      const harder = p === bestPct && h.k.tier === "gemeten" && best?.k.tier !== "gemeten";
      if (best === null || p > bestPct || harder) {
        best = h;
        bestPct = p;
      }
    }
    return best;
  }, [heldCashback]);
  const bestHeldCashback = bestHeld === null ? null : cashbackPctOf(bestHeld.k);
  /* ÉÉN UITGAVENBASIS. De tip rekent op dezelfde uitgaven als het plan: de met een
     kaart te betalen uitgaven van `cardAdvice` (`cardSpendBasis`), alleen wanneer ze
     gemeten zijn. Niet op alle uitgaande betalingen van de rekeningen: huur, belasting
     en overboekingen zijn niet met een kaart te betalen. Een opgegeven bedrag (een
     bovengrens) of geen uitgaven geeft geen basis, dus geen bedrag. Wat al op een
     creditcard staat gaat eraf: het wordt met het debitpercentage vermenigvuldigd, en
     het plan prijst dat tegen de creditcard. */
  const spendBasis = useMemo(
    () => (showCardAdvice ? cardSpendBasis(cardAdvice) : null),
    [showCardAdvice, cardAdvice],
  );
  const yearlySpendCents = useMemo(
    () =>
      spendBasis === null
        ? null
        : tipSpendBaseCents(
            spendBasis,
            allReturns
              .filter((r) => accountType(r.account) === "Creditcard")
              .map((r) => ({
                perYearCents: r.spend.perYearCents,
                observedDays: r.spend.observedDays,
              })),
          ),
    [spendBasis, allReturns],
  );

  const bestOffer = cashbackOffers[0];
  const cashbackUpgrade = useMemo(
    () =>
      yearlySpendCents === null
        ? null
        : cashbackSwitchGain(bestHeldCashback, bestOffer, yearlySpendCents),
    [bestHeldCashback, bestOffer, yearlySpendCents],
  );
  const routed = carriesDebt ? undefined : routing[0];
  const accountsLink = onOpenAccounts ? (
    <CardLink onClick={onOpenAccounts}>{c.cashback.stated.openAccounts}</CardLink>
  ) : null;

  /* De vaste kosten van de rekeningen zelf (`accountCosts`): de jaarkosten per
     product in de vergelijking. */
  const costs = useMemo(() => accountCosts(accounts, entries), [accounts, entries]);
  const costRows = costs.rows;
  /* The Bank line prices a payment account by the package the person stated for its bank: the
     stated package id is the account's stated catalogue id, which `accountCosts` reads as a known
     product. The card columns keep `costs` as it is. */
  const bankCostRows = useMemo(
    () =>
      entityScope === "business"
        ? []
        : accountCosts(
            accounts.map((a) => {
              if (
                accountGroup(a) !== "betaalrekening" ||
                !a.bank ||
                hasStatedCatalogueCard(a) ||
                costRows.some((r) => r.account.key === a.key && r.cost.kind === "known")
              )
                return a;
              const pkg = statedPackageOf({
                bank: a.bank,
                statedPackageIds: stated?.packages ?? [],
                entries,
              });
              return pkg === null ? a : { ...a, statedCardId: pkg.id };
            }),
            entries,
          ).rows,
    [accounts, entries, stated, entityScope, costRows],
  );

  /* ── WAT DE AANGERADEN CASHBACKKAART ZELF KOST ────────────────────────────
   *
   * De cashbackmodule rekende alleen aan de OPBRENGST: 2% tegen 1,5% op wat hij
   * uitgeeft, en dan een bedrag per jaar. De helft die je niet ziet is degene die
   * je pakt — een kaart die € 5 per maand kost en € 3 oplevert is achteruit, en
   * dat stond hier nergens. `netBenefit` doet de aftrek.
   *
   * HIER IS GEEN HORIZON NODIG, en dat is geen slordigheid maar het verschil met
   * het reisblok. Cashback is TERUGKEREND (elke maand opnieuw) en de kaartprijs
   * ook, dus opbrengst en kosten staan al in dezelfde eenheid en gaan schoon van
   * elkaar af. Bij een reis is het voordeel eenmalig en de prijs terugkerend, en
   * dan moet er een periode bij — vandaar dat travel.ts wél een horizon meegeeft.
   * `netBenefit` rekent de eenheid naar de GROFSTE van de twee (hier het jaar) en
   * nooit naar de fijnste: van een jaarprijs een maandprijs maken is een bedrag
   * verzinnen dat in geen enkel document staat.
   *
   * DE MATCH LOOPT VIA `productFeesById` EN NIET OP GELIJK ID. Hij matchte hier
   * eerst alleen op een rij met dezelfde id, en dat was de veilige kant maar niet
   * de goede: staat de prijs van een kaart op de rij van het PAKKET waarin ze zit
   * (N26 Metal, alle bunq- en Revolut-plannen), dan vonden we hem niet en bleef
   * het "onbekend" — terwijl het bedrag één rij verderop in dezelfde catalogus
   * staat en het reisblok het wél las. Twee schermen die hetzelfde beweren over
   * dezelfde catalogus en het niet eens zijn. De matcher is daarom uit travel.ts
   * naar accountCosts.ts verhuisd en wordt hier gebruikt in plaats van nagebouwd. */
  const cashbackNet = useMemo(() => {
    if (cashbackUpgrade === null) return null;
    // De prijs van de kaart die de vergelijking hierboven NOEMT, en niet die van
    // de eerste rij van de ranglijst: dat zijn vandaag dezelfde kaart, maar als
    // dat ooit uit elkaar loopt hoort de prijs bij de kaart in de zin te staan en
    // niet bij een andere.
    const fee = fees.get(cashbackUpgrade.best.productId) ?? null;
    return netBenefit({
      benefit: { kind: "recurring", cents: cashbackUpgrade.extraPerYearCents, period: "jaar" },
      cost: holdingCostOfProduct(fee),
    });
  }, [cashbackUpgrade, fees]);

  /** The tile flag for a card LaVega cannot identify scrolls to the question. */
  const focusIdentify = () => {
    const ask = document.querySelector<HTMLElement>('[data-testid="plan-card-identify"]');
    ask?.scrollIntoView?.({ block: "center" });
    ask?.querySelector<HTMLElement>("input, button, select")?.focus();
  };

  /* ── DE KAARTEN ALS TEGELS ────────────────────────────────────────────────
   * Wat LaVega van elke kaart weet, in dezelfde kaartvorm als het Kaarten-blok op
   * Home. Een feit dat we niet hebben is `null` en wordt een teken dat naar de
   * plek leidt waar het in te vullen is; het is nooit een nul. De cijfers komen
   * uit core en uit het plan, niets wordt hier opnieuw gerekend. */
  const tileFmt = useMemo<TileFormat>(
    () => ({
      eur: (cents) => euro(locale, cents),
      pct: (p) => pct(locale, p),
      num: (n) => String(n).replace(".", locale === "nl" ? "," : "."),
    }),
    [locale],
  );
  const setup = useMemo(() => {
    const rateOf = new Map(interest.accountRates.map((ar) => [ar.account.key, ar]));
    const heldOf = new Map(heldCashback.map((h) => [h.account.key, h]));
    // One resolver for a held card's catalogue facts: the plan's own (`buildHeldCards`).
    const planOf = new Map(
      buildHeldCards({
        accounts: withLinkedDebitCards(accounts, linked),
        facts,
        entries,
        rewards: [],
        assumptionOn,
      }).map((x) => [x.accountKey, x]),
    );
    const own: OwnProduct[] = [];
    const cardAccounts: CardAccountRef[] = [];
    const creditRow = new Set(entries.filter((e) => e.kind === "creditcard").map((e) => e.id));
    const cardIds = showCardAdvice
      ? catalogueIdByAccount(
          accounts.filter((a) => {
            const r = comparisonRole(a);
            return r === "credit" || r === "current";
          }),
          entries,
        )
      : null;
    // The bank's own packages to pick from, with the stated one preselected while the account's
    // cost is not known by other means. Used by the card column and the Bank line.
    const packagePickFor = (bank: string, costKnown: boolean): PackagePick | undefined => {
      if (entityScope === "business") return undefined;
      const options = packagesOfBank(bank, entries).flatMap((e) => {
        const fee = yearlyFee(e);
        return fee?.billed === undefined
          ? []
          : [
              {
                id: e.id,
                label: c.setup.packageOption(
                  e.product,
                  euro(locale, fee.billed.cents),
                  fee.billed.period,
                ),
              },
            ];
      });
      if (options.length === 0) return undefined;
      const pkg = statedPackageOf({
        bank,
        statedPackageIds: stated?.packages ?? [],
        entries,
      });
      return {
        bank,
        options,
        ...(pkg !== null && !costKnown ? { selectedId: pkg.id } : {}),
      };
    };
    for (const a of accounts) {
      /* Every account that pays or earns gets a column, whatever its balance or
         whether spend was measured (see `comparisonRole`). A credit card the
         plan's advice speaks for is matched to its tile in the model. */
      const role = comparisonRole(a);
      if (role === null) continue;
      const h = heldOf.get(a.key);
      /* A card is a credit card when its kind says so OR when the matcher resolves
         it to a credit-card catalogue row (an ICS/Visa account with no type reads
         as a payment account): one card, one column. */
      const matched = cardIds?.get(a.key) ?? null;
      if (cardIds !== null && (role === "credit" || (matched !== null && creditRow.has(matched)))) {
        const cardId = matched;
        cardAccounts.push({
          key: a.key,
          name: h?.product || accountLabel(a),
          cardId,
          identify:
            cardId === null &&
            a.statedCardId !== STATED_CARD_OTHER &&
            a.statedCardId !== STATED_CARD_NOT_CREDIT,
          ...(a.annualFeeCents === undefined ? {} : { annualFeeCents: a.annualFeeCents }),
        });
        continue;
      }
      const cost = costRows.find((r) => r.account.key === a.key)?.cost;
      const plan = planOf.get(a.key);
      // The package the person stated for this bank prices a card the bank includes in it.
      const pkg =
        entityScope === "business"
          ? null
          : statedPackageOf({
              bank: a.bank,
              statedPackageIds: stated?.packages ?? [],
              entries,
            });
      const held = ownCardFacts({
        // Deliberate: a fee typed for an account the catalogue does not know is not used here
        // (it is not the package price; cardFeeShared.test.tsx holds this contract).
        typedFeeCents: plan?.catalogueId == null ? undefined : a.annualFeeCents,
        costYearlyCents: cost?.kind === "known" ? cost.amount.perYearCents : null,
        plan,
        statedPackageCents: pkg?.yearlyCents ?? null,
      });
      const pick =
        a.bank === undefined ? undefined : packagePickFor(a.bank, cost?.kind === "known");
      const k = held.cashback ?? h?.k;
      own.push({
        key: a.key,
        role,
        name: h?.product || accountLabel(a),
        balanceCents: a.balance === null ? null : (rateOf.get(a.key)?.balanceCents ?? 0),
        spendYearCents: h?.spend.perYearCents ?? null,
        spendable: h !== undefined,
        feeYearlyCents: held.feeYearlyCents,
        cardId: catalogueIdByAccount([a], entries).get(a.key) ?? null,
        cashbackPct: k === undefined ? null : cashbackPctOf(k),
        cashbackAssumed: k?.tier === "aangenomen",
        fxFeePct: held.fxFeePct,
        ratePct: rateOf.get(a.key)?.ratePct ?? null,
        rateSource: rateOf.get(a.key)?.source ?? "unknown",
        conditions: cost?.kind === "known" ? cost.conditions : null,
        ...(pick === undefined ? {} : { packagePick: pick }),
      });
    }
    const savings: SavingsPick | null =
      interest.best !== null && interest.net !== null && keptBest !== null
        ? {
            bank: interest.best.bank,
            product: interest.best.product,
            keptPct: keptBest,
            movedBalanceCents: interest.suggestions.reduce((n, x) => n + x.balanceCents, 0),
            ownInterestMovedCents: interest.suggestions.reduce(
              (n, x) => n + percentOf(x.balanceCents, x.ratePct),
              0,
            ),
            extraPerYearCents: interest.totalExtraPerYearCents,
            net: interest.net,
            ownRateEstimated: interest.suggestions.some((x) => {
              const src = rateOf.get(x.account.key)?.source;
              return src === "benchmark" || src === "assumed";
            }),
            conditions: interest.best.conditions ?? null,
            sourceUrl: interest.best.sourceUrl ?? null,
            asOf: interest.best.asOf ?? rates.asOf,
            heldKey: (() => {
              const fee =
                interest.best.productId === undefined ? null : fees.get(interest.best.productId);
              if (fee === null || fee === undefined) return null;
              return accounts.find((a) => accountNamesProduct(a, fee))?.key ?? null;
            })(),
          }
        : null;
    const offer: OfferPick | null =
      cashbackUpgrade !== null && cashbackNet !== null && bestHeldCashback !== null
        ? {
            product: cashbackUpgrade.best.product,
            bank: cashbackUpgrade.best.bank,
            pct: cashbackUpgrade.best.cashbackPct,
            conditions: cashbackUpgrade.best.conditions,
            conditional: cashbackUpgrade.best.conditional,
            spendMonths: spendBasis?.months ?? 0,
            sourceUrl: cashbackUpgrade.best.sourceUrl,
            asOf: cashbackUpgrade.best.asOf,
            ownCashbackCents: percentOf(yearlySpendCents ?? 0, bestHeldCashback),
            extraPerYearCents: cashbackUpgrade.extraPerYearCents,
            net: cashbackNet,
          }
        : null;
    const r0 = routed;
    return buildBestSetup({
      copy: c,
      fmt: tileFmt,
      own,
      cardAccounts,
      cardIdByAccount: new Map(cardAccounts.map((x) => [x.key, x.cardId])),
      advice: showCardAdvice ? cardAdvice : null,
      // Without the plan's roles (a caller that has only the advice): the same derivation, the
      // card in use unknown, so no "keep paying" and no abroad answer.
      roles: showCardAdvice
        ? (cardRoles ??
          deriveCardRoles({
            advice: cardAdvice,
            foreign: { kind: "unknown", reason: "main-rate" },
            cardInUseId: null,
            switchTargetFxConditional: false,
          }))
        : null,
      stated: statedRows.map((r) => ({
        id: r.id,
        kind: r.kind,
        label: r.label,
        feeYearlyCents: r.card.fee === null ? null : r.card.fee.amount.perYearCents,
        cashbackPct: cashbackPctOf(r.card.cashback),
      })),
      savings,
      offer,
      bank:
        entityScope === "business"
          ? null
          : bankPickOf(
              bankCostRows,
              (b) => packagePickFor(b, false),
              new Set(cardAccounts.map((x) => x.key)),
            ),
      routing: r0 === undefined ? null : { toKey: r0.to.key, toBank: r0.to.bank, toPct: r0.toPct },
      abroadFlag:
        showCardAdvice && cardRoles?.abroad.kind === "unknown"
          ? abroadFlagFor(
              cardAdviceCopy[locale].verdictBlock.roles,
              cardRoles.abroad,
              planFmt(locale),
            )
          : null,
      payCaveatFlag: cardAdviceCopy[locale].verdictBlock.roles.payCaveatFlag,
    });
  }, [
    accounts,
    facts,
    assumptionOn,
    entries,
    interest,
    rates.asOf,
    fees,
    keptBest,
    heldCashback,
    costRows,
    bankCostRows,
    showCardAdvice,
    cardAdvice,
    cardRoles,
    statedRows,
    stated,
    entityScope,
    linked,
    cashbackUpgrade,
    cashbackNet,
    bestHeldCashback,
    yearlySpendCents,
    spendBasis,
    routed,
    c,
    locale,
    tileFmt,
  ]);

  return (
    <>
      <div className="flex items-baseline justify-between gap-[var(--sp-4)] flex-wrap pb-[var(--sp-2)] mt-[var(--sp-5)] mb-[var(--sp-4)] border-b border-b-line first:mt-0">
        <h2 className="m-0 font-body text-[1.5rem] font-semibold tracking-[-0.01em] text-ink">
          {c.header.title}
        </h2>
        <span className="eyebrow flex-none">{c.header.eyebrow}</span>
      </div>

      <div className="kpi-row">
        <div className="kpi highlight">
          <div className="kpi-label">{c.kpis.subscriptions.label}</div>
          <div className="kpi-value">{subs.length}</div>
          {/* Volgt de schakelaar, want "/mnd" laten staan naast een tabel in
              jaarbedragen is een scherm dat het met zichzelf oneens is. De
              eenheid staat er voluit bij en niet als afkorting: dit is de tegel
              die hij als eerste leest. */}
          <div className="eyebrow">
            {c.kpis.subscriptions.eyebrow(
              euro(locale, subTotal.cents),
              c.common.perUnit(subTotal.unit),
              subTotal.onbekend,
            )}
          </div>
        </div>
        {/* Only when there is something to report. A tile reading 0 is a module
            telling you it has nothing to say, and it costs a column to say it —
            "don't render an empty one". The CHECK is still reported, in one
            clause in the Abonnementen footer, so an absent tile cannot read as
            an absent check. */}
        {increases.length > 0 && (
          <div className="kpi">
            <div className="kpi-label">{c.kpis.priceIncreases.label}</div>
            <div className="kpi-value text-warn">{increases.length}</div>
            <div className="eyebrow">{c.kpis.priceIncreases.eyebrow}</div>
          </div>
        )}
        {overlaps.length > 0 && (
          <div className="kpi">
            <div className="kpi-label">{c.kpis.overlaps.label}</div>
            <div className="kpi-value text-warn">{overlaps.length}</div>
            <div className="eyebrow">{c.kpis.overlaps.eyebrow}</div>
          </div>
        )}
      </div>

      <ModuleGrid
        className="grid-2 grid-cols-2 [@container(max-width:900px)]:grid-cols-1"
        label={c.header.gridLabel}
      >
        {/* ── Abonnementen: een lijst, geen tabel ───────────────────────── */}
        <Module
          span={2}
          title={c.subscriptions.title}
          height="tall"
          period={
            subs.length > 0 ? (
              <ModulePeriod
                value={subPeriod}
                options={SUB_PERIODS.map((value) => ({
                  value,
                  label: c.subscriptions.periods[value],
                }))}
                onChange={(v) => setSubPeriod(v as SubPeriod)}
                label={c.subscriptions.periodAriaLabel}
              />
            ) : undefined
          }
        >
          {/* Wat het zicht beperkt, als teken met de hele zin erachter. Eén ritme
              dat de afschriften nog niet kunnen dragen (een kwartaalbedrag heeft
              een volle periode nodig) is geen fout in de lijst maar een grens van
              het zicht, en dat blijft zo te lezen. */}
          {coverageFlag}

          {subs.length === 0 ? (
            <div className="border border-dashed border-line rounded-[var(--r)] bg-surface-2 p-[var(--sp-4)]">
              <p className="m-0 mb-[var(--sp-3)] last:mb-0">
                <strong>{c.subscriptions.empty.heading}</strong>
                {seen.outflows === 0
                  ? c.subscriptions.empty.noOutflows
                  : renderSegments(
                      c.subscriptions.empty.withOutflows({
                        outflows: seen.outflows,
                        merchants: seen.merchants,
                        repeated: seen.repeated,
                        dateRange:
                          seen.first && seen.last
                            ? c.subscriptions.empty.dateRange(seen.first, seen.last)
                            : "",
                      }),
                    )}
              </p>
              {/* DRIE EN NIET TWEE: de maandband eist minstens DRIE afschrijvingen
                  (CADENCE_BANDS in subscriptions.ts: minOcc 3 voor 30 dagen, 2 voor
                  kwartaal, halfjaar en jaar). De regels staan achter een plooi:
                  het zijn de eisen van de detector, geen nieuws. */}
              <ToonMeer summary={c.subscriptions.empty.rulesIntro}>
                <ul className="m-0 pl-[1.1rem] text-muted text-[0.88rem]">
                  {c.subscriptions.empty.rules.map((rule) => (
                    <li className="mb-[var(--sp-1)]" key={rule}>
                      {rule}
                    </li>
                  ))}
                </ul>
              </ToonMeer>

              {/* WAT DE DETECTOR ZELF ZAG, per ontvanger: de meting achter "nul
                  abonnementen". Deelt de grondslag met de detector, dus wat hier
                  staat is wat hij zag. */}
              {tallies.length > 0 && (
                <ToonMeer summary={c.subscriptions.empty.talliesSummary(tallies.length)}>
                  <TableWrap>
                    <Table cards>
                      <thead>
                        <tr>
                          {c.subscriptions.empty.talliesTableHeaders.map((h, i) => (
                            <Th key={h} numeric={i >= 1 && i <= 4}>
                              {h}
                            </Th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {tallies.map((t) => (
                          <tr key={`${t.merchant}-${t.label}`}>
                            <Td>{t.label || c.subscriptions.empty.noNameFallback}</Td>
                            <Td numeric>{t.charges}</Td>
                            <Td numeric>{euro(locale, t.totalCents / 100)}</Td>
                            <Td numeric>
                              {t.medianGapDays === null
                                ? c.subscriptions.empty.reasonFallback
                                : c.subscriptions.empty.gapDaysSuffix(t.medianGapDays)}
                            </Td>
                            <Td numeric>
                              {t.amountCv === null
                                ? c.subscriptions.empty.reasonFallback
                                : t.amountCv.toFixed(2)}
                            </Td>
                            <Td>
                              {t.excluded === null
                                ? c.subscriptions.empty.includedYes
                                : t.excluded === "overboeking-of-persoon"
                                  ? c.subscriptions.empty.excludedTransferOrPerson
                                  : c.subscriptions.empty.excludedNoName}
                            </Td>
                            <Td>{t.reason ?? c.subscriptions.empty.reasonFallback}</Td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </TableWrap>
                  <p className="cell-sub">
                    {c.subscriptions.empty.talliesFootnote}
                    {woonlastenWeggelaten > 0 && (
                      <>
                        {" "}
                        {woonlastenWeggelaten === 1
                          ? c.subscriptions.empty.housingExcludedOne
                          : c.subscriptions.empty.housingExcludedMany(woonlastenWeggelaten)}
                        {c.subscriptions.empty.housingExcludedTail}
                      </>
                    )}
                  </p>
                </ToonMeer>
              )}
              {/* De stap die hier echt iets oplost: de rekening waar ze vanaf gaan
                  ontbreekt meestal. Het teken opent Rekeningen. */}
              <div className="mt-[var(--sp-3)]">
                <IssueFlag
                  data-testid="subscriptions-missing-account"
                  label={c.lean.subs.missingAccount}
                  detail={c.subscriptions.empty.missingAccountNote}
                  {...(onOpenAccounts ? { onFix: onOpenAccounts } : {})}
                />
              </div>
              <details className="mt-[var(--sp-3)] p-[var(--sp-3)] border border-dashed border-line rounded-sm">
                <summary className="cursor-pointer text-muted text-[0.85rem]">
                  {c.subscriptions.empty.demoDisclosureSummary}
                </summary>
                <Badge className="inline-block mt-[var(--sp-3)] mb-[var(--sp-2)]">
                  {c.subscriptions.empty.demoBadge}
                </Badge>
                <TableWrap>
                  <Table cards className="opacity-75">
                    <thead>
                      <tr>
                        <Th>{c.subscriptions.empty.demoTableHeaders[0]}</Th>
                        <Th>{c.subscriptions.empty.demoTableHeaders[1]}</Th>
                        <Th numeric>{c.subscriptions.empty.demoTableHeaders[2]}</Th>
                        <Th numeric>{c.subscriptions.empty.demoTableHeaders[3]}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {EXAMPLE_SUBS.map((s, i) => (
                        <tr key={s.name}>
                          <Td
                            data-label={c.subscriptions.empty.demoTableHeaders[0]}
                            style={{ fontWeight: 600 }}
                          >
                            {s.name}
                          </Td>
                          <Td data-label={c.subscriptions.empty.demoTableHeaders[1]}>
                            <Badge>{c.subscriptions.empty.demoCategories[i]}</Badge>
                          </Td>
                          <Td numeric data-label={c.subscriptions.empty.demoTableHeaders[2]}>
                            {euro(locale, s.monthly)}
                          </Td>
                          <Td
                            numeric
                            className={
                              s.change > 0 ? "text-neg" : s.change < 0 ? "text-pos" : undefined
                            }
                            data-label={c.subscriptions.empty.demoTableHeaders[3]}
                          >
                            {s.change === 0
                              ? c.subscriptions.empty.demoNoChange
                              : `${s.change > 0 ? "+" : ""}${Math.round(s.change * 100)}%`}
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </TableWrap>
              </details>
            </div>
          ) : (
            <>
              {/* HET TOTAAL IN DE KOP, in de eenheid die hij koos. Eén eenheid en
                  niet twee: "samen X per maand, Y per jaar" met Y = X × 12 miste het
                  bedrag dat werkelijk is afgeschreven. */}
              <div className="flex items-baseline justify-between gap-[var(--sp-3)] flex-wrap mb-[var(--sp-2)]">
                <p
                  className="m-0 font-body text-[1.25rem] text-ink"
                  data-testid="subscription-total"
                >
                  {c.lean.subs.total(
                    subs.length,
                    euro(locale, subTotal.cents),
                    c.common.perUnit(subTotal.unit),
                  )}
                </p>
                <span className="flex items-center gap-2 flex-wrap">
                  {subTotal.onbekend > 0 && (
                    <IssueFlag
                      data-testid="subscription-unknown-rhythm"
                      label={c.lean.subs.unknownRhythm(subTotal.onbekend)}
                      detail={c.lean.subs.unknownRhythmDetail(subTotal.onbekend)}
                    />
                  )}
                  {increases.length === 0 && overlaps.length === 0 && (
                    <span className="cell-sub">{c.lean.subs.noChanges}</span>
                  )}
                </span>
              </div>

              {/* GEEN TABEL MEER. Per rij: de dienst, wat er werkelijk is
                  afgeschreven (met het ritme erbij, in élke stand: de eenheid van
                  de afschrijving mag niet achter de schakelaar verdwijnen), en
                  het bedrag in de gekozen eenheid met de rekensom eronder zodra
                  het onze deling of vermenigvuldiging is. Een prijsstijging en
                  een dubbele dienst zijn een korte chip; de hele zin, met het
                  verschil in dezelfde eenheid als het totaal, zit erachter. */}
              <ul className="m-0 p-0 list-none" data-testid="subscription-list">
                {subRows.map((s) => {
                  const bedrag = subAmountIn(s, subPeriod, locale);
                  const next = nextChargeDate(s.lastDate, s.cadenceDays, asOf);
                  const chips = rowChips.get(s.key) ?? [];
                  return (
                    <li
                      key={s.key}
                      data-testid="sub-row"
                      className="flex items-start justify-between gap-[var(--sp-3)] py-[var(--sp-3)] border-t border-line first:border-t-0"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span data-testid="sub-name" className="font-semibold">
                            {s.name}
                          </span>
                          {chips.map((chip) => (
                            <Badge
                              key={chip.kind}
                              tone="warning"
                              role="note"
                              data-testid="subscription-change"
                              aria-label={chip.detail}
                              title={chip.detail}
                            >
                              {chip.label}
                            </Badge>
                          ))}
                        </div>
                        {chips.length > 0 && (
                          <div className="cell-sub" data-testid="sub-change-detail">
                            {chips.map((chip) => chip.detail).join(" ")}
                          </div>
                        )}
                        <div className="cell-sub" data-testid="sub-statement">
                          {s.function} ·{" "}
                          {c.lean.subs.fromStatement(
                            euro(locale, s.lastAmountCents),
                            cadenceName(s.cadenceDays, locale),
                          )}
                          {next !== null && (
                            <> · {c.lean.subs.next(formatIsoDateIn(locale, next))}</>
                          )}
                        </div>
                      </div>
                      <div className="flex-none text-right tabular-nums" data-testid="sub-amount">
                        {bedrag.kind === "bedrag" ? (
                          <>
                            {euro(locale, bedrag.cents)}
                            {bedrag.sum && <div className="cell-sub">{bedrag.sum}</div>}
                          </>
                        ) : (
                          /* Geen streepje: een em dash naast euro's leest als nul. */
                          <span className="cell-sub">{c.subscriptions.unrekenbaarCell}</span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              {/* WAT ER IS OMGEREKEND, geteld in het label en per rij uitgeschreven
                  in het paneel. Staat er niets omgerekend, dan staat er ook geen
                  regel die iets belooft wat het paneel niet levert. */}
              {omgerekend > 0 && omgerekendUnit !== null && (
                <ToonMeer
                  summary={c.subscriptions.convertedPanel.summary(omgerekend, subRows.length)}
                >
                  <p className="cell-sub">
                    {c.subscriptions.convertedPanel.explanation(c.common.perUnit(omgerekendUnit))}
                  </p>
                  <ul>
                    {subRows.map((s) => {
                      const bedrag = subAmountIn(s, subPeriod, locale);
                      if (bedrag.kind !== "bedrag" || !bedrag.derived) return null;
                      return (
                        <li key={`om-${s.key}`} className="cell-sub">
                          {c.subscriptions.convertedPanel.item({
                            name: s.name,
                            lastAmount: euro(locale, s.lastAmountCents),
                            cadence: cadenceName(s.cadenceDays, locale),
                            sum: bedrag.sum ?? "",
                            result: euro(locale, bedrag.cents),
                            unit: c.common.perUnit(omgerekendUnit),
                          })}
                        </li>
                      );
                    })}
                  </ul>
                </ToonMeer>
              )}
            </>
          )}
        </Module>

        {shownBusinessOffers.length > 0 && (
          <Module span={2} title={c.businessSavings.title}>
            {shownBusinessOffers.map((o) => {
              const promo = activePromo(o, asOf);
              const { minPct, maxPct } = planRateRange(o);
              const range = formatPercentRangeIn(locale, minPct, maxPct);
              return (
                <div key={o.id} style={{ marginBottom: "var(--sp-2)" }}>
                  <div style={{ fontWeight: 600 }}>
                    {o.bank} {o.product}
                  </div>
                  <p>
                    {promo
                      ? c.businessSavings.promo({
                          rate: formatPercentIn(locale, promo.ratePct),
                          until: formatIsoDateIn(locale, promo.signupUntil),
                          months: promo.durationMonths,
                          cap: formatEuroWholeIn(locale, promo.capAmount),
                          range,
                        })
                      : c.businessSavings.planRatesOnly({ range })}
                  </p>
                  <p className="cell-sub">
                    {c.businessSavings.deposit(c.businessSavings.depositSchemes[o.depositScheme])}
                  </p>
                  <ToonMeer summary={c.lean.business.terms}>
                    <p className="cell-sub m-0">
                      {c.businessSavings.access} {c.businessSavings.variableNote}
                    </p>
                  </ToonMeer>
                  <p className="cell-sub">
                    {o.sourceUrls.map((u, i) => (
                      <Fragment key={u}>
                        {i > 0 && " · "}
                        <a href={u} target="_blank" rel="noopener noreferrer">
                          {c.businessSavings.sourceLink}
                          {o.sourceUrls.length > 1 ? ` ${i + 1}` : ""}
                        </a>
                      </Fragment>
                    ))}{" "}
                    · {c.businessSavings.checkedOn(formatIsoDateIn(locale, o.checkedOn))}
                  </p>
                </div>
              );
            })}
          </Module>
        )}
        {/* ── Jouw beste opstelling: één advies, één vergelijking ─────────────
            Vervangt de aparte modules Rente, Cashback en kaarten, en Kosten. De
            cijfers komen uit dezelfde motoren als eerder (kaartadvies van het
            plan, analyzeInterest, accountCosts, accountReturns); het model in
            components/optimise/bestSetupModel.ts kiest alleen wat er staat. */}
        <Module span={2} title={c.setup.title}>
          {waitsForWizard ? (
            <div data-testid="optimalisatie-wizard-invite">
              <p className="block-empty">{c.cashback.stated.wizardFirst}</p>
              {onStartIntake && (
                <Button onClick={onStartIntake}>{c.cashback.stated.startQuestions}</Button>
              )}
            </div>
          ) : setup.columns.length === 0 ? (
            <p className="block-empty" data-testid="setup-empty">
              {c.setup.noProducts}
            </p>
          ) : (
            <>
              {setup.lines.length > 0 && (
                <dl
                  className="m-0 mb-[var(--sp-4)] grid grid-cols-[auto_1fr_auto] items-baseline gap-x-[var(--sp-4)] gap-y-[var(--sp-2)] font-body text-ink"
                  data-testid="setup-lines"
                >
                  {setup.lines.map((l) => (
                    <Fragment key={l.role}>
                      <div className="contents" data-testid={`setup-line-${l.role}`}>
                        <dt className="m-0 text-muted">{c.setup.lineLabels[l.role]}</dt>
                        <dd className="m-0">
                          {l.text}
                          {l.flag && (
                            <>
                              {" "}
                              <IssueFlag {...l.flag} data-testid={`setup-line-${l.role}-flag`} />
                            </>
                          )}
                          {l.packagePick !== undefined && onPickPackage !== undefined && (
                            <select
                              data-testid={`setup-line-${l.role}-package`}
                              aria-label={c.setup.packageOf(l.packagePick.bank)}
                              className="block mt-1 max-w-full text-[0.8rem]"
                              value={l.packagePick.selectedId ?? ""}
                              onChange={(e) => {
                                const id = e.target.value;
                                if (id !== "") void onPickPackage(l.packagePick!.bank, id);
                              }}
                            >
                              <option value="">{c.setup.packagePlaceholder}</option>
                              {l.packagePick.options.map((o) => (
                                <option key={o.id} value={o.id}>
                                  {o.label}
                                </option>
                              ))}
                            </select>
                          )}
                        </dd>
                        <dd
                          className="m-0 text-right tabular-nums"
                          data-testid={`setup-line-${l.role}-figure`}
                        >
                          {l.figure}
                        </dd>
                      </div>
                      {l.role === "pay" && setup.miles && (
                        <div className="contents" data-testid="setup-line-points">
                          <dt className="m-0 text-muted">{c.setup.lineLabels.points}</dt>
                          <MilesBlock
                            miles={setup.miles}
                            c={c.setup}
                            locale={locale}
                            testId="setup-line-points-miles"
                          />
                        </div>
                      )}
                    </Fragment>
                  ))}
                  {setup.gain !== null && (
                    <div className="contents" data-testid="setup-line-total">
                      <dt className="m-0 text-muted">{c.setup.lineLabels.total}</dt>
                      <dd className="m-0" />
                      <dd
                        className="m-0 text-right font-semibold tabular-nums text-pos"
                        data-testid="setup-gain"
                      >
                        {setup.gain}
                      </dd>
                    </div>
                  )}
                </dl>
              )}
              {/* No card or savings advice: the verdict sentence still shows, under a Bank line that recommends nothing. */}
              {setup.lines.every((l) => l.role === "bank" && l.figure === null) && (
                <p
                  className="m-0 mb-[var(--sp-4)] font-body text-[1.25rem] text-ink"
                  data-testid="setup-recommendation"
                >
                  {setup.notEnoughData ? c.setup.notEnoughData : c.setup.none}
                </p>
              )}
              {setup.basis !== null && (
                <p className="cell-sub" data-testid="setup-basis">
                  {setup.basis.kind === "measured"
                    ? c.setup.basisMeasured(setup.basis.months, setup.basis.atLeast)
                    : c.setup.basisStated}
                </p>
              )}
              <BestSetupTable
                columns={setup.columns}
                labels={{
                  tableLabel: c.setup.tableLabel,
                  fee: c.lean.cards.fee,
                  fx: c.lean.cards.fx,
                  cashback: c.lean.cards.cashback,
                  rate: c.setup.rowRate,
                  net: c.setup.rowNet,
                  assumed: c.lean.cards.assumed,
                  terms: c.lean.business.terms,
                  product: c.setup.product,
                  rateEdit: c.setup.rateEdit,
                  rateEditLabel: c.setup.rateEditLabel,
                  feeEdit: c.setup.feeEdit,
                  feeIncluded: c.setup.feeIncluded,
                  feeCardIncludedNote: c.setup.feeCardIncludedNote,
                  feeIncludedSource: c.setup.feeIncludedSource,
                  packagePlaceholder: c.setup.packagePlaceholder,
                  packageOf: c.setup.packageOf,
                  feeEditLabel: c.setup.feeEditLabel,
                  feeUnknownEditDetail: c.setup.feeUnknownEditDetail,
                }}
                {...(onOpenAccounts ? { onOpenAccounts } : {})}
                {...(onSaveStatedCard ? { onIdentify: focusIdentify } : {})}
                {...(onRateCommit ? { onRateCommit } : {})}
                {...(onSaveCardFee ? { onFeeCommit: onSaveCardFee } : {})}
                {...(onPickPackage ? { onPickPackage } : {})}
              />
              {setup.lines.length > 0 && (
                <p className="cell-sub" data-testid="plan-card-not-checked">
                  {c.setup.notChecked}
                </p>
              )}
              {setup.interestBaseCents !== null && (
                <p className="cell-sub" data-testid="setup-interest-base">
                  {c.setup.interestBase(euro(locale, setup.interestBaseCents))}
                </p>
              )}
            </>
          )}
          {showCardAdvice && (
            <OptimalisatieCardVerdict
              compact
              advice={cardAdvice}
              {...(onSaveStatedCard === undefined ? {} : { onIdentify: onSaveStatedCard })}
              moreLink={accountsLink}
            />
          )}
        </Module>
      </ModuleGrid>
      <p
        className="cell-sub"
        data-testid="optimalisatie-disclaimer"
        style={{ marginTop: "var(--sp-5)" }}
      >
        {planShellCopy[locale].footer.notice}
      </p>
    </>
  );
}
