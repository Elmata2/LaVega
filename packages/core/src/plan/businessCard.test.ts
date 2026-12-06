import { describe, expect, it } from "vitest";
import { cardOfferOf } from "../instinct/cardOffer.js";
import { isBusinessCardId, programForCard } from "./cardAdvice.js";
import type { PlanResult } from "./compute.js";

const BUSINESS = "american-express-business-gold-card";
const CORPORATE = "some-corporate-card";
const CONSUMER = "american-express-gold-card";

const offerFor = (baselineId: string) =>
  cardOfferOf(
    {
      sections: {
        cards: {
          figures: {
            advice: {
              basis: "history",
              ignoresInterest: false,
              baseline: { kind: "best-held", cardId: baselineId, name: "Held", netCents: 0 },
              options: [],
              verdict: {
                kind: "switch",
                best: { cardId: "c-best", name: "Better" },
                gainCents: 8000,
                parts: { pointsCents: 0 },
              },
            },
          },
        },
      },
    } as unknown as PlanResult,
    "2026-11-10",
  );

describe("one business-card predicate", () => {
  it("names business and corporate ids, not consumer ids", () => {
    expect(isBusinessCardId(BUSINESS)).toBe(true);
    expect(isBusinessCardId(CORPORATE)).toBe(true);
    expect(isBusinessCardId(CONSUMER)).toBe(false);
  });

  it("the points programme and the unprompted offer agree with it", () => {
    for (const id of [BUSINESS, CORPORATE, CONSUMER]) {
      const business = isBusinessCardId(id);
      if (id.startsWith("american-express-")) expect(programForCard(id) === null).toBe(business);
      expect(offerFor(id) === null).toBe(business);
    }
  });
});
