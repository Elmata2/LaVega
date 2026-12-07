import { expect, test } from "vitest";
import {
  CARD_ADVICE_MIN_GAIN_CENTS,
  computeCardAdvice,
  emptyPlanPreferences,
  type CardAdvice,
  type CatalogueEntryLike,
} from "@lavega/core";
import catalogueFile from "../../../../docs/catalog/catalog.json";
import { cardAdviceCopy } from "./cardAdvice";
import { planFmt } from "./plan/shared";

const REAL = (catalogueFile as unknown as { entries: CatalogueEntryLike[] }).entries;
const advise = (held: string, euro: number, foreign: number): CardAdvice =>
  computeCardAdvice({
    spend: {
      windowCents: euro * 100,
      months: 12,
      foreignCents: Math.round(euro * 100 * foreign),
      excludedForeignCount: 0,
    },
    catalogue: REAL,
    heldIds: [held],
    hasOtherCard: false,
    cardBalances: [],
    cardRepayment: null,
    rewards: [],
    preferences: emptyPlanPreferences(),
    rates: [],
    buffer: null,
    asOf: "2026-12-07",
  });

// Held card, yearly spend, foreign share: the cases of the owner's rule.
const CASES: [string, number, number][] = [
  ["ics-visa-world-card", 12_000, 0.1],
  ["ics-visa-world-card", 30_000, 0],
  ["bunq-creditcard", 12_000, 0.1],
  ["ing-creditcard", 12_000, 0.1],
  ["ics-visa-world-card", 60_000, 0.1],
  ["ics-mastercard-black", 20_000, 0.1],
  ["american-express-gold-card", 12_000, 0],
  ["american-express-blue-card", 18_000, 0],
];

test.each(["nl", "en"] as const)(
  "%s: no keep sentence calls a gain of EUR 50 or more 'too little', and a reference-only gain says what it depends on",
  (locale) => {
    const c = cardAdviceCopy[locale];
    const f = planFmt(locale);
    let sawReferenceOnly = false;
    for (const [held, euro, foreign] of CASES) {
      const a = advise(held, euro, foreign);
      const v = a.verdict;
      const texts = [c.verdict(a, f), c.verdictBlock.fine, c.verdictBlock.fineOption(a, f) ?? ""];
      for (const t of texts) {
        if (v.kind === "keep" && v.gainCents >= CARD_ADVICE_MIN_GAIN_CENTS && !v.pointsNotValued)
          expect(t, `${held} ${euro}`).not.toMatch(/te weinig|too little/);
        // A decimal comma in Dutch, a decimal point in English.
        expect(t).not.toMatch(locale === "nl" ? /\d\.\d/ : /\d,\d{1,2}(?!\d)/);
      }
      if (v.kind === "keep" && v.referenceOnly === true) {
        sawReferenceOnly = true;
        const dependsOn =
          locale === "nl"
            ? "hangt af van wat een punt je waard is"
            : "depends on what a point is worth";
        expect(c.verdict(a, f)).toContain(dependsOn);
        expect(c.verdictBlock.fineOption(a, f)).toContain(dependsOn);
      }
    }
    expect(sawReferenceOnly).toBe(true);
  },
);

test("the switch sentence names the card and the gain, for a held card and for none", () => {
  const a = advise("ics-mastercard-black", 20_000, 0.1);
  expect(a.verdict.kind).toBe("switch");
  expect(cardAdviceCopy.nl.verdictBlock.switch(a, planFmt("nl"))).toBe(
    "Stap over op American Express Blue Card: ongeveer €245 per jaar meer dan ICS Mastercard Black.",
  );
  expect(cardAdviceCopy.en.verdictBlock.switch(a, planFmt("en"))).toBe(
    "Switch to American Express Blue Card: about €245 a year more than ICS Mastercard Black.",
  );
});
