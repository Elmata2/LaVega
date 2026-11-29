import { Fragment, useCallback, useMemo, useState } from "react";
import { categorize, categorySpendPercentiles, isEurCurrency, toEur } from "@lavega/core";
import type {
  CategoryPercentile,
  ConversionMode,
  OwnAccounts,
  Rule,
  SpendPercentiles,
  SpendRow,
  Tx,
} from "@lavega/core";
import { formatEuroIn, formatEuroAxisIn, localeTag, monthLabel } from "../../format.js";
import CategoryBars from "../CategoryBars.js";
import IssueFlag from "../ui/IssueFlag.js";
import Module, { ModulePeriod } from "../Module.js";
import WeekdayBars from "./WeekdayBars.js";
import SpendPie from "../SpendPie.js";
import ToonMeer from "../ToonMeer.js";
import type { Locale } from "../../locale.js";
import { useAppLocale } from "../../appLocale.js";
import {
  moneyCopy,
  dayLabelYearIn,
  rangeLabelIn,
  unitWordIn,
  unitPluralIn,
  categoryLabel,
} from "../../copy/money.js";
import {
  categoryGrowth,
  categoryShare,
  categoryPerWindow,
  isMovedCategory,
  MIN_AVERAGE_UNITS,
  MIN_WEEKDAY_DAYS,
  movedTotals,
  newestTxDate,
  periodAverages,
  presetWindow,
  weekdaySpend,
  windowTotals,
  type AverageRefusal,
  type StatPreset,
  type StatWindow,
} from "./statistics.js";

/* Statistieken — the major block on the homescreen, and the one Alexander says
 * the value is in.
 *
 * Two views, both taken from his references:
 *
 *   "Categorieën"  `Modules for homescreen5.png` — grouped bars, one group per
 *                  bucket, one bar per major category. This ABSORBS the old
 *                  "Verandering per categorie" block: that showed two windows
 *                  side by side, this shows the whole run, which answers the
 *                  same question ("is this category climbing?") without asking
 *                  it twice on one page.
 *   "Weekdagen"    `Modules for homescreen7.png` — what each day of the week
 *                  costs on average, with the trend line across the week. The
 *                  point is to know that Friday is expensive BEFORE Friday, so
 *                  the block leads with that sentence rather than leaving it to
 *                  be read off the bars.
 *
 * The period filter is `1 week · 1 maand · 3 maanden · 6 maanden · 12 maanden ·
 * Aangepast`. "Aangepast" is a REAL range — two dates the owner picks — not a
 * seventh preset in disguise; everything below it consumes a `StatWindow`, so a
 * preset and a hand-picked range travel the same path (statistics.ts).
 *
 * The block states the window it is showing in one line and then never repeats
 * itself: the old footer explaining what Δ meant is gone (it earned nothing),
 * and the two figures under the chart are the window's own totals.
 *
 * Onder elk van die twee staat sinds deze ronde het GEMIDDELDE. Dat is niet de
 * terugkeer van het maandbedrag dat hier ooit weg is gehaald: dat middelde over
 * een eenheid die het venster niet droeg ("per maand" bij een week is
 * extrapolatie). `periodAverages` kiest de eenheid uit het venster, middelt
 * alleen over HELE eenheden, zet die eenheid op het scherm en weigert als er
 * niets te middelen valt. De drie regels eromheen staan boven die functie.
 *
 * Every number is derived from the transactions; the block holds only the
 * chosen view and period. Nothing is defaulted — an unmeasured weekday shows no
 * bar, and a period the data does not reach into says so.
 *
 * WHAT AN EXPENSE IS, decided once (review 3, item 1). Money that only changed
 * place — between his own accounts, or into his own savings and investments — is
 * not spending, and every view here leaves it out; the rule and its price are
 * written down at MOVED_CATEGORIES in statistics.ts. It is left out VISIBLY: one
 * line under the chart names the amount, the category and the reason, in every
 * view, because a diagram that quietly drops € 20.000 is worse than one that
 * mis-sorts it. */

/* SAMENVATTING VOORAAN, ONDERBOUWING OPGEVOUWEN (review 4, punten 2 en 3).
 * "The usual should be just the graphs and the numbers, and all the text below
 * it should be a show more." Dat is hier uitgevoerd met ToonMeer, en de
 * scheidslijn ligt niet bij "lange tekst" maar bij WAT DE ZIN IS:
 *
 *   BLIJFT STAAN  de uitkomst zelf. De piekdagzin, de grootste stijger, de
 *                 percentiellijst ("hoger dan 8 van je laatste 10 maanden"), de
 *                 twee totalen — en elke WEIGERING ("te weinig maanden om dit
 *                 te kunnen zeggen", "nog geen uitgaven in deze periode"). Een
 *                 weigering opvouwen laat het scherm leeg lijken terwijl er
 *                 iets te zeggen valt; dat is een leugen met minder letters.
 *   VOUWT OP      de onderbouwing: waartegen vergeleken is, welke dagen naast
 *                 welke liggen, waarom een categorie niet in de grafiek staat.
 *
 * En wat opgevouwen wordt, wordt niet gewist: het label van elke regel draagt
 * de FEITEN mee die je zonder hem zou missen — hoeveel categorieën weggelaten
 * zijn, hoeveel maanden zonder afschrift, welk bedrag buiten de cijfers is
 * gehouden. Zo staat het cijfer op de voorgrond en is de herkomst één klik weg
 * in plaats van zoek. Vandaar ook dat geen enkel label "meer informatie" heet:
 * een regel die niets belooft is een regel waar niemand op klikt, en dan is de
 * onderbouwing niet opgevouwen maar kwijt. */

/** Het label van de opgevouwen regel onder de categoriegrafiek: wat er buiten
 *  de grafiek is gebleven, geteld, met de uitleg erachter.
 *
 *  De TELLINGEN staan met opzet in het label en niet in het paneel. Drie
 *  weggelaten categorieën en twee maanden zonder afschrift zijn geen
 *  onderbouwing maar een gat in het beeld; wie de regel dichtlaat moet nog
 *  steeds weten dát het er is. Puur en geëxporteerd, zodat de telling los van
 *  een render te controleren is.
 *
 *  Geeft `null` terug als er niets weggelaten is — dan hoort er ook geen regel
 *  te staan die belooft dat er iets te zien valt. */
export function weggelatenLabel(
  counts: { maanden: number; klein: number; gecapt: number },
  locale: Locale = "nl",
): string | null {
  const c = moneyCopy[locale].statistiek;
  const delen: string[] = [];
  if (counts.maanden > 0) delen.push(c.weggelatenMaanden(counts.maanden));
  if (counts.klein > 0) delen.push(c.weggelatenKlein(counts.klein));
  if (counts.gecapt > 0) delen.push(c.weggelatenGecapt(counts.gecapt));
  return delen.length === 0 ? null : `${c.weggelatenPrefix}${delen.join(" · ")}`;
}

/** De regel die er staat als er NIETS te middelen valt.
 *
 *  Dit is een weigering en geen onderbouwing, dus hij vouwt niet op: een lege
 *  plek onder de twee totalen laat het scherm leeg lijken terwijl er iets te
 *  zeggen valt, en dat is een leugen met minder letters.
 *
 *  `meerBuitenVenster` bestaat omdat het ADVIES anders niet klopt in de toestand
 *  waarin het verschijnt. Ligt er afschrift buiten het gekozen venster, dan
 *  helpt een langere periode en is dat de zin. Is dit alles wat er is, dan
 *  helpt een langere periode niet — dan laat je hem klikken tot hij het opgeeft,
 *  en is importeren het enige dat werkt. Puur en geëxporteerd, zodat beide
 *  takken los van een render te controleren zijn. */
export function gemiddeldeWeigering(
  reason: AverageRefusal,
  coveredDays: number,
  meerBuitenVenster: boolean,
  locale: Locale = "nl",
): string {
  const c = moneyCopy[locale].statistiek;
  const advies = meerBuitenVenster ? c.adviesLangerePeriode : c.adviesOudereAfschriften;
  if (reason === "geen-gegevens") {
    return c.geenGemiddeldeGeenTransacties(advies);
  }
  return c.geenGemiddeldeTeKortAfschrift(coveredDays, MIN_AVERAGE_UNITS, advies);
}

export type StatPeriod = StatPreset | "aangepast";

export const STAT_PERIODS: { value: StatPeriod; label: string }[] = [
  { value: "1w", label: "1 week" },
  { value: "1m", label: "1 maand" },
  { value: "3m", label: "3 maanden" },
  { value: "6m", label: "6 maanden" },
  { value: "12m", label: "12 maanden" },
  { value: "aangepast", label: "Aangepast" },
];

export type StatView = "categorie" | "verdeling" | "gegroeid" | "weekdag";

export const STAT_VIEWS: { value: StatView; label: string }[] = [
  { value: "categorie", label: "Categorieën" },
  /* Two views added 20 August. "Categorieën" shows levels per bucket, which lets a
   * careful reader infer a trend by eye; these two state it outright — what the
   * spending is made OF, and what is climbing. All three consume the same window
   * and the same category split, so they cannot disagree about a period. */
  { value: "verdeling", label: "Verdeling" },
  { value: "gegroeid", label: "Gegroeid" },
  { value: "weekdag", label: "Weekdagen" },
];

/** The chart's cap, not a judgement about relevance: beyond four bars the
 *  groups become hairlines and the chart stops being readable. WHICH categories
 *  are big enough to draw is core's per-window threshold, not this number. */
const TOP_CATEGORIES = 4;

/** One token per category slot. Cycled, never invented. */
const CATEGORY_COLORS = [
  "var(--accent)",
  "var(--chart-teal)",
  "var(--chart-purple)",
  "var(--warn)",
];

/** Everything that comes out of statistics.ts as a SHARE or a DELTA is in
 *  CENTS; `formatEuro` takes euros. Feeding one to the other is what printed
 *  € 2.033.540 over € 20.335 — a hundredfold, on the very figure he read first.
 *  One named function, used everywhere a cents figure is shown, so the two units
 *  cannot meet again by accident. */
const euroFromCents = (locale: Locale, cents: number): string => formatEuroIn(locale, cents / 100);

/** The typed range, or null when it is not (yet) a range: an empty field, or an
 *  end before its start. Null renders as an instruction, never as a window. */
export function customWindow(start: string, end: string): StatWindow | null {
  if (start === "" || end === "") return null;
  if (start > end) return null;
  return { start, end };
}

/* ── Percentiel per categorie ─────────────────────────────────────────────
 *
 * "Waar ligt wat ik deze maand aan boodschappen uitgaf, in wat ik er in eerdere
 * maanden aan uitgaf." Het rekenwerk staat in packages/core/src/spendPercentile.ts
 * — inclusief de drie manieren waarop zo'n cijfer kan liegen, en wat elk ervan
 * tegenhoudt. Hier staat alleen hoe de uitkomst in woorden komt.
 *
 * Geen "P80" en geen balkje. Een percentiel is een plaats in een rij, geen
 * cijfer op een rapport, dus het blok noemt de rij: "hoger dan 8 van je laatste
 * 10 maanden" is na te tellen tegen de staven erboven, "80e percentiel" niet.
 *
 * De vergelijking loopt per KALENDERMAAND, ook wanneer de grafiek erboven op
 * een andere periode staat. Huur, salaris, verzekering en elk abonnement lopen
 * per maand, en de gekozen periode is een keuze over de gráfiek — niet over de
 * lengte waarin zijn uitgaven zich herhalen. Welke dagen er precies naast welke
 * zijn gelegd, staat in de regel erboven; stil vergelijken mag niet.
 *
 * Een vergelijking met het Nederlandse gemiddelde stond hier NIET tegenover: die
 * is onderzocht en afgewezen.
 * Het CBS deelt in naar product waar LaVega naar tegenpartij deelt, het nieuwste
 * cijfer per categorie is van 2020, en er wordt alleen een gemiddelde met een
 * betrouwbaarheidsinterval gepubliceerd — geen verdeling, dus daar valt sowieso
 * geen percentiel uit te halen. */

/** De positie van één categorie, in woorden. Elke tak is een letterlijke
 *  telling of een reden — geen enkele tak verzint een cijfer, en geen enkele
 *  toont een streepje dat als nul te lezen is. */
function position(r: CategoryPercentile, locale: Locale): string {
  const c = moneyCopy[locale].statistiek.position;
  const n = r.historyCents.length;
  switch (r.reason) {
    case "geen-gegevens":
      return c.geenGegevens;
    case "te-weinig-geschiedenis":
      return c.teWeinigGeschiedenis;
    case "nieuwe-categorie":
      // Nadrukkelijk geen "hoogste ooit": vóór deze maand bestond de categorie
      // niet, en die nullen zijn geen maanden waarin hij niets uitgaf.
      return c.nieuweCategorie;
    case "te-kort-bekend":
      return c.teKortBekend(n);
    case "geen-verschil":
      return r.currentCents === 0 ? c.geenVerschilZero(n) : c.geenVerschilGelijk(n);
    default:
      if (r.higher === n) return c.hogerDanAl(n);
      if (r.lower === n) return c.lagerDanAl(n);
      // Gelijke maanden staan bewust in geen van beide tellingen: ze optellen
      // bij "hoger" of bij "lager" is precies hoe dezelfde reeks als 0% én als
      // 100% gerapporteerd wordt. De kant met de meeste maanden is de kant die
      // iets zegt.
      return r.higher >= r.lower ? c.hogerDanN(r.higher, n) : c.lagerDanN(r.lower, n);
  }
}

/** De lijst onder de grafiek: per getekende categorie het bedrag van deze maand
 *  en waar dat ligt in zijn eigen eerdere maanden. */
function PercentielLijst({
  result,
  categories,
}: {
  result: SpendPercentiles;
  categories: string[];
}) {
  const [locale] = useAppLocale();
  const c = moneyCopy[locale].statistiek;
  // De volgorde van de grafiek, niet die van core: de lijst leest als bijschrift
  // bij de staven erboven.
  const rows = categories
    .map((cat) => result.rows.find((r) => r.category === cat))
    .filter((r): r is CategoryPercentile => r !== undefined);
  if (rows.length === 0) return null;

  const month = monthLabel(locale, result.current.start.slice(0, 7));
  const through = result.measuredThrough;
  const n = result.compared.length;

  // Te weinig maanden om ook maar één categorie in te plaatsen. Dan wordt de
  // lijst vier keer dezelfde zin, dus staat er één regel die de echte oorzaak
  // noemt — en alleen advies dat in déze toestand ook werkt.
  if (through === null || n < result.minHistory) {
    return (
      <p className="cell-sub">
        {through === null
          ? c.nogGeenVergelijkingGeenTx(month)
          : c.nogGeenVergelijkingTeWeinig(
              month,
              c.volledigeMaandenCount(n, month),
              result.minHistory,
            )}
      </p>
    );
  }

  return (
    <div className="lv-percentiel mt-[var(--sp-3)] pt-[var(--sp-3)] border-t border-line">
      {/* De KOP blijft staan, de telling gaat achter het ⓘ. Welke maand met
          welke maanden vergeleken wordt, mag niet opvouwen — "hoger dan 8 van
          je laatste 10 maanden" is zonder die noemer een zwevende bewering, en
          stil vergelijken was hier vanaf het begin verboden. Wát er precies
          naast gelegd is (de eerste 14 dagen van elke maand, welke maanden
          afvielen) is de onderbouwing daarvan en die vouwt wel op. */}
      <ToonMeer
        variant="info"
        className="lv-percentiel-basis mt-0 mx-0 mb-[var(--sp-2)] text-[0.75rem] leading-[1.45] text-muted"
        heading={
          <strong className="text-ink font-semibold">{c.tegenoverEerdereMaanden(month)}</strong>
        }
        summary={c.welkeDagenSummary}
      >
        <p>
          {result.comparedDays === null
            ? c.heleMaandNaast(n)
            : c.deelmaandNaast(
                rangeLabelIn(locale, result.current.start, through),
                result.comparedDays,
                n,
              )}
          {result.shortPeriods > 0 &&
            c.kortePeriodesTellenNiet(result.shortPeriods, result.comparedDays ?? 0)}
        </p>
      </ToonMeer>
      <ul className="lv-percentiel-lijst list-none m-0 p-0 flex flex-col gap-[var(--sp-1)]">
        {rows.map((r) => (
          <li
            key={r.category}
            className="lv-percentiel-rij grid grid-cols-[minmax(0,9rem)_minmax(0,auto)_minmax(0,1fr)] items-baseline gap-x-[var(--sp-3)] text-[0.78rem] leading-[1.4] [@media(max-width:560px)]:grid-cols-[minmax(0,1fr)_auto] [@media(max-width:560px)]:gap-y-[1px] [@media(max-width:560px)]:pb-[var(--sp-1)]"
          >
            <span className="lv-percentiel-naam text-ink [overflow-wrap:anywhere]">
              {categoryLabel(locale, r.category)}
            </span>
            <span className="lv-percentiel-bedrag tabular-nums text-right text-ink">
              {euroFromCents(locale, r.currentCents)}
            </span>
            {/* "geen-verschil" telt hier als een gewoon antwoord: er is geen
                percentiel, maar "even hoog als al je laatste 10 maanden" is een
                meting en geen weigering. */}
            <span
              className="lv-percentiel-positie text-muted [@media(max-width:560px)]:col-span-full"
              data-onbekend={r.reason !== null && r.reason !== "geen-verschil" ? "ja" : undefined}
            >
              {position(r, locale)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The reference's segmented view switch, in the module's control slot. */
function ViewTabs({
  value,
  onChange,
  views,
  ariaLabel,
}: {
  value: StatView;
  onChange: (v: StatView) => void;
  views: { value: StatView; label: string }[];
  ariaLabel: string;
}) {
  return (
    <div className="module-tabs" role="tablist" aria-label={ariaLabel}>
      {views.map((v) => (
        <button
          key={v.value}
          type="button"
          role="tab"
          aria-selected={value === v.value}
          className={`module-tab${value === v.value ? " module-tab-on" : ""}`}
          onClick={() => onChange(v.value)}
        >
          {v.label}
        </button>
      ))}
    </div>
  );
}

type StatistiekBlockProps = {
  txs: Tx[];
  rules: Rule[];
  own: OwnAccounts;
  /** Open a category's transactions — the jump the legend offers. */
  onSelectCategory: (category: string) => void;
  fxHistory: Record<string, Record<string, number>>;
  mode: ConversionMode;
  /** The view the block opens on. Home leaves it out and gets the outflows
   *  donut; a test that needs another view names it. */
  initialView?: StatView;
  /** The period the block opens on; Home leaves it out and gets 1 maand. */
  initialPeriod?: StatPeriod;
};

export default function StatistiekBlock({
  txs,
  rules,
  own,
  onSelectCategory,
  fxHistory,
  mode,
  initialView = "verdeling",
  initialPeriod = "1m",
}: StatistiekBlockProps) {
  const [locale] = useAppLocale();
  const c = moneyCopy[locale].statistiek;
  const euro = useCallback((cents: number) => euroFromCents(locale, cents), [locale]);
  const periods: { value: StatPeriod; label: string }[] = STAT_PERIODS.map((p, i) => ({
    value: p.value,
    label: c.periods[i].label,
  }));
  const views: { value: StatView; label: string }[] = STAT_VIEWS.map((v, i) => ({
    value: v.value,
    label: c.views[i].label,
  }));
  const [period, setPeriod] = useState<StatPeriod>(initialPeriod);
  const [view, setView] = useState<StatView>(initialView);
  const [custom, setCustom] = useState<{ start: string; end: string }>({ start: "", end: "" });
  const conversion = useMemo(() => ({ fxHistory, mode }), [fxHistory, mode]);
  /* The one way out of "Ongecategoriseerd": Transacties, filtered on the
   * uncategorised rows, where the user picks a category or lets a rule do it.
   * Shown wherever this block draws that category. */
  const unknownFlag = (
    <IssueFlag
      label={c.categoriserenFlag}
      detail={c.categoriserenDetail}
      onFix={() => onSelectCategory("onbekend")}
    />
  );

  // Every window ends at the newest transaction, never at the clock: an
  // imported historical statement charts itself instead of showing an empty
  // "this month".
  const anchor = useMemo(() => newestTxDate(txs), [txs]);

  const range = useMemo<StatWindow | null>(
    () =>
      period === "aangepast"
        ? customWindow(custom.start, custom.end)
        : anchor === null
          ? null
          : presetWindow(period, anchor),
    [period, custom.start, custom.end, anchor],
  );

  /** Switching to "Aangepast" opens on the window that was showing, so the
   *  owner adjusts a range rather than starting from two empty fields. */
  function choosePeriod(next: StatPeriod) {
    if (
      next === "aangepast" &&
      period !== "aangepast" &&
      anchor !== null &&
      custom.start === "" &&
      custom.end === ""
    ) {
      setCustom(presetWindow(period, anchor));
    }
    setPeriod(next);
  }

  const perCategory = useMemo(
    () =>
      range === null
        ? null
        : categoryPerWindow(txs, rules, own, range, TOP_CATEGORIES, conversion, locale),
    [txs, rules, own, range, conversion, locale],
  );
  const weekdays = useMemo(
    () => (range === null ? null : weekdaySpend(txs, rules, own, range, conversion, locale)),
    [txs, rules, own, range, conversion, locale],
  );
  const share = useMemo(
    () =>
      range === null
        ? { slices: [], totalCents: 0, covered: null }
        : categoryShare(txs, rules, own, range, conversion),
    [txs, rules, own, range, conversion],
  );
  const growth = useMemo(
    () =>
      range === null
        ? { rows: [], before: { start: "", end: "" } }
        : categoryGrowth(txs, rules, own, range, conversion),
    [txs, rules, own, range, conversion],
  );
  const windowDays = useMemo(
    () =>
      range === null
        ? 0
        : Math.round((Date.parse(range.end) - Date.parse(range.start)) / 86_400_000) + 1,
    [range],
  );
  /* Only the movers, and both directions. A category that did not budge says
     nothing and would crowd out the ones that did; a FALL is as worth seeing as a
     rise, which is why this is not filtered to increases only. The threshold is a
     euro, not a percentage: a 300% rise on € 2 is noise. */
  const growthGroups = useMemo(
    () =>
      growth.rows
        .filter((r) => Math.abs(r.deltaCents) >= 500)
        .slice(0, TOP_CATEGORIES)
        .map((r) => ({
          label: categoryLabel(locale, r.category),
          values: [r.deltaCents / 100],
          title: `${categoryLabel(locale, r.category)}: ${euro(r.beforeCents)} → ${euro(r.nowCents)}`,
        })),
    [growth, euro, locale],
  );
  const totals = useMemo(
    () => (range === null ? null : windowTotals(txs, rules, own, range, conversion)),
    [txs, rules, own, range, conversion],
  );
  /* De twee totalen zeggen wat er in deze periode gebeurde; deze zeggen wat een
     periode HEM normaal kost en oplevert. Twee cijfers uit dezelfde bron dus, en
     bewust uit dezelfde functie: `periodAverages` deelt door `windowTotals`
     heen, zodat de gemiddelden geen tweede definitie van "uitgave" kunnen
     krijgen. Over welke eenheid gemiddeld wordt is een keuze van het venster —
     zie de kop boven `periodAverages`. */
  const averages = useMemo(
    () => (range === null ? null : periodAverages(txs, rules, own, range, conversion)),
    [txs, rules, own, range, conversion],
  );
  /* What every figure in this block deliberately leaves out. Money moving
     between his own accounts — or into his own savings and investments — is not
     spending, but it IS his money leaving a bank account, so it has to be named
     rather than silently dropped: he has to be able to see that something is
     outside the diagram, and why. See MOVED_CATEGORIES in statistics.ts. */
  const moved = useMemo(
    () => (range === null ? [] : movedTotals(txs, rules, own, range, conversion)),
    [txs, rules, own, range, conversion],
  );
  /* Of er OOIT iets is omgerekend, ongeacht het gekozen venster — de tegel
     draagt deze zin maar één keer, dus de vraag is ruimer dan "in dit
     venster". */
  const anyConverted = useMemo(
    () =>
      mode === "convert" &&
      txs.some(
        (t) =>
          !isEurCurrency(t.currency) && toEur(t.amount, t.currency, t.date, fxHistory) !== null,
      ),
    [mode, txs, fxHistory],
  );

  /* De rijen waar het percentiel op rust: uitgaven, en zonder het geld dat
     alleen van plek veranderde — exact dezelfde definitie als de rest van dit
     blok hanteert (MOVED_CATEGORIES in statistics.ts), want twee definities van
     "uitgave" op één scherm is een blok dat het met zichzelf oneens is.
     Bewust over de HELE geschiedenis en niet over de gekozen periode: de
     verdeling waar deze maand in geplaatst wordt ligt per definitie buiten het
     venster van de grafiek. */
  const spendRows = useMemo<SpendRow[]>(() => {
    const rows: SpendRow[] = [];
    for (const t of txs) {
      if (!t.date || t.amount >= 0) continue;
      const category = categorize(t, rules, own);
      if (isMovedCategory(category)) continue;
      rows.push({ date: t.date, category, cents: Math.round(-t.amount * 100) });
    }
    return rows;
  }, [txs, rules, own]);

  /* Wat er aan gegevens ÍS, gemeten over alle transacties en niet alleen over de
     uitgaven: een maand met alleen salaris erin is een gemeten maand waarin niets
     is uitgegeven, en die telt als waarneming. Zou dit uit `spendRows` komen, dan
     verdween zo'n maand uit de vergelijking in plaats van er een nul in te zijn. */
  const coverage = useMemo(() => {
    let start: string | null = null;
    let end: string | null = null;
    for (const t of txs) {
      if (!t.date) continue;
      if (start === null || t.date < start) start = t.date;
      if (end === null || t.date > end) end = t.date;
    }
    return start === null || end === null ? null : { start, end };
  }, [txs]);

  /* Peildatum is de nieuwste transactie, net als bij elk ander venster in dit
     blok: op de klok kijken zou van een geïmporteerd historisch afschrift een
     lege maand maken en dat als "niets uitgegeven" laten lezen. */
  const percentiles = useMemo(
    () =>
      anchor === null ? null : categorySpendPercentiles(spendRows, { asOf: anchor, coverage }),
    [spendRows, coverage, anchor],
  );

  const categorySeries = (perCategory?.categories ?? []).map((cat, i) => ({
    label: categoryLabel(locale, cat),
    color: CATEGORY_COLORS[i % CATEGORY_COLORS.length],
  }));

  const peak = weekdays?.peak ?? null;
  const enoughWeekdayHistory = (weekdays?.spanDays ?? 0) >= MIN_WEEKDAY_DAYS;

  // Month buckets with no data at all are left out of the chart entirely.
  // Drawing them would put bars of zero on the axis, which reads as "you spent
  // nothing that month" when the truth is that no statement was imported for
  // it. They are named instead, so the gap is stated rather than hidden.
  const emptyMonths =
    perCategory && perCategory.unit === "maand"
      ? perCategory.buckets.filter((b) => !b.hasData)
      : [];
  const drawn = (perCategory?.buckets ?? [])
    .map((b, i) => ({ b, i }))
    .filter(({ b }) => perCategory?.unit !== "maand" || b.hasData);

  // Core folds a category away for one of two reasons, and they are not the
  // same sentence: it fell under the window-relative floor, or it simply did
  // not fit the chart's cap.
  const hidden = perCategory?.selection?.hidden ?? [];
  const small = hidden.filter((h) => h.belowThreshold);
  const capped = hidden.filter((h) => !h.belowThreshold);
  const smallOut = small.reduce((s, h) => s + h.out, 0);

  /* Het label van de opgevouwen regel onder de categoriegrafiek. De telling van
     de kleine categorieën staat er alleen in als de zin eronder ook echt komt:
     die zin noemt het venster waarvoor de grens geldt, en zonder `covered` is er
     geen venster om te noemen — dan zou het label iets beloven wat het paneel
     niet levert. Dezelfde voorwaarde dus als bij de <p> zelf. */
  const weggelaten = weggelatenLabel(
    {
      maanden: emptyMonths.length,
      klein: perCategory?.covered ? small.length : 0,
      gecapt: capped.length,
    },
    locale,
  );

  /* Wat er in totaal buiten elk cijfer in dit blok is gebleven. Dit bedrag hoort
     op de voorgrond en niet in het paneel: de reden dat deze regel bestaat is
     dat een ring die stil € 20.000 laat vallen erger is dan een die het
     verkeerd sorteert, en dat blijft waar als je de reden opvouwt. Opgevouwen
     wordt dus alleen het WAAROM, niet het HOEVEEL. */
  const movedOut = moved.reduce((sum, m) => sum + m.outCents, 0);

  /* Uit elkaar getrokken in plaats van in de JSX vertakt, zodat TypeScript de
     unie hier één keer uitpakt: `gemiddeld.inAverage` bestaat alleen op de tak
     die er ook een heeft, en op de andere is er niets om per ongeluk als nul te
     lezen. Zie de unie bij PeriodAverages. */
  const gemiddeld = averages !== null && averages.kind === "gemiddeld" ? averages : null;
  const geenGemiddelde = averages !== null && averages.kind === "geen" ? averages : null;
  /* Of een langere periode nog iets zou toevoegen. Alleen als er afschrift
     BUITEN het gekozen venster ligt is dat waar; anders is "kies een langere
     periode" advies dat in deze toestand niet werkt. */
  const meerBuitenVenster =
    coverage !== null &&
    range !== null &&
    (coverage.start < range.start || coverage.end > range.end);

  return (
    <Module
      title={c.title}
      span={3}
      height="tall"
      period={
        <>
          <ViewTabs value={view} onChange={setView} views={views} ariaLabel={c.weergaveAria} />
          <ModulePeriod
            value={period}
            options={periods}
            onChange={(v) => choosePeriod(v as StatPeriod)}
            label={c.periodeAria}
          />
          {period === "aangepast" && (
            <span className="stat-range">
              <input
                type="date"
                className="stat-date"
                aria-label={c.begindatumAria}
                value={custom.start}
                max={custom.end || undefined}
                onChange={(e) => setCustom((prev) => ({ ...prev, start: e.target.value }))}
              />
              <span className="stat-range-sep" aria-hidden="true">
                –
              </span>
              <input
                type="date"
                className="stat-date"
                aria-label={c.einddatumAria}
                value={custom.end}
                min={custom.start || undefined}
                onChange={(e) => setCustom((prev) => ({ ...prev, end: e.target.value }))}
              />
            </span>
          )}
        </>
      }
    >
      {txs.length === 0 ? (
        <p className="block-empty">{c.nogGeenTransactiesImporteer}</p>
      ) : range === null ? (
        <p className="block-empty">
          {period !== "aangepast"
            ? c.nogGeenTransactieMetDatum
            : custom.start !== "" && custom.end !== "" && custom.start > custom.end
              ? c.einddatumVoorBegindatum
              : c.kiesBegindatumEnEinddatum}
        </p>
      ) : (
        <>
          {/* The window, in words. Every figure in this block is "in deze
              periode", so the period is stated once, up front, instead of in a
              footnote under each number. */}
          <p className="stat-window">
            {rangeLabelIn(locale, range.start, range.end)}
            {perCategory?.covered && perCategory.covered.start > range.start && (
              <>{c.gegevensVanaf(dayLabelYearIn(locale, perCategory.covered.start))}</>
            )}
          </p>

          {view === "categorie" ? (
            !perCategory || perCategory.categories.length === 0 ? (
              // "No spending" and "only spending too small to chart against
              // this window" are different facts, and the second one must not
              // be reported as the first.
              <p className="block-empty">
                {small.length > 0
                  ? c.alleenKleineUitgaven(
                      small.length,
                      formatEuroIn(locale, smallOut),
                      formatEuroIn(locale, perCategory?.selection?.thresholdOut ?? 0),
                      perCategory?.windowDays ?? 0,
                    )
                  : c.geenUitgavenLangerePeriodeOfImport}
              </p>
            ) : (
              <>
                <div className="stat-legend-jump">
                  {perCategory.categories.map((cat, i) => (
                    <Fragment key={cat}>
                      <button
                        type="button"
                        className="stat-legend-button"
                        title={c.bekijkTransactiesIn(categoryLabel(locale, cat))}
                        onClick={() => onSelectCategory(cat)}
                      >
                        <span
                          className="lv-chart-swatch w-[10px] h-[10px] rounded-[3px] flex-none"
                          style={{ background: CATEGORY_COLORS[i % CATEGORY_COLORS.length] }}
                          aria-hidden="true"
                        />
                        {categoryLabel(locale, cat)}
                        <span className="stat-legend-figure tabular-nums">
                          {formatEuroIn(
                            locale,
                            perCategory.values.reduce((sum, row) => sum + (row[i] ?? 0), 0),
                          )}
                        </span>
                      </button>
                      {cat === "onbekend" && unknownFlag}
                    </Fragment>
                  ))}
                </div>
                {/* `legend={false}`: the clickable list above says the same
                    thing and also jumps into Transacties, so printing both was
                    the same list twice. */}
                <div className="stat-chart">
                  <CategoryBars
                    legend={false}
                    groups={drawn.map(({ b, i }) => ({
                      label: b.label,
                      title: b.title,
                      values: perCategory.values[i],
                    }))}
                    series={categorySeries}
                    format={(v) => formatEuroAxisIn(locale, v)}
                    ariaLabel={c.uitgavenPerCategoriePer(unitWordIn(locale, perCategory.unit))}
                    showAxis
                    height={104}
                  />
                </div>
                {/* Drie notities die alle drie hetzelfde zeggen — "dit zie je
                    niet in de grafiek" — dus één regel, met de telling in het
                    label en de reden erachter. Los van elkaar opvouwen zou drie
                    regels onder de grafiek zetten en dat is precies de drukte
                    waar dit vanaf moest. In het paneel houden ze wél hun eigen
                    zin: te klein tegen DIT venster (de grens schaalt mee, dus de
                    zin noemt het venster en de grens), voorbij de cap van de
                    grafiek, en een maand waar geen afschrift van is — drie
                    verschillende feiten, drie zinnen, één regel. */}
                {weggelaten !== null && (
                  <ToonMeer summary={weggelaten}>
                    {emptyMonths.length > 0 && (
                      <p className="cell-sub">
                        {c.nietGetoondMaanden(
                          emptyMonths.map((b) => monthLabel(locale, b.key)).join(", "),
                        )}
                      </p>
                    )}
                    {small.length > 0 && perCategory.covered && (
                      <p className="cell-sub">
                        {c.kleinereCategorieenNietGetoond(
                          small.length,
                          rangeLabelIn(locale, perCategory.covered.start, perCategory.covered.end),
                          formatEuroIn(locale, smallOut),
                          formatEuroIn(locale, perCategory.selection?.thresholdOut ?? 0),
                          perCategory.windowDays,
                        )}
                      </p>
                    )}
                    {capped.length > 0 && (
                      <p className="cell-sub">
                        {c.nogNCategorieenBuitenGrafiek(
                          capped.length,
                          capped.map((h) => categoryLabel(locale, h.category)).join(", "),
                        )}
                      </p>
                    )}
                  </ToonMeer>
                )}
                {/* Waar deze maand ligt in zijn eigen eerdere maanden. Alleen in
                    deze weergave: hier staan de maanden al als staven, dus de
                    lijst is het bijschrift bij wat hij ziet. */}
                {percentiles && (
                  <PercentielLijst result={percentiles} categories={perCategory.categories} />
                )}
              </>
            )
          ) : view === "verdeling" ? (
            share.slices.length === 0 ? (
              <p className="block-empty">{c.verdelingGeenUitgaven}</p>
            ) : (
              <>
                {share.slices.some((sl) => sl.category === "onbekend") && (
                  <div className="mb-2">{unknownFlag}</div>
                )}
                <SpendPie
                  slices={share.slices}
                  totalCents={share.totalCents}
                  euro={euro}
                  label={(cat) =>
                    cat === "Overig" ? c.overigCategorieLabel : categoryLabel(locale, cat)
                  }
                  onSelect={onSelectCategory}
                />
              </>
            )
          ) : view === "gegroeid" ? (
            growth.rows.length === 0 ? (
              <p className="block-empty">{c.gegroeidGeenNietsOmTeVergelijken}</p>
            ) : (
              <>
                {growth.rows.some((r) => r.category === "onbekend") && (
                  <div className="mb-2">{unknownFlag}</div>
                )}
                <p className="stat-insight">
                  {/* The sentence carries the finding; the bars are the evidence.
                      Naming the comparison window matters: "gestegen" is
                      meaningless without saying against what. */}
                  {growth.rows[0].deltaCents > 0 ? (
                    <>
                      <strong>{categoryLabel(locale, growth.rows[0].category)}</strong>{" "}
                      {c.steegHetHardst(euro(growth.rows[0].deltaCents), windowDays)}
                      {growth.rows[0].deltaPct !== null ? (
                        <>{c.pctDeel(Math.round(growth.rows[0].deltaPct * 100))}</>
                      ) : (
                        <>{c.nieuwDeel}</>
                      )}
                      .
                    </>
                  ) : (
                    <>{c.nietsGestegen(windowDays)}</>
                  )}
                </p>
                <CategoryBars
                  series={[{ label: c.verschilSeriesLabel, color: "var(--neg)" }]}
                  groups={growthGroups}
                  format={(v) => formatEuroIn(locale, v)}
                  ariaLabel={c.verschilAria(windowDays)}
                  height={96}
                />
                {/* De zin boven de staven zegt WAT er gestegen is en met
                    hoeveel; dit zegt welke dagen dat "ervoor" precies zijn en
                    dat alleen uitgaven meetellen. Dat tweede is de onderbouwing
                    van het eerste, dus het staat eronder en het staat dicht. */}
                <ToonMeer summary={c.welkePeriodeSummary}>
                  <p className="cell-sub">
                    {c.vergelekenMet(
                      dayLabelYearIn(locale, growth.before.start),
                      dayLabelYearIn(locale, growth.before.end),
                    )}
                  </p>
                </ToonMeer>
              </>
            )
          ) : !enoughWeekdayHistory ? (
            <p className="block-empty">
              {(weekdays?.spanDays ?? 0) === 0
                ? c.geenUitgavenOmWeekpatroon
                : c.pasNDagenGeschiedenisWeekdag(weekdays?.spanDays ?? 0, MIN_WEEKDAY_DAYS)}
            </p>
          ) : (
            <>
              <p className="stat-insight">
                {peak === null ? (
                  c.geenWeekdagSpringtEruit
                ) : (
                  <>
                    <strong>{peak.label}</strong>
                    {c.kostGemiddeldSuffix}
                    <strong>{formatEuroIn(locale, peak.average)}</strong>
                    {peak.pctVsAverage !== null && peak.pctVsAverage > 0 && (
                      <>{c.pctMeerDanGewoneDag(Math.round(peak.pctVsAverage))}</>
                    )}
                    {"."}
                  </>
                )}
              </p>
              {/* B6, decided rather than decorated: no fitted trend line here.
                  Monday…Sunday is a cycle, not a time axis, so a slope across
                  it only says where the week was cut — start on Sunday and the
                  same data "trends" the other way. What the sentence above DOES
                  compare against is a normal day, and the chart had no mark for
                  it, so that comparison could not be checked by eye. This is
                  that baseline: a measured number, absent when unmeasured. */}
              <WeekdayBars
                days={(weekdays?.rows ?? []).map((r) => ({ label: r.short, value: r.average }))}
                format={(v) => formatEuroAxisIn(locale, v)}
                ariaLabel={c.gemiddeldeUitgavenPerWeekdagAria}
                peakIndex={peak?.index ?? -1}
                averageValue={weekdays?.dayAverage ?? null}
                averageLabel={c.gewoneDagLabel}
                height={104}
              />
              {/* Wat "gemiddeld" hier betekent: per VOORKOMEN van die weekdag,
                  zodat de dag die het vaakst langskwam niet wint door langs te
                  komen. Dat is de definitie van het getal en niet het getal
                  zelf, dus het zakt achter de regel — met het aantal dagen in
                  het label, want dat is waar de betrouwbaarheid van het
                  gemiddelde aan af te lezen is. Alleen als er een piek IS: bij
                  "geen enkele weekdag springt eruit" valt er niets te
                  onderbouwen. */}
              {peak !== null && (
                <ToonMeer summary={c.waaropDitGemiddeldeRust(weekdays?.spanDays ?? 0)}>
                  <p className="stat-insight-basis">
                    {c.gemetenOverNDagen(weekdays?.spanDays ?? 0)}
                  </p>
                </ToonMeer>
              )}
            </>
          )}

          {/* WHAT IS NOT IN ANY OF THE ABOVE. One line for the whole block, in
              every view, because the exclusion is the same in every view: the
              ring, the bars, the weekdays and the two totals all treat moved
              money as neither spending nor income. Amount first — it is the
              number he was looking for — then the reason. */}
          {moved.length > 0 && (
            <ToonMeer
              className="stat-moved"
              /* Het BEDRAG staat in het label en niet in het paneel. Dit is de
                 regel die bestaat omdat € 20.000 ooit stil uit de ring viel; als
                 het bedrag mee naar binnen zou vouwen, valt het opnieuw stil weg
                 en is er niets gewonnen behalve rust. Wat wél opvouwt is de
                 verdeling over de categorieën, de reden per categorie en het
                 deel dat weer terugkwam. */
              summary={c.buitenDezeCijfersGehouden(euro(movedOut))}
            >
              <p className="cell-sub">
                {moved.map((m, i) => (
                  <span key={m.category}>
                    {i > 0 && " · "}
                    {c.movedRow(
                      euro(m.outCents),
                      categoryLabel(locale, m.category),
                      m.why,
                      m.inCents > 0 ? c.movedInSuffix(euro(m.inCents)) : "",
                    )}
                  </span>
                ))}
                {"."}
                {c.movedFooter}
              </p>
            </ToonMeer>
          )}

          {/* Nothing here is dropped silently either: every total in this
              block skips a non-EUR row rather than adding its face value in
              as if it were euros (statistics.ts, isEurCurrency). One sentence,
              not folded — the count and the face value per currency are the
              whole finding, there is no further breakdown to fold away. */}
          {totals && totals.foreignCurrency.count > 0 && (
            <p className="stat-insight-basis">
              {(() => {
                const perCurrencyList = Object.entries(totals.foreignCurrency.byCurrency)
                  .map(
                    ([currency, amount]) =>
                      `${currency} ${new Intl.NumberFormat(localeTag(locale)).format(amount)}`,
                  )
                  .join(", ");
                return mode === "convert"
                  ? c.buitenDezeCijfersConvert(totals.foreignCurrency.count, perCurrencyList)
                  : c.buitenDezeCijfersSeparate(totals.foreignCurrency.count, perCurrencyList);
              })()}
            </p>
          )}
          {/* Eén keer voor de hele tegel, niet per rij: of er ÜBERHAUPT iets
              omgerekend is, los van welk venster nu open staat — dezelfde reden
              waarom de regel hierboven ook over `totals.foreignCurrency` gaat
              en niet over de gekozen periode alleen. */}
          {anyConverted && <p className="stat-insight-basis">{c.vreemdeValutaOmgerekend}</p>}

          {/* Totals over the window, not a monthly average: with a one-week
              window a "per maand" figure would be an extrapolation. No title
              attribute on them any more either: what they leave out is said out
              loud in the line above, and a mouse-only tooltip repeating half of
              it was the version he could not see. */}
          {totals && (
            <>
              <div className="stat-figures">
                <div className="stat-figure">
                  <div className="eyebrow">{c.inkomstenInDezePeriode}</div>
                  <div className="module-figure">
                    <span className="module-figure-value">
                      {formatEuroIn(locale, totals.inTotal)}
                    </span>
                  </div>
                  {/* Het gemiddelde staat ONDER zijn eigen totaal en niet in een
                      eigen tegel: het is hetzelfde geld, anders gedeeld, en twee
                      tegels ernaast zouden lezen als vier losse metingen. De
                      eenheid staat er altijd bij — "gemiddeld € 283,39" zonder
                      "per week" is geen cijfer maar een raadsel, en bij een
                      venster van een week zou "per maand" er een verzinsel van
                      maken. */}
                  {gemiddeld && (
                    <p className="module-figure-label">
                      {c.gemiddeldPer(
                        formatEuroIn(locale, gemiddeld.inAverage),
                        unitWordIn(locale, gemiddeld.unit),
                      )}
                    </p>
                  )}
                </div>
                <div className="stat-figure">
                  <div className="eyebrow">{c.uitgavenInDezePeriode}</div>
                  <div className="module-figure">
                    <span className="module-figure-value">
                      {formatEuroIn(locale, totals.outTotal)}
                    </span>
                  </div>
                  {gemiddeld && (
                    <p className="module-figure-label">
                      {c.gemiddeldPer(
                        formatEuroIn(locale, gemiddeld.outAverage),
                        unitWordIn(locale, gemiddeld.unit),
                      )}
                    </p>
                  )}
                </div>
              </div>

              {/* De WEIGERING is de uitkomst zelf en vouwt dus niet op; de
                  onderbouwing van een gemiddelde dat er wél is, wel. */}
              {geenGemiddelde && (
                <p className="stat-insight-basis">
                  {gemiddeldeWeigering(
                    geenGemiddelde.reason,
                    geenGemiddelde.coveredDays,
                    meerBuitenVenster,
                    locale,
                  )}
                </p>
              )}
              {gemiddeld && (
                <ToonMeer
                  /* Het AANTAL eenheden staat in het label en niet in het paneel:
                     daaraan leest hij af hoeveel een gemiddelde waard is, en dat
                     is geen onderbouwing maar de helft van het cijfer. Zelfde
                     afweging als bij het weekdaggemiddelde erboven.
                     "deze twee" en niet "dit": in de weekdagweergave staat er al
                     een regel over EEN gemiddelde ("Waarop dit gemiddelde rust"),
                     en twee bijna gelijke labels op één scherm laten de lezer de
                     verkeerde opendoen. */
                  summary={c.waaroverDezeTweeGemiddeldenGaan(
                    gemiddeld.units,
                    unitPluralIn(locale, gemiddeld.unit, gemiddeld.units),
                  )}
                >
                  <p className="cell-sub">
                    {c.gedeeldDoor(
                      gemiddeld.units,
                      unitPluralIn(locale, gemiddeld.unit, gemiddeld.units),
                      rangeLabelIn(locale, gemiddeld.span.start, gemiddeld.span.end),
                    )}
                  </p>
                  {gemiddeld.restDays > 0 && (
                    <p className="cell-sub">
                      {c.restDagenTellenNiet(
                        gemiddeld.restDays,
                        unitWordIn(locale, gemiddeld.unit),
                      )}
                    </p>
                  )}
                  {gemiddeld.unit !== gemiddeld.askedUnit && (
                    <p className="cell-sub">
                      {c.nietPerAskedUnit(
                        unitWordIn(locale, gemiddeld.askedUnit),
                        MIN_AVERAGE_UNITS,
                      )}
                    </p>
                  )}
                </ToonMeer>
              )}
            </>
          )}
        </>
      )}
    </Module>
  );
}
