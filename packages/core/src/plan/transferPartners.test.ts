import { describe, expect, test } from "vitest";
import {
  MR_NL_TRANSFER,
  ONEWORLD,
  bookableAirlines,
  transferAll,
  type TransferResult,
} from "./transferPartners.js";

const unitsOf = (results: TransferResult[], id: string): number | "below" => {
  const r = results.find((x) => x.partner.id === id);
  if (!r) throw new Error(`missing ${id}`);
  return r.kind === "units" ? r.units : "below";
};

describe("transferAll", () => {
  test("10.000 points", () => {
    const r = transferAll(10_000);
    expect(unitsOf(r, "british-airways-avios")).toBe(8_000);
    expect(unitsOf(r, "iberia-avios")).toBe(6_666);
    expect(unitsOf(r, "flying-blue")).toBe(5_000);
    expect(unitsOf(r, "singapore-krisflyer")).toBe(7_680);
    expect(unitsOf(r, "radisson-rewards")).toBe(20_000);
  });

  test("700 points is below the Iberia minimum, Hilton works", () => {
    const r = transferAll(700);
    const iberia = r.find((x) => x.partner.id === "iberia-avios");
    expect(iberia).toMatchObject({ kind: "below-minimum", minPoints: 800 });
    expect(unitsOf(r, "hilton-honors")).toBe(700);
  });

  test("uses only whole steps", () => {
    expect(unitsOf(transferAll(1_499), "british-airways-avios")).toBe(800);
  });

  test("results follow table order", () => {
    expect(transferAll(10_000).map((x) => x.partner.id)).toEqual(
      MR_NL_TRANSFER.partners.map((p) => p.id),
    );
  });

  test("every ratio is positive", () => {
    for (const p of MR_NL_TRANSFER.partners) {
      expect(p.toUnits).toBeGreaterThan(0);
      expect(p.fromPoints).toBeGreaterThan(0);
    }
  });

  test("pins source", () => {
    expect(MR_NL_TRANSFER.sourceUrl).toBe(
      "https://www.americanexpress.com/nl-nl/rewards/membership-rewards/partners/",
    );
    expect(MR_NL_TRANSFER.asOf).toBe("2026-12-13");
  });
});

describe("bookableAirlines", () => {
  const partner = (id: string) => {
    const x = MR_NL_TRANSFER.partners.find((q) => q.id === id);
    if (!x) throw new Error(id);
    return x;
  };

  test("oneworld partner lists the alliance", () => {
    const r = bookableAirlines(partner("british-airways-avios"));
    expect(r.kind).toBe("alliance");
    if (r.kind === "alliance") {
      expect(r.airlines).toHaveLength(15);
      expect(r.airlines).toContain("Qatar Airways");
    }
  });

  test("unsourced airline is unconfirmed", () => {
    expect(bookableAirlines(partner("flying-blue"))).toEqual({ kind: "unconfirmed" });
  });

  test("hotel programme", () => {
    expect(bookableAirlines(partner("marriott-bonvoy"))).toEqual({ kind: "hotel" });
  });

  test("oneworld list has 15", () => {
    expect(ONEWORLD.airlines).toHaveLength(15);
  });
});

describe("transferAll input hygiene", () => {
  test("negative and NaN count as 0, fractions are floored", () => {
    const radisson = (n: number) => {
      const r = transferAll(n).find((x) => x.partner.id === "radisson-rewards");
      return r?.kind === "units" ? r.units : null;
    };
    expect(radisson(-5)).toBe(0);
    expect(radisson(NaN)).toBe(0);
    expect(radisson(10.5)).toBe(20);
  });
});
