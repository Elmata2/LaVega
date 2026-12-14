/** Which of the cards the user already holds costs least on foreign-currency spend, set
 *  against the card the plan treats as the main one. Only own cards, debit cards
 *  included: a new card for foreign spend is what the comparison and the travel block say.
 *  Pure: `computeCards` gathers the rows from the same facts the criteria table shows. */

export type ForeignCard = {
  cardKey: string;
  name: string;
  /** Surcharge in percentage points, as in the catalogue; null when unknown (not ranked). */
  pct: number | null;
  /** The surcharge has a limit, a cap or a plan behind it: not unconditional. */
  conditional: boolean;
  /** A learned fact (what the user or the terms agent stored, which Valuta and the travel
   *  block read) gives this card another surcharge than the catalogue. The line is not shown
   *  when that could change the answer (see `heldForeignState`). An unknown catalogue figure contradicts nothing:
   *  such a card is only counted, and the line stays unless its fact (`factPct`) is below
   *  the cheapest known rate, which would make "cheapest" wrong. */
  disputed: boolean;
  /** The learned fact's surcharge on a disputed card; absent when not read. */
  factPct?: number;
  /** Foreign-currency spend seen on this card's own account over the measured window;
   *  null when it could not be read on the same months as the window. */
  foreignCents: number | null;
};

export type HeldForeign = {
  cheapest: { name: string; pct: number; conditional: boolean };
  main: { name: string; pct: number; conditional: boolean };
  /** Held cards whose surcharge is unknown: not ranked, only counted. */
  unknownCount: number;
  /** Held cards with no catalogue figure but a learned fact (the user's own answer): not
   *  ranked either, counted apart so the screen does not call a stated figure unknown. */
  statedCount: number;
  /** What the foreign spend measured on the dearer cards would have saved a year on the
   *  cheapest card. Null: not measured, or not honest to price (see below). */
  saving: { annualCents: number } | null;
  /** The main card is already the cheapest: the line is about measured foreign spend that
   *  sits on a dearer held card. Always has a saving. */
  spendOnDearer: boolean;
  /** No main card could be named from every held card's history (one was linked too
   *  recently), so the main card was named among the held cards with enough measured
   *  months. Then there is never a saving: the figure would not cover every card. */
  mainAmongMeasured: boolean;
};

/** Why `heldForeignAdvice` has nothing to say, or what it says. The roles read this: a main
 *  card that is already the cheapest is an answer, an unknown or disputed surcharge is not. */
export type ForeignState =
  | { kind: "advice"; value: HeldForeign }
  | {
      kind: "main-cheapest";
      main: { name: string; pct: number; conditional: boolean };
      unknownCount: number;
      statedCount: number;
    }
  /** No main card is named: the cheapest known held card, never priced (the saving compares
   *  against the cards that carried the spend, which no main card vouches for). */
  | {
      kind: "cheapest-only";
      cheapest: { name: string; pct: number; conditional: boolean };
      unknownCount: number;
      statedCount: number;
    }
  /** `no-main`: no main card is named and no held card has a known surcharge; `main-rate`:
   *  the main card's own surcharge is unknown. */
  | { kind: "unknown"; reason: "disputed" | "main-rate" | "no-main" };

type HeldForeignInput = {
  cards: readonly ForeignCard[];
  mainKey: string | null;
  /** The measured window length; null when foreign spend is not a measure (stated, short
   *  history, or foreign lines left out of the figure). */
  measured: { months: number } | null;
  /** `mainKey` was named among the cards with enough history, a newer held card was left
   *  out of that choice. Then `measured` is ignored: no saving. Default: named from every
   *  held card. */
  amongMeasured?: boolean;
};

export function heldForeignAdvice(i: HeldForeignInput): HeldForeign | null {
  const s = heldForeignState(i);
  return s.kind === "advice" ? s.value : null;
}

export function heldForeignState(i: HeldForeignInput): ForeignState {
  const known = i.cards.filter((c): c is ForeignCard & { pct: number } => c.pct !== null);
  const lowestKnown = Math.min(...known.map((c) => c.pct));
  // A card whose learned fact disagrees with the catalogue stays silent only where it could
  // change the answer: it is the main card (its rate is shown), it has no fact value, or
  // either of its rates is at or below the cheapest undisputed rate. A dearer card in
  // dispute cannot make the named card wrong. An unknown-rate card is compared strictly:
  // at an equal fact it is counted as stated instead.
  const lowestUndisputed = Math.min(...known.filter((c) => !c.disputed).map((c) => c.pct));
  if (
    i.cards.some(
      (c) =>
        c.disputed &&
        (c.factPct === undefined ||
          (c.pct === null
            ? c.factPct < lowestKnown
            : c.cardKey === i.mainKey ||
              c.pct <= lowestUndisputed ||
              c.factPct <= lowestUndisputed)),
    )
  )
    return { kind: "unknown", reason: "disputed" };
  const main = known.find((c) => c.cardKey === i.mainKey);
  if (main === undefined && i.cards.some((c) => c.cardKey === i.mainKey))
    return { kind: "unknown", reason: "main-rate" };
  if (known.length === 0) return { kind: "unknown", reason: "no-main" };
  // At the lowest rate a card without a condition is named first.
  const cheapest = [...known].sort(
    (a, b) =>
      a.pct - b.pct ||
      Number(a.conditional) - Number(b.conditional) ||
      a.name.localeCompare(b.name),
  )[0]!;
  const pick = (c: ForeignCard & { pct: number }) => ({
    name: c.name,
    pct: c.pct,
    conditional: c.conditional,
  });
  const unknownCount = i.cards.filter((c) => c.pct === null && c.factPct === undefined).length;
  const statedCount = i.cards.filter((c) => c.pct === null && c.factPct !== undefined).length;
  if (main === undefined)
    return { kind: "cheapest-only", cheapest: pick(cheapest), unknownCount, statedCount };
  const mainIsCheapest = main.pct <= cheapest.pct;

  // Priced only when every card that carried foreign spend has a known, unconditional
  // surcharge, and so do the two named cards: a condition may make the real gap smaller.
  let saving: HeldForeign["saving"] = null;
  const spenders = i.cards.filter((c) => c.foreignCents !== 0);
  if (
    i.amongMeasured !== true &&
    i.measured !== null &&
    i.measured.months > 0 &&
    !cheapest.conditional &&
    !main.conditional &&
    spenders.every(
      (c) => c.pct !== null && !c.conditional && !c.disputed && c.foreignCents !== null,
    )
  ) {
    const cents = spenders.reduce(
      (n, c) => n + (c.foreignCents! * (c.pct! - cheapest.pct)) / 100,
      0,
    );
    const annual = Math.round((cents * 12) / i.measured.months);
    if (annual > 0) saving = { annualCents: annual };
  }
  // The main card is already the cheapest: only measured spend on a dearer card is worth a line.
  if (mainIsCheapest && saving === null)
    return { kind: "main-cheapest", main: pick(main), unknownCount, statedCount };
  return {
    kind: "advice",
    value: {
      cheapest: pick(cheapest),
      main: pick(main),
      unknownCount,
      statedCount,
      saving,
      spendOnDearer: mainIsCheapest,
      mainAmongMeasured: i.amongMeasured === true,
    },
  };
}
