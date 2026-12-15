/** Who pays, and who pays abroad: derived once from the card advice and the held-card
 *  surcharges, read by both "Jouw plan" and Optimalisatie so the two screens cannot disagree.
 *  Kinds and numbers only; the copy renders them. The EUR 50 rule is not here: it is the
 *  engine's (`CARD_ADVICE_MIN_GAIN_CENTS`), and a `switch` verdict already carries it. */
import type { CardAdvice } from "./cardAdvice.js";
import type { BlockingCard, ForeignState } from "./heldForeign.js";

/** Why a pay role has no answer to name: each reason has its own flag, none is a guess. */
export type PayUnknownReason =
  | "points-value"
  | "held-points-unvalued"
  | "card-interest-ignored"
  | "card-unidentified";

export type PayRole =
  | { kind: "product"; mode: "switch"; cardId: string; name: string; gainCents: number }
  /** `inUse`: the baseline (the best held credit card) is the card the user pays with;
   *  null when no main card could be named. Only a true `inUse` is "keep paying".
   *  `pointsCaveat`: the card is named, but the engine's keep rests on what a point is worth
   *  (reference value only, points not valued, or a scan over point values). */
  | {
      kind: "product";
      mode: "keep";
      cardId: string;
      name: string;
      inUse: boolean | null;
      pointsCaveat: boolean;
    }
  | { kind: "unknown"; reason: PayUnknownReason }
  | { kind: "none" };

export type AbroadRole =
  /** `savingCents`: a year of measured foreign spend priced on this card instead of on the cards
   *  that carried it (`HeldForeign.saving`); null when there is none or it cannot be priced. */
  | {
      kind: "product";
      name: string;
      pct: number;
      conditional: boolean;
      savingCents: number | null;
    }
  | {
      kind: "unknown";
      reason: "surcharge";
      /** The first card that blocks the answer, when one can be named. */
      card?: BlockingCard;
    }
  | { kind: "unknown"; reason: "foreign-spend-uncounted" | "no-main-card" }
  | { kind: "none" };

export type CardRoles = { pay: PayRole; abroad: AbroadRole };

const NONE = { kind: "none" } as const;

function payRole(a: CardAdvice, cardInUseId: string | null): PayRole {
  if (a.state !== "ok") return NONE;
  const v = a.verdict;
  switch (v.kind) {
    case "no-options":
    case "no-card-worth-it":
      return NONE;
    case "unknown-baseline":
      return { kind: "unknown", reason: "card-unidentified" };
    case "points-break-even":
      return { kind: "unknown", reason: "points-value" };
    case "switch":
      return a.pointsScan !== undefined
        ? { kind: "unknown", reason: "points-value" }
        : {
            kind: "product",
            mode: "switch",
            cardId: v.best.cardId,
            name: v.best.name,
            gainCents: v.gainCents,
          };
    case "keep": {
      // The held-points and card-interest flags are different uncertainties: they keep their
      // precedence over a points caveat.
      if (a.heldUnvalued !== undefined) return { kind: "unknown", reason: "held-points-unvalued" };
      if (a.ignoresInterest) return { kind: "unknown", reason: "card-interest-ignored" };
      // `referenceOnly`: the best card wins only at the issuer's reference value of a point.
      const pointsCaveat =
        v.pointsNotValued === true || v.referenceOnly === true || a.pointsScan !== undefined;
      if (a.baseline.kind !== "best-held")
        return pointsCaveat ? { kind: "unknown", reason: "points-value" } : NONE;
      return {
        kind: "product",
        mode: "keep",
        cardId: a.baseline.cardId,
        name: a.baseline.name,
        inUse: cardInUseId === null ? null : cardInUseId === a.baseline.cardId,
        pointsCaveat,
      };
    }
  }
}

function abroadRole(
  a: CardAdvice,
  foreign: ForeignState,
  pay: PayRole,
  switchTargetConditional: boolean,
): AbroadRole {
  const counted = a.spend.annualForeignCents > 0;
  const excluded = a.spend.excludedForeignCount > 0;
  // No foreign spend at all: the role does not apply. Spend that exists but is not counted
  // is not "no spend".
  if (!counted && !excluded) return NONE;
  if (!counted) return { kind: "unknown", reason: "foreign-spend-uncounted" };
  if (foreign.kind === "unknown")
    return foreign.reason === "no-main"
      ? { kind: "unknown", reason: "no-main-card" }
      : foreign.card === undefined
        ? { kind: "unknown", reason: "surcharge" }
        : { kind: "unknown", reason: "surcharge", card: foreign.card };
  // A held card with an unknown or only stated surcharge is not ranked: "cheapest" is unproven.
  const [pick, unknownCount, statedCount, savingCents, blocker] =
    foreign.kind === "advice"
      ? [
          foreign.value.cheapest,
          foreign.value.unknownCount,
          foreign.value.statedCount,
          foreign.value.saving?.annualCents ?? null,
          foreign.value.blocker,
        ]
      : foreign.kind === "cheapest-only"
        ? [foreign.cheapest, foreign.unknownCount, foreign.statedCount, null, foreign.blocker]
        : [foreign.main, foreign.unknownCount, foreign.statedCount, null, foreign.blocker];
  if (unknownCount > 0 || statedCount > 0)
    return blocker === null
      ? { kind: "unknown", reason: "surcharge" }
      : { kind: "unknown", reason: "surcharge", card: blocker };
  // The card the user is told to switch to is a candidate too: never name a dearer card abroad
  // than the one he is told to pay with. Its foreign saving is already inside the switch gain,
  // so it is not priced a second time here.
  if (pay.kind === "product" && pay.mode === "switch" && a.verdict.kind === "switch") {
    const target = a.verdict.best.fxFeePct;
    if (target === null)
      return {
        kind: "unknown",
        reason: "surcharge",
        card: { name: a.verdict.best.name, pct: null, factPct: null, unnamed: false },
      };
    if (target <= pick.pct)
      return {
        kind: "product",
        name: pay.name,
        pct: target,
        conditional: switchTargetConditional,
        savingCents: null,
      };
  }
  return {
    kind: "product",
    name: pick.name,
    pct: pick.pct,
    conditional: pick.conditional,
    savingCents,
  };
}

export function deriveCardRoles(i: {
  advice: CardAdvice;
  foreign: ForeignState;
  /** Catalogue id of the card the user pays with (the plan's main card); null when none. */
  cardInUseId: string | null;
  /** Whether the switch target's fx rate is conditional, by the rule held cards use: the
   *  rate needs a plan the user does not hold, or the catalogue text carries a limit or cap. */
  switchTargetFxConditional: boolean;
}): CardRoles {
  const pay = payRole(i.advice, i.cardInUseId);
  return { pay, abroad: abroadRole(i.advice, i.foreign, pay, i.switchTargetFxConditional) };
}
