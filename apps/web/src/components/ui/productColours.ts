/* Real-card colours: a small curated table that maps a known product to the
 * colour of the physical card. Colour approximations only, written by hand:
 * no card artwork is copied and no network logo is drawn. A product that is not
 * in the table falls through to the bank-logo colour ramp, then the hash finish
 * (resolveFace.ts). Only products we are reasonably sure of are listed; a guess
 * would put a wrong colour on someone's own card.
 *
 * Every entry names its text colour (`ink`) and holds it at 4.5:1 or better on
 * EVERY stop, including under the hover sheen; productColours.test.ts computes
 * that for the whole table. */

export type ProductFace = {
  id: string;
  /** Matches the normalised bank text (see `normalise`). Omitted = any bank. */
  bank?: RegExp;
  /** Matches the normalised "bank product" text. */
  product: RegExp;
  /** Gradient stops, top-left to bottom-right. */
  stops: readonly string[];
  ink: string;
  /** Metal and platinum cards get a fixed highlight, like the real finish. */
  metal?: boolean;
};

const LIGHT = "#f7f5f0";
const DARK = "#14110a";

/* Most specific first: the first match wins. */
export const PRODUCT_FACES: readonly ProductFace[] = [
  {
    id: "revolut-metal",
    bank: /\brevolut\b/,
    product: /\bmetal\b/,
    stops: ["#3a3b40", "#0d0d0f"],
    ink: LIGHT,
    metal: true,
  },
  {
    id: "revolut-ultra",
    bank: /\brevolut\b/,
    product: /\bultra\b/,
    stops: ["#e9ebef", "#aeb3bb"],
    ink: DARK,
    metal: true,
  },
  {
    id: "revolut-standard",
    bank: /\brevolut\b/,
    product: /\b(standard|free|gratis)\b/,
    stops: ["#3445c0", "#5c2fb5"],
    ink: "#ffffff",
  },
  {
    id: "amex-platinum",
    bank: /\b(american express|amex)\b/,
    product: /\bplatinum\b/,
    stops: ["#e6e8ec", "#a9afb8"],
    ink: DARK,
    metal: true,
  },
  {
    id: "amex-gold",
    bank: /\b(american express|amex)\b/,
    product: /\b(gold|goud)\b/,
    stops: ["#e8cf86", "#b78f33"],
    ink: DARK,
    metal: true,
  },
  {
    id: "amex-green",
    bank: /\b(american express|amex)\b/,
    product: /\b(green|groen)\b/,
    stops: ["#24664a", "#17483a"],
    ink: "#ffffff",
  },
  {
    id: "ing",
    bank: /\bing\b/,
    product: /\bing\b/,
    stops: ["#ff7a1a", "#e85a00"],
    ink: DARK,
  },
  {
    id: "abn-amro",
    bank: /\babn\b/,
    product: /\babn\b/,
    stops: ["#06614f", "#04473d"],
    ink: "#ffffff",
  },
  {
    id: "rabobank",
    bank: /\brabobank\b/,
    product: /\brabobank\b/,
    stops: ["#1a45a0", "#0a2a6e"],
    ink: "#ffffff",
  },
  {
    id: "trading-212",
    bank: /\btrading 212\b/,
    product: /\btrading 212\b/,
    stops: ["#07578c", "#063a60"],
    ink: "#ffffff",
  },
  {
    id: "ics-world",
    bank: /\b(ics|international card services)\b/,
    product: /\b(ics|international card services)\b/,
    stops: ["#22355e", "#0c1528"],
    ink: "#ffffff",
  },
];

/** Lower case, no accents, words split on anything that is not a letter or digit. */
export function normalise(s: string): string {
  return (s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function productGradient(f: ProductFace): string {
  return `linear-gradient(135deg, ${f.stops.join(", ")})`;
}

/** The table entry for this bank + product, or null. The text matched is
 *  "bank product", so a product named "Revolut Metal" with no bank still hits. */
export function lookupProductFace(bank: string | undefined, product: string): ProductFace | null {
  const b = normalise(bank ?? "");
  const text = normalise(`${b} ${product}`);
  for (const f of PRODUCT_FACES) {
    if (f.bank !== undefined && !f.bank.test(text)) continue;
    if (!f.product.test(text)) continue;
    return f;
  }
  return null;
}
