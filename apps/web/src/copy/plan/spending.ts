import type {
  HouseholdRef,
  NoJudgement,
  SpendHistoryRow,
  SpendingCalcId,
  SpendingFigures,
} from "@lavega/core";
import type { Locale } from "../../locale.js";
import {
  DASH,
  PLAN_NUMBERS,
  type FactSlot,
  type PlanFmt,
  type SectionCopy,
  type SpendingMissingKind,
  type SpendingReasonKey,
} from "./shared.js";

/** Section 4: Spending per category. Compared with the user's own months and,
 *  from 27 Oct 2026, with sourced reference figures for a household of their
 *  own makeup (owner decision: LaVega may point out what is high and how to
 *  bring it down). Every figure on a recommendation carries its sum. */
export type SpendingCopy = SectionCopy<
  SpendingFigures,
  SpendingReasonKey,
  SpendingMissingKind,
  SpendingCalcId
> & {
  labels: {
    category: string;
    lastMonth: string;
    average3: string;
    median: string;
    trend: string;
    limit: string;
    percentile: string;
  };
  /** `category` arrives already translated by the caller. */
  rowLine: (category: string, row: SpendHistoryRow, fmt: PlanFmt) => string;
  trendLine: (cents: number[], fmt: PlanFmt) => string;
  percentileLine: (ratio: number, fmt: PlanFmt) => string;
  percentileReason: Record<NonNullable<SpendHistoryRow["percentileReason"]>, string>;
  limitLine: (category: string, limit: string, months: number) => string;
  /** Shown while there are too few months for a comparison. */
  needsSixMonths: string;
  /** Outside figures render only from a verified public fact. */
  facts: { referenceBudget: FactSlot };
  advice: AdviceCopy;
};

export type AdviceCopy = {
  title: string;
  intro: (months: number, household: string) => string;
  household: (h: HouseholdRef) => string;
  ruleLine: (highPct: number, lowPct: number) => string;
  columns: { category: string; perMonth: string; usual: string; verdict: string; trend: string };
  levels: { high: string; normal: string; low: string; none: string };
  noJudgement: Record<NoJudgement, string>;
  pendingVerdict: string;
  /** Shown once under the table when some category has no reference. */
  noReferenceLine: (categories: string) => string;
  trend: {
    up: (earlier: string, later: string) => string;
    down: (earlier: string, later: string) => string;
    flat: (earlier: string, later: string) => string;
    note: string;
  };
  floorLine: (category: string, floor: string) => string;
  nibudAges: (ages: string) => string;
  recsTitle: string;
  recsOrder: string;
  noRecs: string;
  gapHeadline: (category: string, saving: string) => string;
  gapBody: (monthly: string, usual: string, saving: string) => string;
  takeaway: (orders: string, monthly: string) => string;
  /** Standalone fact line: orders and euros, never a saving. */
  takeawayFact: (orders: string, monthly: string) => string;
  scopeLine: string;
  cbsCategory: Record<"Boodschappen" | "Eten & drinken", string>;
  cateringShare: (part: number, whole: number) => string;
  overlapHeadline: (saving: string) => string;
  overlapBody: (names: string, group: string, saving: string) => string;
  how: string;
  howGap: (p: {
    monthly: string;
    usual: string;
    saving: string;
    months: number;
    yearly2020: string;
    cpi2020: string;
    cpi2025: string;
    cbsLabel: string;
    shareNote: string;
    typeLabel: string;
  }) => string;
  howOverlap: (amounts: string, saving: string) => string;
  lowTitle: string;
  lowLine: (category: string, monthly: string, usual: string) => string;
  sourcesTitle: string;
  sourceLine: (checked: string) => string;
  cbsType: Record<"alone" | "couple" | "couple-kids" | "single-parent", string>;
  indexNote: string;
};

const nl: SpendingCopy = {
  reasons: {
    "within-limits": "Elke categorie bleef binnen je eigen grens.",
    "no-limits": "Je hebt geen eigen grenzen ingesteld.",
    "over-limit": "Een categorie lag twee of meer maanden achter elkaar boven je eigen grens.",
    "above-reference":
      "Een of meer categorieën liggen boven het gangbare bedrag voor jouw huishouden.",
    "history-short-6m": `Er zijn minder dan ${PLAN_NUMBERS.judgeMonths} volle maanden aan gegevens, te weinig om te vergelijken.`,
    "data-stale": "Een rekening heeft geen gegevens over de laatste volle maand.",
  },
  labels: {
    category: "Categorie",
    lastMonth: "Vorige maand",
    average3: "Gemiddelde van drie maanden",
    median: "Gewone maand (mediaan)",
    trend: "Verloop per maand",
    limit: "Jouw grens",
    percentile: "Plaats binnen je eigen maanden",
  },
  rowLine: (category, row, fmt) =>
    row.median12Cents === null
      ? `Bij ${category} gaf je vorige maand ${fmt.eur(row.lastMonthCents)} uit.`
      : `Bij ${category} gaf je vorige maand ${fmt.eur(row.lastMonthCents)} uit; je gewone maand is ${fmt.eur(row.median12Cents)}.`,
  trendLine: (cents, fmt) =>
    `Laatste ${cents.length} maanden: ${cents.map((c) => fmt.eur(c)).join(", ")}.`,
  percentileLine: (ratio, fmt) =>
    `Vorige maand lag hoger dan ${fmt.pct(ratio)} van je eerdere maanden in deze categorie.`,
  percentileReason: {
    "geen-gegevens": "Er zijn geen gegevens voor deze categorie.",
    "te-weinig-geschiedenis": `Voor een vergelijking met je eigen maanden zijn ${PLAN_NUMBERS.spendingMonths} volle maanden nodig.`,
    "nieuwe-categorie":
      "Deze categorie is nieuw; er zijn geen eerdere maanden om mee te vergelijken.",
    "te-kort-bekend": "Deze categorie bestaat nog te kort voor een vergelijking.",
    "geen-verschil": "Alle eerdere maanden waren even hoog, dus er is geen plaats te bepalen.",
  },
  limitLine: (category, limit, months) =>
    `Bij ${category} lag je uitgave ${months} maand${months === 1 ? "" : "en"} achter elkaar boven je eigen grens van ${limit}.`,
  needsSixMonths: `De kolom "Plaats binnen je eigen maanden" heeft ${PLAN_NUMBERS.spendingMonths} volle maanden nodig; tot dan blijft die leeg.`,
  facts: { referenceBudget: (value, source) => `Referentiebudget: ${value} (${source})` },
  advice: {
    title: "Hoog of laag, per categorie",
    intro: (months, household) =>
      `Gemiddeld per maand over de laatste ${months} volle maanden, naast het gangbare bedrag voor ${household}.`,
    household: (h) =>
      h.kind === "alone"
        ? h.kids === 0
          ? "een alleenstaande"
          : `een alleenstaande met ${h.kids} ${h.kids === 1 ? "kind" : "kinderen"}`
        : h.kids === 0
          ? "een stel zonder kinderen"
          : `een stel met ${h.kids} ${h.kids === 1 ? "kind" : "kinderen"}`,
    ruleLine: (high, low) =>
      `Hoog is meer dan ${high}% van het gangbare bedrag, laag is minder dan ${low}%. Die grenzen zijn van LaVega zelf; de bronnen geven gemiddelden, geen grenzen.`,
    columns: {
      category: "Categorie",
      perMonth: "Jij, per maand",
      usual: "Gangbaar bedrag",
      verdict: "Oordeel",
      trend: "Verloop",
    },
    levels: { high: "Hoog", normal: "Normaal", low: "Laag", none: "Niet beoordeeld" },
    pendingVerdict: "Referentie wacht op controle",
    noJudgement: {
      "reference-pending":
        "De referentiebedragen wachten op controle; tot dan zie je alleen je eigen bedragen en verloop.",
      "no-reference":
        "Voor deze categorie is geen gepubliceerde referentie gevonden, dus ze is niet beoordeeld.",
      "no-household": "Vul in of je alleen of samen bent om te kunnen vergelijken.",
      "household-unsupported":
        "Voor jouw gezinssamenstelling is geen referentie gepubliceerd (meer dan drie kinderen, of een kind van 18 of ouder).",
    },
    noReferenceLine: (categories) => `Geen passende referentie gevonden, dus niet beoordeeld: ${categories}.`,
    trend: {
      up: (e, l) => `Hoger (${e} naar ${l})`,
      down: (e, l) => `Lager (${e} naar ${l})`,
      flat: (e, l) => `Gelijk (${e} naar ${l})`,
      note: "Verloop zet de eerste helft van de maanden naast de tweede helft, per maand gemiddeld.",
    },
    floorLine: (category, floor) =>
      `Bij ${category} zie je in je gekoppelde rekeningen minder dan het Nibud-minimum voor jouw huishoudtype (${floor} per maand). Een deel van de uitgaven kan buiten LaVega lopen.`,
    nibudAges: (ages) =>
      `Het Nibud-minimum is berekend voor een voorbeeldgezin met kinderen van ${ages} jaar.`,
    recsTitle: "Zo kun je minder uitgeven",
    recsOrder:
      "Gerangschikt naar wat het per maand oplevert. Het zijn schattingen; bij elke tip staat de som.",
    noRecs:
      "Geen categorie lag boven het gangbare bedrag, en er zijn geen overlappende abonnementen gevonden.",
    gapHeadline: (category, saving) => `${category}: tot ${saving} per maand minder`,
    gapBody: (monthly, usual, saving) =>
      `Je geeft gemiddeld ${monthly} per maand uit; het gangbare bedrag voor jouw huishouden is ${usual}. Kom je daar dichter bij, dan scheelt dat tot ${saving} per maand.`,
    takeaway: (orders, monthly) =>
      `Daarvan ging ${monthly} per maand naar bezorgdiensten, gemiddeld ${orders} bestellingen per maand (uit je eigen transacties).`,
    overlapHeadline: (saving) => `Overlappende abonnementen: minstens ${saving} per maand`,
    overlapBody: (names, group, saving) =>
      `${names} doen hetzelfde (${group}). Zeg je er één op, dan scheelt dat minstens ${saving} per maand.`,
    how: "Zo is het berekend",
    howGap: (p) =>
      `Jouw gemiddelde over ${p.months} volle maanden: ${p.monthly}. Gangbaar bedrag: CBS-budgetonderzoek 2020, ${p.cbsLabel} voor ${p.typeLabel}, ${p.yearly2020} per jaar${p.shareNote}, gedeeld door 12 en omgerekend naar 2025-prijzen met de CBS-prijsindex van dezelfde categorie (${p.cpi2020} naar ${p.cpi2025}) = ${p.usual} per maand. Verschil: ${p.monthly} min ${p.usual} = ${p.saving} per maand.`,
    takeawayFact: (orders, monthly) =>
      `Bezorgdiensten: gemiddeld ${orders} bestellingen per maand, samen ${monthly} per maand (uit je eigen transacties).`,
    scopeLine:
      "Dit zet wat LaVega ziet in je gekoppelde rekeningen naast een gemiddelde over alle inkomens. Je inkomen is niet meegewogen; uitgaven buiten LaVega (contant, een rekening van je partner) ontbreken.",
    cbsCategory: {
      Boodschappen: "voedingsmiddelen en alcoholvrije dranken",
      "Eten & drinken": "restaurants, cafés en andere horeca (zonder hotels)",
    },
    cateringShare: (part, whole) =>
      ` Het CBS-cijfer is voor restaurants en hotels samen; hotels zijn eruit gehaald met het CBS-gewicht van catering (${part} van ${whole}, ${Math.round((part / whole) * 100)}%).`,
    howOverlap: (amounts, saving) =>
      `De overlappende abonnementen kosten per maand ${amounts}. We rekenen met het goedkoopste, omdat je er minstens één kunt opzeggen: ${saving} per maand.`,
    lowTitle: "Hier geef je weinig uit",
    lowLine: (category, monthly, usual) =>
      `${category}: ${monthly} per maand, het gangbare bedrag is ${usual}.`,
    sourcesTitle: "Bronnen voor de vergelijking",
    sourceLine: (checked) => `overgenomen op ${checked}`,
    cbsType: {
      alone: "alleenstaanden",
      couple: "paren zonder kinderen",
      "couple-kids": "paren met kinderen onder de 18",
      "single-parent": "eenoudergezinnen met kinderen onder de 18",
    },
    indexNote:
      "Het CBS-budgetonderzoek is van 2020, het laatst gepubliceerde; de bedragen zijn naar 2025-prijzen omgerekend en op ongeveer 100 euro per jaar afgerond. Het CBS-gemiddelde voor gezinnen telt alle gezinnen met kinderen onder de 18, ook die met meer kinderen; voor één kind ligt het echte gangbare bedrag dus eerder iets lager.",
  },
  headline: (f, fmt) => {
    if (f.rows.length === 0 || f.lastMonth === null) return DASH;
    const total = f.rows.reduce((s, r) => s + r.lastMonthCents, 0);
    return `${fmt.monthLabel(f.lastMonth)}: ${fmt.eur(total)}`;
  },
  explain: {
    simple: (f, fmt) => {
      const out: string[] = [];
      if (f.months < PLAN_NUMBERS.spendingMonths) out.push(nl.needsSixMonths);
      for (const r of f.rows.slice(0, 3)) out.push(nl.rowLine(r.category, r, fmt));
      return out;
    },
    detailed: (f, fmt) => {
      const out: string[] = [];
      if (f.firstMonth !== null && f.lastMonth !== null)
        out.push(
          `De cijfers rusten op ${f.months} volle maanden, van ${fmt.monthLabel(f.firstMonth)} tot ${fmt.monthLabel(f.lastMonth)}.`,
        );
      if (f.months < PLAN_NUMBERS.spendingMonths) out.push(nl.needsSixMonths);
      for (const r of f.rows) {
        out.push(nl.rowLine(r.category, r, fmt));
        out.push(nl.trendLine(r.trend6, fmt));
        if (r.percentile !== null) out.push(nl.percentileLine(r.percentile, fmt));
        else if (r.percentileReason !== null) out.push(nl.percentileReason[r.percentileReason]);
        if (r.limitCents !== null && r.overLimitMonths > 0)
          out.push(nl.limitLine(r.category, fmt.eur(r.limitCents), r.overLimitMonths));
      }
      if (f.excludedForeignCount > 0)
        out.push(`${f.excludedForeignCount} regels in een andere valuta zijn niet meegeteld.`);
      return out;
    },
  },
  empty: {
    "account-stale":
      "Een rekening heeft geen gegevens over de laatste volle maand. Zolang dat zo is, zijn de uitgaven per categorie niet berekend. Er is niets geschat.",
    "history-6m": `Er zijn minder dan ${PLAN_NUMBERS.judgeMonths} volle maanden aan transacties. Een vergelijking is dan niet te maken. Er is niets geschat.`,
  },
  howCalculated: {
    "spend-months":
      "We tellen per categorie de uitgaven van je persoonlijke rekeningen per volle kalendermaand, zonder overboekingen tussen eigen rekeningen en zonder regels in een andere valuta.",
    "spend-median":
      "De gewone maand is de middelste waarde van de volle maanden in de laatste twaalf. Maanden zonder gegevens tellen niet mee.",
    "spend-percentile": `De plaats van vorige maand binnen je eigen eerdere maanden in dezelfde categorie. Het wordt pas berekend met minstens ${PLAN_NUMBERS.earlierMonths} eerdere maanden en de laatste volle maand.`,
    "over-limit":
      "Het aantal maanden achter elkaar, tot en met de laatste volle maand, waarin de uitgave boven je eigen grens lag.",
    "judge-reference": `Per categorie nemen we het gemiddelde van de laatste volle maanden en zetten dat naast het gangbare bedrag voor jouw huishouden. Boven ${PLAN_NUMBERS.highAbovePct}% is hoog, onder ${PLAN_NUMBERS.lowBelowPct}% is laag. Zonder gepubliceerde referentie beoordelen we niet.`,
    "reduce-gap":
      "De besparing is het verschil tussen jouw gemiddelde en het gangbare bedrag, per maand. De som staat bij elke tip.",
    "reduce-overlap":
      "Bij overlappende abonnementen rekenen we met het goedkoopste: dat bedrag valt weg als je er één opzegt.",
  },
  education: [
    {
      conceptId: "own-history",
      title: "Je eigen maanden als maatstaf",
      body: "Een percentage bij een categorie laat zien hoeveel van je eigen eerdere maanden in die categorie lager lagen dan vorige maand.",
    },
  ],
};

const en: SpendingCopy = {
  reasons: {
    "within-limits": "Every category stayed within your own limit.",
    "no-limits": "You have not set any limits of your own.",
    "over-limit": "A category was above your own limit for two or more months in a row.",
    "above-reference": "One or more categories are above the usual amount for your household.",
    "history-short-6m": `There are fewer than ${PLAN_NUMBERS.judgeMonths} full months of data, too few to compare.`,
    "data-stale": "An account has no data for the last full month.",
  },
  labels: {
    category: "Category",
    lastMonth: "Last month",
    average3: "Three-month average",
    median: "Usual month (median)",
    trend: "Month by month",
    limit: "Your limit",
    percentile: "Position within your own months",
  },
  rowLine: (category, row, fmt) =>
    row.median12Cents === null
      ? `In ${category} you spent ${fmt.eur(row.lastMonthCents)} last month.`
      : `In ${category} you spent ${fmt.eur(row.lastMonthCents)} last month; your usual month is ${fmt.eur(row.median12Cents)}.`,
  trendLine: (cents, fmt) =>
    `Last ${cents.length} months: ${cents.map((c) => fmt.eur(c)).join(", ")}.`,
  percentileLine: (ratio, fmt) =>
    `Last month was higher than ${fmt.pct(ratio)} of your earlier months in this category.`,
  percentileReason: {
    "geen-gegevens": "There is no data for this category.",
    "te-weinig-geschiedenis": `A comparison with your own months needs ${PLAN_NUMBERS.spendingMonths} full months.`,
    "nieuwe-categorie": "This category is new; there are no earlier months to compare with.",
    "te-kort-bekend": "This category has existed too briefly for a comparison.",
    "geen-verschil": "All earlier months were equal, so no position can be given.",
  },
  limitLine: (category, limit, months) =>
    `In ${category}, spending was above your own limit of ${limit} for ${months} month${months === 1 ? "" : "s"} in a row.`,
  needsSixMonths: `The "Position within your own months" column needs ${PLAN_NUMBERS.spendingMonths} full months; until then it stays empty.`,
  facts: { referenceBudget: (value, source) => `Reference budget: ${value} (${source})` },
  advice: {
    title: "High or low, per category",
    intro: (months, household) =>
      `Monthly average over the last ${months} full months, next to the usual amount for ${household}.`,
    household: (h) =>
      h.kind === "alone"
        ? h.kids === 0
          ? "a single adult"
          : `a single adult with ${h.kids} ${h.kids === 1 ? "child" : "children"}`
        : h.kids === 0
          ? "a couple without children"
          : `a couple with ${h.kids} ${h.kids === 1 ? "child" : "children"}`,
    ruleLine: (high, low) =>
      `High is more than ${high}% of the usual amount, low is less than ${low}%. LaVega set those limits itself; the sources give averages, not limits.`,
    columns: {
      category: "Category",
      perMonth: "You, per month",
      usual: "Usual amount",
      verdict: "Verdict",
      trend: "Trend",
    },
    levels: { high: "High", normal: "Normal", low: "Low", none: "Not judged" },
    pendingVerdict: "Reference awaiting check",
    noJudgement: {
      "reference-pending":
        "The reference amounts await checking; until then you only see your own amounts and trend.",
      "no-reference": "No published reference was found for this category, so it is not judged.",
      "no-household": "Say whether you live alone or together so we can compare.",
      "household-unsupported":
        "No reference is published for your household makeup (more than three children, or a child aged 18 or over).",
    },
    noReferenceLine: (categories) => `No suitable reference found, so not judged: ${categories}.`,
    trend: {
      up: (e, l) => `Higher (${e} to ${l})`,
      down: (e, l) => `Lower (${e} to ${l})`,
      flat: (e, l) => `Level (${e} to ${l})`,
      note: "Trend sets the first half of the months next to the second half, as a monthly average.",
    },
    floorLine: (category, floor) =>
      `In ${category} you see less in your connected accounts than the Nibud minimum for your household type (${floor} a month). Part of the spending may happen outside LaVega.`,
    nibudAges: (ages) =>
      `The Nibud minimum is worked out for an example family with children aged ${ages}.`,
    recsTitle: "How you can spend less",
    recsOrder:
      "Ranked by what each one saves per month. These are estimates; each tip shows its sum.",
    noRecs: "No category was above the usual amount, and no overlapping subscriptions were found.",
    gapHeadline: (category, saving) => `${category}: up to ${saving} less per month`,
    gapBody: (monthly, usual, saving) =>
      `You spend ${monthly} a month on average; the usual amount for your household is ${usual}. Moving closer to it saves up to ${saving} a month.`,
    takeaway: (orders, monthly) =>
      `Of that, ${monthly} a month went to delivery services, ${orders} orders a month on average (from your own transactions).`,
    overlapHeadline: (saving) => `Overlapping subscriptions: at least ${saving} a month`,
    overlapBody: (names, group, saving) =>
      `${names} do the same job (${group}). Cancelling one saves at least ${saving} a month.`,
    how: "How this is calculated",
    howGap: (p) =>
      `Your average over ${p.months} full months: ${p.monthly}. Usual amount: CBS household budget survey 2020, ${p.cbsLabel} for ${p.typeLabel}, ${p.yearly2020} a year${p.shareNote}, divided by 12 and moved to 2025 prices with the CBS price index of the same category (${p.cpi2020} to ${p.cpi2025}) = ${p.usual} a month. Gap: ${p.monthly} minus ${p.usual} = ${p.saving} a month.`,
    takeawayFact: (orders, monthly) =>
      `Delivery services: ${orders} orders a month on average, ${monthly} a month in total (from your own transactions).`,
    scopeLine:
      "This sets what LaVega sees in your connected accounts next to an average over all incomes. Your income is not taken into account; spending outside LaVega (cash, a partner's account) is missing.",
    cbsCategory: {
      Boodschappen: "food and non-alcoholic drinks",
      "Eten & drinken": "restaurants, cafés and other catering (without hotels)",
    },
    cateringShare: (part, whole) =>
      ` The CBS figure covers restaurants and hotels together; hotels are taken out with the CBS weight of catering (${part} of ${whole}, ${Math.round((part / whole) * 100)}%).`,
    howOverlap: (amounts, saving) =>
      `The overlapping subscriptions cost ${amounts} a month. We use the cheapest one, because you can cancel at least one: ${saving} a month.`,
    lowTitle: "Where you spend little",
    lowLine: (category, monthly, usual) =>
      `${category}: ${monthly} a month, the usual amount is ${usual}.`,
    sourcesTitle: "Sources for the comparison",
    sourceLine: (checked) => `taken over on ${checked}`,
    cbsType: {
      alone: "single adults",
      couple: "couples without children",
      "couple-kids": "couples with children under 18",
      "single-parent": "single parents with children under 18",
    },
    indexNote:
      "The CBS household budget survey is from 2020, the latest published; amounts are moved to 2025 prices and rounded to about 100 euros a year. The CBS average for families counts all families with children under 18, including those with more children; for one child the real usual amount is likely a little lower.",
  },
  headline: (f, fmt) => {
    if (f.rows.length === 0 || f.lastMonth === null) return DASH;
    const total = f.rows.reduce((s, r) => s + r.lastMonthCents, 0);
    return `${fmt.monthLabel(f.lastMonth)}: ${fmt.eur(total)}`;
  },
  explain: {
    simple: (f, fmt) => {
      const out: string[] = [];
      if (f.months < PLAN_NUMBERS.spendingMonths) out.push(en.needsSixMonths);
      for (const r of f.rows.slice(0, 3)) out.push(en.rowLine(r.category, r, fmt));
      return out;
    },
    detailed: (f, fmt) => {
      const out: string[] = [];
      if (f.firstMonth !== null && f.lastMonth !== null)
        out.push(
          `The figures rest on ${f.months} full months, from ${fmt.monthLabel(f.firstMonth)} to ${fmt.monthLabel(f.lastMonth)}.`,
        );
      if (f.months < PLAN_NUMBERS.spendingMonths) out.push(en.needsSixMonths);
      for (const r of f.rows) {
        out.push(en.rowLine(r.category, r, fmt));
        out.push(en.trendLine(r.trend6, fmt));
        if (r.percentile !== null) out.push(en.percentileLine(r.percentile, fmt));
        else if (r.percentileReason !== null) out.push(en.percentileReason[r.percentileReason]);
        if (r.limitCents !== null && r.overLimitMonths > 0)
          out.push(en.limitLine(r.category, fmt.eur(r.limitCents), r.overLimitMonths));
      }
      if (f.excludedForeignCount > 0)
        out.push(`${f.excludedForeignCount} lines in another currency are not counted.`);
      return out;
    },
  },
  empty: {
    "account-stale":
      "An account has no data for the last full month. While that is so, spending per category has not been calculated. Nothing has been estimated.",
    "history-6m": `There are fewer than ${PLAN_NUMBERS.judgeMonths} full months of transactions. A comparison cannot be made. Nothing has been estimated.`,
  },
  howCalculated: {
    "spend-months":
      "For each category we add up the spending of your personal accounts per full calendar month, leaving out transfers between your own accounts and lines in another currency.",
    "spend-median":
      "The usual month is the middle value of the full months in the last twelve. Months without data do not count.",
    "spend-percentile": `The position of last month within your own earlier months in the same category. It is only calculated with at least ${PLAN_NUMBERS.earlierMonths} earlier months and the latest full month.`,
    "over-limit":
      "The number of months in a row, up to the latest full month, in which spending was above your own limit.",
    "judge-reference": `For each category we take the average of the latest full months and set it next to the usual amount for your household. Above ${PLAN_NUMBERS.highAbovePct}% is high, below ${PLAN_NUMBERS.lowBelowPct}% is low. Without a published reference we do not judge.`,
    "reduce-gap":
      "The saving is the gap between your average and the usual amount, per month. The sum is shown with each tip.",
    "reduce-overlap":
      "For overlapping subscriptions we use the cheapest one: that amount goes away if you cancel one.",
  },
  education: [
    {
      conceptId: "own-history",
      title: "Your own months as the yardstick",
      body: "A percentage on a category shows how many of your own earlier months in that category were lower than last month.",
    },
  ],
};

export const spendingCopy: Record<Locale, SpendingCopy> = { nl, en };
