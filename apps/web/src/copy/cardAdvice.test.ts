import { expect, test } from "vitest";
import { abroadFlagFor, cardAdviceCopy } from "./cardAdvice.js";
import { planFmt } from "./plan/shared.js";

const flag = (
  locale: "nl" | "en",
  card?: { name: string; pct: number | null; factPct: number | null; unnamed: boolean },
) =>
  abroadFlagFor(
    cardAdviceCopy[locale].verdictBlock.roles,
    card === undefined
      ? { kind: "unknown", reason: "surcharge" }
      : { kind: "unknown", reason: "surcharge", card },
    planFmt(locale),
  );

test("the surcharge flag names the card that blocks it, in each of the three cases", () => {
  const f = planFmt("nl");
  const disputed = flag("nl", { name: "Revolut Metal", pct: 2, factPct: 0.5, unnamed: false });
  expect(disputed.label).toBe("Opslag buitenland onbekend: Revolut Metal");
  expect(disputed.detail).toBe(
    `Revolut Metal: catalogus ${f.points(2)}, geleerd ${f.points(0.5)}. LaVega noemt geen goedkoopste kaart tot dit klopt.`,
  );
  expect(flag("nl", { name: "Wise", pct: null, factPct: null, unnamed: false }).detail).toBe(
    "Van Wise is de opslag in het buitenland niet bekend. LaVega noemt geen goedkoopste kaart.",
  );
  expect(flag("nl", { name: "Wise", pct: null, factPct: 1.5, unnamed: false }).detail).toBe(
    `Wise: alleen jouw opgave (${f.points(1.5)}), geen bron. LaVega noemt geen goedkoopste kaart.`,
  );
  // A dispute whose learned value was not read: the catalogue figure is known, not "unknown".
  expect(flag("nl", { name: "Revolut Metal", pct: 2, factPct: null, unnamed: false }).detail).toBe(
    `Revolut Metal: catalogus ${f.points(2)}, maar een geleerde waarde wijkt af. LaVega noemt geen goedkoopste kaart tot dit klopt.`,
  );
  expect(flag("en", { name: "Wise", pct: 2, factPct: 1, unnamed: false }).label).toBe(
    "Surcharge abroad unknown: Wise",
  );
});

test("an unnamed, unmatched blocker tells the user to name it; any other keeps the old text", () => {
  const unmatched = { name: "Revolut", pct: null, factPct: null, unnamed: true };
  expect(flag("nl", unmatched).detail).toBe(
    "LaVega weet niet welke kaart of welk abonnement Revolut is, dus de opslag in het buitenland is onbekend. Kies hem bij Wat LaVega weet, onder Betaalpassen of Creditcards. LaVega noemt geen goedkoopste kaart tot dan.",
  );
  expect(flag("en", unmatched).detail).toBe(
    "LaVega does not know which card or plan Revolut is, so its surcharge abroad is unknown. Pick it under What LaVega knows, in Debit cards or Credit cards. LaVega names no cheapest card until then.",
  );
  expect(flag("nl", { ...unmatched, unnamed: false }).detail).toBe(
    "Van Revolut is de opslag in het buitenland niet bekend. LaVega noemt geen goedkoopste kaart.",
  );
  expect(flag("en", { ...unmatched, unnamed: false }).detail).toBe(
    "The surcharge abroad of Revolut is not known. LaVega names no cheapest card.",
  );
});

test("without a named card the generic surcharge flag stays", () => {
  expect(flag("nl")).toEqual(cardAdviceCopy.nl.verdictBlock.roles.abroadFlags.surcharge);
  expect(flag("en")).toEqual(cardAdviceCopy.en.verdictBlock.roles.abroadFlags.surcharge);
});
