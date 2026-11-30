import { describe, expect, it } from "vitest";
import { contrastOnCard, luminance, withSheen, type Rgb } from "../../brandFace.js";
import { PRODUCT_FACES, lookupProductFace } from "./productColours.js";
import { resolveFace } from "./resolveFace.js";
import { FINISHES } from "./cardFinish.js";

const rgb = (hex: string): Rgb => ({
  r: parseInt(hex.slice(1, 3), 16),
  g: parseInt(hex.slice(3, 5), 16),
  b: parseInt(hex.slice(5, 7), 16),
});
const ratio = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe("lookupProductFace", () => {
  it("matches bank + product, case-insensitive", () => {
    expect(lookupProductFace("Revolut", "Metal")?.id).toBe("revolut-metal");
    expect(lookupProductFace("REVOLUT", "ULTRA")?.id).toBe("revolut-ultra");
    expect(lookupProductFace("Revolut", "Standard")?.id).toBe("revolut-standard");
  });
  it("matches when the bank is inside the product name", () => {
    expect(lookupProductFace(undefined, "Revolut Metal")?.id).toBe("revolut-metal");
    expect(lookupProductFace(undefined, "American Express Platinum")?.id).toBe("amex-platinum");
  });
  it("knows aliases", () => {
    expect(lookupProductFace("Amex", "Gold Card")?.id).toBe("amex-gold");
    expect(lookupProductFace("American Express", "Green")?.id).toBe("amex-green");
    expect(lookupProductFace("ABN AMRO Bank N.V.", "Creditcard")?.id).toBe("abn-amro");
    expect(lookupProductFace("Coöperatieve Rabobank U.A.", "Betaalpas")?.id).toBe("rabobank");
    expect(lookupProductFace("ING Bank N.V.", "Creditcard")?.id).toBe("ing");
    expect(lookupProductFace("International Card Services", "Visa World Card")?.id).toBe(
      "ics-world",
    );
  });
  it("does not guess", () => {
    expect(lookupProductFace("Revolut", "Premium")).toBeNull();
    expect(lookupProductFace("Bank Van Nergens", "Gold")).toBeNull();
    expect(lookupProductFace("Booking", "Card")).toBeNull();
    expect(lookupProductFace("Amex", "Silver")).toBeNull();
  });
});

describe("resolveFace order", () => {
  const ramps = {
    ing: { gradient: "RAMP", from: "", mid: "", to: "", stops: [] },
    knab: { gradient: "KNABRAMP", from: "", mid: "", to: "", stops: [] },
  };
  it("product table first", () => {
    expect(resolveFace({ bank: "ING", product: "Creditcard", ramps }).source).toBe("product");
  });
  it("then the bank-logo ramp", () => {
    const f = resolveFace({ bank: "Knab", product: "Betaalrekening", ramps });
    expect(f.source).toBe("logo");
    expect(f.background).toBe("KNABRAMP");
  });
  it("then the caller fallback, else the hash finish", () => {
    expect(
      resolveFace({ bank: "Nergens", product: "X", ramps, fallback: "var(--card-face-1)" }),
    ).toMatchObject({ source: "fallback", background: "var(--card-face-1)" });
    const f = resolveFace({ bank: "Nergens", product: "X", ramps });
    expect(FINISHES.map((x) => x.background)).toContain(f.background);
  });
  it("a bank without a colour ramp yet falls through", () => {
    expect(resolveFace({ bank: "Knab", product: "Betaal", ramps: {} }).source).toBe("fallback");
  });
});

describe("contrast", () => {
  it("every product face holds its ink at 4.5:1 on every stop, with the sheen", () => {
    for (const f of PRODUCT_FACES) {
      const ink = rgb(f.ink);
      for (const stop of f.stops) {
        const bg = rgb(stop);
        expect(ratio(ink, bg), `${f.id} ${stop}`).toBeGreaterThanOrEqual(4.5);
        expect(ratio(ink, withSheen(bg)), `${f.id} ${stop} + sheen`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
  it("the Home card text on a logo ramp is unchanged (sanity)", () => {
    expect(contrastOnCard({ r: 10, g: 74, b: 107 })).toBeGreaterThan(4.5);
  });
});

describe("bank alone never picks a specific product", () => {
  it.each([
    ["American Express", ""],
    ["American Express", "American Express"],
    ["American Express", "Creditcard"],
    ["Revolut", ""],
    ["Revolut", "Revolut"],
  ])("%s / %s → no product face", (bank, product) => {
    expect(lookupProductFace(bank, product)).toBeNull();
  });
  it("the named Amex product decides the face", () => {
    expect(lookupProductFace("American Express", "Platinum Card")?.id).toBe("amex-platinum");
    expect(lookupProductFace("American Express", "Gold Card")?.id).toBe("amex-gold");
    expect(lookupProductFace("American Express", "Green Card")?.id).toBe("amex-green");
  });
});
