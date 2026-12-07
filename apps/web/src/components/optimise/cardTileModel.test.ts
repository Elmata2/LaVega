import { expect, test } from "vitest";
import {
  computeCardAdvice,
  emptyPlanPreferences,
  type CardAdvice,
  type CardAdviceInput,
  type CatalogueEntryLike,
} from "@lavega/core";
import { optimiseCopy } from "../../copy/optimise.js";
import { tilesFromAdvice, type TileFormat } from "./cardTileModel.js";

const cv = (value: number) => ({
  value,
  route: "provider-page" as const,
  sourceUrl: "https://example.test/bron",
  checkedAt: "2026-08-20",
  conditions: null,
  conditionsKnown: true,
});
const card = (id: string, fee: number): CatalogueEntryLike =>
  ({
    id,
    product: id.toUpperCase(),
    kind: "creditcard",
    fields: {
      accountFee: { ...cv(fee), period: "jaar" },
      fxFeePct: cv(0),
      pointsPerEuro: cv(0),
      cashbackPct: cv(0),
    },
  }) as CatalogueEntryLike;
const base: CardAdviceInput = {
  spend: { windowCents: 600_000, months: 6, foreignCents: 0, excludedForeignCount: 0 },
  catalogue: [card("held", 240), card("best", 0)],
  heldIds: ["held"],
  hasOtherCard: false,
  cardBalances: [],
  cardRepayment: null,
  rewards: [],
  preferences: emptyPlanPreferences(),
  rates: [],
  buffer: { liquidSavingsCents: 1_000_000, fixedCostsMonthlyCents: 200_000, targetMonths: 3 },
  asOf: "2026-10-27",
};
const f: TileFormat = { eur: (c) => `${c / 100}`, pct: (p) => `${p}%`, num: String };
const t = optimiseCopy.nl.optimalisatie.lean.cards;

const withPoints = (advice: CardAdvice, pointsCents: number, gainCents: number): CardAdvice => {
  if (advice.verdict.kind !== "switch") throw new Error("expected a switch");
  return {
    ...advice,
    verdict: {
      ...advice.verdict,
      gainCents,
      parts: { ...advice.verdict.parts, pointsCents },
    },
  };
};

test("a recommendation that includes points says so, visibly", () => {
  const a = computeCardAdvice(base);
  const tile = tilesFromAdvice(withPoints(a, 5_000, 20_000), t, f).find(
    (x) => x.tone === "recommended",
  )!;
  expect(tile.tag).toBe("Aanbevolen");
  expect(tile.marker).toBe("incl. punten (geschat)");
});

test("without points there is no marker", () => {
  const tile = tilesFromAdvice(computeCardAdvice(base), t, f).find(
    (x) => x.tone === "recommended",
  )!;
  expect(tile.marker).toBeUndefined();
});

test("a switch that holds on cash alone is Aanbevolen, with the points marked as an estimate", () => {
  const a = computeCardAdvice(base);
  const tiles = tilesFromAdvice(withPoints(a, 20_000, 5_000), t, f);
  const tile = tiles.find((x) => x.id.endsWith(":best"))!;
  expect(tile.tone).toBe("recommended");
  expect(tile.marker).toBe("incl. punten (geschat)");
});

test("a card without a name gets a fallback, never an empty heading", () => {
  const a = computeCardAdvice({
    ...base,
    heldIds: [],
    unidentifiedCards: [{ accountKey: "CC1", label: "" }],
  });
  const tile = tilesFromAdvice(a, t, f).find((x) => x.accountKey === "CC1")!;
  expect(tile.name).toBe("Onbekende kaart");
});

test("a held card whose points are not valued shows its net with a visible 'without points' marker", () => {
  const fb = {
    ...card("flying-blue-american-express-gold-card", 198),
    fields: { ...card("x", 198).fields, pointsPerEuro: cv(1) },
  } as CatalogueEntryLike;
  const a = computeCardAdvice({
    ...base,
    catalogue: [fb, card("best", 0)],
    heldIds: ["flying-blue-american-express-gold-card"],
  });
  const tile = tilesFromAdvice(a, t, f).find((x) => x.tone === "held")!;
  expect(tile.net).toBeDefined();
  expect(tile.marker).toBe(t.pointsNotCounted);
  // a held card without unvalued points carries no marker
  const plain = tilesFromAdvice(computeCardAdvice(base), t, f).find((x) => x.tone === "held")!;
  expect(plain.marker).toBeUndefined();
});

test("a better card that wins on reference points alone gets no tile as a recommendation", () => {
  const points = {
    ...card("american-express-test-card", 0),
    fields: { ...card("x", 0).fields, pointsPerEuro: cv(2) },
  } as CatalogueEntryLike;
  const advice = computeCardAdvice({ ...base, catalogue: [card("held", 0), points] });
  expect(advice.verdict).toMatchObject({ kind: "keep", referenceOnly: true });
  const tiles = tilesFromAdvice(advice, t, f);
  expect(tiles.some((x) => x.tone === "recommended")).toBe(false);
  expect(tiles.some((x) => x.id.endsWith(":american-express-test-card"))).toBe(false);
});
