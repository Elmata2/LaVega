import type { BrandRamps } from "../../brandColors.js";
import { cardLogo } from "./bankLogo.js";
import { pickFinish } from "./cardFinish.js";
import { lookupProductFace, productGradient } from "./productColours.js";

/* One answer to "what does this card look like", shared by the Home cards block
 * and the comparison columns, so both draw the same card.
 *
 * Priority: known product (productColours.ts) -> colour of the bundled bank logo
 * (brandColors.ts) -> the caller's own fallback (Home: a flat token face; the
 * comparison: the deterministic hash finish). */

export type FaceSource = "product" | "logo" | "fallback";

export type ResolvedFace = {
  /** Stable id for tests and data attributes. */
  id: string;
  source: FaceSource;
  background: string;
  /** Text colour on the face. */
  ink: string;
  /** A fixed light highlight, for metal and platinum products. */
  metal: boolean;
};

export const CARD_TEXT = "var(--card-text)";

export function resolveFace(args: {
  bank?: string | undefined;
  product: string;
  ramps: BrandRamps;
  /** Home passes its flat token face; omitted = the hash finish. */
  fallback?: string;
}): ResolvedFace {
  const { bank, product, ramps, fallback } = args;
  const p = lookupProductFace(bank, product);
  if (p !== null) {
    return {
      id: p.id,
      source: "product",
      background: productGradient(p),
      ink: p.ink,
      metal: p.metal === true,
    };
  }
  const logo = cardLogo(bank, product);
  const ramp = logo === null ? undefined : ramps[logo.slug];
  if (ramp !== undefined) {
    return {
      id: `logo:${logo!.slug}`,
      source: "logo",
      background: ramp.gradient,
      ink: CARD_TEXT,
      metal: false,
    };
  }
  if (fallback !== undefined) {
    return { id: "token", source: "fallback", background: fallback, ink: CARD_TEXT, metal: false };
  }
  const f = pickFinish(bank, product);
  return {
    id: f.id,
    source: "fallback",
    background: f.background,
    ink: f.ink,
    metal: f.id === "black" || f.id === "graphite" || f.id === "silver",
  };
}
