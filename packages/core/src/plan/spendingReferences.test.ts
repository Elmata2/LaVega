import { describe, expect, test } from "vitest";
import { isShowable } from "../advisor/publicFact.js";
import { PUBLIC_FACTS, SPENDING_REFERENCE_SIGNOFF } from "./publicFacts.js";
import { referenceFor, referencesShowable, spendingReferenceFacts } from "./spendingReferences.js";

describe("spending references", () => {
  test("Nibud floor is the published row: couple + 1 child food 534, alone 272", () => {
    expect(referenceFor("Boodschappen", { kind: "together", kids: 1 })?.floorCents).toBe(53_400);
    expect(referenceFor("Boodschappen", { kind: "alone", kids: 0 })?.floorCents).toBe(27_200);
  });
  test("CBS usual amount is the 2020 yearly average moved to 2025 prices (oracle by hand)", () => {
    const r = referenceFor("Boodschappen", { kind: "together", kids: 1 })!;
    expect(r.typicalCents).toBe(Math.round(((6500 / 12) * 144.81) / 110.74) * 100);
    expect(r.typicalCents).toBe(70_800);
    expect(r.typical.type).toBe("couple-kids");
  });
  test("eating out leaves hotels out: catering share of the division and the catering CPI", () => {
    const r = referenceFor("Eten & drinken", { kind: "together", kids: 1 })!;
    expect(r.floorCents).toBeNull();
    expect(r.typicalCents).toBe(Math.round(((2600 / 12) * (5389 / 6294) * 151.48) / 114.61) * 100);
    expect(r.typicalCents).toBe(24_500);
    expect(r.typical.share).toEqual({ part: 5389, whole: 6294 });
  });
  test("categories without a matching source have none: clothing & shopping, transport", () => {
    expect(referenceFor("Kleding & winkelen", { kind: "together", kids: 1 })).toBeNull();
    expect(referenceFor("Transport", { kind: "together", kids: 1 })).toBeNull();
    expect(referenceFor("Entertainment", { kind: "alone", kids: 0 })).toBeNull();
  });
  test("a household outside the published rows has none (4 children)", () => {
    expect(referenceFor("Boodschappen", { kind: "together", kids: 4 })).toBeNull();
  });
});

describe("the publish gate for the reference figures", () => {
  test("shipped state: nobody has signed off, so nothing is showable and the gate is closed", () => {
    expect(SPENDING_REFERENCE_SIGNOFF).toBeNull();
    expect(PUBLIC_FACTS).toEqual([]);
    expect(referencesShowable(PUBLIC_FACTS)).toBe(false);
    expect(spendingReferenceFacts(null).some(isShowable)).toBe(false);
  });
  test("with an owner sign-off every figure is a showable fact with a source, and the gate opens", () => {
    const facts = spendingReferenceFacts({ verifiedOn: "2026-11-01", verifiedBy: "Alexander" });
    expect(facts.length).toBe(19);
    expect(facts.every(isShowable)).toBe(true);
    expect(facts.every((f) => f.sourceUrl.startsWith("https://"))).toBe(true);
    expect(new Set(facts.map((f) => f.id)).size).toBe(facts.length);
    expect(referencesShowable(facts)).toBe(true);
  });
  test("one unverified figure keeps the gate closed", () => {
    const facts = spendingReferenceFacts({ verifiedOn: "2026-11-01", verifiedBy: "Alexander" });
    const { verifiedBy: _b, ...first } = facts[0]!;
    expect(referencesShowable([first, ...facts.slice(1)])).toBe(false);
  });
});
