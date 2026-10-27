import { describe, expect, test } from "vitest";
import { adviseSpending, householdRefOf, type AdviceInput } from "./spendingAdvice.js";

const months = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"];
const per = (cents: number | number[]): Map<string, number> =>
  new Map(months.map((m, k) => [m, Array.isArray(cents) ? cents[k]! : cents]));
const base = (over: Partial<AdviceInput> = {}): AdviceInput => ({
  months,
  byCategory: new Map(),
  household: { kind: "together", kids: 1 },
  takeaway: new Map(),
  subs: [],
  referencesVerified: true,
  ...over,
});

describe("householdRefOf", () => {
  test("together + child born 2021 in 2026 -> 1 child under 18", () => {
    expect(householdRefOf("together", [{ birthYear: 2021 }], 2026)).toEqual({
      kind: "together",
      kids: 1,
    });
  });
  test("no household answer -> null; an adult child or 4+ children -> unsupported", () => {
    expect(householdRefOf(null, [], 2026)).toBeNull();
    expect(householdRefOf("alone", [{ birthYear: 2000 }], 2026)).toBe("unsupported");
    const four = [1, 2, 3, 4].map((n) => ({ birthYear: 2015 + n }));
    expect(householdRefOf("together", four, 2026)).toBe("unsupported");
  });
});

describe("adviseSpending", () => {
  test("judges against the CBS typical figure: high above 125%, normal inside, low below 75%", () => {
    // couple + child: groceries usual 708 eur, eating out usual 245 eur
    const r = adviseSpending(
      base({
        byCategory: new Map([
          ["Boodschappen", per(100_000)], // 1000 > 1.25 x 708
          ["Eten & drinken", per(24_000)], // 240 vs 245 -> normal
          ["Elektronica", per(5_000)], // no reference
        ]),
      }),
    );
    const by = Object.fromEntries(r.judgements.map((j) => [j.category, j]));
    expect(by["Boodschappen"]!.level).toBe("high");
    expect(by["Eten & drinken"]!.level).toBe("normal");
    expect(by["Elektronica"]!.level).toBeNull();
    expect(by["Boodschappen"]!.monthlyCents).toBe(100_000);
  });

  test("a high category yields a recommendation worth the gap to the typical figure", () => {
    const r = adviseSpending(base({ byCategory: new Map([["Boodschappen", per(100_000)]]) }));
    const rec = r.recommendations[0]!;
    expect(rec.kind).toBe("reference-gap");
    expect(rec.category).toBe("Boodschappen");
    expect(rec.savingMonthlyCents).toBe(100_000 - 70_800);
  });

  test("recommendations are ordered by euros saved per month, largest first", () => {
    const r = adviseSpending(
      base({
        byCategory: new Map([
          ["Boodschappen", per(100_000)], // gap 29_200
          ["Eten & drinken", per(60_000)], // gap 60_000 - 24_500 = 35_500
        ]),
      }),
    );
    expect(r.recommendations.map((x) => x.category)).toEqual(["Eten & drinken", "Boodschappen"]);
  });

  test("a category with no reference is not judged and says so", () => {
    const r = adviseSpending(base({ byCategory: new Map([["Transport", per(20_000)]]) }));
    const j = r.judgements[0]!;
    expect(j.level).toBeNull();
    expect(j.why).toBe("no-reference");
    expect(r.recommendations).toEqual([]);
  });

  test("no household answer: nothing is judged, every category says why", () => {
    const r = adviseSpending(
      base({ household: null, byCategory: new Map([["Boodschappen", per(100_000)]]) }),
    );
    expect(r.judgements[0]!.level).toBeNull();
    expect(r.judgements[0]!.why).toBe("no-household");
    expect(r.recommendations).toEqual([]);
  });

  test("an unsupported household says so instead of guessing", () => {
    const r = adviseSpending(
      base({ household: "unsupported", byCategory: new Map([["Boodschappen", per(100_000)]]) }),
    );
    expect(r.judgements[0]!.why).toBe("household-unsupported");
  });

  test("takeaway frequency from the user's own transactions rides on the eating-out advice", () => {
    const tk = new Map(months.map((m) => [m, { cents: 9_000, count: 3 }]));
    const r = adviseSpending(
      base({ byCategory: new Map([["Eten & drinken", per(60_000)]]), takeaway: tk }),
    );
    const rec = r.recommendations[0]!;
    if (rec.kind !== "reference-gap") throw new Error("kind");
    expect(rec.takeaway).toEqual({ ordersPerMonth: 3, monthlyCents: 9_000 });
  });

  test("takeaway is a fact with no saving: never a recommendation of its own, even for many orders", () => {
    const tk = new Map(months.map((m) => [m, { cents: 9_000, count: 3 }]));
    const r = adviseSpending(
      base({ byCategory: new Map([["Eten & drinken", per(18_700)]]), takeaway: tk }),
    );
    expect(r.recommendations).toEqual([]);
    expect(r.takeaway).toEqual({ ordersPerMonth: 3, monthlyCents: 9_000 });
  });

  test("references awaiting the owner's sign-off: totals and trend stay, no judgement, no gap tip", () => {
    const r = adviseSpending(
      base({
        referencesVerified: false,
        byCategory: new Map([
          ["Boodschappen", per([50_000, 50_000, 50_000, 60_000, 60_000, 60_000])],
          ["Transport", per(20_000)],
        ]),
      }),
    );
    const by = Object.fromEntries(r.judgements.map((j) => [j.category, j]));
    expect(by["Boodschappen"]).toMatchObject({
      level: null,
      why: "reference-pending",
      reference: null,
      monthlyCents: 55_000,
    });
    expect(by["Boodschappen"]!.trend).not.toBeNull();
    expect(by["Transport"]!.why).toBe("no-reference");
    expect(r.recommendations).toEqual([]);
  });

  test("clothing has no reference: Kleding & winkelen is never judged", () => {
    const r = adviseSpending(base({ byCategory: new Map([["Kleding & winkelen", per(90_000)]]) }));
    expect(r.judgements[0]).toMatchObject({ level: null, why: "no-reference" });
    expect(r.recommendations).toEqual([]);
  });

  test("without a household nothing is recommended, overlap included", () => {
    const sub = (key: string, c: number) => ({
      key,
      name: key,
      monthlyCents: c,
      overlapGroup: "streaming",
    });
    const r = adviseSpending(base({ household: null, subs: [sub("a", 1399), sub("b", 1799)] }));
    expect(r.recommendations).toEqual([]);
  });

  test("cut-offs are exact: 125% is normal, one cent above is high; 75% is normal, one cent below is low", () => {
    // couple + child, food usual = 70_800
    const lv = (c: number) =>
      adviseSpending(base({ byCategory: new Map([["Boodschappen", per(c)]]) })).judgements[0]!
        .level;
    expect(lv(88_500)).toBe("normal");
    expect(lv(88_501)).toBe("high");
    expect(lv(53_100)).toBe("normal");
    expect(lv(53_099)).toBe("low");
  });

  test("exactly three months are judged, two are not", () => {
    const three = adviseSpending(
      base({ months: months.slice(0, 3), byCategory: new Map([["Boodschappen", per(100_000)]]) }),
    );
    expect(three.judgements[0]!.level).toBe("high");
    const two = adviseSpending(
      base({ months: months.slice(0, 2), byCategory: new Map([["Boodschappen", per(100_000)]]) }),
    );
    expect(two.judgements).toEqual([]);
  });

  test("overlapping subscriptions: saving is the cheapest of the overlapping ones", () => {
    const sub = (key: string, c: number) => ({
      key,
      name: key,
      monthlyCents: c,
      overlapGroup: "streaming",
    });
    const r = adviseSpending(base({ subs: [sub("a", 1399), sub("b", 1799)] }));
    const rec = r.recommendations[0]!;
    expect(rec.kind).toBe("overlap-subscription");
    expect(rec.savingMonthlyCents).toBe(1399);
    if (rec.kind !== "overlap-subscription") throw new Error("kind");
    expect(rec.names).toEqual(["a", "b"]);
  });

  test("a category below 75% is listed as low, nothing is invented for a normal one", () => {
    const r = adviseSpending(
      base({
        byCategory: new Map([
          ["Eten & drinken", per(5_000)],
          ["Boodschappen", per(70_000)],
        ]),
      }),
    );
    expect(r.low.map((j) => j.category)).toEqual(["Eten & drinken"]);
  });

  test("spending below the Nibud minimum is flagged on the judgement", () => {
    // couple + child food floor 534; 400 is below it (and below 75% of 708 = 531)
    const r = adviseSpending(base({ byCategory: new Map([["Boodschappen", per(40_000)]]) }));
    expect(r.judgements[0]!.belowFloor).toBe(true);
  });

  test("trend: latest half against the earlier half, only with four or more months", () => {
    const r = adviseSpending(
      base({
        byCategory: new Map([
          ["Boodschappen", per([50_000, 50_000, 50_000, 60_000, 60_000, 60_000])],
        ]),
      }),
    );
    expect(r.judgements[0]!.trend).toEqual({
      earlierCents: 50_000,
      laterCents: 60_000,
      direction: "up",
    });
    const short = adviseSpending(
      base({ months: months.slice(0, 3), byCategory: new Map([["Boodschappen", per(50_000)]]) }),
    );
    expect(short.judgements[0]!.trend).toBeNull();
  });

  test("non-spending categories are left out", () => {
    const r = adviseSpending(
      base({
        byCategory: new Map([
          ["Sparen & beleggen", per(40_000)],
          ["Overboekingen", per(1_000)],
        ]),
      }),
    );
    expect(r.judgements).toEqual([]);
  });

  test("fewer than three months: nothing is judged", () => {
    const r = adviseSpending(
      base({ months: months.slice(0, 2), byCategory: new Map([["Boodschappen", per(100_000)]]) }),
    );
    expect(r.judgements).toEqual([]);
    expect(r.recommendations).toEqual([]);
  });
});
