import { computeCardAdvice, emptyPlanPreferences, type CardAdvice } from "@lavega/core";

/** `foreignCents` > 0 makes the foreign-currency cost unknown (the net then reads "at most").
 *  A plan card advice that leaves the cashback offer its turn: spend MEASURED over 12 full
 *  months (so the offer has a base) and an unidentified card (verdict `unknown-baseline`,
 *  the plan's own "no card answer yet"). After a switch, keep or no-card-worth-it the tip
 *  repeats the plan and shows no offer, so the offer tests need this verdict. */
export function offerTurnAdvice(annualCents: number, foreignCents = 0): CardAdvice {
  return computeCardAdvice({
    spend: { windowCents: annualCents, months: 12, foreignCents, excludedForeignCount: 0 },
    catalogue: [],
    heldIds: [],
    unidentifiedCards: [{ accountKey: "unidentified-card", label: "Onbekende kaart" }],
    hasOtherCard: false,
    cardBalances: [],
    cardRepayment: null,
    rewards: [],
    preferences: emptyPlanPreferences(),
    rates: [],
    buffer: { liquidSavingsCents: 1_000_000, fixedCostsMonthlyCents: 200_000, targetMonths: 3 },
    asOf: "2026-01-15",
  });
}
