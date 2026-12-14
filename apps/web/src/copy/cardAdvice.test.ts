import { expect, test } from "vitest";
import { abroadFlagFor, cardAdviceCopy } from "./cardAdvice.js";
import { planFmt } from "./plan/shared.js";

const flag = (
  locale: "nl" | "en",
  card?: { name: string; pct: number | null; factPct: number | null },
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
  const disputed = flag("nl", { name: "Revolut Metal", pct: 2, factPct: 0.5 });
  expect(disputed.label).toBe("Opslag buitenland onbekend: Revolut Metal");
  expect(disputed.detail).toBe(
    `Revolut Metal: catalogus ${f.points(2)}, geleerd ${f.points(0.5)}. LaVega noemt geen goedkoopste kaart tot dit klopt.`,
  );
  expect(flag("nl", { name: "Wise", pct: null, factPct: null }).detail).toBe(
    "Van Wise is de opslag in het buitenland niet bekend. LaVega noemt geen goedkoopste kaart.",
  );
  expect(flag("nl", { name: "Wise", pct: null, factPct: 1.5 }).detail).toBe(
    `Wise: alleen jouw opgave (${f.points(1.5)}), geen bron. LaVega noemt geen goedkoopste kaart.`,
  );
  // A dispute whose learned value was not read: the catalogue figure is known, not "unknown".
  expect(flag("nl", { name: "Revolut Metal", pct: 2, factPct: null }).detail).toBe(
    `Revolut Metal: catalogus ${f.points(2)}, maar een geleerde waarde wijkt af. LaVega noemt geen goedkoopste kaart tot dit klopt.`,
  );
  expect(flag("en", { name: "Wise", pct: 2, factPct: 1 }).label).toBe(
    "Surcharge abroad unknown: Wise",
  );
});

test("without a named card the generic surcharge flag stays", () => {
  expect(flag("nl")).toEqual(cardAdviceCopy.nl.verdictBlock.roles.abroadFlags.surcharge);
  expect(flag("en")).toEqual(cardAdviceCopy.en.verdictBlock.roles.abroadFlags.surcharge);
});
