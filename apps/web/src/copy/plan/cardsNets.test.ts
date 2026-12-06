import { expect, test } from "vitest";
import type { CardNet, CardsFigures } from "@lavega/core";
import { cardsCopy, planFmt } from "./index.js";
import { hasNetFigures, noNetNames } from "./cards.js";

const net = (cardKey: string, inAdvice: boolean): CardNet =>
  ({
    cardKey,
    name: `Kaart ${cardKey}`,
    programId: null,
    spendCents: 120_000,
    earnedCents: 1200,
    feeShareCents: 1200,
    cashbackTier: "measured",
    net: null,
    netCents: 0,
    pointsEarned: null,
    pointsValueRange: null,
    inAdvice,
  }) as CardNet;

const figures = (): CardsFigures =>
  ({
    criteria: [],
    sharedCases: true,
    advice: {},
    nets: [net("covered", true), net("open", false)],
    cardInUseKey: null,
    cardableSpendCents: 0,
    notCardableSpendCents: 0,
    months: 0,
    breakEven: [],
    balances: [],
    excludedForeignCount: 0,
    heldFeeYearCents: null,
    heldFeeNotCounted: 0,
  }) as unknown as CardsFigures;

test("#369-9: the explanation prints the per-card line only for a card the advice does not cover", () => {
  for (const l of ["nl", "en"] as const) {
    const fmt = planFmt(l);
    for (const mode of ["simple", "detailed"] as const) {
      const text = cardsCopy[l].explain[mode](figures(), fmt).join("\n");
      expect(text).toContain("Kaart open");
      expect(text).not.toContain("Kaart covered");
    }
  }
});

const noNet = (cardKey: string): CardNet =>
  ({
    ...net(cardKey, false),
    earnedCents: null,
    netCents: null,
    cashbackTier: "unknown",
  }) as CardNet;

test("C2: cards without a net value are named in ONE line, never one line each", () => {
  const f = { ...figures(), nets: [noNet("a"), noNet("b"), noNet("c"), net("covered", true)] };
  for (const l of ["nl", "en"] as const) {
    expect(cardsCopy[l].noNetLine(["Kaart a", "Kaart b", "Kaart c"])).toMatch(
      /Kaart a, Kaart b, Kaart c/,
    );
    // the explanation does not print the gap lines again: the section body has the one line
    for (const mode of ["simple", "detailed"] as const) {
      const text = cardsCopy[l].explain[mode](f, planFmt(l)).join("\n");
      expect(text).not.toMatch(/Kaart [abc]/);
    }
  }
});

test("C2: break-even lines state an amount or are left out", () => {
  const f = {
    ...figures(),
    breakEven: [
      { cardKey: "open", annualSpendCents: 100_000 },
      { cardKey: "covered", annualSpendCents: null },
    ],
  };
  for (const l of ["nl", "en"] as const) {
    const text = cardsCopy[l].explain.detailed(f, planFmt(l)).join("\n");
    expect(text).toContain("Kaart open");
    expect(text).not.toContain("Kaart covered");
  }
});

test("C2: the header is the held cards' yearly fee, with how many are not counted", () => {
  const nl = planFmt("nl");
  const en = planFmt("en");
  const f = (total: number | null, left: number): CardsFigures => ({
    ...figures(),
    heldFeeYearCents: total,
    heldFeeNotCounted: left,
  });
  expect(cardsCopy.nl.headline(f(null, 0), nl)).toBe("–");
  expect(cardsCopy.nl.headline(f(null, 2), nl)).toBe("–");
  expect(cardsCopy.nl.headline(f(29_400, 0), nl)).toBe(
    `${nl.eurExact(29_400)} per jaar aan kaartkosten`,
  );
  expect(cardsCopy.nl.headline(f(2_400, 3), nl)).toBe(
    `${nl.eurExact(2_400)} per jaar aan kaartkosten · 3 niet meegeteld`,
  );
  expect(cardsCopy.nl.headline(f(2_400, 3), nl)).toMatch(/24,00/);
  expect(cardsCopy.en.headline(f(2_400, 3), en)).toBe(
    `${en.eurExact(2_400)} a year in card fees · 3 not counted`,
  );
});

test("C2: a card the advice already covers is not named in the no-net line", () => {
  const covered = { ...noNet("d"), inAdvice: true } as CardNet;
  expect(noNetNames([noNet("a"), covered, net("ok", false)])).toEqual(["Kaart a"]);
});

test("C2: a card with no spend has no net value and is not named as a gap", () => {
  const none = { ...net("a", false), spendCents: 0, earnedCents: 0, netCents: -200 } as CardNet;
  expect(hasNetFigures(none)).toBe(false);
  expect(noNetNames([none])).toEqual([]);
  for (const l of ["nl", "en"] as const) {
    const text = cardsCopy[l].explain.detailed({ ...figures(), nets: [none] }, planFmt(l));
    expect(text.join("\n")).not.toContain("Kaart a");
  }
});
