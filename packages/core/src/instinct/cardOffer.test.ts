import { describe, expect, it } from "vitest";
import { cardOfferOf, MAX_YEARLY_GAIN_CENTS } from "./cardOffer.js";
import type { PlanResult } from "../plan/compute.js";
import {
  computeCardAdvice,
  type CardAdvice,
  type CardOption,
  type Verdict,
} from "../plan/cardAdvice.js";
import type { CatalogueEntryLike } from "../catalogRates.js";
import { emptyPlanPreferences } from "../plan/preferences.js";
import catalog from "../../../../docs/catalog/catalog.json";

const best = (name: string): CardOption => ({ cardId: "c-best", name }) as unknown as CardOption;

const plan = (advice: Partial<CardAdvice>): PlanResult =>
  ({
    sections: {
      cards: {
        figures: {
          advice: {
            basis: "history",
            ignoresInterest: false,
            baseline: { kind: "best-held", cardId: "c-held", name: "Mijn kaart", netCents: 0 },
            options: [],
            ...advice,
          },
        },
      },
    },
  }) as unknown as PlanResult;

const switchTo = (name: string, gainCents: number, pointsCents = 0): Verdict => ({
  kind: "switch",
  best: best(name),
  gainCents,
  parts: { pointsCents } as never,
});

describe("cardOfferOf", () => {
  it("a lower-bound spend (an account left out) gives no unprompted offer", () => {
    const v = switchTo("Kaart B", 5000, 0);
    const p = plan({ verdict: v, spend: { leftOutCount: 1 } as never });
    expect(cardOfferOf(p, "2026-11-10")).toBeNull();
    const none = plan({ verdict: v, spend: { leftOutCount: 0 } as never });
    expect(cardOfferOf(none, "2026-11-10")?.name).toBe("Kaart B");
  });

  it("is null without a plan", () => {
    expect(cardOfferOf(null, "2026-11-10")).toBeNull();
  });

  it("a plan without the advice (computed before it existed) gives no offer and does not throw", () => {
    const old = { sections: { cards: { figures: { nets: [] } } } } as unknown as PlanResult;
    expect(cardOfferOf(old, "2026-11-10")).toBeNull();
    expect(cardOfferOf({ sections: {} } as unknown as PlanResult, "2026-11-10")).toBeNull();
  });

  it("a card with an empty name gives no offer; spaces round the name are trimmed", () => {
    expect(cardOfferOf(plan({ verdict: switchTo("   ", 8000) }), "2026-11-10")).toBeNull();
    expect(cardOfferOf(plan({ verdict: switchTo("  Kaart B ", 8000) }), "2026-11-10")?.name).toBe(
      "Kaart B",
    );
  });

  it("#369-5: a gain that rests only on points is not sent", () => {
    expect(
      cardOfferOf(plan({ verdict: switchTo("Kaart B", 5000, 5000) }), "2026-11-10"),
    ).toBeNull();
    expect(
      cardOfferOf(plan({ verdict: switchTo("Kaart B", 5000, 6000) }), "2026-11-10"),
    ).toBeNull();
  });

  it("#369-5: a missing points figure withholds the offer instead of sending it", () => {
    const v = { ...switchTo("Kaart B", 5000), parts: {} as never };
    expect(cardOfferOf(plan({ verdict: v }), "2026-11-10")).toBeNull();
  });

  it("#369-5: a gain with a positive cash part is still sent, at the full gain", () => {
    expect(cardOfferOf(plan({ verdict: switchTo("Kaart B", 5000, 1800) }), "2026-11-10")).toEqual({
      name: "Kaart B",
      yearlyGainCents: 5000,
      computedAt: "2026-11-10",
    });
  });

  it("offer is the verdict's best card and gain", () => {
    expect(cardOfferOf(plan({ verdict: switchTo("Kaart B", 8000) }), "2026-11-10")).toEqual({
      name: "Kaart B",
      yearlyGainCents: 8000,
      computedAt: "2026-11-10",
    });
  });

  it("no offer when the verdict is keep, unknown-baseline, no-card-worth-it or no-options", () => {
    const verdicts: Verdict[] = [
      { kind: "keep", gainCents: 500 },
      { kind: "unknown-baseline" },
      { kind: "no-card-worth-it" },
      { kind: "no-options" },
    ];
    for (const verdict of verdicts) expect(cardOfferOf(plan({ verdict }), "2026-11-10")).toBeNull();
  });

  it("no offer when the card in the baseline earns points nobody has valued (a gain over it counts them as zero)", () => {
    const held = (pointsUnvalued: boolean) => [
      { cardId: "c-held", pointsUnvalued } as unknown as CardOption,
    ];
    const verdict = switchTo("Kaart B", 8000);
    expect(cardOfferOf(plan({ verdict, options: held(true) }), "2026-11-10")).toBeNull();
    expect(cardOfferOf(plan({ verdict, options: held(false) }), "2026-11-10")).not.toBeNull();
  });

  it("no offer for the break-even verdict of a held card with unvalued points", () => {
    const verdict: Verdict = {
      kind: "points-break-even",
      best: best("Kaart B"),
      costDiffCents: 19_800,
      pointsPerYear: 12_000,
      breakEvenCentsPerPoint: 1.65,
    };
    expect(cardOfferOf(plan({ verdict }), "2026-11-10")).toBeNull();
  });

  it("no offer when the baseline card is a business or corporate card (its spend is not personal spend)", () => {
    const base = (cardId: string) => ({
      kind: "best-held" as const,
      cardId,
      name: "Mijn kaart",
      netCents: 0,
    });
    const verdict = switchTo("Kaart B", 24_300);
    expect(
      cardOfferOf(
        plan({ verdict, baseline: base("american-express-business-gold-card") }),
        "2026-11-10",
      ),
    ).toBeNull();
    expect(
      cardOfferOf(plan({ verdict, baseline: base("some-corporate-card") }), "2026-11-10"),
    ).toBeNull();
    expect(cardOfferOf(plan({ verdict, baseline: base("c-held") }), "2026-11-10")).not.toBeNull();
  });

  it("no offer while another held card has unvalued points (the gain assumes all spend is on the baseline)", () => {
    const verdict = switchTo("Kaart B", 8000);
    expect(cardOfferOf(plan({ verdict, heldUnvalued: ["c-other"] }), "2026-11-10")).toBeNull();
  });

  it("no offer when the answer changes with the value of a point (a scan exists); the same plan without it is offered", () => {
    const verdict = switchTo("Kaart B", 8000);
    const pointsScan = [
      {
        kind: "switch" as const,
        cardId: "c-best",
        cardName: "Kaart B",
        afterCentsPerPoint: 0.3,
        fromCentsPerPoint: 0.3,
        claimedFromCentsPerPoint: 0.3,
        claimedUntilCentsPerPoint: 0.8,
      },
      {
        kind: "switch" as const,
        cardId: "c-alt",
        cardName: "Kaart C",
        afterCentsPerPoint: 0.87,
        fromCentsPerPoint: 0.87,
        claimedFromCentsPerPoint: 0.88,
        claimedUntilCentsPerPoint: 3,
      },
    ];
    expect(cardOfferOf(plan({ verdict, pointsScan }), "2026-11-10")).toBeNull();
    expect(cardOfferOf(plan({ verdict }), "2026-11-10")).not.toBeNull();
  });

  it("real catalogue: held Amex Gold gets the master offer when no field applies, none when the keep or alternative field applies (mutation: drop the floor guard)", () => {
    const entries = (catalog as unknown as { entries: CatalogueEntryLike[] }).entries;
    const offerFor = (held: string, euro = 3_000, foreign = 0) => {
      const advice = computeCardAdvice({
        spend: {
          windowCents: euro * 100,
          months: 12,
          foreignCents: Math.round(euro * 100 * foreign),
          excludedForeignCount: 0,
        },
        catalogue: entries,
        heldIds: [held],
        hasOtherCard: false,
        cardBalances: [],
        cardRepayment: null,
        rewards: [],
        preferences: emptyPlanPreferences(),
        rates: [],
        buffer: null,
        asOf: "2026-10-27",
      });
      return {
        kind: advice.verdict.kind,
        offer: cardOfferOf(
          { sections: { cards: { figures: { advice } } } } as unknown as PlanResult,
          "2026-12-03",
        ),
      };
    };
    // 300 euro: ABN AMRO (-3.060) stays the answer at every value up to 3 cent: no scan, so the
    // offer goes out: 90 points value - 24.000 fee = -23.910, gain 20.850 cents.
    expect(offerFor("american-express-gold-card", 300)).toMatchObject({
      kind: "switch",
      offer: { name: "ABN AMRO creditcard", yearlyGainCents: 20_850 },
    });
    // 3.000 euro: ABN AMRO, then Blue above 0,36 cent a point: a scan, so no offer. 12.000 and
    // 18.000: the Green Card overtakes Blue above 0,7 / 0,47 cent. Green held at 18.000, half
    // foreign: switch to bunq, then keep Green above 0,89: a scan too.
    for (const eur of [3_000, 12_000, 18_000])
      expect(offerFor("american-express-gold-card", eur)).toEqual({ kind: "switch", offer: null });
    expect(offerFor("american-express-green-card", 18_000, 0.5)).toEqual({
      kind: "switch",
      offer: null,
    });
    // 52.000: the Green Card is the answer at every value (same points as Gold): the 16.200
    // fee saving is offered.
    expect(offerFor("american-express-gold-card", 52_000)).toMatchObject({
      offer: { name: "American Express Green Card", yearlyGainCents: 16_200 },
    });
    expect(offerFor("american-express-blue-card")).toEqual({ kind: "keep", offer: null });
  });

  it("real catalogue, EUR 50 rule: a gain on reference points or under EUR 50 in costs is no offer; a cash gain of EUR 50 or more is (mutation: threshold back to EUR 20)", () => {
    const entries = (catalog as unknown as { entries: CatalogueEntryLike[] }).entries;
    const at = (held: string, euro: number, foreign = 0) => {
      const advice = computeCardAdvice({
        spend: {
          windowCents: euro * 100,
          months: 12,
          foreignCents: Math.round(euro * 100 * foreign),
          excludedForeignCount: 0,
        },
        catalogue: entries,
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
      return {
        kind: advice.verdict.kind,
        offer: cardOfferOf(
          { sections: { cards: { figures: { advice } } } } as unknown as PlanResult,
          "2026-12-07",
        ),
      };
    };
    // Amex Blue is ahead by EUR 53,50, of which EUR 23,50 in costs: the plan calls it fine.
    expect(at("ics-visa-world-card-gold", 20_000)).toEqual({ kind: "keep", offer: null });
    expect(at("ics-visa-world-card", 12_000, 0.1)).toEqual({ kind: "keep", offer: null });
    expect(at("ics-visa-world-card", 30_000)).toEqual({ kind: "keep", offer: null });
    expect(at("bunq-creditcard", 12_000, 0.1)).toEqual({ kind: "keep", offer: null });
    expect(at("ing-creditcard", 12_000, 0.1)).toEqual({ kind: "keep", offer: null });
    // EUR 179 in costs: offered, at the full gain.
    expect(at("ics-mastercard-black", 20_000, 0.1)).toMatchObject({
      kind: "switch",
      offer: { name: "American Express Blue Card", yearlyGainCents: 20_900 },
    });
    // The Green Card is ahead on points alone, but a plain card saves EUR 85,07 in cash.
    expect(at("ics-visa-world-card", 60_000, 0.1)).toMatchObject({
      kind: "switch",
      offer: { yearlyGainCents: 8_507 },
    });
  });

  it("a keep that says a better card exists on reference points gives no offer", () => {
    const verdict = { kind: "keep", gainCents: 5495, referenceOnly: true } as Verdict;
    expect(cardOfferOf(plan({ verdict }), "2026-11-10")).toBeNull();
  });

  it("no offer while card debt is carried", () => {
    const p = plan({ verdict: switchTo("Kaart B", 8000), ignoresInterest: true });
    expect(cardOfferOf(p, "2026-11-10")).toBeNull();
  });

  it("no offer when the verdict rests on wizard answers alone", () => {
    const p = plan({ verdict: switchTo("Kaart B", 8000), basis: "stated" });
    expect(cardOfferOf(p, "2026-11-10")).toBeNull();
  });

  it("no offer for a first card: a no-card or unknown baseline has no current card to compare with", () => {
    const verdict = switchTo("Kaart B", 8000);
    const noCard = plan({ verdict, baseline: { kind: "no-card", netCents: 0 } });
    expect(cardOfferOf(noCard, "2026-11-10")).toBeNull();
    const unknown = plan({ verdict, baseline: { kind: "unknown", blockers: [] } });
    expect(cardOfferOf(unknown, "2026-11-10")).toBeNull();
  });

  it("the offer shape is unchanged", () => {
    const offer = cardOfferOf(plan({ verdict: switchTo("Kaart B", 8000) }), "2026-11-10");
    expect(Object.keys(offer ?? {}).sort()).toEqual(["computedAt", "name", "yearlyGainCents"]);
  });

  it("caps the figure and clips the name", () => {
    const offer = cardOfferOf(
      plan({ verdict: switchTo("x".repeat(300), MAX_YEARLY_GAIN_CENTS * 5) }),
      "2026-11-10",
    );
    expect(offer?.yearlyGainCents).toBe(MAX_YEARLY_GAIN_CENTS);
    expect(offer?.name).toHaveLength(200);
  });

  it("a gain that is not a positive integer gives null", () => {
    for (const g of [0, -5, 1.5, Number.NaN])
      expect(cardOfferOf(plan({ verdict: switchTo("B", g) }), "2026-11-10")).toBeNull();
  });

  it("does not read the legacy nets", () => {
    const p = {
      sections: {
        cards: {
          figures: {
            cardInUseKey: "k1",
            nets: [
              { cardKey: "k1", name: "A", netCents: 0 },
              { cardKey: "k2", name: "B", netCents: 9000 },
            ],
            advice: {
              basis: "history",
              ignoresInterest: false,
              baseline: { kind: "best-held", cardId: "k1", name: "A", netCents: 0 },
              verdict: { kind: "keep", gainCents: 0 },
            },
          },
        },
      },
    } as unknown as PlanResult;
    expect(cardOfferOf(p, "2026-11-10")).toBeNull();
  });
});
