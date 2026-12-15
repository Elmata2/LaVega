import {
  CARD_ADVICE_MIN_MONTHS,
  POINTS_SCAN_MAX_CENTS_PER_POINT,
  type AbroadRole,
  type BlockingCard,
  type CardAdvice,
  type CardOption,
  type FeeNote,
  type InterestAdvice,
  type NotComparableReason,
  type PointsAdvice,
  type PointsScanSegment,
  type SourceRef,
} from "@lavega/core";
import type { Locale } from "../locale.js";
import type { PlanFmt } from "./plan/shared.js";

/* Card advice copy. It lives outside copy/plan on purpose: the plan copy suite
 * asserts "no advice language" over everything in that folder, and the owner has
 * decided (27 Oct 2026) that LaVega may recommend cards and ways to pay off card
 * credit, as long as every number is traceable. Investing stays out of it. */

export type CardAdviceCopy = {
  title: string;
  howTitle: string;
  perYear: string;
  /** The card the user holds, in a list. */
  yours: string;
  /** Headline when nothing can be computed (not enough history, no spend, nothing comparable). */
  noAdvice: (a: CardAdvice, fmt: PlanFmt) => string;
  /** `pointsAt`: the value per point (formatted) the headline holds at, when a scan follows;
   *  each locale writes its own framing so the sentence stays one sentence. */
  verdict: (a: CardAdvice, fmt: PlanFmt, pointsAt?: string) => string;
  /** The quiet link from the plan's card section to the best setup on Optimise. */
  bestSetupLink: string;
  /** The sentence at the top of the section, before the card facts: one thing a person can act
   *  on. Only the kinds the engine can say as one short sentence; every other kind keeps
   *  `verdict`. The engine gives the kind and the numbers, the words are here. */
  verdictBlock: {
    /** A switch worth making: the card and the yearly gain over the best own card. */
    switch: (a: CardAdvice, fmt: PlanFmt) => string;
    /** The own cards are good enough. */
    fine: string;
    /** After `fine`: the better card, when there is one, in one line; null when none. */
    fineOption: (a: CardAdvice, fmt: PlanFmt) => string | null;
    /** The one action for a figure that rests on the value of a point. */
    pointValue: { label: string; detail: string };
    /** The role lines: who pays, who pays abroad. A role with no answer is a small flag. */
    roles: {
      pay: (name: string) => string;
      /** The card the user already pays with: `inUse` true only. */
      payKeep: (name: string) => string;
      /** `savingCents`: a year less than what the user pays now; null: no saving clause. */
      abroad: (name: string, pct: number, savingCents: number | null, f: PlanFmt) => string;
      /** A named card whose answer can change with what a point is worth. */
      payCaveatFlag: { label: string; detail: string };
      payFlags: Record<
        "points-value" | "held-points-unvalued" | "card-interest-ignored" | "card-unidentified",
        { label: string; detail: string }
      >;
      abroadFlags: Record<
        "surcharge" | "foreign-spend-uncounted" | "no-main-card",
        { label: string; detail: string }
      >;
      /** The `surcharge` flag naming the card that blocks it, for when core carried one. */
      abroadSurchargeCard: (c: BlockingCard, f: PlanFmt) => { label: string; detail: string };
      /** The card the user says he pays with: the quiet line, its change link, the picker's name. */
      mainCard: {
        line: (name: string) => string;
        change: string;
        pickLabel: string;
        saveFailed: string;
      };
    };
  };
  /** The part of a switch gain that is points, with the value per point used. */
  gainOfWhichPoints: (amount: string, centsPerPoint: string) => string;
  /** After the verdict, when the engine's answer changes with the value of a Membership Rewards
   *  point (the scan): one statement naming the card for each stretch of values, what is not
   *  counted, and where to enter one's own redemption examples. */
  pointsScan: (scan: readonly PointsScanSegment[], fmt: PlanFmt, at: ExamplesAt) => string;
  /** Shown next to a verdict that picks an American Express card. */
  amexAcceptance: string;
  rankedTitle: string;
  optionLine: (o: CardOption, a: CardAdvice, fmt: PlanFmt) => string;
  unvaluedPoints: string;
  /** The small flags: label on screen, the sentence behind it. */
  flags: Record<
    "reference" | "noCash" | "notValued" | "business",
    { label: string; detail: string }
  >;
  /** The one question: which package or plan the user holds. Shown behind a small flag
   *  when a package price is in a figure and nothing shows whether the user pays it. */
  packagePicker: {
    flag: { label: string; detail: string };
    title: string;
    hint: string;
    failed: string;
    /** The plans bunq's exchange-rate surcharge holds on without a yearly limit. */
    plans: Record<"bunq-core" | "bunq-pro" | "bunq-elite", string>;
  };
  optionCalc: (o: CardOption, a: CardAdvice, fmt: PlanFmt) => string[];
  spendCalc: (a: CardAdvice, fmt: PlanFmt) => string;
  sourceLine: (s: SourceRef, fmt: PlanFmt) => string;
  sourceLink: string;
  caveats: string[];
  notComparableTitle: (n: number) => string;
  notComparableLine: (o: CardOption) => string;
  reasons: Record<NotComparableReason, string>;
  heldForeign: {
    /** One named card (the cheapest or the main one) whose surcharge has a limit, a cap or a
     *  plan behind it: the flag says which card. */
    conditionFlag: (cardName: string) => { label: string; detail: string };
  };
  /** The comparison leaves out card interest while a balance is carried. */
  interestIgnored: string;
  /** Shown near the verdict when the spend comes from the wizard answers. */
  basisStated: string;
  /** Shown near the verdict when the spend is measured: over how many full months. */
  /** `leftOut` above 0: the figure is a lower bound, said so. */
  basisMeasured: (months: number, leftOut?: number) => string;
  /** Accounts that are not in a measured figure (a kind, no names). */
  basisLeftOut: (n: number) => string;
  feeNoteLine: (n: FeeNote, annualCents: number, f: PlanFmt) => string;
  conditionsTitle: string;
  interestTitle: (i: InterestAdvice) => string;
  interestLines: (i: InterestAdvice, fmt: PlanFmt) => string[];
  interestCalc: (i: InterestAdvice, fmt: PlanFmt) => string[];
  pointsTitle: string;
  pointsLines: (p: PointsAdvice, fmt: PlanFmt) => string[];
  pointsCalc: (p: PointsAdvice, fmt: PlanFmt) => string[];
  pointsLinkNote: string;
  editTitle: string;
  editNote: string;
  editSave: string;
  editSaved: string;
  editFailed: string;
  noCardsToEdit: string;
  otherCardName: string;
  yourCard: string;
  /** The question for a connected card the app could not identify. */
  identifyTitle: string;
  identifyCardLabel: string;
  identifyFailed: string;
  /** The answer for an account the app took for a credit card but is not one. */
  identifyNotCredit: string;
};

const cents = (v: number, f: PlanFmt) => f.eur(v);
const distinct = (
  cards: readonly CardOption[],
  reasons: Record<NotComparableReason, string>,
): string => {
  const list = [...new Set(cards.flatMap((c) => c.reasons.map((r) => reasons[r])))].join("; ");
  return list === "" ? "" : ` (${list})`;
};
/** "X cannot be compared (reason)" for each card of the user that blocks the comparison. */
const blockerText = (
  a: CardAdvice,
  c: { reasons: Record<NotComparableReason, string>; otherCardName: string },
): string =>
  a.baseline.kind !== "unknown"
    ? ""
    : a.baseline.blockers
        .map(
          (b) => `${b.name ?? c.otherCardName} (${b.reasons.map((r) => c.reasons[r]).join("; ")})`,
        )
        .join(", ");
const signed = (v: number, f: PlanFmt) => `${v >= 0 ? "+" : ""}${f.eur(v)}`;
/** A difference that has a card with unvalued points on either side counts those points as
 *  zero: it is a bound, not a figure, so the row prints none. */
const heldUnvaluedOption = (a: CardAdvice, id: string): boolean =>
  a.options.some((x) => x.cardId === id && x.pointsUnvalued);
const diffIsBound = (o: CardOption, a: CardAdvice): boolean =>
  o.pointsUnvalued || (a.baseline.kind === "best-held" && heldUnvaluedOption(a, a.baseline.cardId));
const pct = (n: number, f: PlanFmt) => f.points(n);

type AbroadSurchargeText = {
  label: (name: string) => string;
  disputed: (name: string, catalogue: string, learned: string) => string;
  unknown: (name: string) => string;
  /** The user has not named the card and LaVega cannot match it: naming it on the What LaVega
   *  knows screen fixes this. */
  unmatched: (name: string) => string;
  stated: (name: string, stated: string) => string;
  /** A catalogue figure contradicted by a learned fact whose value was not read. */
  contested: (name: string, catalogue: string) => string;
};
/** The surcharge flag for the card that blocks "cheapest": which of the three cases it is
 *  follows from what core carried (a learned figure, a catalogue figure, both, neither). */
const surchargeFlagOf = (t: AbroadSurchargeText, c: BlockingCard, f: PlanFmt) => {
  const label = t.label(c.name);
  if (c.factPct === null)
    return {
      label,
      detail:
        c.pct !== null
          ? t.contested(c.name, pct(c.pct, f))
          : c.unnamed
            ? t.unmatched(c.name)
            : t.unknown(c.name),
    };
  if (c.pct === null) return { label, detail: t.stated(c.name, pct(c.factPct, f)) };
  return { label, detail: t.disputed(c.name, pct(c.pct, f), pct(c.factPct, f)) };
};
/** The names the app shows on the way to the user's own redemption examples: the form only
 *  exists once a points balance of the programme has been added on the Points screen. */
export type ExamplesAt = { points: string; plan: string; section: string; label: string };
const nlExamples = (at: ExamplesAt) =>
  `LaVega rekent met jouw waarde zodra je je Membership Rewards-saldo bij ${at.points} zet en bij ${at.plan}, onder ${at.section}, "${at.label}" invult.`;
const enExamples = (at: ExamplesAt) =>
  `LaVega uses your value once you add your Membership Rewards balance under ${at.points} and fill in "${at.label}" under ${at.plan}, ${at.section}.`;

type ScanWords = {
  intro: string;
  upTo: (hi: string) => string;
  between: (lo: string, hi: string) => string;
  around: (x: string) => string;
  keep: (name: string) => string;
  switchTo: (name: string) => string;
  open: string;
  extras: string;
  /** What the scan did not look at: everything above its cap. */
  beyond: (cap: string) => string;
  examples: (at: ExamplesAt) => string;
};
const nlScan: ScanWords = {
  intro: "Dit hangt af van wat een punt je waard is.",
  upTo: (hi) => `Tot ${hi} cent`,
  between: (lo, hi) => `Van ${lo} tot ${hi} cent`,
  around: (x) => `Rond ${x} cent`,
  keep: (name) => `houd ${name}`,
  switchTo: (name) => `stap over op ${name}`,
  open: "geen vast antwoord, de punten van een andere kaart van je zijn niet gewaardeerd",
  extras: "Extra's zoals lounges en verzekeringen zijn niet meegeteld.",
  beyond: (cap) => `Boven ${cap} cent is niet gekeken.`,
  examples: nlExamples,
};
const enScan: ScanWords = {
  intro: "This depends on what a point is worth to you.",
  upTo: (hi) => `Up to ${hi} cent`,
  between: (lo, hi) => `From ${lo} to ${hi} cent`,
  around: (x) => `Around ${x} cent`,
  keep: (name) => `keep ${name}`,
  switchTo: (name) => `switch to ${name}`,
  open: "no firm answer, the points of another card of yours are not valued",
  extras: "Extras such as lounge access and insurance are not counted.",
  beyond: (cap) => `Above ${cap} cent was not looked at.`,
  examples: enExamples,
};
/** The scan as one statement. Each stretch prints only the values the scan can vouch for
 *  (`claimedFrom` to `claimedUntil`, 2 decimals, kept 0,005 cent away from every change and
 *  rounded into the stretch), so no printed boundary misstates either side of a change. A
 *  stretch too narrow for that is named "around" its value. The last stretch runs to the scan
 *  cap, which is printed: nothing is said above it. */
function scanText(
  w: ScanWords,
  scan: readonly PointsScanSegment[],
  f: PlanFmt,
  at: ExamplesAt,
): string {
  const parts = scan.map((seg, k) => {
    const label =
      seg.kind === "keep"
        ? w.keep(seg.cardName)
        : seg.kind === "switch"
          ? w.switchTo(seg.cardName)
          : w.open;
    const lo = seg.claimedFromCentsPerPoint;
    const hi = seg.claimedUntilCentsPerPoint;
    if (lo > hi)
      return `${w.around(f.plain(Math.round(seg.fromCentsPerPoint * 100) / 100))}: ${label}.`;
    return `${k === 0 ? w.upTo(f.plain(hi)) : w.between(f.plain(lo), f.plain(hi))}: ${label}.`;
  });
  return `${w.intro} ${parts.join(" ")} ${w.beyond(f.plain(POINTS_SCAN_MAX_CENTS_PER_POINT))} ${w.extras} ${w.examples(at)}`;
}

/** Why a package price is not added, by where the belief comes from. The "card" line says
 *  it is an inference: nothing in the user's data shows the package itself. */
const nlHeld: Record<"stated" | "account" | "card", string> = {
  stated: "Dat heb je opgegeven, dus het is niet bijgeteld.",
  account: "Dat staat in je rekeningen, dus het is niet bijgeteld.",
  card: "Je hebt een kaart die hierbij hoort, dus we gaan ervan uit dat je dat hebt en tellen het niet bij. Heb je het niet, tel het bedrag er dan zelf bij.",
};
const enHeld: Record<"stated" | "account" | "card", string> = {
  stated: "You stated it, so it is not added.",
  account: "It is in your accounts, so it is not added.",
  card: "You hold a card that comes with it, so we assume you have it and do not add it. If you do not, add that amount yourself.",
};

const nl: CardAdviceCopy = {
  title: "Aanbeveling voor je kaarten",
  howTitle: "Zo is het berekend",
  perYear: "per jaar",
  yours: "jouw kaart",
  yourCard: "je creditcard",
  otherCardName: "een andere creditcard",
  identifyTitle: "Welke kaart is dit?",
  identifyCardLabel: "Kies de kaart",
  identifyFailed: "Opslaan lukte niet. Probeer het opnieuw.",
  identifyNotCredit: "Dit is geen creditcard",
  noAdvice: (a) =>
    a.state === "short-history"
      ? `Er zijn minder dan ${CARD_ADVICE_MIN_MONTHS} volle maanden aan uitgaven. Voor een jaarcijfer is dat te weinig.`
      : a.state === "no-spend"
        ? "Er zijn geen uitgaven gevonden die met een kaart te betalen zijn. Zonder uitgaven valt er niets te vergelijken."
        : `Nog geen kaartadvies: van deze kaarten ontbreken gegevens${distinct(a.notComparable, nl.reasons)}.`,
  verdict: (a, f, at) => {
    const v = a.verdict;
    const best = a.options[0];
    const tegen = at === undefined ? "" : `Tegen ${at} cent per punt `;
    if (v.kind === "switch") {
      const base = a.baseline;
      const head = at === undefined ? "Aanbeveling" : `${tegen}is de aanbeveling`;
      if (base.kind === "best-held")
        return `${head}: ${v.best.name}. Bij jouw uitgaven is de nettowaarde ${cents(v.best.netCents!, f)} per jaar, ${cents(v.gainCents, f)} meer dan ${base.name} (${cents(base.netCents, f)}).`;
      return `${head}: ${v.best.name}. Bij jouw uitgaven is de nettowaarde ${cents(v.best.netCents!, f)} per jaar. Zonder creditcard is dat ${cents(0, f)}.`;
    }
    if (v.kind === "points-break-even" && a.baseline.kind === "best-held")
      return `Je kaart ${a.baseline.name} levert ${f.count(v.pointsPerYear)} punten of miles per jaar op. Die kunnen we niet waarderen. Zonder punten is ${v.best.name} ${cents(v.costDiffCents, f)} per jaar goedkoper. Is een punt of mile voor jou minder dan ${f.plain(Math.floor(v.breakEvenCentsPerPoint * 100) / 100)} cent waard, dan loont overstappen zeker. De punten van ${v.best.name} zijn daarbij niet meegeteld.`;
    if (v.kind === "keep" && v.pointsNotValued)
      return `${at === undefined ? "Overstappen levert" : `${tegen}levert overstappen`} op kosten te weinig op. De punten of miles van je kaart ${a.baseline.kind === "best-held" ? a.baseline.name : ""} zijn niet gewaardeerd en zitten niet in een bedrag.`;
    if (v.kind === "keep" && best !== undefined)
      return best.held
        ? `${at === undefined ? "Je kaart" : `${tegen}is je kaart`} ${best.name} ${at === undefined ? "is " : ""}bij jouw uitgaven de beste van de kaarten die we kunnen vergelijken (${cents(best.netCents!, f)} per jaar).`
        : v.referenceOnly
          ? `${at === undefined ? "Je huidige kaart is" : `${tegen}is je huidige kaart`} goed genoeg: ${best.name} zou ongeveer ${cents(v.gainCents, f)} per jaar meer opleveren; dat hangt af van wat een punt je waard is.`
          : `${at === undefined ? "Je huidige kaart is" : `${tegen}is je huidige kaart`} al dichtbij de beste: ${best.name} zou ${cents(v.gainCents, f)} per jaar meer opleveren. Dat is te weinig om over te stappen.`;
    if (v.kind === "no-card-worth-it")
      return "Zonder creditcard betaal je niets. Geen kaart in de catalogus levert bij jouw uitgaven genoeg op om dat te veranderen.";
    if (v.kind === "unknown-baseline")
      return `Je huidige ${a.baseline.kind === "unknown" && a.baseline.blockers.length === 1 ? "kaart is" : "kaarten zijn"} niet te vergelijken: ${blockerText(a, nl)}. Er is dus geen aanbeveling om over te stappen. Dit zijn de kaarten met de hoogste nettowaarde bij jouw uitgaven.`;
    return "";
  },
  bestSetupLink: "Bekijk je beste opstelling",
  verdictBlock: {
    switch: (a, f) => {
      const v = a.verdict;
      if (v.kind !== "switch") return "";
      return a.baseline.kind === "best-held"
        ? `Stap over op ${v.best.name}: ongeveer ${cents(v.gainCents, f)} per jaar meer dan ${a.baseline.name}.`
        : `Neem ${v.best.name}: ongeveer ${cents(v.gainCents, f)} per jaar meer dan zonder creditcard.`;
    },
    fine: "Je kaarten zijn goed genoeg.",
    fineOption: (a, f) => {
      const v = a.verdict;
      const best = a.options[0];
      if (v.kind !== "keep" || v.pointsNotValued || best === undefined || best.held) return null;
      if (v.gainCents <= 0) return null;
      return v.referenceOnly
        ? `${best.name} zou ongeveer ${cents(v.gainCents, f)} per jaar meer opleveren; dat hangt af van wat een punt je waard is.`
        : `${best.name} zou ${cents(v.gainCents, f)} per jaar meer opleveren. Dat is te weinig om over te stappen.`;
    },
    pointValue: {
      label: "Vul in wat een punt je waard is",
      detail:
        "Met je eigen inwisselvoorbeelden rekent LaVega met wat een punt voor jou waard is. Het formulier staat verderop in deze sectie.",
    },
    roles: {
      pay: (name) => `Betaal met ${name}`,
      payKeep: (name) => `Blijf betalen met ${name}`,
      abroad: (name, p, saving, f) =>
        `Betaal in het buitenland met ${name}, ${pct(p, f)}${saving === null ? "" : `, ~${cents(saving, f)} per jaar minder`}`,
      payCaveatFlag: {
        label: "kan veranderen met je puntwaarde",
        detail:
          "Deze kaart blijft het best, maar alleen bij de puntwaarde waarmee LaVega nu rekent. Met een andere waarde kan het antwoord veranderen.",
      },
      payFlags: {
        "points-value": {
          label: "Kaart hangt af van een punt",
          detail:
            "Welke kaart je het best gebruikt, hangt af van wat een punt je waard is. LaVega noemt geen kaart zolang dat niet vaststaat.",
        },
        "held-points-unvalued": {
          label: "Punten van je kaart niet gewaardeerd",
          detail:
            "Je kaart levert punten op waar nog geen waarde voor is. LaVega noemt daarom geen kaart om mee te betalen.",
        },
        "card-interest-ignored": {
          label: "Kaartrente telt niet mee",
          detail:
            "Je hebt een openstaand saldo, en de vergelijking rekent geen kaartrente. LaVega noemt daarom geen kaart om mee te betalen.",
        },
        "card-unidentified": {
          label: "Kaart niet herkend",
          detail:
            "LaVega kent een van je kaarten niet, dus er is geen kaart om mee te betalen aan te wijzen.",
        },
      },
      abroadFlags: {
        surcharge: {
          label: "Opslag buitenland onbekend",
          detail:
            "Van een van je kaarten is de opslag in het buitenland niet bekend, of er staat een afwijkend gegeven. LaVega noemt geen goedkoopste kaart.",
        },
        "foreign-spend-uncounted": {
          label: "Buitenlandse uitgaven niet meegeteld",
          detail:
            "Je hebt uitgaven in vreemde valuta die niet in het bedrag zitten. LaVega noemt geen kaart voor het buitenland.",
        },
        "no-main-card": {
          label: "Hoofdkaart niet gekozen",
          detail:
            "LaVega weet niet met welke kaart je betaalt, dus er is geen kaart voor het buitenland aan te wijzen.",
        },
      },
      abroadSurchargeCard: (c, f) =>
        surchargeFlagOf(
          {
            label: (name) => `Opslag buitenland onbekend: ${name}`,
            disputed: (name, catalogue, learned) =>
              `${name}: catalogus ${catalogue}, geleerd ${learned}. LaVega noemt geen goedkoopste kaart tot dit klopt.`,
            unknown: (name) =>
              `Van ${name} is de opslag in het buitenland niet bekend. LaVega noemt geen goedkoopste kaart.`,
            unmatched: (name) =>
              `LaVega weet niet welke kaart of welk abonnement ${name} is, dus de opslag in het buitenland is onbekend. Kies hem bij Wat LaVega weet, onder Betaalpassen of Creditcards. LaVega noemt geen goedkoopste kaart tot dan.`,
            stated: (name, stated) =>
              `${name}: alleen jouw opgave (${stated}), geen bron. LaVega noemt geen goedkoopste kaart.`,
            contested: (name, catalogue) =>
              `${name}: catalogus ${catalogue}, maar een geleerde waarde wijkt af. LaVega noemt geen goedkoopste kaart tot dit klopt.`,
          },
          c,
          f,
        ),
      mainCard: {
        line: (name) => `Hoofdkaart: ${name}`,
        change: "wijzig",
        pickLabel: "Kies je hoofdkaart",
        saveFailed: "Niet opgeslagen. Probeer het opnieuw.",
      },
    },
  },
  gainOfWhichPoints: (amount, cpp) =>
    `waarvan ${amount} aan punten, gerekend tegen ${cpp} cent per punt`,
  pointsScan: (scan, f, at) => scanText(nlScan, scan, f, at),
  amexAcceptance: "American Express wordt niet overal geaccepteerd.",
  rankedTitle: "Kaarten naast elkaar, bij jouw uitgaven",
  basisStated: "Op basis van je antwoorden, niet van je transacties.",
  basisMeasured: (months, leftOut = 0) =>
    `${leftOut > 0 ? "Ten minste gemeten" : "Gemeten"} over ${months} volle maanden aan kaartuitgaven.`,
  basisLeftOut: (n) => `${n} ${n === 1 ? "rekening" : "rekeningen"} niet volledig in dit bedrag.`,
  heldForeign: {
    conditionFlag: (name) => ({
      label: `voorwaarden ${name}`,
      detail: `De opslag van ${name} geldt met een limiet, een maximum of een abonnement. Lees de voorwaarden van de bron.`,
    }),
  },
  interestIgnored:
    "Let op: de rente van kaarten zit niet in deze vergelijking, want de catalogus heeft geen kaartrentes. Bij een openstaand saldo kan de rente zwaarder wegen dan dit verschil.",
  conditionsTitle: "voorwaarden van de bron",
  feeNoteLine: (n, annual, f) =>
    n.kind === "min-spend"
      ? `De jaarkosten hangen af van je uitgaven op de kaart: vanaf ${cents(n.thresholdCents, f)} per jaar gelden de kosten van de catalogus, eronder ${f.eurExact(n.otherwiseCents)} per jaar. Jouw uitgaven: ${cents(annual, f)} per jaar, dus ${n.met ? "de lage kosten gelden" : "de hogere kosten gelden"}.`
      : n.kind === "package"
        ? n.forRate
          ? n.applied
            ? n.seenPlan === "free" && n.alternative !== null
              ? `Je zit op ${n.alternative.name}. Daar geldt de koersopslag van deze kaart tot ${cents(n.alternative.limitCents, f)} aan buitenlandse uitgaven per jaar en daarboven ${pct(n.alternative.overPct, f)}; dat staat niet in dit bedrag. Het bedrag is wat de kaart kost met ${n.name} (${f.eurExact(n.yearlyCents)} per jaar), waar de opslag zonder jaarlimiet geldt.`
              : `De koersopslag van deze kaart geldt zonder jaarlimiet op ${n.name} of hoger; de ${f.eurExact(n.yearlyCents)} per jaar voor ${n.name} zijn erbij opgeteld. Betaal je al voor zo'n abonnement en staat dat hier niet, trek dat bedrag er dan af.${n.alternative === null ? "" : ` Op ${n.alternative.name} geldt dezelfde opslag tot ${cents(n.alternative.limitCents, f)} aan buitenlandse uitgaven per jaar en daarboven ${pct(n.alternative.overPct, f)}; wie weinig in het buitenland betaalt, komt daar goedkoper uit.`}`
            : `De koersopslag van deze kaart geldt zonder jaarlimiet op ${n.name} of hoger. ${n.packageSource === "stated" ? "Je hebt een abonnement opgegeven waarop dat geldt" : "Je hebt een abonnement in je rekeningen waarop dat geldt"}, dus er is geen abonnementsprijs bijgeteld.`
          : n.membership
            ? n.applied
              ? `Voor deze kaart heb je het ${n.name} nodig; de ${f.eurExact(n.yearlyCents)} per jaar daarvoor zijn erbij opgeteld. Ben je al lid, dan vervalt dat bedrag.`
              : `Voor deze kaart heb je het ${n.name} nodig (${f.eurExact(n.yearlyCents)} per jaar). ${nlHeld[n.packageSource ?? "card"]}`
            : n.applied
              ? `Deze kaart hoort bij het pakket ${n.name}; de ${f.eurExact(n.yearlyCents)} per jaar voor dat pakket zijn erbij opgeteld. Heb je het pakket al, dan vervalt dat bedrag.`
              : `Deze kaart hoort bij het pakket ${n.name} (${f.eurExact(n.yearlyCents)} per jaar). ${nlHeld[n.packageSource ?? "card"]}`
        : n.why === "other-package-held"
          ? "Je hebt een ander ING-pakket waar deze kaart in zit of korting op krijgt; die prijs staat niet in de catalogus."
          : "De prijs van het pakket of lidmaatschap waar deze kaart bij hoort staat niet in de catalogus.",
  optionLine: (o, a, f) => {
    const base = a.baseline.kind === "unknown" ? null : a.baseline.netCents;
    const isBaseline = a.baseline.kind === "best-held" && a.baseline.cardId === o.cardId;
    const diff =
      base === null || o.netCents === null || isBaseline || diffIsBound(o, a)
        ? ""
        : `; verschil met ${a.baseline.kind === "best-held" ? "jouw beste kaart" : "geen kaart"}: ${signed(o.netCents - base, f)}`;
    return `${o.name}${o.held ? ` (${nl.yours})` : ""}: nettowaarde ${cents(o.netCents!, f)} ${nl.perYear}${diff}`;
  },
  unvaluedPoints: "puntenwaarde niet meegeteld: geen waarde per punt bekend",
  flags: {
    reference: {
      label: "Referentiewaarde",
      detail:
        "De punten zijn gerekend tegen de waarde die de uitgever publiceert. Wat een punt voor jou waard is, kan lager of hoger zijn.",
    },
    noCash: {
      label: "Punten: alleen kortingsbonnen, niet meegeteld",
      detail:
        "ING-punten kopen alleen kortingsbonnen, geen geld. Ze tellen als 0 in de nettowaarde.",
    },
    business: {
      label: "Zakelijke kaart",
      detail:
        "Je zakelijke kaart is vergeleken met je privé-uitgaven. Zakelijke uitgaven en een gratis eerste jaar zijn niet meegeteld.",
    },
    notValued: {
      label: "Punten niet gewaardeerd",
      detail:
        "Een van je kaarten levert punten of miles op waarvan de waarde niet vaststaat. Het bedrag voor die kaart is zonder die punten.",
    },
  },
  packagePicker: {
    flag: {
      label: "Pakket onbekend",
      detail:
        "Bij een of meer kaarten is de prijs van een bankpakket of abonnement bijgeteld. We zien niet of je dat al betaalt. Klik en geef aan wat je hebt.",
    },
    title: "Welk pakket of abonnement heb je?",
    hint: "Vink alleen aan wat je hebt. Niets aangevinkt betekent: niet bekend, dus de prijs blijft erbij.",
    failed: "Opslaan lukte niet. Probeer het opnieuw.",
    plans: { "bunq-core": "bunq Core", "bunq-pro": "bunq Pro", "bunq-elite": "bunq Elite" },
  },
  spendCalc: (a, f) =>
    a.basis === "stated"
      ? `Je opgegeven uitgaven zonder woonlasten: ${cents(a.spend.annualCents, f)} per jaar, volgens je antwoorden bij de intake (niet uit je transacties). Niet alles daarvan is met een kaart te betalen, dus dit is een bovengrens. Daarvan in een andere valuta: ${cents(a.spend.annualForeignCents, f)} per jaar.`
      : `Uitgaven die met een kaart te betalen zijn: ${cents(a.spend.windowCents, f)} over ${a.spend.months} volle maanden, dat is ${(a.spend.leftOutCount ?? 0) > 0 ? "ten minste " : ""}${cents(a.spend.annualCents, f)} per jaar (maal 12, gedeeld door ${a.spend.months}). Huur, hypotheek, belasting, verzekeringen, aflossingen, contant geld en eigen overboekingen zijn niet meegeteld. Alle overige uitgaven staan in deze som op de kaart; of elke winkel de kaart accepteert is niet gecontroleerd. Daarvan in een andere valuta: ${cents(a.spend.annualForeignCents, f)} per jaar.${a.spend.excludedForeignCount > 0 ? ` ${a.spend.excludedForeignCount} regels in een andere valuta zijn niet meegeteld; de opslag daarover is dus niet vergeleken.` : ""}`,
  optionCalc: (o, a, f) => {
    const out: string[] = [];
    out.push(
      o.feeCents === null ? "Jaarkosten: onbekend." : `Jaarkosten: ${f.eurExact(o.feeCents)}.`,
    );
    if (o.feeNote !== null) out.push(nl.feeNoteLine(o.feeNote, a.spend.annualCents, f));
    if (o.fxFeePct !== null && o.fxCostCents !== null)
      out.push(
        `Opslag buitenlandse valuta: ${cents(a.spend.annualForeignCents, f)} maal ${pct(o.fxFeePct, f)} = ${f.eurExact(o.fxCostCents)}.`,
      );
    if (o.cashbackTier === "assumed")
      out.push(`Cashback: ${pct(0, f)} (aangenomen: geen bron, gewone Nederlandse kaart).`);
    else if (o.cashbackPct !== null && o.cashbackCents !== null)
      out.push(
        `Cashback: ${cents(a.spend.annualCents, f)} maal ${pct(o.cashbackPct, f)} = ${f.eurExact(o.cashbackCents)}.`,
      );
    if (o.pointsNoCash)
      out.push("Punten: ING-punten kopen alleen kortingsbonnen, geen geld. Gerekend als 0.");
    else if (o.pointsPerEuro !== null && o.pointsEarned !== null) {
      if (o.pointsValueCents !== null && o.centsPerPoint !== null)
        out.push(
          `Punten: ${cents(a.spend.annualCents, f)} maal ${f.plain(o.pointsPerEuro)} punt per euro = ${f.count(o.pointsEarned)} punten, maal ${f.plain(o.centsPerPoint)} cent per punt = ${f.eurExact(o.pointsValueCents)}.`,
        );
      else if (o.pointsEarned > 0)
        out.push(
          `Punten: ${f.count(o.pointsEarned)} punten per jaar, zonder bekende waarde per punt. Niet in de nettowaarde.`,
        );
      else out.push("Punten: deze kaart levert geen punten op.");
    }
    out.push(
      `Nettowaarde = punten${o.cashbackCents === null ? "" : " + cashback"} - jaarkosten - opslag = ${f.eurExact(o.netCents ?? 0)}.`,
    );
    return out;
  },
  sourceLine: (s, f) => {
    const what = {
      fee: "Jaarkosten",
      fx: "Opslag buitenlandse valuta",
      points: "Punten per euro",
      cashback: "Cashback",
      pointValue: "Waarde per punt",
    }[s.field];
    return `${what}: ${s.asOf === null ? "datum onbekend" : `gecontroleerd op ${f.date(s.asOf)}`}`;
  },
  sourceLink: "bron",
  caveats: [
    "Alle uitgaven staan in deze berekening op de kaart. Niet gecontroleerd: of je als klant wordt geaccepteerd, welke bank of welk pakket de kaart vraagt en of de voorwaarden voor jou gelden.",
    "Zakelijke kaarten worden niet aangeboden; een zakelijke kaart die je zelf hebt, wordt wel vergeleken. Een kaart zonder bekend cashbackcijfer staat niet in de vergelijking; bij een gewone Nederlandse kaart rekenen we met 0% (aangenomen).",
  ],
  notComparableTitle: (n) => `Niet te vergelijken (${n})`,
  notComparableLine: (o) => `${o.name}: ${o.reasons.map((r) => nl.reasons[r]).join("; ")}`,
  reasons: {
    "fee-unknown": "jaarkosten onbekend",
    "fx-unknown": "opslag buitenlandse valuta onbekend",
    "points-unknown": "punten per euro onbekend",
    "fee-condition-unknown":
      "de jaarkosten hangen af van iets waarvan de prijs niet in de catalogus staat",
    "other-package-held":
      "je hebt een ander ING-pakket; wat deze kaart daarop kost, staat niet in de catalogus",
    "cashback-unknown": "cashback onbekend",
    "not-in-catalogue": "kaart onbekend bij LaVega",
  },
  interestTitle: (i) => `Rente op ${i.name ?? nl.otherCardName}`,
  interestLines: (i, f) => {
    const out: string[] = [];
    out.push(
      i.ratePct === null || i.yearlyInterestCents === null
        ? `Je laat ${cents(i.balanceCents, f)} staan. Elke 1% rente kost daarover ${cents(i.perPointCents, f)} per jaar. De rente is niet ingevuld, dus er is niets geschat.`
        : `Je laat ${cents(i.balanceCents, f)} staan tegen ${pct(i.ratePct, f)}. Dat kost ${cents(i.yearlyInterestCents, f)} rente per jaar, zolang het saldo gelijk blijft.`,
    );
    const rate = i.ratePct === null ? "" : pct(i.ratePct, f);
    switch (i.recommendation) {
      case "enter-rate":
        out.push(
          "Vul de rente van je kaart in (bij de kaartgegevens hieronder) voor een aanbeveling.",
        );
        break;
      case "keep-balance":
        out.push(
          `Je creditcardrente (${rate}) is niet hoger dan de beste spaarrente${i.savingsRate === null ? "" : ` (${pct(i.savingsRate.ratePct, f)} bij ${i.savingsRate.bank})`}. Aflossen met spaargeld levert dan geen voordeel op.`,
        );
        break;
      case "payoff-all":
      case "payoff-partial": {
        const saved = i.interestSavedCents ?? 0;
        const tail =
          i.forgoneSavingsCents === null || i.savingsRate === null || i.netSavingCents === null
            ? `Dat scheelt ${cents(saved, f)} rente per jaar. De spaarrente die je dan misloopt is niet vast te stellen.`
            : `Dat scheelt ${cents(saved, f)} rente per jaar. Je loopt ${cents(i.forgoneSavingsCents, f)} spaarrente mis (${pct(i.savingsRate.ratePct, f)} bij ${i.savingsRate.bank}). Netto ${cents(i.netSavingCents, f)} per jaar.`;
        const share =
          i.availableCents !== null && i.surplusCents !== null && i.availableCents < i.surplusCents
            ? `, waarvan ${cents(i.availableCents, f)} voor deze kaart overblijft na kaarten met een hogere rente`
            : "";
        out.push(
          i.recommendation === "payoff-all"
            ? `Aanbeveling: los het hele saldo af met spaargeld. Je hebt ${cents(i.surplusCents ?? 0, f)} boven je buffer${share}. ${tail}`
            : `Aanbeveling: los ${cents(i.payoffCents, f)} af met het spaargeld boven je buffer (${cents(i.surplusCents ?? 0, f)}${share}). ${tail} Er blijft ${cents(i.remainingCents, f)} openstaan op deze kaart: kies daarvoor goedkoper krediet. Alles onder ${rate} kost minder; elke procent lager scheelt ${cents(Math.round(i.remainingCents / 100), f)} per jaar.`,
        );
        break;
      }
      case "move-credit":
        out.push(
          `${i.surplusCents !== null && i.surplusCents > 0 ? "Het spaargeld boven je buffer gaat al naar kaarten met een hogere rente, dus" : "Je hebt geen spaargeld boven je buffer, dus"} aflossen met spaargeld is hier niet aan te raden. Aanbeveling: vervang dit krediet door goedkoper krediet. Alles onder ${rate} kost minder; elke procent lager scheelt ${cents(i.perPointCents, f)} per jaar. We noemen geen product: er is geen bron voor actuele kredietrentes.`,
        );
        break;
      case "unknown-buffer":
        out.push(
          `Of je spaargeld kunt gebruiken is niet te bepalen: je buffer of je vaste lasten ontbreken. Vul die in voor een aanbeveling over aflossen. Wil je het saldo goedkoper financieren? Alles onder ${rate} kost minder; elke procent lager scheelt ${cents(i.perPointCents, f)} per jaar. We noemen geen product: er is geen bron voor actuele kredietrentes.`,
        );
        break;
    }
    return out;
  },
  interestCalc: (i, f) => {
    const out: string[] = [];
    if (i.ratePct !== null && i.yearlyInterestCents !== null)
      out.push(
        `Rente per jaar = saldo ${f.eurExact(i.balanceCents)} maal ${pct(i.ratePct, f)} = ${f.eurExact(i.yearlyInterestCents)}. Het saldo blijft in deze som gelijk en er is niet samengesteld.`,
      );
    out.push(`Elke 1% = ${f.eurExact(i.perPointCents)} per jaar over dit saldo.`);
    if (i.surplusCents !== null)
      out.push(
        `Spaargeld boven je buffer = spaargeld - vaste lasten maal de gewenste maanden buffer = ${f.eurExact(i.surplusCents)}. Dat bedrag wordt één keer verdeeld, de hoogste rente eerst; voor deze kaart was ${f.eurExact(i.availableCents ?? 0)} beschikbaar.`,
      );
    if (i.interestSavedCents !== null && i.payoffCents > 0)
      out.push(
        `Af te lossen ${f.eurExact(i.payoffCents)} maal ${pct(i.ratePct ?? 0, f)} = ${f.eurExact(i.interestSavedCents)} minder rente.`,
      );
    if (i.savingsRate !== null && i.forgoneSavingsCents !== null && i.payoffCents > 0)
      out.push(
        `Gemiste spaarrente = ${f.eurExact(i.payoffCents)} maal ${pct(i.savingsRate.ratePct, f)} (beste vrij opneembare rente die we kennen: ${i.savingsRate.bank}, ${i.savingsRate.product}${i.savingsRate.asOf === null ? "" : `, van ${f.date(i.savingsRate.asOf)}`}) = ${f.eurExact(i.forgoneSavingsCents)}.`,
      );
    return out;
  },
  pointsTitle: "Je punten",
  pointsLines: (p, f) => {
    const out = [`${p.program}: ${f.count(p.points)} punten.`];
    if (p.valueCents === null || p.valuation === null)
      out.push(
        "Waarde: niet vast te stellen. Er is geen gepubliceerde waarde per punt. Voeg hieronder een eigen inwisselvoorbeeld toe.",
      );
    else if (p.valuation.basis === "own-examples")
      out.push(
        `Waarde: ${f.eurRange(p.valueCents.lowCents, p.valueCents.highCents)} (midden ${f.eur(p.valueCents.medianCents)}), volgens je ${p.valuation.examples} eigen inwisselvoorbeelden.`,
      );
    else out.push(`Indicatieve waarde: ${f.eur(p.valueCents.medianCents)} bij betalen met punten.`);
    out.push(
      p.expiresOn === null
        ? "Verloopt: niet bekend. De catalogus kent geen vervaltermijn; vul je eigen datum in."
        : p.expiresSoon
          ? `Let op: deze punten verlopen op ${f.date(p.expiresOn)}.`
          : `Verloopt op ${f.date(p.expiresOn)}.`,
    );
    if (p.stale) out.push("Het saldo is al een tijd niet bijgewerkt.");
    return out;
  },
  pointsCalc: (p, f) => {
    if (p.valuation === null || p.valueCents === null)
      return ["Zonder bekende waarde per punt rekenen we niet met een waarde."];
    const v = p.valuation;
    const rate = `${f.plain(v.medianCentsPerPoint)} cent per punt`;
    return v.basis === "own-examples"
      ? [
          `Waarde = punten maal laagste, middelste en hoogste waarde per punt uit je ${v.examples} eigen voorbeelden: ${f.count(p.points)} maal ${f.plain(v.lowCentsPerPoint)} tot ${f.plain(v.highCentsPerPoint)} cent.`,
        ]
      : [
          `Waarde = ${f.count(p.points)} punten maal ${rate}${v.asOf === null ? "" : ` (gecontroleerd op ${f.date(v.asOf)})`}.`,
          ...(v.conditions === null ? [] : [`Voorwaarde: ${v.conditions}.`]),
        ];
  },
  pointsLinkNote: "Bron",
  editTitle: "Saldo's en punten van je creditcards",
  editNote:
    "Een saldo en puntenstand zorgen voor een betere aanbeveling. Laat een kaart leeg om hem over te slaan.",
  editSave: "Opslaan",
  editSaved: "Opgeslagen.",
  editFailed: "Opslaan lukte niet. Probeer het nog eens.",
  noCardsToEdit: "Geef bij de intake eerst aan welke creditcards je hebt.",
};

const en: CardAdviceCopy = {
  title: "Recommendation for your cards",
  howTitle: "How this is calculated",
  perYear: "a year",
  yours: "your card",
  yourCard: "your credit card",
  otherCardName: "another credit card",
  identifyTitle: "Which card is this?",
  identifyCardLabel: "Choose the card",
  identifyFailed: "Could not save. Try again.",
  identifyNotCredit: "This is not a credit card",
  noAdvice: (a) =>
    a.state === "short-history"
      ? `There are fewer than ${CARD_ADVICE_MIN_MONTHS} full months of spending. That is too little for a yearly figure.`
      : a.state === "no-spend"
        ? "No spending was found that can be paid by card. Without spending there is nothing to compare."
        : `No card advice yet: data missing for these cards${distinct(a.notComparable, en.reasons)}.`,
  verdict: (a, f, at) => {
    const v = a.verdict;
    const best = a.options[0];
    const atWords = at === undefined ? "" : `At ${at} cent per point `;
    if (v.kind === "switch") {
      const base = a.baseline;
      const head = at === undefined ? "Recommendation" : `${atWords}the recommendation is`;
      if (base.kind === "best-held")
        return `${head}: ${v.best.name}. At your spending its net value is ${cents(v.best.netCents!, f)} a year, ${cents(v.gainCents, f)} more than ${base.name} (${cents(base.netCents, f)}).`;
      return `${head}: ${v.best.name}. At your spending its net value is ${cents(v.best.netCents!, f)} a year. Without a credit card that is ${cents(0, f)}.`;
    }
    if (v.kind === "points-break-even" && a.baseline.kind === "best-held")
      return `Your card ${a.baseline.name} earns ${f.count(v.pointsPerYear)} points or miles a year. We cannot value them. Without points, ${v.best.name} costs ${cents(v.costDiffCents, f)} a year less. If a point or mile is worth less than ${f.plain(Math.floor(v.breakEvenCentsPerPoint * 100) / 100)} cent to you, switching surely pays. The points of ${v.best.name} are not counted in that.`;
    if (v.kind === "keep" && v.pointsNotValued)
      return `${at === undefined ? "Switching saves" : `${atWords}switching saves`} too little on costs. The points or miles of your card ${a.baseline.kind === "best-held" ? a.baseline.name : ""} are not valued and are not in any amount.`;
    if (v.kind === "keep" && best !== undefined)
      return best.held
        ? `${at === undefined ? "Your card" : `${atWords}your card`} ${best.name} is the best of the cards we can compare at your spending (${cents(best.netCents!, f)} a year).`
        : v.referenceOnly
          ? `${at === undefined ? "Your current card is" : `${atWords}your current card is`} good enough: ${best.name} would earn about ${cents(v.gainCents, f)} a year more; that depends on what a point is worth to you.`
          : `${at === undefined ? "Your current card is" : `${atWords}your current card is`} already close to the best: ${best.name} would earn ${cents(v.gainCents, f)} a year more. That is too little to switch for.`;
    if (v.kind === "no-card-worth-it")
      return "Without a credit card you pay nothing. No card in the catalogue earns enough at your spending to change that.";
    if (v.kind === "unknown-baseline")
      return `Your current ${a.baseline.kind === "unknown" && a.baseline.blockers.length === 1 ? "card" : "cards"} cannot be compared: ${blockerText(a, en)}. So there is no recommendation to switch. These are the cards with the highest net value at your spending.`;
    return "";
  },
  bestSetupLink: "See your best setup",
  verdictBlock: {
    switch: (a, f) => {
      const v = a.verdict;
      if (v.kind !== "switch") return "";
      return a.baseline.kind === "best-held"
        ? `Switch to ${v.best.name}: about ${cents(v.gainCents, f)} a year more than ${a.baseline.name}.`
        : `Get ${v.best.name}: about ${cents(v.gainCents, f)} a year more than no credit card.`;
    },
    fine: "Your cards are good enough.",
    fineOption: (a, f) => {
      const v = a.verdict;
      const best = a.options[0];
      if (v.kind !== "keep" || v.pointsNotValued || best === undefined || best.held) return null;
      if (v.gainCents <= 0) return null;
      return v.referenceOnly
        ? `${best.name} would earn about ${cents(v.gainCents, f)} a year more; that depends on what a point is worth to you.`
        : `${best.name} would earn ${cents(v.gainCents, f)} a year more. That is too little to switch for.`;
    },
    pointValue: {
      label: "Enter what a point is worth to you",
      detail:
        "LaVega counts a point at the value from your own redemption examples. The form is further down in this section.",
    },
    roles: {
      pay: (name) => `Pay with ${name}`,
      payKeep: (name) => `Keep paying with ${name}`,
      abroad: (name, p, saving, f) =>
        `Pay abroad with ${name}, ${pct(p, f)}${saving === null ? "" : `, ~${cents(saving, f)} a year less`}`,
      payCaveatFlag: {
        label: "may change with your point value",
        detail:
          "This card stays the best, but only at the point value LaVega uses now. With another value the answer can change.",
      },
      payFlags: {
        "points-value": {
          label: "Card depends on a point's value",
          detail:
            "Which card is best depends on what a point is worth to you. LaVega names no card until that is settled.",
        },
        "held-points-unvalued": {
          label: "Your card's points are not valued",
          detail:
            "Your card earns points nobody has valued. LaVega names no card to pay with for that reason.",
        },
        "card-interest-ignored": {
          label: "Card interest is not counted",
          detail:
            "You carry a balance, and the comparison does not count card interest. LaVega names no card to pay with for that reason.",
        },
        "card-unidentified": {
          label: "Card not recognised",
          detail:
            "LaVega does not know one of your cards, so it cannot point to a card to pay with.",
        },
      },
      abroadFlags: {
        surcharge: {
          label: "Surcharge abroad unknown",
          detail:
            "The surcharge abroad of one of your cards is not known, or a stored fact disagrees with the catalogue. LaVega names no cheapest card.",
        },
        "foreign-spend-uncounted": {
          label: "Foreign spending not counted",
          detail:
            "You have spending in foreign currency that is not in the amount. LaVega names no card for abroad.",
        },
        "no-main-card": {
          label: "Main card not chosen",
          detail:
            "LaVega does not know which card you pay with, so it cannot point to a card for abroad.",
        },
      },
      abroadSurchargeCard: (c, f) =>
        surchargeFlagOf(
          {
            label: (name) => `Surcharge abroad unknown: ${name}`,
            disputed: (name, catalogue, learned) =>
              `${name}: catalogue ${catalogue}, learned ${learned}. LaVega names no cheapest card until this is settled.`,
            unknown: (name) =>
              `The surcharge abroad of ${name} is not known. LaVega names no cheapest card.`,
            unmatched: (name) =>
              `LaVega does not know which card or plan ${name} is, so its surcharge abroad is unknown. Pick it under What LaVega knows, in Debit cards or Credit cards. LaVega names no cheapest card until then.`,
            stated: (name, stated) =>
              `${name}: only your own figure (${stated}), no source. LaVega names no cheapest card.`,
            contested: (name, catalogue) =>
              `${name}: catalogue ${catalogue}, but a learned figure differs. LaVega names no cheapest card until this is settled.`,
          },
          c,
          f,
        ),
      mainCard: {
        line: (name) => `Main card: ${name}`,
        change: "change",
        pickLabel: "Choose your main card",
        saveFailed: "Not saved. Please try again.",
      },
    },
  },
  gainOfWhichPoints: (amount, cpp) => `of which ${amount} in points, at ${cpp} cent per point`,
  pointsScan: (scan, f, at) => scanText(enScan, scan, f, at),
  amexAcceptance: "American Express is not accepted everywhere.",
  rankedTitle: "Cards side by side, at your spending",
  basisStated: "Based on your answers, not on your transactions.",
  basisMeasured: (months, leftOut = 0) =>
    `${leftOut > 0 ? "Measured at least" : "Measured"} over ${months} full months of card spending.`,
  basisLeftOut: (n) => `${n} ${n === 1 ? "account" : "accounts"} not fully in this amount.`,
  heldForeign: {
    conditionFlag: (name) => ({
      label: `conditions ${name}`,
      detail: `The surcharge of ${name} holds with a limit, a cap or a plan. Read the source's terms.`,
    }),
  },
  interestIgnored:
    "Note: card interest is not part of this comparison, because the catalogue has no card rates. With a balance carried over, interest can weigh more than this difference.",
  conditionsTitle: "the source's terms",
  feeNoteLine: (n, annual, f) =>
    n.kind === "min-spend"
      ? `The annual fee depends on your spending on the card: from ${cents(n.thresholdCents, f)} a year the catalogue fee applies, below it ${f.eurExact(n.otherwiseCents)} a year. Your spending: ${cents(annual, f)} a year, so ${n.met ? "the low fee applies" : "the higher fee applies"}.`
      : n.kind === "package"
        ? n.forRate
          ? n.applied
            ? n.seenPlan === "free" && n.alternative !== null
              ? `You are on ${n.alternative.name}. There this card's exchange-rate surcharge holds up to ${cents(n.alternative.limitCents, f)} of foreign spending a year and ${pct(n.alternative.overPct, f)} above that; that is not in this amount. The amount is what the card costs with ${n.name} (${f.eurExact(n.yearlyCents)} a year), where the surcharge has no yearly limit.`
              : `This card's exchange-rate surcharge holds without a yearly limit on ${n.name} or higher; the ${f.eurExact(n.yearlyCents)} a year for ${n.name} has been added. If you already pay for such a plan and it is not shown here, subtract that amount.${n.alternative === null ? "" : ` On ${n.alternative.name} the same surcharge holds up to ${cents(n.alternative.limitCents, f)} of foreign spending a year and ${pct(n.alternative.overPct, f)} above that; with little foreign spending that is cheaper.`}`
            : `This card's exchange-rate surcharge holds without a yearly limit on ${n.name} or higher. ${n.packageSource === "stated" ? "You stated a plan it holds on" : "You have a plan in your accounts it holds on"}, so no plan price has been added.`
          : n.membership
            ? n.applied
              ? `This card needs ${membershipEn(n.name)}; its ${f.eurExact(n.yearlyCents)} a year has been added. If you are already a member, that amount drops.`
              : `This card needs ${membershipEn(n.name)} (${f.eurExact(n.yearlyCents)} a year). ${enHeld[n.packageSource ?? "card"]}`
            : n.applied
              ? `This card comes with the ${n.name} package; its ${f.eurExact(n.yearlyCents)} a year has been added. If you already have the package, that amount drops.`
              : `This card comes with the ${n.name} package (${f.eurExact(n.yearlyCents)} a year). ${enHeld[n.packageSource ?? "card"]}`
        : n.why === "other-package-held"
          ? "You have another ING package that includes this card or discounts it; that price is not in the catalogue."
          : "The price of the package or membership this card comes with is not in the catalogue.",
  optionLine: (o, a, f) => {
    const base = a.baseline.kind === "unknown" ? null : a.baseline.netCents;
    const isBaseline = a.baseline.kind === "best-held" && a.baseline.cardId === o.cardId;
    const diff =
      base === null || o.netCents === null || isBaseline || diffIsBound(o, a)
        ? ""
        : `; difference with ${a.baseline.kind === "best-held" ? "your best card" : "no card"}: ${signed(o.netCents - base, f)}`;
    return `${o.name}${o.held ? ` (${en.yours})` : ""}: net value ${cents(o.netCents!, f)} ${en.perYear}${diff}`;
  },
  unvaluedPoints: "points value not counted: no value per point known",
  flags: {
    reference: {
      label: "Reference value",
      detail:
        "The points are counted at the value the issuer publishes. What a point is worth to you can be lower or higher.",
    },
    noCash: {
      label: "Points: discount coupons only, not counted",
      detail: "ING points buy discount coupons only, not cash. They count as 0 in the net value.",
    },
    business: {
      label: "Business card",
      detail:
        "Your business card is compared with your personal spending. Business spending and a free first year are not counted.",
    },
    notValued: {
      label: "Points not valued",
      detail:
        "One of your cards earns points or miles whose value is not established. The amount for that card is without those points.",
    },
  },
  packagePicker: {
    flag: {
      label: "Package unknown",
      detail:
        "For one or more cards the price of a bank package or plan is added. We cannot see whether you already pay it. Click and say what you have.",
    },
    title: "Which package or plan do you have?",
    hint: "Tick only what you have. Nothing ticked means not known, so the price stays in.",
    failed: "Saving failed. Try again.",
    plans: { "bunq-core": "bunq Core", "bunq-pro": "bunq Pro", "bunq-elite": "bunq Elite" },
  },
  spendCalc: (a, f) =>
    a.basis === "stated"
      ? `Your stated spending without housing: ${cents(a.spend.annualCents, f)} a year, from your intake answers (not from your transactions). Not all of it can be paid by card, so this is an upper bound. Of this in another currency: ${cents(a.spend.annualForeignCents, f)} a year.`
      : `Spending that can be paid by card: ${cents(a.spend.windowCents, f)} over ${a.spend.months} full months, which is ${(a.spend.leftOutCount ?? 0) > 0 ? "at least " : ""}${cents(a.spend.annualCents, f)} a year (times 12, divided by ${a.spend.months}). Rent, mortgage, tax, insurance, loan repayments, cash and transfers between your own accounts are left out. All other spending is counted as on the card; whether every shop accepts the card is not checked. Of this in another currency: ${cents(a.spend.annualForeignCents, f)} a year.${a.spend.excludedForeignCount > 0 ? ` ${a.spend.excludedForeignCount} lines in another currency are not counted, so the markup on them is not compared.` : ""}`,
  optionCalc: (o, a, f) => {
    const out: string[] = [];
    out.push(
      o.feeCents === null ? "Annual fee: unknown." : `Annual fee: ${f.eurExact(o.feeCents)}.`,
    );
    if (o.feeNote !== null) out.push(en.feeNoteLine(o.feeNote, a.spend.annualCents, f));
    if (o.fxFeePct !== null && o.fxCostCents !== null)
      out.push(
        `Foreign currency markup: ${cents(a.spend.annualForeignCents, f)} times ${pct(o.fxFeePct, f)} = ${f.eurExact(o.fxCostCents)}.`,
      );
    if (o.cashbackTier === "assumed")
      out.push(`Cashback: ${pct(0, f)} (assumed: no source, ordinary Dutch card).`);
    else if (o.cashbackPct !== null && o.cashbackCents !== null)
      out.push(
        `Cashback: ${cents(a.spend.annualCents, f)} times ${pct(o.cashbackPct, f)} = ${f.eurExact(o.cashbackCents)}.`,
      );
    if (o.pointsNoCash)
      out.push("Points: ING points buy discount coupons only, not cash. Counted as 0.");
    else if (o.pointsPerEuro !== null && o.pointsEarned !== null) {
      if (o.pointsValueCents !== null && o.centsPerPoint !== null)
        out.push(
          `Points: ${cents(a.spend.annualCents, f)} times ${f.plain(o.pointsPerEuro)} point per euro = ${f.count(o.pointsEarned)} points, times ${f.plain(o.centsPerPoint)} cent per point = ${f.eurExact(o.pointsValueCents)}.`,
        );
      else if (o.pointsEarned > 0)
        out.push(
          `Points: ${f.count(o.pointsEarned)} points a year, with no known value per point. Not in the net value.`,
        );
      else out.push("Points: this card earns no points.");
    }
    out.push(
      `Net value = points${o.cashbackCents === null ? "" : " + cashback"} - annual fee - markup = ${f.eurExact(o.netCents ?? 0)}.`,
    );
    return out;
  },
  sourceLine: (s, f) => {
    const what = {
      fee: "Annual fee",
      fx: "Foreign currency markup",
      points: "Points per euro",
      cashback: "Cashback",
      pointValue: "Value per point",
    }[s.field];
    return `${what}: ${s.asOf === null ? "date unknown" : `checked on ${f.date(s.asOf)}`}`;
  },
  sourceLink: "source",
  caveats: [
    "All spending counts as on the card in this calculation. Not checked: whether you would be accepted as a customer, which bank or package the card requires, and whether its terms apply to you.",
    "Business cards are not offered; a business card you hold is compared. A card with no known cashback figure is not in the comparison; for an ordinary Dutch card we use 0% (assumed).",
  ],
  notComparableTitle: (n) => `Cannot be compared (${n})`,
  notComparableLine: (o) => `${o.name}: ${o.reasons.map((r) => en.reasons[r]).join("; ")}`,
  reasons: {
    "fee-unknown": "annual fee unknown",
    "fx-unknown": "foreign currency markup unknown",
    "points-unknown": "points per euro unknown",
    "fee-condition-unknown":
      "the annual fee depends on something whose price is not in the catalogue",
    "other-package-held":
      "you have another ING package; what this card costs on it is not in the catalogue",
    "cashback-unknown": "cashback unknown",
    "not-in-catalogue": "card unknown to LaVega",
  },
  interestTitle: (i) => `Interest on ${i.name ?? en.otherCardName}`,
  interestLines: (i, f) => {
    const out: string[] = [];
    out.push(
      i.ratePct === null || i.yearlyInterestCents === null
        ? `You leave ${cents(i.balanceCents, f)} outstanding. Every 1% of interest costs ${cents(i.perPointCents, f)} a year on that. The rate is not filled in, so nothing has been estimated.`
        : `You leave ${cents(i.balanceCents, f)} outstanding at ${pct(i.ratePct, f)}. That costs ${cents(i.yearlyInterestCents, f)} in interest a year, as long as the balance stays the same.`,
    );
    const rate = i.ratePct === null ? "" : pct(i.ratePct, f);
    switch (i.recommendation) {
      case "enter-rate":
        out.push(
          "Fill in your card's interest rate (in the card details below) for a recommendation.",
        );
        break;
      case "keep-balance":
        out.push(
          `Your credit card rate (${rate}) is not higher than the best savings rate${i.savingsRate === null ? "" : ` (${pct(i.savingsRate.ratePct, f)} at ${i.savingsRate.bank})`}. Paying off from savings then gains nothing.`,
        );
        break;
      case "payoff-all":
      case "payoff-partial": {
        const saved = i.interestSavedCents ?? 0;
        const tail =
          i.forgoneSavingsCents === null || i.savingsRate === null || i.netSavingCents === null
            ? `That saves ${cents(saved, f)} in interest a year. The savings interest you would give up cannot be determined.`
            : `That saves ${cents(saved, f)} in interest a year. You give up ${cents(i.forgoneSavingsCents, f)} in savings interest (${pct(i.savingsRate.ratePct, f)} at ${i.savingsRate.bank}). Net ${cents(i.netSavingCents, f)} a year.`;
        const share =
          i.availableCents !== null && i.surplusCents !== null && i.availableCents < i.surplusCents
            ? `, of which ${cents(i.availableCents, f)} is left for this card after cards with a higher rate`
            : "";
        out.push(
          i.recommendation === "payoff-all"
            ? `Recommendation: pay off the whole balance from savings. You have ${cents(i.surplusCents ?? 0, f)} above your buffer${share}. ${tail}`
            : `Recommendation: pay off ${cents(i.payoffCents, f)} from the savings above your buffer (${cents(i.surplusCents ?? 0, f)}${share}). ${tail} ${cents(i.remainingCents, f)} stays outstanding on this card: choose cheaper credit for that. Anything under ${rate} costs less; each percentage point lower saves ${cents(Math.round(i.remainingCents / 100), f)} a year.`,
        );
        break;
      }
      case "move-credit":
        out.push(
          `${i.surplusCents !== null && i.surplusCents > 0 ? "The savings above your buffer already go to cards with a higher rate, so" : "You have no savings above your buffer, so"} paying off from savings is not advisable here. Recommendation: replace this credit with cheaper credit. Anything under ${rate} costs less; each percentage point lower saves ${cents(i.perPointCents, f)} a year. We name no product: there is no source for current credit rates.`,
        );
        break;
      case "unknown-buffer":
        out.push(
          `Whether you can use savings cannot be determined: your buffer or fixed costs are missing. Fill them in for a pay-off recommendation. Want to finance the balance more cheaply? Anything under ${rate} costs less; each percentage point lower saves ${cents(i.perPointCents, f)} a year. We name no product: there is no source for current credit rates.`,
        );
        break;
    }
    return out;
  },
  interestCalc: (i, f) => {
    const out: string[] = [];
    if (i.ratePct !== null && i.yearlyInterestCents !== null)
      out.push(
        `Interest a year = balance ${f.eurExact(i.balanceCents)} times ${pct(i.ratePct, f)} = ${f.eurExact(i.yearlyInterestCents)}. The balance stays the same in this sum and nothing is compounded.`,
      );
    out.push(`Every 1% = ${f.eurExact(i.perPointCents)} a year on this balance.`);
    if (i.surplusCents !== null)
      out.push(
        `Savings above your buffer = savings - fixed costs times the wanted months of buffer = ${f.eurExact(i.surplusCents)}. That amount is divided once, highest rate first; ${f.eurExact(i.availableCents ?? 0)} was available for this card.`,
      );
    if (i.interestSavedCents !== null && i.payoffCents > 0)
      out.push(
        `To pay off ${f.eurExact(i.payoffCents)} times ${pct(i.ratePct ?? 0, f)} = ${f.eurExact(i.interestSavedCents)} less interest.`,
      );
    if (i.savingsRate !== null && i.forgoneSavingsCents !== null && i.payoffCents > 0)
      out.push(
        `Savings interest given up = ${f.eurExact(i.payoffCents)} times ${pct(i.savingsRate.ratePct, f)} (best freely withdrawable rate we know: ${i.savingsRate.bank}, ${i.savingsRate.product}${i.savingsRate.asOf === null ? "" : `, dated ${f.date(i.savingsRate.asOf)}`}) = ${f.eurExact(i.forgoneSavingsCents)}.`,
      );
    return out;
  },
  pointsTitle: "Your points",
  pointsLines: (p, f) => {
    const out = [`${p.program}: ${f.count(p.points)} points.`];
    if (p.valueCents === null || p.valuation === null)
      out.push(
        "Value: cannot be determined. There is no published value per point. Add a redemption example of your own below.",
      );
    else if (p.valuation.basis === "own-examples")
      out.push(
        `Value: ${f.eurRange(p.valueCents.lowCents, p.valueCents.highCents)} (middle ${f.eur(p.valueCents.medianCents)}), by your ${p.valuation.examples} own redemption examples.`,
      );
    else out.push(`Indicative value: ${f.eur(p.valueCents.medianCents)} when paying with points.`);
    out.push(
      p.expiresOn === null
        ? "Expiry: not known. The catalogue holds no expiry term; enter your own date."
        : p.expiresSoon
          ? `Note: these points expire on ${f.date(p.expiresOn)}.`
          : `Expires on ${f.date(p.expiresOn)}.`,
    );
    if (p.stale) out.push("The balance has not been updated for a while.");
    return out;
  },
  pointsCalc: (p, f) => {
    if (p.valuation === null || p.valueCents === null)
      return ["Without a known value per point, no value is calculated."];
    const v = p.valuation;
    const rate = `${f.plain(v.medianCentsPerPoint)} cent per point`;
    return v.basis === "own-examples"
      ? [
          `Value = points times the lowest, middle and highest value per point from your ${v.examples} own examples: ${f.count(p.points)} times ${f.plain(v.lowCentsPerPoint)} to ${f.plain(v.highCentsPerPoint)} cent.`,
        ]
      : [
          `Value = ${f.count(p.points)} points times ${rate}${v.asOf === null ? "" : ` (checked on ${f.date(v.asOf)})`}.`,
          ...(v.conditions === null ? [] : [`Condition: ${v.conditions}.`]),
        ];
  },
  pointsLinkNote: "Source",
  editTitle: "Balances and points of your credit cards",
  editNote:
    "A balance and a points balance make the recommendation better. Leave a card empty to skip it.",
  editSave: "Save",
  editSaved: "Saved.",
  editFailed: "Saving did not work. Please try again.",
  noCardsToEdit: "Say which credit cards you have in the intake first.",
};

/** English name of a membership row: the catalogue names it in Dutch ("ANWB-lidmaatschap"). */
const membershipEn = (name: string): string => {
  const en = name.replace(/-?lidmaatschap$/i, " membership").trim();
  return `${/^[aeiou]/i.test(en) ? "an" : "a"} ${en}`;
};

/** With a scan the headline and its gain hold at the issuer's reference value only: the
 *  statement below says what changes above it. Hands every verdict a scan can accompany that
 *  value, formatted; each locale writes its own framing. */
const framed = (c: CardAdviceCopy): CardAdviceCopy => ({
  ...c,
  verdict: (a, f) => {
    const v = a.verdict.kind;
    if (a.pointsScan === undefined || (v !== "switch" && v !== "keep")) return c.verdict(a, f);
    return c.verdict(a, f, f.plain(a.pointsScan[0]!.fromCentsPerPoint));
  },
});

export const cardAdviceCopy: Record<Locale, CardAdviceCopy> = {
  nl: framed(nl),
  en: framed(en),
};

/** The flag for an abroad role without an answer: a surcharge flag names its card when known. */
export const abroadFlagFor = (
  roles: CardAdviceCopy["verdictBlock"]["roles"],
  a: Extract<AbroadRole, { kind: "unknown" }>,
  f: PlanFmt,
): { label: string; detail: string } =>
  a.reason === "surcharge" && a.card !== undefined
    ? roles.abroadSurchargeCard(a.card, f)
    : roles.abroadFlags[a.reason];
