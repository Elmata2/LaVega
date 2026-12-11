import type { CardNet, CardTier, CardsCalcId, CardsFigures } from "@lavega/core";
import type { Locale } from "../../locale.js";
import {
  DASH,
  PLAN_NUMBERS,
  type CardsMissingKind,
  type CardsReasonKey,
  type FactSlot,
  type PlanFmt,
  type SectionCopy,
} from "./shared.js";

/** Section 6: Cards and points. Net value at the user's own spend. Default
 *  order is by name; no row is highlighted, ranked or labelled. */
export type CardsCopy = SectionCopy<CardsFigures, CardsReasonKey, CardsMissingKind, CardsCalcId> & {
  labels: {
    card: string;
    annualFee: string;
    cashback: string;
    fxFee: string;
    pointsPerEuro: string;
    pointsExpiry: string;
    transferRatio: string;
    insurance: string;
    netValue: string;
  };
  tier: Record<CardTier, string>;
  /** A criteria value the catalogue has no figure for. */
  unknownValue: string;
  /** The sentence behind the flag on an unknown fee or cashback cell. */
  gap: { annualFee: string; cashback: string };
  /** The line under a credit card in "Jouw kaarten": what its own spend earned. */
  earnings: {
    /** `euro` is null when the points have no euro value; `note` then says why. */
    pointsLine: (i: {
      points: string;
      euro: string | null;
      centsPerPoint: string | null;
      note: string | null;
      fee: string;
    }) => string;
    cashbackLine: (i: { euro: string; fee: string }) => string;
    unknownLine: (i: { fee: string }) => string;
    verdictEarnsMore: string;
    verdictCostsMore: string;
    valueUnknown: string;
    feeUnknown: string;
    tooFewMonths: string;
    cashbackGoal: string;
  };
  /** The block over the cards a person named in the intake, with catalogue facts. */
  stated: {
    title: string;
    otherDebitCard: string;
    unknownCard: string;
    /** The kind label on a card row. */
    credit: string;
    debit: string;
    /** The flag on a card that cannot be compared, and what it says. */
    cannotCompare: { label: string; detail: string };
    fee: string;
    fx: string;
    points: string;
    checkedOn: (date: string) => string;
    source: string;
    conditions: string;
    billed: (amount: string, period: "maand" | "jaar") => string;
    /** The fee cell of a card the bank prices inside its package. */
    feeIncluded: string;
    /** The flag on an unknown fee that the person can type. */
    feeUnknown: { label: string; detail: (name: string) => string };
    feeInputLabel: (name: string) => string;
    /** Marks a fee the person typed. */
    setByYou: string;
  };
  /** Under the stated credit cards when the bank data holds no credit card. */
  statedCardsNote: string;
  /** Appended to the lines of a card ranked on the stated spend. */
  statedEstimate: string;
  /** A stated card that is not in the catalogue. */
  otherCard: string;
  netLine: (net: CardNet, fmt: PlanFmt) => string;
  /** For someone who does not always pay the card off. */
  interest: {
    warning: string;
    /** Null when the rate or the spend is unknown: only the warning shows. */
    line: (name: string, yearlyCents: number | null, fmt: PlanFmt) => string | null;
  };
  /** Plain statement that a fee share under twelve months covers only those months. */
  feeShareNote: (months: number) => string;
  pointsLine: (name: string, net: CardNet, fmt: PlanFmt) => string | null;
  balanceLine: (points: number, expiresOn: string | null, stale: boolean, fmt: PlanFmt) => string;
  breakEvenLine: (name: string, annualSpendCents: number | null, fmt: PlanFmt) => string;
  /** One line for every card with no net value, instead of one line per card. */
  noNetLine: (names: readonly string[]) => string;
  /** No market value is assumed for a point. */
  noMarketValue: string;
  /** Filled only from a verified card-terms fact. */
  facts: { cardTerms: FactSlot };
};

/** The advice block shows the figure of a card it ranks; the per-card line is for the rest. */
export const notInAdvice = (n: CardNet): boolean => n.inAdvice !== true;

/** A net with both figures, over some spend: its per-card line states them. With no
 *  spend there is nothing to net, so no line states a fee against zero spend. */
export const hasNetFigures = (n: CardNet): boolean =>
  n.spendCents > 0 && n.netCents !== null && n.earnedCents !== null;

/** The cards the advice does not cover and that have no net value over their spend,
 *  by name. */
export const noNetNames = (nets: readonly CardNet[]): string[] =>
  nets.filter((n) => notInAdvice(n) && n.spendCents > 0 && !hasNetFigures(n)).map((n) => n.name);

/** The break-even lines that state an amount; a card without one is a gap the
 *  table already shows. */
export const breakEvenWithAmount = <T extends { annualSpendCents: number | null }>(
  rows: readonly T[],
): T[] => rows.filter((b) => b.annualSpendCents !== null);

/** The reason line never compares the cards: it names what the rows below
 *  show. Which card nets more is for the reader to see in the figures. */
const NET_PER_CARD_NL = "Nettowaarde per kaart bij dezelfde uitgaven:";
const NET_PER_CARD_EN = "Net value per card for the same spending:";

/** The foreign-currency fees already taken off the net value, when assumed. */
const nlFx = (net: CardNet, fmt: PlanFmt): string =>
  net.fxFeeCents == null || net.fxFeeCents <= 0
    ? ""
    : ` Daarin zit ${fmt.eur(net.fxFeeCents)} aan kosten voor betalen in vreemde valuta.`;
const enFx = (net: CardNet, fmt: PlanFmt): string =>
  net.fxFeeCents == null || net.fxFeeCents <= 0
    ? ""
    : ` That includes ${fmt.eur(net.fxFeeCents)} in foreign currency fees.`;

const nl: CardsCopy = {
  reasons: {
    "no-better-card": NET_PER_CARD_NL,
    "in-use-card-unknown":
      "Welke kaart je gebruikt is niet bekend, dus er is niets om mee te vergelijken.",
    "other-card-nets-more": NET_PER_CARD_NL,
    "no-card-data": "Er zijn geen kaartgegevens.",
    "no-cardable-spend": "Er zijn geen uitgaven gevonden die met een kaart kunnen.",
    "card-advice": "De kaartvergelijking rekent met je uitgaven op al je rekeningen.",
    "card-baseline-unknown":
      "Een of meer van je kaarten zijn niet te vergelijken. Details staan bij de kaartvergelijking.",
    "card-points-depend":
      "De uitkomst van de kaartvergelijking hangt af van wat je punten of miles waard zijn. Details staan bij de kaartvergelijking.",
  },
  labels: {
    card: "Kaart",
    annualFee: "Jaarkosten",
    cashback: "Cashback",
    fxFee: "Opslag bij andere valuta",
    pointsPerEuro: "Punten per euro",
    pointsExpiry: "Punten verlopen",
    transferRatio: "Overdrachtsverhouding",
    insurance: "Verzekering",
    netValue: "Nettowaarde",
  },
  tier: {
    measured: "uit een bron met datum",
    assumed: "aangenomen: een gewone kaart zonder cashback",
    unknown: "onbekend",
  },
  unknownValue: "onbekend",
  gap: {
    annualFee:
      "De jaarkosten van deze kaart zijn niet vast bekend (geen catalogusprijs, of een voorwaarde), dus er is niets geschat.",
    cashback: "De cashback van deze kaart is niet bekend, dus er is niets geschat.",
  },
  earnings: {
    pointsLine: ({ points, euro, centsPerPoint, note, fee }) =>
      `Verdiend op deze kaart: ~${points} punten per jaar (${
        euro !== null ? `≈ ${euro} tegen ${centsPerPoint} cent per punt` : note
      }) · kosten ${fee}`,
    cashbackLine: ({ euro, fee }) =>
      `Verdiend op deze kaart: ≈ ${euro} cashback per jaar · kosten ${fee}`,
    unknownLine: ({ fee }) => `Verdiend op deze kaart: waarde onbekend · kosten ${fee}`,
    verdictEarnsMore: "Levert meer op dan hij kost",
    verdictCostsMore: "Kost meer dan hij oplevert",
    valueUnknown: "waarde onbekend",
    feeUnknown: "onbekend",
    tooFewMonths: "Nog te weinig maanden op deze kaart",
    cashbackGoal: "je kiest voor cashback",
  },
  stated: {
    title: "Jouw kaarten",
    otherDebitCard: "Een andere pas",
    unknownCard: "Onbekende kaart",
    credit: "Creditcard",
    debit: "Betaalpas",
    cannotCompare: {
      label: "niet te vergelijken",
      detail:
        "Deze kaart staat niet in de catalogus, dus er zijn geen kosten en voorwaarden bekend en er is niets geschat.",
    },
    fee: "Jaarlijkse kosten",
    fx: "Opslag buitenlandse valuta",
    points: "Punten per euro",
    checkedOn: (date) => `gecontroleerd op ${date}`,
    source: "bron",
    conditions: "voorwaarden",
    billed: (amount, period) => `${amount} per ${period}`,
    feeIncluded: "inbegrepen in je betaalpakket",
    feeUnknown: {
      label: "Kosten onbekend",
      detail: (name) => `De jaarkosten van ${name} zijn niet bekend. Klik om ze zelf in te vullen.`,
    },
    feeInputLabel: (name) => `Jaarkosten van ${name} in euro`,
    setByYou: "door jou ingevuld",
  },
  statedCardsNote:
    "Deze kaarten staan niet in je bankgegevens. Zonder uitgaven op de kaart is er geen nettowaarde te berekenen. Er is niets geschat.",
  statedEstimate: "geschat op basis van je antwoorden",
  otherCard: "Een andere kaart",
  interest: {
    warning:
      "Je betaalt je kaart niet altijd helemaal af. Dan kost rente meer dan cashback oplevert.",
    line: (name, yearlyCents, fmt) =>
      yearlyCents === null
        ? null
        : `${name}: rente per jaar bij één maand uitgaven: ${fmt.eur(yearlyCents)}`,
  },
  netLine: (net, fmt) => {
    if (net.netCents === null || net.earnedCents === null)
      return `${net.name}: de cashback is onbekend, dus er is geen nettowaarde berekend.`;
    const fee =
      net.feeShareCents === null
        ? "de kosten zijn onbekend"
        : `na ${fmt.eurExact(net.feeShareCents)} kosten`;
    const tier = net.cashbackTier === "assumed" ? " (cashback aangenomen)" : "";
    return `Bij jouw eigen uitgaven van ${fmt.eur(net.spendCents)} levert ${net.name} ${fmt.eur(net.earnedCents)} op${tier}; ${fee} is de nettowaarde ${fmt.eur(net.netCents)}.${nlFx(net, fmt)}`;
  },
  feeShareNote: (months) =>
    months >= PLAN_NUMBERS.cardHorizonMonths
      ? "De kosten zijn die van een heel jaar."
      : `Voor de kaartrekeningen in je bankgegevens telt het aandeel in de jaarkosten alleen de ${months} maanden waarover gegevens zijn. De kaartvergelijking rekent op jaarbasis; zie daar hoe.`,
  pointsLine: (name, net, fmt) =>
    net.pointsEarned === null
      ? null
      : net.pointsValueRange !== null && net.pointsValueRange.highCents === 0
        ? `Bij jouw eigen uitgaven levert ${name} ${fmt.count(net.pointsEarned)} punten op. Je koos cashback boven punten, dus de punten tellen voor ${fmt.eur(0)}.`
        : net.pointsValueRange === null
          ? `Bij jouw eigen uitgaven levert ${name} ${fmt.count(net.pointsEarned)} punten op. Zonder eigen inwisselvoorbeelden is er geen waarde in euro berekend.`
          : `Bij jouw eigen uitgaven levert ${name} ${fmt.count(net.pointsEarned)} punten op, met een waarde van ${fmt.eurRange(net.pointsValueRange.lowCents, net.pointsValueRange.highCents)} volgens je eigen inwisselvoorbeelden.`,
  balanceLine: (points, expiresOn, stale, fmt) =>
    `${fmt.count(points)} punten${expiresOn === null ? "" : `; deze verlopen op ${fmt.date(expiresOn)}`}${stale ? "; het saldo is al een tijd niet bijgewerkt" : ""}.`,
  breakEvenLine: (name, annualSpendCents, fmt) =>
    annualSpendCents === null
      ? `${name}: het bedrag waarbij de jaarkosten zijn terugverdiend is niet te berekenen.`
      : `${name}: de jaarkosten zijn terugverdiend bij ${fmt.eur(annualSpendCents)} uitgaven per jaar.`,
  noNetLine: (names) =>
    `Geen nettowaarde berekend, want de cashback of de jaarkosten is onbekend: ${names.join(", ")}.`,
  noMarketValue:
    "LaVega neemt geen marktwaarde per punt aan. Een waarde komt uit een gepubliceerde koers van de aanbieder, met bron en datum bij de punten per euro, of uit voorbeelden die jij invult.",
  facts: { cardTerms: (value, source) => `${value} (${source})` },
  headline: (f, fmt) =>
    f.heldFeeYearCents === null
      ? DASH
      : `${fmt.eurExact(f.heldFeeYearCents)} per jaar aan kaartkosten${f.heldFeeNotCounted > 0 ? ` · ${f.heldFeeNotCounted} niet meegeteld` : ""}`,
  explain: {
    simple: (f, fmt) => {
      const out: string[] = [];
      if (f.cardableSpendCents > 0)
        out.push(
          `Over ${f.months} maanden was ${fmt.eur(f.cardableSpendCents)} aan uitgaven met een kaart te betalen.`,
        );
      for (const n of f.nets.filter((x) => notInAdvice(x) && hasNetFigures(x)))
        out.push(nl.netLine(n, fmt));
      return out;
    },
    detailed: (f, fmt) => {
      const out: string[] = [];
      if (f.cardableSpendCents > 0) {
        out.push(
          `Over ${f.months} maanden was ${fmt.eur(f.cardableSpendCents)} aan uitgaven met een kaart te betalen.`,
        );
        out.push(nl.feeShareNote(f.months));
      }
      for (const n of f.nets.filter(notInAdvice)) {
        if (hasNetFigures(n)) out.push(nl.netLine(n, fmt));
        const p = nl.pointsLine(n.name, n, fmt);
        if (p !== null) out.push(p);
      }
      for (const b of breakEvenWithAmount(f.breakEven)) {
        const name = f.nets.find((n) => n.cardKey === b.cardKey)?.name ?? b.cardKey;
        out.push(nl.breakEvenLine(name, b.annualSpendCents, fmt));
      }
      for (const b of f.balances) out.push(nl.balanceLine(b.points, b.expiresOn, b.stale, fmt));
      if (f.balances.length > 0) out.push(nl.noMarketValue);
      if (f.notCardableSpendCents > 0)
        out.push(
          `${fmt.eur(f.notCardableSpendCents)} aan uitgaven die niet met een kaart te betalen zijn, zoals huur, hypotheek, belasting, verzekeringen, aflossingen en eigen overboekingen, is niet meegeteld.`,
        );
      if (f.excludedForeignCount > 0)
        out.push(`${f.excludedForeignCount} uitgaven in een andere valuta zijn niet meegeteld.`);
      return out;
    },
  },
  empty: {
    cards:
      "Er is geen kaart ingevuld, of de kaart die je gebruikt is niet aangegeven. Zonder kaart is er geen nettowaarde te berekenen. Er is niets geschat.",
    "cardable-spend":
      "Er zijn geen uitgaven gevonden die met een kaart te betalen zijn. Zonder die uitgaven is geen opbrengst te berekenen. Er is niets geschat.",
  },
  howCalculated: {
    "cardable-spend": `Het totaal van je uitgaven van de laatste volle maanden (hooguit ${PLAN_NUMBERS.cardHorizonMonths}) die met een kaart te betalen zijn, in euro, zonder huur, hypotheek, belasting, verzekeringen, aflossingen en eigen overboekingen en zonder regels in een andere valuta. Dit cijfer is niet doorgetrokken naar een heel jaar; de kaartvergelijking doet dat wel en laat zien hoe.`,
    "card-earned":
      "De opbrengst is het cashbackpercentage van de kaart over die uitgaven, alsof alles op die kaart ging.",
    "card-fee":
      "Het aandeel in de jaarkosten is de jaarkosten maal het aantal maanden met gegevens, gedeeld door twaalf.",
    "card-net":
      "De nettowaarde is de opbrengst min het aandeel in de jaarkosten. Is een deel onbekend, dan is er geen nettowaarde.",
    "break-even":
      "Het bedrag aan uitgaven per jaar waarbij de opbrengst gelijk is aan de jaarkosten.",
    "points-value":
      "Het aantal punten maal de laagste, middelste en hoogste waarde per punt uit de inwisselvoorbeelden die jij hebt ingevuld.",
  },
  education: [
    {
      conceptId: "net-value",
      title: "Wat is de nettowaarde van een kaart?",
      body: "De nettowaarde is wat een kaart oplevert bij je eigen uitgaven, min wat ze kost. Het is een rekensom op jouw cijfers, geen oordeel over de kaart.",
    },
    {
      conceptId: "points-value",
      title: "Wat is een punt waard?",
      body: "Een punt heeft geen vaste prijs. De waarde hangt af van waarvoor je de punten inwisselt, en dat verschilt per inwisseling.",
    },
  ],
};

const en: CardsCopy = {
  reasons: {
    "no-better-card": NET_PER_CARD_EN,
    "in-use-card-unknown": "Which card you use is not known, so there is nothing to compare with.",
    "other-card-nets-more": NET_PER_CARD_EN,
    "no-card-data": "There is no card data.",
    "no-cardable-spend": "No spending was found that fits on a card.",
    "card-advice": "The card comparison uses your spending on all your accounts.",
    "card-baseline-unknown":
      "One or more of your cards cannot be compared. Details are in the card comparison.",
    "card-points-depend":
      "The result of the card comparison depends on what your points or miles are worth. Details are in the card comparison.",
  },
  labels: {
    card: "Card",
    annualFee: "Annual fee",
    cashback: "Cashback",
    fxFee: "Foreign currency markup",
    pointsPerEuro: "Points per euro",
    pointsExpiry: "Points expire",
    transferRatio: "Transfer ratio",
    insurance: "Insurance",
    netValue: "Net value",
  },
  tier: {
    measured: "from a dated source",
    assumed: "assumed: an ordinary card with no cashback",
    unknown: "unknown",
  },
  unknownValue: "unknown",
  gap: {
    annualFee:
      "This card's yearly fee is not known for sure (no catalogue price, or a condition), so nothing has been estimated.",
    cashback: "This card's cashback is not known, so nothing has been estimated.",
  },
  earnings: {
    pointsLine: ({ points, euro, centsPerPoint, note, fee }) =>
      `Earned on this card: ~${points} points per year (${
        euro !== null ? `≈ ${euro} at ${centsPerPoint} cent per point` : note
      }) · cost ${fee}`,
    cashbackLine: ({ euro, fee }) =>
      `Earned on this card: ≈ ${euro} cashback per year · cost ${fee}`,
    unknownLine: ({ fee }) => `Earned on this card: value unknown · cost ${fee}`,
    verdictEarnsMore: "Earns more than it costs",
    verdictCostsMore: "Costs more than it earns",
    valueUnknown: "value unknown",
    feeUnknown: "unknown",
    tooFewMonths: "Too few months on this card yet",
    cashbackGoal: "you chose cashback",
  },
  stated: {
    title: "Your cards",
    otherDebitCard: "Another debit card",
    unknownCard: "Unknown card",
    credit: "Credit card",
    debit: "Debit card",
    cannotCompare: {
      label: "cannot be compared",
      detail:
        "This card is not in the catalogue, so no costs or conditions are known and nothing has been estimated.",
    },
    fee: "Yearly cost",
    fx: "Foreign currency surcharge",
    points: "Points per euro",
    checkedOn: (date) => `checked on ${date}`,
    source: "source",
    conditions: "conditions (in Dutch)",
    billed: (amount, period) => `${amount} per ${period === "maand" ? "month" : "year"}`,
    feeIncluded: "included in your bank package",
    feeUnknown: {
      label: "Fee unknown",
      detail: (name) => `The annual fee of ${name} is not known. Click to enter it yourself.`,
    },
    feeInputLabel: (name) => `Yearly fee of ${name} in euros`,
    setByYou: "entered by you",
  },
  statedCardsNote:
    "These cards are not in your bank data. Without spending on the card, no net value can be calculated. Nothing has been estimated.",
  statedEstimate: "estimated from your answers",
  otherCard: "Another card",
  interest: {
    warning:
      "You do not always pay your card off in full. Then interest costs more than cashback earns.",
    line: (name, yearlyCents, fmt) =>
      yearlyCents === null
        ? null
        : `${name}: interest per year on one month of spending: ${fmt.eur(yearlyCents)}`,
  },
  netLine: (net, fmt) => {
    if (net.netCents === null || net.earnedCents === null)
      return `${net.name}: the cashback is unknown, so no net value has been calculated.`;
    const fee =
      net.feeShareCents === null
        ? "the fee is unknown"
        : `after ${fmt.eurExact(net.feeShareCents)} in fees`;
    const tier = net.cashbackTier === "assumed" ? " (cashback assumed)" : "";
    return `At your own spend of ${fmt.eur(net.spendCents)}, ${net.name} earns ${fmt.eur(net.earnedCents)}${tier}; ${fee}, the net value is ${fmt.eur(net.netCents)}.${enFx(net, fmt)}`;
  },
  feeShareNote: (months) =>
    months >= PLAN_NUMBERS.cardHorizonMonths
      ? "The fee is that of a full year."
      : `For the card accounts in your bank data, the share of the annual fee covers only the ${months} months of data. The card comparison works per year; see there how.`,
  pointsLine: (name, net, fmt) =>
    net.pointsEarned === null
      ? null
      : net.pointsValueRange !== null && net.pointsValueRange.highCents === 0
        ? `At your own spend, ${name} earns ${fmt.count(net.pointsEarned)} points. You chose cashback over points, so the points count for ${fmt.eur(0)}.`
        : net.pointsValueRange === null
          ? `At your own spend, ${name} earns ${fmt.count(net.pointsEarned)} points. Without redemption examples of your own, no euro value has been calculated.`
          : `At your own spend, ${name} earns ${fmt.count(net.pointsEarned)} points, worth ${fmt.eurRange(net.pointsValueRange.lowCents, net.pointsValueRange.highCents)} by your own redemption examples.`,
  balanceLine: (points, expiresOn, stale, fmt) =>
    `${fmt.count(points)} points${expiresOn === null ? "" : `; these expire on ${fmt.date(expiresOn)}`}${stale ? "; the balance has not been updated for a while" : ""}.`,
  breakEvenLine: (name, annualSpendCents, fmt) =>
    annualSpendCents === null
      ? `${name}: the break-even amount cannot be calculated.`
      : `${name}: the annual fee is earned back at ${fmt.eur(annualSpendCents)} of spending a year.`,
  noNetLine: (names) =>
    `No net value calculated, because the cashback or the yearly fee is unknown: ${names.join(", ")}.`,
  noMarketValue:
    "LaVega assumes no market value per point. A value comes from a rate the provider publishes, with its source and date next to the points per euro, or from examples you enter.",
  facts: { cardTerms: (value, source) => `${value} (${source})` },
  headline: (f, fmt) =>
    f.heldFeeYearCents === null
      ? DASH
      : `${fmt.eurExact(f.heldFeeYearCents)} a year in card fees${f.heldFeeNotCounted > 0 ? ` · ${f.heldFeeNotCounted} not counted` : ""}`,
  explain: {
    simple: (f, fmt) => {
      const out: string[] = [];
      if (f.cardableSpendCents > 0)
        out.push(
          `Over ${f.months} months, ${fmt.eur(f.cardableSpendCents)} of spending fit on a card.`,
        );
      for (const n of f.nets.filter((x) => notInAdvice(x) && hasNetFigures(x)))
        out.push(en.netLine(n, fmt));
      return out;
    },
    detailed: (f, fmt) => {
      const out: string[] = [];
      if (f.cardableSpendCents > 0) {
        out.push(
          `Over ${f.months} months, ${fmt.eur(f.cardableSpendCents)} of spending fit on a card.`,
        );
        out.push(en.feeShareNote(f.months));
      }
      for (const n of f.nets.filter(notInAdvice)) {
        if (hasNetFigures(n)) out.push(en.netLine(n, fmt));
        const p = en.pointsLine(n.name, n, fmt);
        if (p !== null) out.push(p);
      }
      for (const b of breakEvenWithAmount(f.breakEven)) {
        const name = f.nets.find((n) => n.cardKey === b.cardKey)?.name ?? b.cardKey;
        out.push(en.breakEvenLine(name, b.annualSpendCents, fmt));
      }
      for (const b of f.balances) out.push(en.balanceLine(b.points, b.expiresOn, b.stale, fmt));
      if (f.balances.length > 0) out.push(en.noMarketValue);
      if (f.notCardableSpendCents > 0)
        out.push(
          `${fmt.eur(f.notCardableSpendCents)} of spending that cannot be paid by card, such as rent, mortgage, tax, insurance, loan repayments and transfers between your own accounts, is not counted.`,
        );
      if (f.excludedForeignCount > 0)
        out.push(`${f.excludedForeignCount} payments in another currency are not counted.`);
      return out;
    },
  },
  empty: {
    cards:
      "No card has been entered, or the card you use has not been marked. Without a card, no net value can be calculated. Nothing has been estimated.",
    "cardable-spend":
      "No spending was found that fits on a card. Without it, no earnings can be calculated. Nothing has been estimated.",
  },
  howCalculated: {
    "cardable-spend": `The total of your spending over the latest full months (at most ${PLAN_NUMBERS.cardHorizonMonths}) that fit on a card, in euros, leaving out rent, mortgage, tax, insurance, loan repayments, transfers between your own accounts and lines in another currency. This figure is not extended to a full year; the card comparison does that and shows how.`,
    "card-earned":
      "Earnings are the card's cashback rate on that spending, as if all of it went on that card.",
    "card-fee":
      "The share of the annual fee is the annual fee times the months with data, divided by twelve.",
    "card-net":
      "Net value is the earnings minus the share of the annual fee. If a part is unknown, there is no net value.",
    "break-even": "The yearly spending at which the earnings equal the annual fee.",
    "points-value":
      "The number of points times the lowest, middle and highest value per point from the redemption examples you entered.",
  },
  education: [
    {
      conceptId: "net-value",
      title: "What is the net value of a card?",
      body: "Net value is what a card earns at your own spending, minus what it costs. It is a calculation on your numbers, not a judgement about the card.",
    },
    {
      conceptId: "points-value",
      title: "What is a point worth?",
      body: "A point has no fixed price. Its value depends on what the points are redeemed for, and that differs per redemption.",
    },
  ],
};

export const cardsCopy: Record<Locale, CardsCopy> = { nl, en };
