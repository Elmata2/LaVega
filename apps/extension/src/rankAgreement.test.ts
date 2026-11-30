/* Kassa en jaarverdict uit één motor. Issue #380.
 *
 * De extensie had een eigen rangschikking en een gegenereerde catalogus. Daar
 * konden de kassa en de app het oneens zijn over DEZELFDE kaart. Deze test pint
 * dat ze het nu eens zijn, of dat het verschil een periode is die op het scherm
 * staat.
 *
 * De fixture is een gewone gebruiker: één kaart in de portemonnee, twaalf
 * maanden besteedbaar bedrag, en twee kandidaten. `computeCardAdvice` geeft het
 * jaarverdict; `rankCheckout` geeft het kassa-advies. Allebei lezen ze dezelfde
 * catalogusrijen via checkoutCardsFromCatalogue. */

import { describe, expect, it } from "vitest";
import {
  checkoutCardsFromCatalogue,
  computeCardAdvice,
  emptyPlanPreferences,
  rankCheckout,
  type CardAdviceInput,
  type CatalogueEntryLike,
} from "@lavega/core";
import { netLine } from "./lines.js";

const AS_OF = "2026-10-24";
const ANNUAL_CENTS = 1_200_000;
const HELD = "held-1pct";
const BETTER = "better-2pct";
const EXPENSIVE = "expensive-3pct";

type Field = {
  value: number;
  route: "provider-page";
  sourceUrl: string;
  checkedAt: string;
  conditions: null;
  conditionsKnown: true;
};

const covered = (value: number, checkedAt = "2026-08-01"): Field => ({
  value,
  route: "provider-page",
  sourceUrl: "https://voorbeeld.nl/voorwaarden",
  checkedAt,
  conditions: null,
  conditionsKnown: true,
});

function entry(id: string, product: string, cashbackPct: number, feeCents = 0): CatalogueEntryLike {
  return {
    id,
    product,
    issuer: "ING Bank N.V.",
    kind: "creditcard",
    fields: {
      fxFeePct: covered(0),
      cashbackPct: covered(cashbackPct),
      pointsPerEuro: covered(0),
      accountFee: { ...covered(feeCents / 100), period: "jaar" },
    },
  };
}

const ENTRIES: CatalogueEntryLike[] = [
  entry(HELD, "Mijn kaart", 1),
  entry(BETTER, "Betere kaart", 2),
  entry(EXPENSIVE, "Dure kaart", 3, 10_000),
];

const CARDS = checkoutCardsFromCatalogue(ENTRIES);

function adviceFor(heldIds: readonly string[]): CardAdviceInput {
  return {
    spend: { windowCents: ANNUAL_CENTS, months: 12, foreignCents: 0, excludedForeignCount: 0 },
    catalogue: ENTRIES,
    heldIds,
    hasOtherCard: false,
    cardBalances: [],
    cardRepayment: null,
    rewards: [],
    preferences: emptyPlanPreferences(),
    rates: [],
    buffer: null,
    asOf: AS_OF,
  };
}

function checkout(amountCents: number, heldIds: readonly string[]) {
  return rankCheckout({
    cards: CARDS,
    heldIds,
    currency: "EUR",
    amountCents,
    asOf: AS_OF,
  });
}

describe("kassa en jaarverdict noemen dezelfde kaart", () => {
  it("bij een heel jaar besteedbaar bedrag is het kassa-advies het jaarverdict", () => {
    const verdict = computeCardAdvice(adviceFor([HELD])).verdict;
    expect(verdict.kind).toBe("switch");
    if (verdict.kind !== "switch") throw new Error("fixture moet een switch zijn");

    const r = checkout(ANNUAL_CENTS, [HELD]);
    expect(r.openWorthIt.map((row) => row.card.id)).toEqual([EXPENSIVE, BETTER]);
    expect(r.openWorthIt[0]!.card.id).toBe(verdict.best.cardId);
    expect(r.openWorthIt[0]!.resultCents).toBe(verdict.best.netCents);
    expect(r.openWorthIt[0]!.resultCents).toBe(verdict.gainCents + 12_000);
  });

  it("een eigen kaart met een aangenomen nul staat ook in de app op nul", () => {
    const advice = computeCardAdvice(adviceFor([]));
    const held = advice.options.find((o) => o.cardId === HELD);
    expect(held?.cashbackTier).toBe("measured");
    expect(held?.cashbackPct).toBe(1);
  });

  it("een klein bedrag kan het kassa-advies laten afwijken, en dat zegt het scherm", () => {
    /* De dure kaart kost € 100 per jaar en geeft 3%. Over een heel jaar wint
     * hij. Op één aankoop van € 300 levert hij € 9 op en kost hij € 100: het
     * kassa-advies zegt dan "niet openen", terwijl het jaarverdict hem wél
     * aanraadt. Dat verschil is een PERIODE en geen tegenspraak — daarom staat
     * de periode in de zin. */
    const verdict = computeCardAdvice(adviceFor([HELD])).verdict;
    expect(verdict.kind).toBe("switch");

    const year = checkout(ANNUAL_CENTS, [HELD]);
    const expensiveYear = [...year.openWorthIt, ...year.openBackwards].find(
      (row) => row.card.id === EXPENSIVE,
    )!;
    expect(expensiveYear.basis).toBe("netto");
    expect(expensiveYear.resultCents).toBe(26_000);

    const small = checkout(30_000, [HELD]);
    const expensiveSmall = small.openBackwards.find((row) => row.card.id === EXPENSIVE)!;
    expect(expensiveSmall.resultCents).toBe(900 - 10_000);
    expect(netLine(expensiveSmall)).toContain("Over 1 jaar");
    expect(netLine(expensiveSmall)).toContain("achteruit");
    expect(netLine(expensiveSmall)).toContain("geen aanbeveling");
  });
});
